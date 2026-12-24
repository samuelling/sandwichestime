#!/usr/bin/env python3
"""Pictures for the loaf, cut to the shape of our slices from four scanned slices of seeded bread (ambientCG FoodCrossSectionSet005, CC0).

    python3 tools/make_bread.py SRC OUT      # -> bread.jpg, bread_n.jpg (four slices, 2 x 2), crust.jpg, crust_n.jpg (the rim, unrolled)

The crumb is taken as it is, at its real size (11 pixels per millimetre). The scans are wider than our loaf, so the crust is
unrolled from their edges and laid around the new outline.
"""
import sys, os, math
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as N
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'blender'))
from slice_shape import outline
SRC, OUT = sys.argv[1:3]; b = f'{SRC}/FoodCrossSectionSet005/FoodCrossSectionSet005_4K-JPG_'; PX = 11.0; SIDE = 0.13; Q = 1024      # a tile shows 13 x 13 cm
col = (np.asarray(Image.open(b + 'Color.jpg').convert('RGB'), np.float32) / 255) ** 2.2; nor = np.asarray(Image.open(b + 'NormalGL.jpg').convert('RGB'), np.float32) / 127.5 - 1; mask = np.asarray(Image.open(b + 'Opacity.jpg').convert('L')) > 128; mask = N.binary_opening(mask, iterations=4)
BOX = [(73, 1990, 412, 1793), (36, 1977, 2279, 3714), (2095, 4027, 2287, 3588), (2085, 4019, 385, 1641)]
rng = np.random.default_rng(3)

def contour(m, step=1.0):
    """The outline of a mask, clockwise from the lower left, at even steps, with inward normals."""
    from skimage import measure
    c = max(measure.find_contours(N.gaussian_filter(m.astype(np.float32), 5), 0.5), key=len)[:, ::-1]; d = np.r_[0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]; s = np.arange(0, d[-1], step); c = np.stack([np.interp(s, d, c[:, 0]), np.interp(s, d, c[:, 1])], 1)
    area = np.sum(c[:, 0] * np.roll(c[:, 1], -1) - np.roll(c[:, 0], -1) * c[:, 1])
    if area < 0: c = c[::-1]      # (image coordinates: this way round is clockwise to the eye)
    i = int(np.argmin(c[:, 0] - c[:, 1])); c = np.roll(c, -i, 0); t = np.roll(c, -8, 0) - np.roll(c, 8, 0); t /= np.linalg.norm(t, axis=1, keepdims=True); return c, np.stack([-t[:, 1], t[:, 0]], 1)
def unroll(k, depth=90):
    """The rim of scan k: rows go inwards, columns along the edge."""
    x0, x1, y0, y1 = BOX[k]; m = np.zeros_like(mask[y0 - 20:y1 + 20, x0 - 20:x1 + 20]); m[:] = mask[y0 - 20:y1 + 20, x0 - 20:x1 + 20]; m = N.binary_fill_holes(m); c, n = contour(m); d = np.arange(depth)[:, None] + 9; X = c[:, 0] + n[:, 0] * d + x0 - 20; Y = c[:, 1] + n[:, 1] * d + y0 - 20
    g = lambda a, i: N.map_coordinates(a[..., i], [Y, X], order=1, mode='nearest'); return np.stack([g(col, i) for i in range(3)], -1), np.stack([g(nor, i) for i in range(3)], -1), n

P = np.array(outline(720)); per = np.r_[0, np.cumsum(np.hypot(*np.diff(np.r_[P, P[:1]], axis=0).T))]      # metres, x right, y up
yy, xx = np.mgrid[0:Q, 0:Q]; pt = np.stack([(xx + 0.5) / Q * SIDE - SIDE / 2, SIDE / 2 - (yy + 0.5) / Q * SIDE], -1); im = Image.new('L', (Q, Q), 0); ImageDraw.Draw(im).polygon([((x + SIDE / 2) / SIDE * Q, (SIDE / 2 - y) / SIDE * Q) for x, y in P], fill=255); inside = np.asarray(im) > 0
from scipy.spatial import cKDTree
seg = np.stack([np.interp(np.arange(0, per[-1], 2e-4), per, np.r_[P[:, i], P[:1, i]]) for i in (0, 1)], 1); dist, at = cKDTree(seg).query(pt.reshape(-1, 2)); dist = dist.reshape(Q, Q) * 1000 * np.where(inside, 1, -1); along = (at * 2e-4 * 1000).reshape(Q, Q)      # mm inwards from the edge; mm along it
inner = np.array([p for p, d in zip(pt.reshape(-1, 2)[::97], dist.reshape(-1)[::97]) if 3.2 < d < 9])
def fit(k, side):
    """Where our slice fits into scan k (towards its left or right side), at the largest scale that does."""
    x0, x1, y0, y1 = BOX[k]; ok = N.binary_erosion(N.binary_fill_holes(mask[y0 - 20:y1 + 20, x0 - 20:x1 + 20]), iterations=10)
    for scale in np.arange(1.0, 1.3, 0.02):
        s = PX * 1000 / scale; best = None
        for dy in range(-160, 161, 16):
            for dx in range(0, 420, 14):
                X = ((x1 - x0) / 2 + side * dx + 20 + inner[:, 0] * s).astype(int); Y = ((y1 - y0) / 2 + dy + 20 - inner[:, 1] * s).astype(int); good = (X >= 0) & (Y >= 0) & (X < ok.shape[1]) & (Y < ok.shape[0]); f = np.mean(good & ok[np.clip(Y, 0, ok.shape[0] - 1), np.clip(X, 0, ok.shape[1] - 1)])
                if f > 0.995 and (best is None or dx > best[0]): best = (dx, dy)
        if best: return side * best[0], best[1], scale
    return 0, 0, 1.3
def tile(k, side, mirror):
    dx, dy, scale = fit(k, side); print('slice from scan', k, 'moved', dx, dy, 'enlarged %.2f' % scale); x0, x1, y0, y1 = BOX[k]; cx, cy = (x0 + x1) / 2 + dx, (y0 + y1) / 2 + dy; s = PX * 1000 / scale; X = cx + (-1 if mirror else 1) * pt[..., 0] * s; Y = cy - pt[..., 1] * s; g = lambda a, i: N.map_coordinates(a[..., i], [Y, X], order=1, mode='nearest')
    c = np.stack([g(col, i) for i in range(3)], -1); n = np.stack([g(nor, i) for i in range(3)], -1); n[..., 0] *= -1 if mirror else 1
    rc, rn, dirn = unroll(k); L = rc.shape[1]; d = np.clip(dist * PX - 2, 0, rc.shape[0] - 1); s_ = (along * PX + 211 * k) % L; h = lambda a, i: N.map_coordinates(a[..., i], [d, s_], order=1, mode='grid-wrap'); e = np.stack([h(rc, i) for i in range(3)], -1)
    w = np.clip((5.2 + 1.2 * noise1(along, k) - dist) / 2.6, 0, 1); w = w * w * (3 - 2 * w); c = c * (1 - w[..., None]) + e * w[..., None]
    # baked edge: browner and darker towards the rim, more so at the crown
    crown = np.clip((pt[..., 1] + 0.01) / 0.05, 0, 1); br = np.exp(-(np.maximum(dist, 0) / np.maximum(0.5, 1.25 + 0.75 * crown + 0.35 * noise1(along + 900, k))) ** 1.5); rim = np.array([0.255, 0.100, 0.031], np.float32) * (1.0 - 0.42 * crown[..., None]) * (0.85 + 0.3 * N.gaussian_filter(rng.random((Q, Q)), 2.0)[..., None] / 0.5 * 0.5 + 0.0)
    c = c * (1 - 0.92 * br[..., None]) + rim * 0.92 * br[..., None]; n[..., :2] *= (1 - 0.5 * w)[..., None]
    y = c @ np.array([.2126, .7152, .0722]); c = y[..., None] + (c - y[..., None]) * 0.92; c = c * 1.42 + 0.014; return np.clip(c, 0, 1), n / np.linalg.norm(n, axis=-1, keepdims=True)
def noise1(s, k, n=64): v = np.random.default_rng(100 + k).standard_normal(n); v = N.gaussian_filter1d(v, 1.0, mode='wrap') * 1.6; return N.map_coordinates(v, [(s / (per[-1] * 1000) * n) % n], order=1, mode='grid-wrap')
T = [tile(0, -1, False), tile(1, 1, False), tile(1, -1, True), tile(0, 1, True)]
quad = lambda i: np.vstack([np.hstack([T[0][i], T[1][i]]), np.hstack([T[2][i], T[3][i]])]); Image.fromarray((np.clip(quad(0), 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)).save(f'{OUT}/bread.jpg', quality=92, subsampling=0); Image.fromarray(np.clip(np.round(quad(1) * 127.5 + 127.5), 0, 255).astype(np.uint8)).save(f'{OUT}/bread_n.jpg', quality=93, subsampling=0)

# the rim: 2048 along the edge, 128 across the slice's thickness; tiles sideways
W, H = 2048, 128
def band(sx, sy, seed): f = np.fft.fft2(np.random.default_rng(seed).standard_normal((H * 4, W))); fy, fx = np.meshgrid(np.fft.fftfreq(H * 4), np.fft.fftfreq(W), indexing='ij'); h = np.real(np.fft.ifft2(f * np.exp(-((fx * sx) ** 2 + (fy * sy) ** 2)))); return ((h - h.mean()) / h.std())[:H]
ps = np.arange(W) / W * per[-1]; hy = np.interp(ps, per, np.r_[P[:, 1], P[:1, 1]]); crown = np.clip((hy + 0.005) / 0.055, 0, 1) ** 1.2; bottom = np.clip((-0.052 - hy) / 0.006, 0, 1); mott = 0.55 * band(60, 60, 1) + 0.35 * band(18, 18, 2) + 0.25 * band(6, 6, 3); t = np.clip(0.42 + 0.40 * crown + 0.12 * bottom + 0.13 * mott, 0, 1)[..., None]
ramp = [np.array(x) for x in ((0.60, 0.36, 0.145), (0.36, 0.165, 0.052), (0.155, 0.060, 0.020))]; c = np.where(t < 0.5, ramp[0] * (1 - 2 * t) + ramp[1] * 2 * t, ramp[1] * (2 - 2 * t) + ramp[2] * (2 * t - 1)) * (1 + 0.10 * band(2.2, 2.2, 5)[..., None]); Image.fromarray((np.clip(c, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)).save(f'{OUT}/crust.jpg', quality=92, subsampling=0)
h = 0.05 * band(30, 30, 7) + 0.022 * band(7, 7, 8) - 0.05 * np.clip(band(4, 4, 9) - 1.7, 0, 2); mm = per[-1] * 1000 / W; dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * mm); dy = np.gradient(h, axis=0) / (13 / H); n = np.stack([-dx, dy, np.ones_like(h)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True); Image.fromarray(np.clip(np.round(n * 127.5 + 127.5), 0, 255).astype(np.uint8)).save(f'{OUT}/crust_n.png')
print('bread: rim', round(per[-1] * 1000), 'mm')
