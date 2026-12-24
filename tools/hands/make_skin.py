"""Paints the skin of the drawn hand: colour for five skin tones, relief, roughness.

    python3 tools/hands/make_skin.py hands.npz OUTDIR [--size 2048]

The sculpt (tools/blender/build_hands.py) brings nails, tendons, palm lines and the folds of the knuckles; everything finer or coloured
is painted here in the hand's own space, so it runs on across the seams: melanin and blood as separate layers (freckles and mottling;
redder fingertips, knuckles and folds; paler palms), veins on the back of the hand, the criss-cross relief of skin, wrinkles over the
finger joints, nail beds with their pale moons.  Out: skin_tone1..5.jpg, skin_n.jpg (relief), skin_r.jpg (R cavity, G roughness, B thinness)."""
import ctypes, os, subprocess, sys, tempfile, numpy as np, scipy.sparse as sp, scipy.ndimage as nd
from PIL import Image
from skimage.segmentation import watershed
src, out = sys.argv[1:3]; S = int(sys.argv[sys.argv.index('--size') + 1]) if '--size' in sys.argv else 2048; os.makedirs(out, exist_ok=True)
lib = os.path.join(tempfile.mkdtemp(), 'raster.so'); subprocess.check_call(['gcc', '-O3', '-march=native', '-ffast-math', '-fopenmp', '-shared', '-fPIC', '-o', lib, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'raster.c'), '-lm']); C = ctypes.CDLL(lib)
ptr = lambda a: a.ctypes.data_as(ctypes.c_void_p); f32 = lambda a: np.ascontiguousarray(a, np.float32); fl = ctypes.c_float
def raster(uv, F, val):
    xy = f32(np.c_[uv[:, 0] * S, (1 - uv[:, 1]) * S])[F].reshape(-1); v = f32(val)[F].reshape(-1); o = np.zeros((S, S, val.shape[1]), np.float32); h = np.zeros((S, S), np.uint8); xy, v = f32(xy), f32(v); C.raster(len(F), ptr(xy), ptr(v), val.shape[1], S, S, ptr(o), ptr(h)); return o, h > 0
def noise(P, mm, octaves=3, gain=0.5, seed=0.0): p = f32(P); o = np.empty(len(p), np.float32); C.noise(len(p), ptr(p), fl(1000 / mm), octaves, fl(gain), fl(seed), ptr(o)); return o
def cells(P, mm, seed=0.0): p = f32(P); a, b, c = (np.empty(len(p), np.float32) for _ in range(3)); C.cells(len(p), ptr(p), fl(1000 / mm), fl(seed), ptr(a), ptr(b), ptr(c)); return a, b, c
step = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1)); bell = lambda x, s: np.exp(-(x / s) ** 2)
d = np.load(src); J, names = d['J'], list(d['names'])

# ---- what the sculpt knows: folds and hollows at two sizes ----
P, N, F = d['HP'], d['HN'], d['HF']; _, first, inv = np.unique(np.round(P * 1e6).astype(np.int64), axis=0, return_index=True, return_inverse=True); inv = inv.ravel(); G = inv[F]; X, XN = P[first], N[first]
E = np.vstack([G[:, [0, 1]], G[:, [1, 2]], G[:, [2, 0]]]); A = sp.coo_matrix((np.ones(len(E)), (E[:, 0], E[:, 1])), (len(X),) * 2).tocsr(); A = ((A + A.T) > 0).astype(float); D = sp.diags(1 / np.asarray(A.sum(1)).ravel()) @ A
hollow, Y, k = [], X, 0
for upto in (1, 6):
    while k < upto: Y = D @ Y; k += 1
    hollow.append(((Y - X) * XN).sum(1) * 1000)      # mm below its surroundings
val, on = raster(d['HUV'], F, np.c_[P, N, np.stack(hollow, 1)[inv]]); low, lon = raster(d['UV'], d['F'], np.c_[d['P'], d['N']]); on &= lon; iy, ix = np.nonzero(on)
p, n = val[on][:, :3], val[on][:, 3:6]; n /= np.linalg.norm(n, axis=1, keepdims=True); h1, h6 = val[on][:, 6:].T; print('hollows (mm) 5..95 %', [np.percentile(h, [5, 95]).round(3) for h in (h1, h6)])

# ---- where on the hand ----
digits = [[k for k, m in enumerate(names) if m.startswith(g)] for g in ('thumb', 'index', 'middle', 'ring', 'pinky')]
def segment(a, b): ab = b - a; t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1); return np.linalg.norm(p - a - t[:, None] * ab, axis=1)
near = np.stack([np.min([segment(J[a], J[b]) for a, b in zip(g, g[1:])], 0) for g in digits], 1); which = near.argmin(1)
u, v = (ix + 0.5) / S, 1 - (iy + 0.5) / S; back = (u < 0.545) & (v > 0.39); NAIL = [(203, 740), (207, 394), (454, 175), (747, 168), (1010, 323)]      # thumb .. little finger, in 1932nds of the picture
im = np.zeros((S, S), np.float32); im[on] = h1; im = nd.gaussian_filter(im, 1.0 * S / 2048); nails = np.zeros((S, S), bool); at = []
for (x, y), inner, outer in zip(NAIL, (15, 18, 18, 17, 13), (47, 45, 47, 45, 40)):      # the plate is what lies inside the groove around it: the watershed between its middle and a ring outside
    c = (int(y / 1932 * S), int(x / 1932 * S)); r = int(56 * S / 2048); yy, xx = np.mgrid[:S, :S][:, c[0] - r:c[0] + r, c[1] - r:c[1] + r]; far = np.hypot(yy - c[0], xx - c[1]) * 2048 / S; m = watershed(im[yy, xx], np.where(far < inner, 1, np.where(far > outer, 2, 0))) == 1
    m = nd.binary_opening(m, iterations=max(1, 4 * S // 2048)); nails[yy, xx] |= m; at.append(m.sum() * (0.2 * 2048 / S) ** 2)
print('nails (mm²)', np.round(at)); nail = nd.gaussian_filter(nails.astype(np.float32), 1.2 * S / 2048)[on]
up = np.tile([0.0, 0.0, 1.0], (len(p), 1)); tn = n[(which == 0) & (nail > 0.9)].mean(0); th = step(0.030, 0.045, p[:, 0]) * (which == 0); up = up * (1 - th[:, None]) + tn * th[:, None]; up /= np.linalg.norm(up, axis=1, keepdims=True); side = (n * up).sum(1)
arm = step(0.0, -0.03, p[:, 1]); palm = step(0.42, -0.45, side); joints = []; knuckle = np.zeros(len(p)); wrinkle = np.zeros(len(p)); pulp = np.zeros(len(p)); warp = noise(p, 5, 2, seed=3.1); fine = noise(p, 1.6, 2, seed=9.7); dorsal = step(-0.1, 0.5, side)
for g, ids in enumerate(digits):
    mine = which == g; tip = J[ids[-1]]; pulp += mine * bell(np.linalg.norm(p - tip, axis=1), 0.013)
    for a, b, size, folds in ([(ids[-3], ids[-2], 0.0065, 6), (ids[-2], ids[-1], 0.0045, 4)] if g else [(ids[-2], ids[-1], 0.0065, 6)]):      # the two finger joints; the thumb has one
        ax = J[b] - J[a]; ax /= np.linalg.norm(ax); s = (p - J[a]) @ ax; lat = np.linalg.norm(np.cross(p - J[a], ax), axis=1) * np.sqrt(np.clip(1 - side ** 2, 0, 1)); near_ = mine * dorsal * bell(s, size) * bell(lat, 0.0065); knuckle += near_
        for q in range(folds): c = (q - (folds - 1) / 2) * 0.0019 + 0.0007 * np.sin(7 * q + 3 * g); wrinkle += near_ * bell(s - c + 0.0011 * warp + 0.0003 * fine, 0.00034) * (0.75 + 0.35 * np.sin(5.3 * q + g))
for g in range(1, 5): knuckle += 0.55 * dorsal * bell(np.linalg.norm((p - J[digits[g][1]])[:, :2], axis=1), 0.0095)
# veins, drawn on the back of the hand and the forearm (cm in the hand's plane)
VEINS = [[(2.0, 10.6), (1.85, 9.2), (1.5, 7.6), (0.9, 6.0), (0.3, 4.6), (-0.5, 3.2), (-1.2, 1.6), (-1.9, -0.5), (-2.6, -3), (-3.2, -6), (-3.4, -10), (-3.6, -16)], [(-0.1, 10.6), (-0.15, 9.0), (-0.3, 7.6), (-0.2, 6.2), (0.3, 4.6)],
         [(4.0, 9.5), (3.5, 8.2), (3.1, 6.8), (2.7, 5.2), (2.5, 3.6), (2.6, 2.0), (2.3, 0.2), (1.6, -2.5), (0.9, -6), (0.2, -10), (-0.2, -16)], [(3.1, 6.8), (2.4, 7.35), (1.5, 7.6), (0.7, 7.95), (-0.3, 7.6)], [(5.2, 3.9), (4.2, 3.1), (3.2, 2.5), (2.6, 2.0)], [(0.2, -10), (-1.0, -7.5), (-2.6, -4.5)]]
xy = p[:, :2] * 100 + np.stack([noise(p, 14, 2, seed=1.3), noise(p, 14, 2, seed=5.9)], 1) * 0.28; vein = np.zeros(len(p))
for k, line in enumerate(VEINS):
    L = np.array(line, float); dist = np.full(len(p), 9.0)
    for a, b in zip(L, L[1:]): ab = b - a; t = np.clip(((xy - a) @ ab) / (ab @ ab), 0, 1); dist = np.minimum(dist, np.linalg.norm(xy - a - t[:, None] * ab, axis=1))
    vein = np.maximum(vein, bell(dist, (0.19, 0.15, 0.20, 0.13, 0.15, 0.14)[k]) * (0.8, 0.6, 0.8, 0.4, 0.5, 0.45)[k])
vein *= step(0.15, 0.55, side) * (0.72 + 0.5 * noise(p, 22, 1, seed=7.7)) * (1 - np.clip(knuckle, 0, 1))

# ---- blood and melanin ----
fold = np.clip(h1 / 0.10, 0, 1.4); deep = np.clip(h6 / 0.35, 0, 1.2); mott = noise(p, 7, 3, seed=2.2); blot = noise(p, 16, 2, seed=4.4); small = noise(p, 1.5, 2, seed=6.6); f1, f2, who = cells(p, 5.5, seed=8.8); freckle = (who > 0.80) * step(0.17, 0.05, f1) * (who - 0.70) * 3
mounds = palm * (bell(np.linalg.norm(p[:, :2] - [0.036, 0.040], axis=1), 0.022) + bell(np.linalg.norm(p[:, :2] - [-0.010, 0.050], axis=1), 0.022) + 0.8 * bell(p[:, 1] - 0.094, 0.010)) * (p[:, 1] < 0.115)
blood = 0.28 * pulp + 0.26 * knuckle + 0.15 * mounds + (0.10 + 0.06 * palm) * mott + 0.10 * blot + 0.05 * small + 0.15 * fold + 0.04 * deep + 0.18 * wrinkle - 0.10 * arm - 0.10 * vein
rim = np.clip(nd.gaussian_filter(nails.astype(np.float32), 5 * S / 2048)[on] * (1 - nail) * 2.2, 0, 1); blood += 0.30 * rim
melanin = 0.10 * blot + 0.09 * mott + 0.07 * small + 0.55 * freckle * (1 - palm) + 0.30 * np.clip(knuckle, 0, 1) + 0.26 * wrinkle + 0.10 * fold + 0.10 * arm
moon, tipw, ridge = np.zeros(len(p)), np.zeros(len(p)), np.zeros(len(p))
for g, ids in enumerate(digits):
    m = (which == g) & (nail > 0.02); ax = J[ids[-1]] - J[ids[-2]]; ax /= np.linalg.norm(ax); s = (p - J[ids[-1]]) @ ax; s0, s1 = np.percentile(s[(which == g) & (nail > 0.6)], [1, 99]); lat = np.cross(up[m].mean(0), ax); lat /= np.linalg.norm(lat); x = (p - p[m].mean(0)) @ lat
    moon += m * step(0.0026, 0.0013, s - s0 + 26 * x ** 2) * (0.9 if g < 3 else 0.5); tipw += m * step(-0.0013, -0.0005, s - s1 + 14 * x ** 2); ridge += m * noise(np.c_[x, 0 * x + g * 0.01, 0 * x], 0.55, 2, seed=g)
TONES = dict(tone1=((0.62, 0.41, 0.325), (0.65, 0.42, 0.345), (0.63, 0.39, 0.32), 0.7, 1.0), tone2=((0.53, 0.325, 0.235), (0.585, 0.365, 0.28), (0.575, 0.35, 0.28), 0.85, 1.0), tone3=((0.405, 0.228, 0.148), (0.505, 0.30, 0.22), (0.53, 0.315, 0.245), 1.0, 0.85),
             tone4=((0.235, 0.120, 0.072), (0.42, 0.238, 0.168), (0.50, 0.30, 0.225), 1.15, 0.62), tone5=((0.110, 0.055, 0.034), (0.33, 0.182, 0.126), (0.44, 0.262, 0.195), 1.2, 0.45))
MEL, HEM, VEN = np.array([0.42, 0.70, 1.0]), np.array([0.05, 0.72, 0.56]), np.array([0.20, 0.06, -0.02])
def fill(img, r=24):      # carry the colours a little past the edges of the islands
    dist, (a, b) = nd.distance_transform_edt(~on, return_indices=True); o = img[a, b]; o[dist > r * S / 1024 * 2] = img[on].mean(0) if img.ndim == 3 else np.median(img[on]); return o
encode = lambda x: np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.clip(x, 1e-9, 1) ** (1 / 2.4) - 0.055); save = lambda a, name, q=90: Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(os.path.join(out, name), quality=q, subsampling=0)
for name, (top, under, bed, km, kh) in TONES.items():
    pw = palm * (1 - 0.65 * arm); base = np.exp(np.log(top) * (1 - pw[:, None]) + np.log(under) * pw[:, None]); mel = melanin * km * (1 + 0.4 * (fold + wrinkle) * pw * (km > 0.9)); c = base * np.exp(-mel[:, None] * MEL - (blood * kh)[:, None] * HEM - (vein * (1.15 - 0.6 * (km > 1.1)) * kh)[:, None] * VEN)
    nb = np.array(bed) * np.exp(-(0.06 * mott + 0.10 * np.clip(h6 / 0.2, -1, 1))[:, None] * HEM); pale = np.clip(np.array(bed) * [1.10, 1.32, 1.36], 0, 0.8); free = np.array([0.70, 0.62, 0.52]); nb = nb * (1 - 0.45 * moon[:, None]) + pale * 0.45 * moon[:, None]; nb = nb * (1 - 0.8 * tipw[:, None]) + free * 0.8 * tipw[:, None]
    c = c * (1 - nail[:, None]) + nb * nail[:, None]; img = np.zeros((S, S, 3)); img[on] = c; save(encode(fill(img)), f'skin_{name}.jpg', 88)

# ---- relief ----
q = p * [1.0, 1.45, 1.0]; a1, a2, _ = cells(q, 1.05, seed=1.1); b1, b2, _ = cells(q, 0.55, seed=2.7); skinny = 1 - nail
height = -0.020 * (1 - step(0.02, 0.38, a2 - a1)) * (1 - 0.55 * palm) - 0.008 * (1 - step(0.02, 0.4, b2 - b1)) + 0.010 * small + 0.018 * noise(p, 3.2, 2, seed=5.5)
height = (height - 0.15 * wrinkle) * skinny + 0.30 * vein + 0.0035 * ridge * nail      # mm
h = np.zeros((S, S)); h[on] = height; h = fill(h); q = np.zeros((S, S, 3)); q[on] = p; dx = (np.roll(q, -1, 1) - np.roll(q, 1, 1)) / 2; dy = (np.roll(q, 1, 0) - np.roll(q, -1, 0)) / 2      # dy: up in the picture
inside = nd.binary_erosion(on, iterations=2); mx, my = np.linalg.norm(dx, axis=2) * 1000, np.linalg.norm(dy, axis=2) * 1000; mx[~inside] = np.median(mx[inside]); my[~inside] = np.median(my[inside]); gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2 / np.clip(mx, 0.05, 2); gy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) / 2 / np.clip(my, 0.05, 2); print('mm per pixel', np.median(mx[inside]).round(3), np.median(my[inside]).round(3))
ln = low[on][:, 3:6]; ln /= np.linalg.norm(ln, axis=1, keepdims=True); lp = np.zeros((S, S, 3)); lp[on] = low[on][:, :3]; T = ((np.roll(lp, -1, 1) - np.roll(lp, 1, 1)))[on]; B = ((np.roll(lp, 1, 0) - np.roll(lp, -1, 0)))[on]; ok = inside[on]
T -= ln * (T * ln).sum(1, keepdims=True); T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-12; B -= ln * (B * ln).sum(1, keepdims=True); B /= np.linalg.norm(B, axis=1, keepdims=True) + 1e-12
t = np.stack([(n * T).sum(1), (n * B).sum(1), np.clip((n * ln).sum(1), 0.2, 1)], 1); t[~ok] = [0, 0, 1]; t = t / t[:, 2:]; t[:, 0] -= gx[on]; t[:, 1] -= gy[on]; t[:, 2] = 1; t /= np.linalg.norm(t, axis=1, keepdims=True)
img = np.zeros((S, S, 3)); img[..., 2] = 1; img[on] = t; save(fill(img) * 0.5 + 0.5, 'skin_n.jpg', 92)
cav = np.clip(1 - 0.38 * fold - 0.12 * np.clip(deep, 0, 1) - 0.30 * wrinkle, 0.25, 1); rough = 0.47 + 0.05 * palm - 0.05 * pulp * palm + 0.06 * fold + 0.04 * small + 0.04 * mott; rough = rough * (1 - nail) + (0.24 + 0.10 * tipw) * nail; thin = np.clip(1.0 * (which >= 0) * bell(near.min(1) - 0.006, 0.006) * step(0.075, 0.105, p[:, 1]) + 0.35 + 0.4 * (which == 0) * step(0.045, 0.06, p[:, 0]) - 0.25 * arm, 0.1, 1)
img = np.zeros((S, S, 3)); img[on] = np.stack([cav, rough, thin], 1); save(fill(img), 'skin_r.jpg', 90); print({f: os.path.getsize(os.path.join(out, f)) // 1000 for f in sorted(os.listdir(out)) if f.startswith('skin')})
