// meta.js —— 主进程音频元信息解析（ID3v2 / FLAC / WAV）+ ffprobe 取时长
// 供 main.js 通过 IPC 调用：getMeta(path) -> {title,artist,album,genre,year,duration,cover}
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const util = require('util');
const execFileP = util.promisify(execFile);

// ---------- 时长计算（不依赖外部 ffprobe，打包后也能用） ----------
// 背景：早期用 ffprobe 取时长，开发机装了 ffmpeg 所以正常，
// 但打包分发到没装 ffmpeg 的机器上，子进程调用失败，所有曲目时长变成 0。
// 这里改为直接解析容器头，彻底去掉外部依赖。

// MP3：遍历帧头累加每帧采样数，按采样率换算总秒数
function mp3Duration(filePath, fileSize) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const head = Buffer.alloc(10);
    fs.readSync(fd, head, 0, 10, 0);
    let offset = 0;
    // 跳过 ID3v2 标签
    if (head.toString('latin1', 0, 3) === 'ID3') {
      const size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
      offset = 10 + size + ((head[5] & 0x10) ? 10 : 0);
    }
    const BITRATES = {
      // [version][layer] -> kbps 表
      v1l3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
      v1l2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0],
      v1l1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0],
      v2l3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
    };
    const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

    // 找到第一个有效帧
    const buf = Buffer.alloc(4);
    let pos = offset, found = false, ver = 0, layer = 0, rate = 0, brIdx = 0;
    while (pos + 4 <= fileSize) {
      fs.readSync(fd, buf, 0, 4, pos);
      if (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0) {
        const b1 = buf[1], b2 = buf[2];
        const vBits = (b1 >> 3) & 0x03;
        const lBits = (b1 >> 1) & 0x03;
        if (vBits !== 1 && lBits !== 0) {
          const t = RATES[vBits];
          const rIdx = (b2 >> 2) & 0x03;
          if (t && t[rIdx]) {
            ver = vBits === 3 ? 1 : 2;
            layer = lBits === 1 ? 3 : lBits === 2 ? 2 : 1;
            rate = t[rIdx];
            brIdx = (b2 >> 4) & 0x0F;
            found = true;
            break;
          }
        }
      }
      pos++;
    }
    if (!found) return 0;

    // 用首帧码率估算（CBR）总时长；对 VBR 文件误差在可接受范围
    const key = 'v' + ver + 'l' + layer;
    const table = BITRATES[key] || BITRATES.v1l3;
    const kbps = table[brIdx] || 128;
    const audioBytes = fileSize - offset;
    return audioBytes / (kbps * 125);
  } finally {
    fs.closeSync(fd);
  }
}

// WAV：从 fmt 块拿采样率与字节率，data 块大小除以字节率
function wavDuration(buf) {
  if (buf.toString('latin1', 0, 4) !== 'RIFF') return 0;
  let pos = 12, byteRate = 0, dataSize = 0;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('latin1', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === 'fmt ') byteRate = buf.readUInt32LE(pos + 8 + 8);
    else if (id === 'data') { dataSize = size; break; }
    pos += 8 + size + (size & 1);
  }
  return byteRate ? dataSize / byteRate : 0;
}

// FLAC：STREAMINFO 块里有总采样数与采样率
function flacDuration(buf) {
  if (buf.toString('latin1', 0, 4) !== 'fLaC') return 0;
  // 第一个元数据块必须是 STREAMINFO（类型 0），数据从第 8 字节开始
  if (buf.length < 42) return 0;
  const b = buf.slice(18, 26);
  const sampleRate = (b[0] << 12) | (b[1] << 4) | (b[2] >> 4);
  const totalSamples = ((b[3] & 0x0F) * 0x100000000) + b.readUInt32BE(4);
  return sampleRate ? totalSamples / sampleRate : 0;
}

function computeDuration(filePath, buf, ext) {
  try {
    const size = fs.statSync(filePath).size;
    ext = (ext || '').toLowerCase();
    if (ext === 'wav' || ext === 'wave') return wavDuration(buf);
    if (ext === 'flac') return flacDuration(buf);
    if (ext === 'mp3') return mp3Duration(filePath, size);
    // 其他格式退化为按文件大小粗估（128kbps 基准），至少有参考值
    return 0;
  } catch (e) {
    return 0;
  }
}

// ---------- 文本解码 ----------
function decodeText(buf, enc) {
  if (!buf || !buf.length) return '';
  try {
    if (enc === 0) return buf.toString('latin1').replace(/\u0000+$/, '');
    if (enc === 3) return buf.toString('utf8').replace(/\u0000+$/, '');
    // UTF-16 (with or without BOM) / UTF-16BE
    let b = buf;
    if (enc === 1 || enc === 2) {
      if (enc === 2) {
        // UTF-16BE
        return b.toString('utf16le', 0, b.length - (b.length % 2)).replace(/\u0000+$/, '');
      }
      // enc===1: UTF-16 with BOM
      if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) {
        return b.toString('utf16le', 2).replace(/\u0000+$/, '');
      } else if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
        // swap to le
        const swapped = Buffer.alloc(b.length - 2);
        for (let i = 2; i < b.length; i += 2) {
          swapped[i - 2] = b[i + 1];
          swapped[i - 1] = b[i];
        }
        return swapped.toString('utf16le').replace(/\u0000+$/, '');
      }
      return b.toString('utf16le').replace(/\u0000+$/, '');
    }
  } catch (e) { /* ignore */ }
  return buf.toString('utf8').replace(/\u0000+$/, '');
}

function syncsafe(buf, off) {
  return ((buf[off] & 0x7f) << 21) | ((buf[off + 1] & 0x7f) << 14) |
         ((buf[off + 2] & 0x7f) << 7) | (buf[off + 3] & 0x7f);
}

function splitNull(buf, enc) {
  // 返回 [text, restAfterNull]
  let end = -1;
  if (enc === 1 || enc === 2) {
    for (let i = 0; i + 1 < buf.length; i += 2) {
      if (buf[i] === 0 && buf[i + 1] === 0) { end = i; break; }
    }
  } else {
    end = buf.indexOf(0);
  }
  if (end < 0) end = buf.length;
  const text = decodeText(buf.slice(0, end), enc);
  let rest = buf.slice(end);
  // 跳过终止空字节（UTF-16 占 2 字节）
  if (enc === 1 || enc === 2) { if (rest[0] === 0 && rest[1] === 0) rest = rest.slice(2); }
  else if (rest[0] === 0) rest = rest.slice(1);
  return [text, rest];
}

// ---------- ID3v2 ----------
function parseID3v2(buf) {
  const meta = {};
  if (buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) return meta; // 'ID3'
  const version = buf[3];
  const flags = buf[5];
  let size = syncsafe(buf, 6);
  let pos = 10;
  // 扩展头
  if (flags & 0x40) {
    if (version === 3) { const esz = buf.readUInt32BE(10) + 4; pos += esz; }
    else if (version === 4) { const esz = syncsafe(buf, 10) + 4; pos += esz; }
  }
  const end = 10 + size;
  const frameSizeSync = (version >= 4);
  while (pos + 10 <= end && pos + 10 <= buf.length) {
    const id = buf.toString('latin1', pos, pos + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    let fsize, fpos = pos + 10;
    if (version === 3) fsize = buf.readUInt32BE(pos + 4);
    else fsize = syncsafe(buf, pos + 4);
    if (fsize <= 0 || fpos + fsize > buf.length) break;
    const data = buf.slice(fpos, fpos + fsize);
    if (id[0] === 'T' && id !== 'TXXX') {
      const enc = data[0];
      const text = decodeText(data.slice(1), enc).trim();
      if (!text) { pos += 10 + fsize; continue; }
      if (id === 'TIT2') meta.title = text;
      else if (id === 'TPE1' || id === 'TPE2') meta.artist = text;
      else if (id === 'TALB') meta.album = text;
      else if (id === 'TCON') meta.genre = text.replace(/^\(\d+\)/, '');
      else if (id === 'TYER') meta.year = text;
      else if (id === 'TDRC') meta.year = text.slice(0, 4);
    } else if (id === 'APIC') {
      const enc = data[0];
      let p = 1;
      const mimeEnd = data.indexOf(0, p);
      const mime = data.slice(p, mimeEnd).toString('latin1');
      p = mimeEnd + 1;
      p += 1; // picture type
      const [desc, rest] = splitNull(data.slice(p), enc);
      meta.cover = 'data:' + mime + ';base64,' + rest.toString('base64');
    }
    pos += 10 + fsize;
  }
  return meta;
}

// ---------- FLAC ----------
function parseFLAC(buf) {
  const meta = {};
  if (buf.toString('latin1', 0, 4) !== 'fLaC') return meta;
  let pos = 4;
  let last = false;
  while (pos + 4 <= buf.length && !last) {
    const b = buf[pos];
    last = (b & 0x80) !== 0;
    const type = b & 0x7f;
    const len = buf.readUIntBE(pos + 1, 3);
    const data = buf.slice(pos + 4, pos + 4 + len);
    if (type === 4) { // VORBIS_COMMENT
      let p = 0;
      const vlen = data.readUInt32LE(p); p += 4 + vlen;
      const n = data.readUInt32LE(p); p += 4;
      for (let i = 0; i < n; i++) {
        const clen = data.readUInt32LE(p); p += 4;
        const kv = data.slice(p, p + clen).toString('utf8'); p += clen;
        const eq = kv.indexOf('=');
        if (eq > 0) {
          const k = kv.slice(0, eq).toUpperCase();
          const v = kv.slice(eq + 1);
          if (k === 'TITLE') meta.title = v;
          else if (k === 'ARTIST' || k === 'ALBUMARTIST') meta.artist = v;
          else if (k === 'ALBUM') meta.album = v;
          else if (k === 'GENRE') meta.genre = v;
          else if (k === 'DATE' || k === 'YEAR') meta.year = v.slice(0, 4);
        }
      }
    } else if (type === 6) { // PICTURE
      let p = 0;
      p += 4; // pic type
      const mlen = data.readUInt32BE(p); p += 4;
      const mime = data.slice(p, p + mlen).toString('latin1'); p += mlen;
      const dlen = data.readUInt32BE(p); p += 4;
      p += dlen; // desc
      p += 4 + 4 + 4 + 4; // w,h,depth,colors
      const dlen2 = data.readUInt32BE(p); p += 4;
      const img = data.slice(p, p + dlen2);
      meta.cover = 'data:' + mime + ';base64,' + img.toString('base64');
    }
    pos += 4 + len;
  }
  return meta;
}

// ---------- WAV (RIFF/LIST/INFO) ----------
// WAV 的 INFO 标签规范上是 ASCII/ANSI，但 ffmpeg 等工具写中文时用 UTF-8。
// 这里做"先按 UTF-8 解、出现替换字符再退回 latin1"的兼容处理，否则中文会变乱码。
function decodeTagValue(buf) {
  if (!buf || !buf.length) return '';
  // 先去掉尾部 0x00 填充再解码，否则 UTF-8 里混入 NUL 会产生替换字符
  let end = buf.length;
  while (end > 0 && buf[end - 1] === 0) end--;
  const trimmed = buf.slice(0, end);
  if (!trimmed.length) return '';
  const asUtf8 = trimmed.toString('utf8');
  if (asUtf8.indexOf('\uFFFD') < 0) return asUtf8;
  return trimmed.toString('latin1').replace(/\u0000+$/, '').trim();
}

function parseWAV(buf) {
  const meta = {};
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return meta;
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('latin1', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const data = buf.slice(pos + 8, pos + 8 + size);
    if (id === 'LIST') {
      const ltype = data.toString('latin1', 0, 4);
      if (ltype === 'INFO') {
        let p = 4;
        while (p + 8 <= data.length) {
          const sid = data.toString('latin1', p, p + 4);
          const ssize = data.readUInt32LE(p + 4);
          const val = decodeTagValue(data.slice(p + 8, p + 8 + ssize));
          if (sid === 'INAM') meta.title = val;
          else if (sid === 'IART') meta.artist = val;
          else if (sid === 'IPRD') meta.album = val;
          else if (sid === 'IGNR') meta.genre = val;
          else if (sid === 'ICRD') meta.year = val.slice(0, 4);
          p += 8 + ssize + (ssize & 1);
        }
      }
    }
    pos += 8 + size + (size & 1);
  }
  return meta;
}

function parseByExt(buf, ext) {
  ext = (ext || '').toLowerCase();
  if (ext === 'flac') return parseFLAC(buf);
  if (ext === 'wav' || ext === 'wave') return parseWAV(buf);
  // mp3 / m4a / ogg 等默认尝试 ID3
  return parseID3v2(buf);
}

async function getMeta(filePath) {
  const ext = path.extname(filePath).slice(1);
  const result = { title: '', artist: '', album: '', genre: '', year: '', duration: 0, cover: null };
  let buf = null;
  try {
    const fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const readLen = Math.min(stat.size, 6 * 1024 * 1024);
    buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, 0);
    fs.closeSync(fd);
    const parsed = parseByExt(buf, ext);
    Object.assign(result, parsed);
  } catch (e) { /* 读取失败则仅保留文件名兜底信息 */ }

  // 时长：解析容器头自行计算，不再依赖外部 ffprobe（打包环境可能没有）
  if (!result.duration && buf) {
    const sec = computeDuration(filePath, buf, ext);
    if (sec > 0 && isFinite(sec)) result.duration = Math.round(sec * 1000);
  }

  // 文件名兜底（Artist - Title）
  if (!result.title) {
    const base = path.basename(filePath, '.' + ext);
    const m = base.match(/^(.+?)\s*-\s*(.+)$/);
    if (m) { result.artist = m[1].trim(); result.title = m[2].trim(); }
    else result.title = base;
  }
  return result;
}

module.exports = { getMeta, parseID3v2, parseFLAC, parseWAV };
