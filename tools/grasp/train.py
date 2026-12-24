"""Teaches a small network to read a grasp from the landmark network's 21 points and the direction the hand is seen from.

Everything it learns from is drawn by hands.py (whose landmark offsets, RT_OFF, were measured on recordings: see
src/interact/handtrack.js). Writes src/interact/graspnet.js.
usage: python3 train.py [out.npz] [n]
"""
import sys, time, numpy as np, torch, torch.nn as nn
from hands import *
LINK = [(0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8), (0, 9), (9, 10), (10, 11), (11, 12), (0, 13), (13, 14), (14, 15), (15, 16), (0, 17), (17, 18), (18, 19), (19, 20)]
V0 = unit(np.array([0, .75, .65])); UP0 = unit(np.array([0, .65, -.75]))      # the canonical look: from the fingers' side, above the back; and its picture's "down" axis

def frame(J):      # the hand's axes (columns: thumb side, fingers, out of the back) from its joints
    y = unit(J[:, 9] - J[:, 0]); a = J[:, 5] - J[:, 17]; x = unit(a - y * (a * y).sum(1, keepdims=True)); return np.stack([x, y, np.cross(x, y)], -1)
def canon_angle(R, v):
    """picture rotation that puts a hand seen along v the same way up every time (smooth everywhere but straight from the palm side)"""
    c = np.clip(v @ V0, -1, 1); ax = np.cross(np.broadcast_to(V0, v.shape), v); s = np.linalg.norm(ax, axis=1); k = ax / np.maximum(s, 1e-9)[:, None]; u = UP0 * c[:, None] + np.cross(k, UP0) * s[:, None] + k * (k @ UP0)[:, None] * (1 - c)[:, None]; up = np.einsum('nij,nj->ni', R, u); return np.arctan2(up[:, 0], up[:, 1])
def features(xy, T, R):
    """xy: (n, 21, 2) normalized picture points of a left hand; T: palm centre (m, camera axes); R: the hand's axes in the camera"""
    # as if the camera looked straight at the palm
    w = unit(T); z = np.array([0., 0, 1]); ax = np.cross(np.broadcast_to(z, w.shape), w); s = np.linalg.norm(ax, axis=1); c = w[:, 2]; k = ax / np.maximum(s, 1e-9)[:, None]; r = np.concatenate([xy, np.ones((*xy.shape[:2], 1))], -1); K = k[:, None]; s_, c_ = -s[:, None, None], c[:, None, None]; r = r * c_ + np.cross(np.broadcast_to(K, r.shape), r) * s_ + K * (K * r).sum(-1, keepdims=True) * (1 - c_)
    Z = np.linalg.norm(T, axis=1); P = r[..., :2] / r[..., 2:] * (Z / .09)[:, None, None]; Rs = np.stack([R[..., i] * c[:, None] + np.cross(k, R[..., i]) * -s[:, None] + k * (k * R[..., i]).sum(1, keepdims=True) * (1 - c)[:, None] for i in range(3)], -1)
    P = P - P[:, PC].mean(1, keepdims=True); v = -Rs[:, 2, :]; th = canon_angle(Rs, v); cs, sn = np.cos(th), np.sin(th); D = np.stack([P[..., 0] * cs[:, None] - P[..., 1] * sn[:, None], P[..., 0] * sn[:, None] + P[..., 1] * cs[:, None]], -1); return np.concatenate([D.reshape(len(D), -1), v, (.1 / Z)[:, None]], 1).astype(np.float32)

def view(n, rng):
    """camera directions in the hand's axes: half around where a webcam or an overhead camera sees a working hand, half anywhere"""
    a = unit(rng.standard_normal((n, 3))); use = np.array([[0, .75, .65], [0, .9, .35], [0, .1, 1.], [.5, .5, .7], [-.5, .5, .7], [.8, .2, .5], [-.8, .2, .5], [0, .5, .85]]); b = unit(use[rng.integers(len(use), size=n)] + .30 * rng.standard_normal((n, 3))); return np.where(rng.random((n, 1)) < .6, b, a)
def picture(J, rng, noise=1.0):
    """a camera's look at each hand, with the landmark network's errors -> features"""
    n = len(J); H = frame(J); J = J - J[:, PC].mean(1, keepdims=True); v = view(n, rng); z = -v; a = unit(np.cross(z, unit(rng.standard_normal((n, 3))))); C = np.stack([a, np.cross(z, a), z], 1)      # rows: the camera's axes in the hand's
    # where the ray runs: anywhere in a wide picture
    Z = np.exp(rng.uniform(np.log(.25), np.log(1.1), n)); off = rng.uniform(-.6, .6, (n, 2)) * np.array([1, .6]); T = np.c_[off, np.ones(n)] * Z[:, None]; w = unit(T); zc = np.array([0., 0, 1]); ax = np.cross(np.broadcast_to(zc, w.shape), w); s = np.linalg.norm(ax, axis=1); k = ax / np.maximum(s, 1e-9)[:, None]; c = w[:, 2]
    turn = lambda q: q * c[:, None] + np.cross(k, q) * s[:, None] + k * (k * q).sum(1, keepdims=True) * (1 - c)[:, None]
    B = np.stack([turn(C[:, :, i]) for i in range(3)], -1)      # hand axes -> camera
    # network's own idea of where a landmark is
    y = np.zeros_like(J); 
    for a_, b_ in LINK: y[:, b_] = unit(J[:, b_] - J[:, a_])
    y[:, 0] = [0, 1, 0]; y[:, [5, 9, 13, 17]] = [0, 1, 0]; y[:, 1] = unit(J[:, 2] - J[:, 1]); zz = unit(np.array([0, 0, 1.]) - y * y[..., 2:] + 1e-6); xx = np.cross(y, zz); Q = J + (xx * RT_OFF[:, :1] + y * RT_OFF[:, 1:2] + zz * RT_OFF[:, 2:]) * rng.uniform(.3, 1.3, (n, 1, 1))
    X = np.einsum('nij,nkj->nki', B, Q) + T[:, None]
    # what is hidden behind other bones is guessed at
    hid = np.zeros((n, 21)); d = unit(X)
    for a_, b_ in LINK + [(5, 9), (9, 13), (13, 17), (0, 9)]:
        for t in (.25, .75):
            p = X[:, a_] * (1 - t) + X[:, b_] * t; al = np.einsum('nki,ni->nk', d, p); m = np.linalg.norm(d * al[..., None] - p[:, None], axis=-1) < .009; near = al < np.linalg.norm(X, axis=-1) - .012; near[:, [a_, b_]] = False; hid = np.maximum(hid, m & near)
    sd = .0036 * noise * np.exp(.35 * rng.standard_normal((n, 1, 1))) * (1 + 1.1 * hid[..., None]); E = sd * rng.standard_normal((n, 21, 2)); grp = np.array([0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5]); arm = np.array([0, .2, .5, .8, 1, .2, .6, .85, 1, .2, .6, .85, 1, .2, .6, .85, 1, .2, .6, .85, 1])[None, :, None]; E = E + (.0030 * noise * rng.standard_normal((n, 6, 2)))[:, grp] * arm * (1 + hid[..., None])
    bad = rng.random((n, 1, 1)) < .06; E = E * np.where(bad, 2.6, 1)
    mix = np.where(rng.random(n) < .025)[0]; f0 = 5 + 4 * rng.integers(4, size=len(mix)); f1 = np.where(f0 == 17, 13, np.where(f0 == 5, 9, f0 + rng.choice([-4, 4], len(mix))))      # now and then a finger is taken for its neighbour
    for j in (1, 2, 3): X[mix, f0 + j] = X[mix, f1 + j]
    xy = X[..., :2] / X[..., 2:] + E / Z[:, None, None]
    # the fit's distance and axes are not perfect either
    Ze = np.exp(rng.normal(0, .05, n)); R = B @ mats(rng.normal(0, .13, (n, 3))); return features(xy, T * Ze[:, None], R)

class Net(nn.Module):
    def __init__(s, d=46, h=(64, 48), o=5): super().__init__(); s.register_buffer('mu', torch.zeros(d)); s.register_buffer('sd', torch.ones(d)); L = []; a = d; [L.extend([nn.Linear(a if i == 0 else h[i - 1], k), nn.SiLU()]) for i, k in enumerate(h)]; s.f = nn.Sequential(*L, nn.Linear(h[-1], o))
    def forward(s, x): return s.f((x - s.mu) / s.sd)
sg = lambda x: 1 / (1 + np.exp(-x))
def targets(J): gi, gm, cu = measures(J); g = np.minimum(gi, gm + .004); return np.stack([sg((.030 - g) / .004) * sg((cu - .56) / .03), sg((.78 - cu) / .03), np.minimum(gi, .09) / .03, np.minimum(gm, .09) / .03, (cu - 1) / .2], 1).astype(np.float32)
def loss(p, y): return nn.functional.binary_cross_entropy_with_logits(p[:, :2], y[:, :2]) * 2 + .5 * nn.functional.smooth_l1_loss(p[:, 2:], y[:, 2:], beta=.5)
if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/grasp.pt'; n = int(float(sys.argv[2])) if len(sys.argv) > 2 else 60000; rng = np.random.default_rng(1); t0 = time.time(); J = draw(n, rng); print(len(J), 'hands', round(time.time() - t0), 's', flush=True); torch.manual_seed(0); Y = targets(J); net = Net(); ep = 14; mb = 512
    X = picture(J[:20000], rng); net.mu.copy_(torch.tensor(X.mean(0))); net.sd.copy_(torch.tensor(X.std(0) + .02)); opt = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=1e-3); steps = ep * (len(J) // mb); sch = torch.optim.lr_scheduler.OneCycleLR(opt, 5e-3, total_steps=steps + 1)
    for e in range(ep):
        X = torch.tensor(np.concatenate([picture(J[i:i + 20000], rng) for i in range(0, len(J), 20000)])); y = torch.tensor(Y); p = torch.randperm(len(X)); tot = 0      # fresh cameras and errors every round
        for i in range(0, len(X) - mb + 1, mb): b = p[i:i + mb]; l = loss(net(X[b]), y[b]); opt.zero_grad(); l.backward(); opt.step(); sch.step(); tot += l.item()
        print(e, round(tot / (len(X) // mb), 4), round(time.time() - t0), 's', flush=True)
    torch.save(net.state_dict(), out)
    # -> JavaScript: 16-bit weights, one scale per array, base64
    import base64, os; s = net.state_dict(); parts = {}
    for k in ('mu', 'sd', 'f.0.weight', 'f.0.bias', 'f.2.weight', 'f.2.bias', 'f.4.weight', 'f.4.bias'):
        a = s[k].numpy().ravel(); m = float(np.abs(a).max()); parts[k.replace('f.', 'l').replace('.weight', 'w').replace('.bias', 'b')] = [round(m / 32767, 12), base64.b64encode(np.round(a / m * 32767).astype('<i2').tobytes()).decode()]
    js = '// Written by tools/grasp/train.py; do not edit. The grasp reader\'s weights: 46 inputs, 64 and 48 hidden units, 5 outputs.\n// Taught only on hands drawn by tools/grasp/hands.py; it has seen no photographs.\nexport const NET = {\n' + ''.join(f"  {k}: [{v[0]!r}, '{v[1]}'],\n" for k, v in parts.items()) + '};\n'
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../src/interact/graspnet.js'); open(p, 'w').write(js); print(len(js), 'bytes ->', os.path.normpath(p))
