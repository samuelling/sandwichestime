"""Random hands for teaching the grasp reader what open, pinching and grabbing hands look like from any side.

No photographs: poses are drawn from the range human joints allow (src/interact/handfit.js has the same
skeleton), thrown away if the fingers would pass through each other, and projected into a picture with the errors the
landmark network makes. Labels come from the geometry itself: how far apart the thumb and fingertips are, and how far
the fingers are curled.
"""
import numpy as np
PC = [0, 5, 9, 13, 17]; TIPS = [8, 12, 16, 20]
CMC = np.array([0.0216, 0.0239, -0.0204])
AT = np.array([[0.0227, 0.0830, -0.0001], [0.0035, 0.0828, 0.0059], [-0.0138, 0.0780, 0.0066], [-0.0285, 0.0707, 0.0034]])
AX = np.array([[0.96, 0.01, -0.28], [0.98, 0.16, -0.10], [0.97, 0.24, 0.02], [0.91, 0.40, 0.14]])
LEN = np.array([[0.0397, 0.0228, 0.0176], [0.0440, 0.0251, 0.0186], [0.0391, 0.0230, 0.0166], [0.0312, 0.0180, 0.0132]])
TL = np.array([0.0350, 0.0299, 0.0242]); TR = np.array([[0.31, 0.82, -0.46], [0.02, 0.88, -0.46], [-0.05, 0.80, -0.58]])
RT_OFF = np.array([-1.1, 2.7, -1.2, -3.9, 2.1, 2.5, 0.5, 1.9, -0.9, 0.8, 2.5, -1.4, 1.4, 5.2, -1.2, 2.4, 7.1, -0.1, 2.7, -0.3, 1.8, 1.8, 1.1, 0.9, 1.4, 4.3, 1.1, -2.0, 9.7, -2.2, -0.1, 1.0, 1.1, -0.8, 2.6, -0.4, -1.0, 5.3, 0.1, -3.9, 8.0, -4.6, -1.9, 2.7, -0.8, -2.4, 2.1, -2.0, -3.4, 6.0, -1.7, -6.2, 4.9, -6.7, -3.8, 3.6, -3.1, -4.8, 2.1, -3.9, -5.2, 4.4, -3.9]).reshape(21, 3) / 1000
unit = lambda v: v / np.linalg.norm(v, axis=-1, keepdims=True)
def rotv(k, a, v):      # turn v about unit axes k by angles a
    c, s = np.cos(a)[..., None], np.sin(a)[..., None]; return v * c + np.cross(k, v) * s + k * (k * v).sum(-1, keepdims=True) * (1 - c)
def mats(w): t = np.linalg.norm(w, axis=-1); k = w / np.maximum(t, 1e-9)[..., None]; I = np.broadcast_to(np.eye(3), (*t.shape, 3, 3)); return np.stack([rotv(k, t, I[..., i]) for i in range(3)], -1)

def pose(n, rng):
    """n random joint settings -> joints (n, 21, 3) in the palm frame (thumb side, fingers, back of the hand), metres"""
    u = lambda *s: rng.random((n, *s)); g = lambda *s: rng.standard_normal((n, *s)); J = np.zeros((n, 21, 3))
    # shape: people differ
    kl = 1 + .05 * g(1, 1) + .025 * g(4, 3); at = AT * (1 + .035 * g(4, 3)) + .0015 * g(4, 3); ax = unit(AX + .06 * g(4, 3)); cmc = CMC + .003 * g(3); tl = TL * (1 + .06 * g(1) + .03 * g(3))
    # fingers: one common closing, plus each finger's own, plus the odd finger left out or pulled in
    f = np.clip(u(1) + .16 * g(4) + np.cumsum(.07 * g(4), 1), -.15, 1.12); h = np.clip(u(1) + .13 * g(4) + np.cumsum(.06 * g(4), 1), -.1, 1.12); h = np.where(u(1) < .2, h, f)      # knuckles and middle joints close together, or (one time in five) each on their own, as in a flat pinch
    own = u(4) < np.where(u(1) < .35, .4, .06); f = np.where(own, u(4) * 1.05, f); h = np.where(own, u(4) * 1.05, h)
    mcp = f * 1.35 + .22 * g(4) - .1; pip = np.clip(h * 1.65 + .28 * g(4), -.1, 1.95); dip = np.clip(pip * (.55 + .15 * g(4)) + .12 * g(4), -.25, 1.4); mcp = np.clip(mcp, -.45, 1.6)
    ab = np.clip((.13 * g(1) * np.array([1, .2, -.6, -1.2]) + .07 * g(4)) * np.clip(1.1 - .6 * mcp, .15, 1), -.42, .42)
    d = unit(np.array([0., 1, 0]) - ax * ax[..., 1:2]); nn = np.cross(ax, d); axr = np.cos(ab)[..., None] * ax + np.sin(ab)[..., None] * d; dr = np.cos(ab)[..., None] * d - np.sin(ab)[..., None] * ax
    p = at.copy(); J[:, [5, 9, 13, 17]] = p; th = np.zeros((n, 4)); B = {}
    for k, a in enumerate((mcp, pip, dip)):
        th = th + a; y = np.cos(th)[..., None] * dr - np.sin(th)[..., None] * nn; p = p + (LEN[:, k] * kl[..., k])[..., None] * y; J[:, np.array([5, 9, 13, 17]) + k + 1] = p; B[k] = y
    # thumb: the base swings in front of the palm and across it (turning as it goes), then two hinges
    t0 = unit(np.broadcast_to(TR[0], (n, 3)) + 0); cr = u() * 1.15 - .25 + .1 * g(); opp = u() * 1.15 - .35 + .1 * g(); acr = unit(np.cross(t0, np.array([-1., 0, 0]))); aop = unit(np.cross(t0, np.array([0., 0, -1])))
    hinge = np.broadcast_to(unit(np.array([.10, .46, .88])), (n, 3)); prn = .75 * np.clip(opp, -.2, 1) + .35 * np.clip(cr, -.2, 1) + .15 * g(); hinge = rotv(t0, prn, hinge)
    turn = lambda v: rotv(acr, cr, rotv(aop, opp, v)); t = turn(t0); hinge = unit(turn(hinge)); hinge = unit(hinge - t * (hinge * t).sum(-1, keepdims=True)); m = np.clip(.15 + .4 * g(), -.35, 1.1); ip = np.clip(.25 + .5 * g(), -.6, 1.4)
    p = cmc.copy(); J[:, 1] = p; b = t
    for k, a in enumerate((None, m, ip)):
        if k: b = rotv(hinge, a, b)
        p = p + tl[:, k:k + 1] * b; J[:, 2 + k] = p; B['t%d' % k] = b
    return J, B

def seg(a0, a1, b0, b1, m=5):      # closest approach of two bones, sampled
    s = np.linspace(0, 1, m); A = a0[:, None] + (a1 - a0)[:, None] * s[None, :, None]; C = b0[:, None] + (b1 - b0)[:, None] * s[None, :, None]; return np.sqrt(((A[:, :, None] - C[:, None]) ** 2).sum(-1)).min((1, 2))
def possible(J):
    """no bones through each other, no fingertips inside the palm"""
    ok = np.ones(len(J), bool)
    for a in ((2, 3), (3, 4)):
        for f in (5, 9, 13, 17):
            for k in range(3): ok &= seg(J[:, a[0]], J[:, a[1]], J[:, f + k], J[:, f + k + 1]) > (.0095 if a[1] == 4 and k == 2 else .0125)
    for f in (5, 9, 13):
        for k in (1, 2): ok &= seg(J[:, f + k], J[:, f + k + 1], J[:, f + 4 + k], J[:, f + 5 + k]) > .009
    palm = J[:, PC].mean(1); q = J[:, [4, 7, 8, 11, 12, 15, 16, 19, 20]]; over = (np.abs(q[..., 0]) < .033) & (q[..., 1] > .01) & (q[..., 1] < .085); ok &= ~(over & (q[..., 2] > -.013)).any(1); return ok
def measures(J):
    """thumb tip to the nearer of index and middle fingertip (m), and how far the fingertips are from the palm, in palm lengths"""
    gi = np.linalg.norm(J[:, 4] - J[:, 8], axis=1); gm = np.linalg.norm(J[:, 4] - J[:, 12], axis=1); pl = np.linalg.norm(J[:, 9] - J[:, 0], axis=1); pc = (J[:, 0] + J[:, 5] + J[:, 17]) / 3; cu = np.linalg.norm(J[:, TIPS] - pc[:, None], axis=-1).mean(1) / pl; return gi, gm, cu

def draw(n, rng, batch=200000):
    """n hands, spread evenly over how close the fingertips are and how curled the hand is"""
    keep = []; need = {}; tot = 0; bins = {}
    while tot < n:
        J, _ = pose(batch, rng); J = J[possible(J)]; gi, gm, cu = measures(J); g = np.minimum(gi, gm + .004); b = np.clip((g / .012).astype(int), 0, 9) * 20 + np.clip(((cu - .35) / .1).astype(int), 0, 12); r = rng.permutation(len(J)); cap = n // 55
        for i in r:
            c = bins.get(b[i], 0)
            if c < cap: bins[b[i]] = c + 1; keep.append(J[i])
        if len(keep) == tot: break
        tot = len(keep)
    J = np.array(keep); rng.shuffle(J); return J[:n]
if __name__ == '__main__':
    import time; rng = np.random.default_rng(0); t = time.time(); J, _ = pose(200000, rng); ok = possible(J); J = J[ok]; gi, gm, cu = measures(J); print('possible', round(ok.mean(), 3), round(time.time() - t, 1), 's'); print('gap<18mm', np.mean(gi < .018).round(4), 'curl pct', np.percentile(cu, [1, 5, 25, 50, 75, 95, 99]).round(2)); print('pinch & not fist', np.mean((gi < .02) & (cu > .62)).round(4), 'fist', np.mean(cu < .62).round(3))
