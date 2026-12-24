#!/usr/bin/env python3
"""Surface textures that no scan has: glaze, brushed paint, grout, the worktop's stone (mixed from two scans), the hob's print.

    python3 tools/make_textures.py SRC OUT      # SRC: scans from tools/fetch_sources.py

All of them tile. Reliefs this shallow would be lost in 8 bits, so normal maps are stored steeper than they are
(GAIN below) and the materials scale them back.
"""
import sys, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
SRC, OUT = sys.argv[1:3]
os.makedirs(OUT, exist_ok=True); rng = np.random.default_rng(4)
GAIN = dict(glaze=8.0, paint=5.0, grain=1.0)

def band(n, lo, hi, sx=1.0, sy=1.0, beta=1.0):
    """Tiling noise with wavelengths from lo to hi pixels; sx, sy stretch it. Zero mean, unit SD."""
    f = np.fft.fft2(rng.standard_normal((n, n))); fy, fx = np.meshgrid(np.fft.fftfreq(n), np.fft.fftfreq(n), indexing='ij'); r = np.hypot(fx * sx, fy * sy) + 1e-9
    w = np.exp(-(np.maximum(0, np.log(1 / hi / r)) / 0.35) ** 2 - (np.maximum(0, np.log(r * lo)) / 0.35) ** 2) * r ** (-beta); w[0, 0] = 0; h = np.real(np.fft.ifft2(f * w)); return (h - h.mean()) / h.std()

def normal(h, px, gain, name, q=None):
    """Height h (m) on pixels of px metres -> normal map (OpenGL, y up)."""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * px) * gain; dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * px) * gain; n = np.stack([-dx, dy, np.ones_like(h)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True)
    a = n * 127.5 + 127.5 + rng.uniform(-0.5, 0.5, n.shape); Image.fromarray(np.clip(np.round(a), 0, 255).astype(np.uint8)).save(os.path.join(OUT, name + '_normal.png')); print(name, 'slope SD %.2f deg' % np.degrees(np.std(dx) / gain))
gray = lambda a, name: Image.fromarray(np.clip(np.round(a * 255), 0, 255).astype(np.uint8)).save(os.path.join(OUT, name + '.jpg'), quality=93)

# glaze: slow swells of a hand-dipped tile, and a fine ripple; 0.5 m on 1024 px
n, px = 1024, 0.5 / 1024
normal(band(n, 34, 110, beta=1.2) * 5.0e-5 + band(n, 7, 16) * 1.7e-6 + band(n, 3, 5) * 2.0e-7, px, GAIN['glaze'], 'glaze')
# brushed and rolled paint: strokes along v, and the pebbling a roller leaves; 0.45 m on 1024 px
px = 0.45 / 1024; strokes = band(n, 2.2, 7, sy=14.0, beta=0.4); peel = band(n, 4, 10, beta=0.6); normal(strokes * 1.4e-6 + peel * 3.2e-6 + band(n, 40, 120) * 6e-6, px, GAIN['paint'], 'paint')
gray(0.5 + 0.10 * band(n, 60, 300, beta=1.5) + 0.05 * strokes, 'paint_rough')
# grout: sandy
n, px = 512, 0.12 / 512; s = band(n, 2, 5, beta=0.2) * 4.5e-5 + band(n, 12, 50) * 8e-5; normal(s, px, GAIN['grain'], 'grain'); gray(0.5 + 0.16 * band(n, 2, 6, beta=0.2) + 0.14 * band(n, 30, 200), 'grain')

# the worktop: a white marble, calmed down, with soft grey veins from a second one
A = Image.open(f'{SRC}/Marble001/Marble001_4K-JPG_Color.jpg').convert('RGB'); B = Image.open(f'{SRC}/Marble012/Marble012_4K-JPG_Color.jpg').convert('L')
a = np.asarray(A, np.float32) / 255; lum = a.mean(-1, keepdims=True); a = lum + (a - lum) * 0.55; mean = a.mean((0, 1)); a = mean + (a - mean) * 1.05
b = np.asarray(B, np.float32) / 255; soft = np.asarray(B.filter(ImageFilter.GaussianBlur(5)), np.float32) / 255; vein = np.clip((np.median(b) - 0.035 - 0.6 * soft - 0.4 * b) / 0.20, 0, 1); wide = np.asarray(B.filter(ImageFilter.GaussianBlur(70)), np.float32) / 255; cloud = np.clip((np.median(b) + 0.01 - wide) / 0.05, 0, 1)
a = a * (1 - 0.24 * vein[..., None] * np.array([0.98, 0.98, 0.94])) * (1 - 0.06 * cloud[..., None]); a = a * (0.885 / np.percentile(a, 70)); a *= np.array([1.0, 0.994, 0.978]); Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'stone_color.jpg'), quality=92); print('stone mean', a.mean((0, 1)))

# the hob: four zones and a row of touch keys, printed in pale grey on black glass (0.60 x 0.50 m)
W, H = 2400, 2000; im = Image.new('L', (W, H), 0); d = ImageDraw.Draw(im); mm = W / 600
def ring(cx, cy, r):
    for k in range(0, 360, 90): d.arc([(cx - r) * mm, (cy - r) * mm, (cx + r) * mm, (cy + r) * mm], k + 6, k + 84, fill=150, width=int(1.1 * mm))
    for s in (-1, 1): d.line([(cx + s * 5) * mm, cy * mm, (cx - s * 5) * mm * 0 + (cx) * mm, cy * mm], fill=130, width=int(0.8 * mm)); d.line([cx * mm, (cy + s * 5) * mm, cx * mm, cy * mm], fill=130, width=int(0.8 * mm))
for cx, cy, r in ((165, 130, 72), (430, 130, 90), (165, 330, 90), (430, 330, 72)): ring(cx, cy, r)
try: font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', int(7 * mm))
except Exception: font = ImageFont.load_default()
for i, t in enumerate(('\u2212', '1', '2', '3', '4', '5', '6', '7', '8', '9', '+')): d.text(((190 + 22 * i) * mm, 462 * mm), t, fill=165, font=font, anchor='mm')
d.ellipse([(150 - 5) * mm, (462 - 5) * mm, (150 + 5) * mm, (462 + 5) * mm], outline=165, width=int(0.8 * mm)); d.line([150 * mm, 455 * mm, 150 * mm, 461 * mm], fill=165, width=int(0.9 * mm))
im = im.filter(ImageFilter.GaussianBlur(0.8)); a = np.asarray(im, np.float32) / 255; Image.fromarray((np.stack([a * 0.62] * 3, -1) * 255).astype(np.uint8)).resize((1200, 1000), Image.LANCZOS).save(os.path.join(OUT, 'hob_print.png'))

# scans whose colour does not suit the room: pulled towards a target tone, keeping their light and dark
def grade(src, name, tone, k, gain=1.0):
    c = (np.asarray(Image.open(src).convert('RGB'), np.float32) / 255) ** 2.2; y = c @ np.array([0.2126, 0.7152, 0.0722], np.float32); t = np.array(tone, np.float32); t = t / (t @ np.array([0.2126, 0.7152, 0.0722], np.float32))
    c = (c * (1 - k) + y[..., None] * t * k) * gain; Image.fromarray((np.clip(c, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, name + '.jpg'), quality=93)
grade(f'{SRC}/models/wooden_table_02/textures/wooden_table_02_diff_%s.jpg' % ('2k' if os.path.exists(f'{SRC}/models/wooden_table_02/textures/wooden_table_02_diff_2k.jpg') else '1k'), 'table_diff', (0.40, 0.235, 0.125), 0.7, 0.95)
# spreads: soft, dragged by a knife, a few small bubbles; 0.12 m on 1024 px
n, px = 1024, 0.12 / 1024; h = band(n, 60, 240, 1.0, 2.4) * 2.2e-4 + band(n, 18, 60, 1.0, 1.8) * 4.5e-5 + band(n, 4, 10) * 3.0e-6; b = band(n, 9, 16); h -= np.clip(b - 2.6, 0, 1.2) * 6e-5; normal(h, px, 1.0, 'spread'); os.replace(os.path.join(OUT, 'spread_normal.png'), os.path.join(OUT, 'spread_n.png'))
# the plate: a grey-blue glaze that has run thin and brown over the rim, with iron specks; 28 cm across on 2048 px
n = 2048; y, x = np.mgrid[0:n, 0:n]; X, Y = (x + 0.5) / n * 0.28 - 0.14, 0.14 - (y + 0.5) / n * 0.28; r = np.hypot(X, Y); a = np.arctan2(Y, X); slow = band(n, 260, 900, beta=1.4); mid = band(n, 40, 200, beta=1.2); fine = band(n, 6, 24)
base = np.array([0.098, 0.165, 0.245]); pale = np.array([0.235, 0.335, 0.415]); dark = np.array([0.050, 0.088, 0.140]); k = np.clip(0.40 + 0.09 * slow + 0.05 * mid + 0.03 * fine + 0.05 * np.sin(r * 900 + 2.5 * slow), 0, 1)[..., None]; c = np.where(k < 0.5, dark + (base - dark) * 2 * k, base + (pale - base) * (2 * k - 1))
edge = np.clip((r - (0.1262 + 0.0016 * mid + 0.0010 * slow)) / 0.0045, 0, 1)[..., None]; brown = np.array([0.185, 0.090, 0.040]) * (1 + 0.25 * mid[..., None] + 0.12 * fine[..., None]); c = c * (1 - edge ** 1.3 * 0.92) + brown * edge ** 1.3 * 0.92; pool = np.exp(-((r - 0.088) / 0.006) ** 2)[..., None]; c = c * (1 - 0.28 * pool)
sp = np.zeros((n, n), np.float32); im = Image.new('L', (n, n), 0); d = ImageDraw.Draw(im)
for _ in range(900): q, w, s_ = rng.uniform(0, n, 2), rng.random(), 0; s_ = 0.8 + 3.4 * w ** 5; d.ellipse([q[0] - s_, q[1] - s_, q[0] + s_, q[1] + s_], fill=int(110 + 140 * rng.random()))
sp = np.asarray(im.filter(ImageFilter.GaussianBlur(0.9)), np.float32)[..., None] / 255; c = c * (1 - 0.8 * sp) + np.array([0.045, 0.022, 0.012]) * 0.8 * sp; Image.fromarray((np.clip(c, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, 'plate.jpg'), quality=92)
print('wrote', sorted(os.listdir(OUT)))

# chambray for the shirt sleeves: a plain weave of blue warp and white weft, every thread a little different; 0.12 m on 1024 px
n, th = 1024, 256; k = n // th; warp = np.repeat(rng.normal(0, 1, th), k); weft = np.repeat(rng.normal(0, 1, th), k); slub = lambda: np.repeat(np.kron(np.ones((1, 1)), np.stack([np.convolve(np.r_[r, r, r], np.hanning(90) / np.hanning(90).sum(), 'same')[n:2 * n] for r in rng.normal(0, 1, (th, n))])), k, 0) * 9
a, b = slub().T, slub(); y, x = np.mgrid[:n, :n]; over = ((x // k + y // k) % 2 == 0).astype(float); hump = lambda t: np.sin((t % k + 0.5) / k * np.pi) * 0.35 + 0.72
blue, white = np.array([0.105, 0.165, 0.265]), np.array([0.50, 0.545, 0.585]); w1 = (1 + 0.16 * warp[None, :] + 0.10 * a) * hump(x); w2 = (1 + 0.07 * weft[:, None] + 0.09 * b) * hump(y)
c = over[..., None] * blue * w1[..., None] + (1 - over[..., None]) * white * w2[..., None]; c = 0.45 * c + 0.55 * 0.5 * (blue * (w1 / hump(x))[..., None] + white * (w2 / hump(y))[..., None]) * 0.94      # (threads this fine would shimmer)
Image.fromarray((np.clip(c, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, 'shirt.jpg'), quality=94); print('shirt mean', c.mean((0, 1)).round(3))
