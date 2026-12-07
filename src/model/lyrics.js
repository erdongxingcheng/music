// src/model/lyrics.js —— LRC 歌词解析（Model 层）
(function () {
  'use strict';

  class Lyrics {
    constructor() { this.lines = []; this.has = false; }

    clear() { this.lines = []; this.has = false; }

    // 解析 [mm:ss.xx] 或 [mm:ss.xxx] 时间标签，支持一行多标签
    load(text) {
      this.clear();
      if (!text) return;
      const out = [];
      String(text).split(/\r?\n/).forEach(raw => {
        const line = raw.trim();
        if (!line) return;
        const tags = line.match(/\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g);
        if (!tags) return;
        const content = line.replace(/\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g, '').trim();
        tags.forEach(tag => {
          const m = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/.exec(tag);
          if (!m) return;
          const min = parseInt(m[1], 10);
          const sec = parseInt(m[2], 10);
          let ms = 0;
          if (m[3]) ms = m[3].length === 3 ? parseInt(m[3], 10) : parseInt(m[3], 10) * 10;
          out.push({ time: min * 60000 + sec * 1000 + ms, text: content });
        });
      });
      out.sort((a, b) => a.time - b.time);
      this.lines = out;
      this.has = out.length > 0;
    }

    // 二分查找当前行，O(log n)，播放时每帧调用也不卡
    at(ms) {
      if (!this.has) return { index: -1, text: '', sub: '' };
      let lo = 0, hi = this.lines.length - 1, ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (this.lines[mid].time <= ms) { ans = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      const cur = ans >= 0 ? this.lines[ans] : { text: '' };
      const nxt = ans + 1 < this.lines.length ? this.lines[ans + 1] : null;
      return { index: ans, text: cur.text || '', sub: nxt ? nxt.text : '' };
    }
  }

  window.Lyrics = Lyrics;
})();