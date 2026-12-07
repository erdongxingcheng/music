#!/usr/bin/env python3
# 生成 4 首内置示例歌曲：Python 合成旋律 -> WAV -> ffmpeg 编码为带 ID3 标签 + 内嵌封面的 MP3
import math, wave, struct, os, subprocess, json, random, zlib

SR = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SONGS_DIR = os.path.join(ROOT, "songs")
COVER_DIR = os.path.join(SONGS_DIR, "covers")
os.makedirs(COVER_DIR, exist_ok=True)

random.seed(20260603)

def midi_to_freq(m):
    return 440.0 * (2 ** ((m - 69) / 12))

def add_tone(buf, freq, start, dur, amp, wtype='sine', decay=4.0):
    s0 = int(start * SR); n = int(dur * SR)
    for i in range(n):
        t = i / SR
        env = math.exp(-decay * t / dur)
        if t < 0.008:
            env *= t / 0.008
        ph = 2 * math.pi * freq * t
        if wtype == 'sine':
            s = math.sin(ph)
        elif wtype == 'triangle':
            s = 2 / math.pi * math.asin(math.sin(ph))
        elif wtype == 'square':
            s = 1.0 if math.sin(ph) >= 0 else -1.0
        else:
            s = math.sin(ph)
        idx = s0 + i
        if 0 <= idx < len(buf):
            buf[idx] += s * amp * env

def add_kick(buf, start, amp=0.6):
    n = int(0.18 * SR); s0 = int(start * SR)
    for i in range(n):
        t = i / SR
        f = 120 * math.exp(-30 * t) + 40
        env = math.exp(-18 * t)
        idx = s0 + i
        if 0 <= idx < len(buf):
            buf[idx] += math.sin(2 * math.pi * f * t) * amp * env

def add_hat(buf, start, amp=0.07):
    n = int(0.05 * SR); s0 = int(start * SR)
    for i in range(n):
        t = i / SR
        env = math.exp(-60 * t)
        idx = s0 + i
        if 0 <= idx < len(buf):
            buf[idx] += (random.random() * 2 - 1) * amp * env

def render_song(spec):
    bpm = spec['bpm']; beats_per_bar = 4
    beat = 60.0 / bpm; bar_len = beat * beats_per_bar
    bars = spec['bars']
    total = int(bar_len * bars * SR) + SR
    buf = [0.0] * total
    prog = spec['prog']
    offsets = spec.get('chord', [0, 4, 7, 11])
    for bar in range(bars):
        root = prog[bar % len(prog)]
        chord = [root + o for o in offsets]
        bar_start = bar * bar_len
        for i in range(8):
            t0 = bar_start + i * 0.5 * beat
            note = chord[i % len(chord)] + (12 if spec.get('arp_up') else 0)
            add_tone(buf, midi_to_freq(note), t0, 0.5 * beat * 0.9,
                     spec.get('arp_amp', 0.16), spec.get('wave', 'triangle'),
                     decay=spec.get('decay', 5.0))
        add_tone(buf, midi_to_freq(root - 12), bar_start, bar_len * 0.95,
                 spec.get('bass_amp', 0.20), 'sine', decay=2.0)
        if spec.get('pad'):
            for n in chord:
                add_tone(buf, midi_to_freq(n), bar_start, bar_len * 0.95, 0.05, 'sine', decay=1.5)
        if spec.get('kick'):
            add_kick(buf, bar_start, 0.55); add_kick(buf, bar_start + 2 * beat, 0.5)
        if spec.get('hat'):
            for i in range(8):
                add_hat(buf, bar_start + i * 0.5 * beat, 0.05)
    peak = max(1e-6, max(abs(x) for x in buf))
    gain = 0.9 / peak
    for i in range(len(buf)):
        buf[i] *= gain
    return buf, total / SR

def write_wav(path, buf):
    with wave.open(path, 'w') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        frames = bytearray()
        for s in buf:
            v = int(max(-1, min(1, s)) * 32767)
            frames += struct.pack('<h', v)
        w.writeframes(bytes(frames))

def write_png(path, w, h, rgb):
    def chunk(typ, data):
        c = typ + data
        return struct.pack('>I', len(data)) + c + struct.pack('>I', zlib.crc32(c) & 0xffffffff)
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        raw.extend(rgb[y * w * 3:(y + 1) * w * 3])
    sig = b'\x89PNG\r\n\x1a\n'
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 9)
    with open(path, 'wb') as f:
        f.write(sig); f.write(chunk(b'IHDR', ihdr))
        f.write(chunk(b'IDAT', idat)); f.write(chunk(b'IEND', b''))

def make_cover(path, c1, c2, accent):
    w = h = 400
    rgb = bytearray(w * h * 3)
    for y in range(h):
        for x in range(w):
            # diagonal gradient
            t = (x + y) / (w + h)
            r = int(c1[0] + (c2[0] - c1[0]) * t)
            g = int(c1[1] + (c2[1] - c1[1]) * t)
            b = int(c1[2] + (c2[2] - c1[2]) * t)
            # soft circles
            cx, cy = w * 0.32, h * 0.38
            d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            a = max(0, 1 - d / 150) * 0.5
            r = int(r * (1 - a) + accent[0] * a)
            g = int(g * (1 - a) + accent[1] * a)
            b = int(b * (1 - a) + accent[2] * a)
            idx = (y * w + x) * 3
            rgb[idx] = max(0, min(255, r))
            rgb[idx + 1] = max(0, min(255, g))
            rgb[idx + 2] = max(0, min(255, b))
    write_png(path, w, h, bytes(rgb))

SONGS = [
    {
        "file": "01_morning_glow.mp3", "title": "晨光微醺", "artist": "林夕白",
        "album": "城市夜行", "genre": "Lo-Fi", "year": 2023,
        "bpm": 78, "bars": 8, "wave": "triangle", "arp_up": True, "decay": 6.0,
        "arp_amp": 0.16, "bass_amp": 0.22, "kick": True, "hat": True,
        "prog": [60, 57, 53, 55],
        "cover": ((60, 70, 110), (180, 120, 160), (255, 220, 180)),
    },
    {
        "file": "02_neon_drive.mp3", "title": "霓虹疾驰", "artist": "电幻少年",
        "album": "夜行列车", "genre": "Synthwave", "year": 2024,
        "bpm": 112, "bars": 8, "wave": "square", "arp_up": True, "decay": 3.5,
        "arp_amp": 0.12, "bass_amp": 0.24, "kick": True, "hat": True,
        "prog": [57, 53, 55, 60],
        "cover": ((20, 10, 50), (200, 40, 120), (80, 220, 255)),
    },
    {
        "file": "03_mountain_stream.mp3", "title": "山涧清音", "artist": "自然之声",
        "album": "静谧", "genre": "Ambient", "year": 2022,
        "bpm": 58, "bars": 6, "wave": "sine", "arp_up": False, "decay": 9.0,
        "arp_amp": 0.07, "bass_amp": 0.16, "kick": False, "hat": False, "pad": True,
        "prog": [60, 57, 53, 55],
        "cover": ((10, 40, 40), (40, 130, 120), (200, 255, 230)),
    },
    {
        "file": "04_city_pulse.mp3", "title": "都市脉动", "artist": "蓝调诊所",
        "album": "午夜电台", "genre": "Jazz", "year": 2021,
        "bpm": 120, "bars": 8, "wave": "triangle", "arp_up": True, "decay": 5.0,
        "arp_amp": 0.15, "bass_amp": 0.22, "kick": True, "hat": True,
        "prog": [60, 57, 53, 55],
        "cover": ((40, 20, 20), (160, 90, 40), (255, 200, 90)),
    },
]

manifest = []
for s in SONGS:
    print(f"-> 合成 {s['title']} ...")
    buf, dur = render_song(s)
    wav = os.path.join(SONGS_DIR, s["file"].replace(".mp3", ".wav"))
    write_wav(wav, buf)
    cover = os.path.join(COVER_DIR, s["file"].replace(".mp3", ".png"))
    make_cover(cover, *s["cover"])
    mp3 = os.path.join(SONGS_DIR, s["file"])
    tmp = os.path.join(SONGS_DIR, "tmp_" + s["file"])
    p1 = ["ffmpeg", "-y", "-i", wav, "-c:a", "libmp3lame", "-b:a", "192k",
          "-metadata", f"title={s['title']}",
          "-metadata", f"artist={s['artist']}",
          "-metadata", f"album={s['album']}",
          "-metadata", f"genre={s['genre']}",
          "-metadata", f"date={s['year']}",
          tmp]
    p2 = ["ffmpeg", "-y", "-i", tmp, "-i", cover, "-map", "0", "-map", "1",
          "-c", "copy", "-disposition:v:0", "attached_pic", mp3]
    subprocess.run(p1, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(p2, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    os.remove(wav); os.remove(tmp)
    manifest.append({
        "file": s["file"], "title": s["title"], "artist": s["artist"],
        "album": s["album"], "genre": s["genre"], "year": s["year"],
        "duration": round(dur, 1), "cover": os.path.relpath(cover, ROOT).replace("\\", "/"),
    })
    print(f"   完成 {s['file']} ({dur:.1f}s)")

with open(os.path.join(SONGS_DIR, "manifest.json"), "w", encoding="utf-8") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=2)
print("全部示例歌曲生成完毕 ->", SONGS_DIR)
