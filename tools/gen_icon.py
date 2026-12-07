#!/usr/bin/env python3
# 生成应用图标与任务栏按钮图标（纯 stdlib 画 PNG）
import os, struct, zlib, math

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "assets", "icons")
os.makedirs(ICON_DIR, exist_ok=True)
APP_ICON = os.path.join(ROOT, "assets", "icon.png")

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

def new_buf(w, h, color=(0, 0, 0, 0)):
    # 返回 [pixels, w, h]，pixels 长度 w*h，每元素 [r,g,b,a]
    return [list(list(color) for _ in range(w * h)), w, h]

def setpx(buf, w, x, y, c):
    if 0 <= x < w and 0 <= y < buf[1]:
        i = y * w + x
        buf[0][i] = list(c)

def fill_tri(buf, w, h, p, color):
    (x0, y0), (x1, y1), (x2, y2) = p
    def sign(ax, ay, bx, by, cx, cy):
        return (ax - cx) * (by - cy) - (bx - cx) * (ay - cy)
    minx = max(0, int(min(x0, x1, x2))); maxx = min(w - 1, int(max(x0, x1, x2)))
    miny = max(0, int(min(y0, y1, y2))); maxy = min(h - 1, int(max(y0, y1, y2)))
    for y in range(miny, maxy + 1):
        for x in range(minx, maxx + 1):
            d1 = sign(x, y, x0, y0, x1, y1)
            d2 = sign(x, y, x1, y1, x2, y2)
            d3 = sign(x, y, x2, y2, x0, y0)
            neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
            pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
            if not (neg and pos):
                setpx(buf, w, x, y, color)

def fill_rect(buf, w, h, x0, y0, x1, y1, color):
    for y in range(max(0, y0), min(h, y1)):
        for x in range(max(0, x0), min(w, x1)):
            setpx(buf, w, x, y, color)

def fill_circle(buf, w, h, cx, cy, r, color):
    for y in range(max(0, int(cy - r)), min(h, int(cy + r) + 1)):
        for x in range(max(0, int(cx - r)), min(w, int(cx + r) + 1)):
            if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                setpx(buf, w, x, y, color)

def to_rgb(buf):
    w = buf[1]; h = buf[2]; out = bytearray(w * h * 3)
    for i in range(w * h):
        out[i * 3] = buf[0][i][0]; out[i * 3 + 1] = buf[0][i][1]; out[i * 3 + 2] = buf[0][i][2]
    return bytes(out)

# ---- 应用图标 256 ----
W = H = 256
buf = new_buf(W, H, (30, 30, 46, 255))
# 圆角渐变背景
for y in range(H):
    for x in range(W):
        t = (x + y) / (W + H)
        r = int(40 + 170 * t); g = int(20 + 120 * (1 - t)); b = int(90 + 120 * t)
        if (x - W / 2) ** 2 + (y - H / 2) ** 2 <= (W / 2 - 6) ** 2:
            setpx(buf, W, x, y, (r, g, b, 255))
# 音符：符头 + 符干 + 旗帜
fill_circle(buf, W, H, 96, 168, 34, (255, 255, 255, 255))
fill_rect(buf, W, H, 126, 70, 140, 172, (255, 255, 255, 255))
fill_rect(buf, W, H, 126, 70, 188, 86, (255, 255, 255, 255))
fill_circle(buf, W, H, 168, 150, 28, (255, 255, 255, 255))
write_png(APP_ICON, W, H, to_rgb(buf))

# ---- 任务栏按钮图标 48 ----
def make_icon(name, draw):
    S = 48
    b = new_buf(S, S, (0, 0, 0, 0))
    draw(b, S)
    write_png(os.path.join(ICON_DIR, name), S, S, to_rgb(b))

WHITE = (255, 255, 255, 255)

def draw_prev(b, S):
    fill_rect(b, S, S, 18, 14, 22, 34, WHITE)
    fill_tri(b, S, S, [(22, 14), (22, 34), (38, 24)], WHITE)

def draw_next(b, S):
    fill_rect(b, S, S, 26, 14, 30, 34, WHITE)
    fill_tri(b, S, S, [(10, 24), (26, 14), (26, 34)], WHITE)

def draw_play(b, S):
    fill_tri(b, S, S, [(16, 12), (16, 36), (38, 24)], WHITE)

def draw_pause(b, S):
    fill_rect(b, S, S, 16, 12, 23, 36, WHITE)
    fill_rect(b, S, S, 27, 12, 34, 36, WHITE)

make_icon("prev.png", draw_prev)
make_icon("next.png", draw_next)
make_icon("play.png", draw_play)
make_icon("pause.png", draw_pause)

print("图标已生成:", APP_ICON, ICON_DIR)
