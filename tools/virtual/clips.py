"""Films a virtual participant working over an imaginary counter: reach, close (pinch or whole-hand grab), lift, carry,
lower, open, sometimes twist a lid or turn the hand over. Writes frames and, per frame and hand, the true 21 joints
in camera coordinates, how closed the hand is and what it is doing.
usage: python3 clips.py OUT kind first last     kind: front | overhead | side
       kind calfront | caloverhead | calside: the calibration poses first (hover, wipe, reach, raise, sweep, pinch, grab), then work
"""
import sys, os, json, time; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from person import *

OPEN = dict(index=(0, .15, .32, .16), middle=(0, .18, .34, .18), ring=(0, .22, .36, .18), little=(0, .26, .34, .18), thumb=(0, 0, 0, 0))
PINCHES = [dict(index=(0, .78, .88, .42), middle=(0, .6, .6, .3), ring=(0, .55, .55, .3), little=(0, .5, .5, .3), thumb=(.45, .45, .25, .35)),
           dict(index=(0, .85, .80, .40), middle=(0, .85, .9, .45), ring=(0, .95, 1.0, .5), little=(0, .95, 1.0, .5), thumb=(.45, .45, .28, .35)),      # other fingers curled in
           dict(index=(0, .70, .92, .45), middle=(0, .25, .4, .2), ring=(0, .2, .35, .2), little=(0, .2, .3, .2), thumb=(.45, .45, .25, .35))]           # other fingers out ("ok" sign)
FISTS = [dict(index=(0, 1.15, 1.45, .75), middle=(0, 1.25, 1.5, .8), ring=(0, 1.3, 1.5, .8), little=(0, 1.25, 1.4, .8), thumb=(.45, .35, .4, .5)),
         dict(index=(0, .75, 1.05, .55), middle=(0, .8, 1.1, .6), ring=(0, .85, 1.1, .6), little=(0, .85, 1.05, .6), thumb=(.3, .5, .3, .35))]            # around a jar
mix = lambda a, b, k: {f: tuple(np.array(a[f]) * (1 - k) + np.array(b[f]) * k) for f in a}
mj = lambda s: s ** 3 * (10 - 15 * s + 6 * s * s)

def fit_pinch(P, sd, pose, rng):
    """bend index and thumb until the fingertip pads meet (the tips are inside the pads, so about 11 mm apart)"""
    best = pose; P.fing[sd] = pose
    def gap(q):
        P.fing[sd] = q; P.R.update(P.finger_rot(sd)); P.G, P.O = P.fk(); L = P.landmarks(sd); return np.linalg.norm(L[4] - L[8])
    v = np.array([pose['index'][1], pose['index'][2], *pose['thumb'][:3]]); mk = lambda v: {**pose, 'index': (0, v[0], v[1], pose['index'][3]), 'thumb': (v[2], v[3], v[4], pose['thumb'][3])}; f = lambda v: abs(gap(mk(v)) - .012) + .004 * np.sum((v - v0) ** 2); v0 = v.copy(); c = f(v); st = .12
    while st > .008:
        better = False
        for i in range(5):
            for s in (st, -st):
                w = v.copy(); w[i] += s; e = f(w)
                if e < c - 1e-6: v, c, better = w, e, True
        if not better: st /= 2
    return mk(v), gap(mk(v))

class HandScript:
    """one hand's plan: a list of segments; at(t) -> wrist place, yaw, pitch, roll, finger pose, closure, state"""
    def __init__(s, rng, side, area, T, pinches, fists, start):
        s.rng, s.side = rng, side; t = 0; s.seg = []; p = np.array(start, float); att = np.array([rng.uniform(.0, .3), rng.uniform(-.35, .15), rng.normal(0, .12)]); closed = None; idle = rng.uniform(.4, 1.2)
        s.seg.append((0, idle, p, p, att, att, 0, 0, OPEN, 'open')); t = idle
        def go(q, a1, d, k0, k1, pose, st):
            nonlocal t, p, att
            s.seg.append((t, d, p.copy(), np.array(q, float), att.copy(), np.array(a1, float), k0, k1, pose, st)); t += d; p = np.array(q, float); att = np.array(a1, float)
        while t < T:
            q = area(rng, side); a1 = np.array([rng.uniform(-.05, .4), rng.uniform(-.4, .15), rng.normal(0, .14)]); d = np.clip(.28 + 1.0 * np.linalg.norm(q - p) + rng.normal(0, .06), .35, 1.3)
            grab = rng.random() < .45; pose = fists[rng.integers(len(fists))] if grab else pinches[rng.integers(len(pinches))]; nm = 'grab' if grab else 'pinch'
            go(q, a1, d, 0, 0, OPEN, 'open'); go(p, att, rng.uniform(.15, .45), 0, 0, OPEN, 'open'); go(p + rng.normal(0, .004, 3), att, rng.uniform(.13, .28), 0, 1, pose, nm)
            go(p + [0, rng.uniform(.04, .16), 0], att, rng.uniform(.3, .6), 1, 1, pose, nm)
            r = rng.random()
            if r < .22:         # unscrew: turn about the vertical, twice
                for a in (.55, -.35, .55): go(p, att + [a if side == 'R' else a, 0, 0], .32, 1, 1, pose, nm)
            elif r < .34: go(p, att + [0, 0, 2.6 if side == 'R' else 2.6], .5, 1, 1, pose, nm); go(p, att, .25, 1, 1, pose, nm); go(p, att - [0, 0, 2.6], .5, 1, 1, pose, nm)      # turn it over and back
            else: q = area(rng, side); q[1] = p[1]; go(q, att + rng.normal(0, .1, 3), np.clip(.3 + 1.0 * np.linalg.norm(q - p), .4, 1.3), 1, 1, pose, nm)
            go([p[0], area(rng, side)[1], p[2]], att, rng.uniform(.3, .55), 1, 1, pose, nm); go(p, att, rng.uniform(.13, .28), 1, 0, pose, nm); go(p + [0, .02, 0], att, rng.uniform(.1, .7), 0, 0, OPEN, 'open')
        n = int(T * 240) + 480; k = np.exp(-1 / 240 / .5); e = rng.standard_normal((n, 26)); w = np.zeros((n, 26)); 
        for i in range(1, n): w[i] = k * w[i - 1] + np.sqrt(1 - k * k) * e[i]
        s.drift = w; s.ph = rng.uniform(0, 6.28, 6)
    def at(s, t):
        for g in s.seg:
            if t < g[0] + g[1] or g is s.seg[-1]: break
        u = mj(np.clip((t - g[0]) / g[1], 0, 1)); p = g[2] + (g[3] - g[2]) * u; a = g[4] + (g[5] - g[4]) * u; k = g[6] + (g[7] - g[6]) * u; i = min(len(s.drift) - 1, int(t * 240)); d = s.drift[i]
        p = p + d[:3] * .003 + .0005 * np.sin(2 * np.pi * 9 * t + s.ph[:3]); a = a + d[3:6] * .035; f = mix(OPEN, g[8], k); f = {nm: tuple(np.array(v) + .04 * (1 - .8 * k) * d[6 + 4 * j:10 + 4 * j]) for j, (nm, v) in enumerate(f.items())}
        return p, a, f, k, g[9] if k > .02 else 'open'

T_CAL = 21.4      # s: when the calibration poses end. (start, end) of each, as a participant would hold them:
CAL = dict(rest=(.2, 2.2), wipe=(2.2, 9.2), far=(10.5, 11.3), up=(12.6, 13.4), sweep=(14.0, 17.0), pinch=(17.9, 18.9), grab=(19.7, 20.7))
class CalScript:
    """the calibration poses, done the way people do them (not quite level, not quite still, circles that rise and sag a little), then work"""
    def __init__(s, rng, shared, side, rest, work, pinch, fist):
        s.side, s.rest, s.work, s.pinch, s.fist, s.q = side, np.array(rest, float), work, pinch, fist, shared; s.att = np.array([rng.uniform(.05, .35), rng.uniform(-.35, .05), rng.normal(0, .12)]); s.ph = rng.uniform(-.25, .25); s.drift = work.drift; s.wob = rng.uniform(.004, .012); s.k = rng.uniform(.9, 1.1); s.shift = np.zeros(3)
    def at(s, t):
        if t >= T_CAL:      # to work, around where the hands were calibrated
            p, a, f, k, st = s.work.at(max(0, t - T_CAL - .6)); u = mj(np.clip((t - T_CAL) / .6, 0, 1)); return s.rest * (1 - u) + (p + s.shift) * u, s.att * (1 - u) + a * u, f, k, st
        q, sg = s.q, 1 if s.side == 'L' else -1; up = lambda a, b: mj(np.clip((t - a) / (b - a), 0, 1)); d = np.zeros(3); f, k, st = OPEN, 0, 'open'      # d: sideways (outward), up, forward
        if 2.2 <= t < 9.8:
            w = up(2.2, 3.0) * (1 - up(9.2, 9.8)); th = 2 * np.pi * (t - 2.2) / q['period'] + s.ph; d += w * np.array([q['wx'] * (.35 + np.sin(th)), 0, q['wz'] * (.45 - np.cos(th))]) * s.k; d[1] += w * (q['sag'] * d[2] + s.wob * np.sin(1.7 * th + s.ph))
        d[2] += q['far'] * up(9.9, 10.5) * (1 - up(11.3, 11.9)); d[1] += q['up'] * up(12.0, 12.6) * (1 - up(13.4, 14.0))
        if 14.0 <= t < 17.4: d[0] += up(14.0, 14.4) * (1 - up(17.0, 17.4)) * q['wx'] * (.35 + 1.05 * np.sin(2 * np.pi * (t - 14.0) / 2.6))
        for a, pose, nm in ((17.5, s.pinch, 'pinch'), (19.3, s.fist, 'grab')):
            c = up(a, a + .35) * (1 - up(a + 1.45, a + 1.7))
            if c > 0: f, k, st = mix(OPEN, pose, c), c, nm if c > .02 else 'open'
        i = min(len(s.drift) - 1, int(t * 240)); e = s.drift[i]; p = s.rest + np.array([sg * d[0], d[1], d[2]]) + e[:3] * .004 + .0005 * np.sin(2 * np.pi * 9 * t + np.array([0, 2, 4])); a = s.att + e[3:6] * .035
        return p, a, {nm: tuple(np.array(v) + .04 * (1 - .8 * k) * e[6 + 4 * j:10 + 4 * j]) for j, (nm, v) in enumerate(f.items())}, k, st if k > .02 else 'open'

def hand_axes(side, yaw, pitch, roll):
    """palm down, fingers away from the participant (toward the screen, +z); yaw turns the fingers inward, roll turns the palm"""
    s = -1 if side == 'L' else 1; y = np.array([np.sin(yaw) * np.cos(pitch) * s, np.sin(pitch), np.cos(yaw) * np.cos(pitch)]); A = basis(y, [0, 1, 0]); z = rot(A[:, 1], roll * s) @ A[:, 2]; x = np.cross(A[:, 1], z) * (1 if side == 'L' else -1); return np.stack([x, A[:, 1], z], 1)

def film(out, kind, seed, T=9.0, fps=30, w=640, h=360):
    gap = .035 if seed % 4 == 3 else .075      # every fourth clip the hands work close together
    cal = kind.startswith('cal'); kind = kind[3:] if cal else kind; T = T + T_CAL if cal else T
    rng = np.random.default_rng(1000 * dict(front=1, overhead=2, side=3)[kind] + seed + (500 if cal else 0)); envs = sorted(glob.glob(MH + '/env/*.jpg')); os.makedirs(out, exist_ok=True)
    P = Person(gender=rng.choice(['male', 'female']), race=rng.choice(['caucasian', 'african', 'asian']), age=rng.choice(['young', 'young', 'old']), sleeve=rng.choice([.3, .45, .93]), cloth=tuple(rng.uniform(.03, .45, 3)), tex=SKINS[rng.integers(len(SKINS))], hand=rng.uniform(-.6, .6), fingers=rng.uniform(-.4, .4), tone=float(rng.choice([1, 1, .75, .5, .35])))
    env = cv2.cvtColor(cv2.imread(envs[rng.integers(len(envs))]), cv2.COLOR_BGR2RGB); sh = (P.head['upperarm01.L'] + P.head['upperarm01.R']) / 2; back = rng.uniform(.70, .84); lift = rng.uniform(.10, .15) if kind == 'front' else rng.uniform(.03, .06)
    if kind == 'front':        # a webcam on top of a laptop or monitor, tipped so the face or shoulders and the hands are both in view
        cam = Camera((rng.uniform(-.04, .04), rng.uniform(.27, .42), 0), (0, rng.uniform(.18, .26), -.6), fov=rng.uniform(62, 76), w=w, h=h, roll=rng.normal(0, .015)); mid = (.5, .11)
    elif kind == 'overhead': cam = Camera((rng.uniform(-.05, .05), rng.uniform(.62, .80), -rng.uniform(.36, .46)), (0, 0, -rng.uniform(.38, .46)), fov=rng.uniform(62, 76), w=w, h=h, roll=np.pi + rng.normal(0, .03)); mid = (.44, .10)
    else: cam = Camera((.55 * rng.choice([-1, 1]), rng.uniform(.35, .55), -.05), (0, .12, -.48), fov=rng.uniform(62, 76), w=w, h=h); mid = (.48, .11)
    if cal and kind == 'overhead':      # sitting close enough to reach without leaning in under the camera
        cam = Camera((rng.uniform(-.05, .05), rng.uniform(.62, .80), -rng.uniform(.46, .54)), (0, 0, -rng.uniform(.48, .54)), fov=rng.uniform(62, 76), w=w, h=h, roll=np.pi + rng.normal(0, .03)); mid = (.52, .10)
    def area(r, side):
        for _ in range(600):
            q = np.array([(1 if side == 'L' else -1) * r.uniform(gap, .27), lift + r.uniform(0, .05), -(mid[0] + r.uniform(-mid[1], mid[1]))]); c = np.array([cam.px(q), cam.px(q + [0, -.03, .18]), cam.px(q + [0, .14, .05])])      # wrist, fingertips, and the same hand lifted
            if c[:, 0].min() > .08 * w and c[:, 0].max() < .92 * w and c[:, 1].min() > .06 * h and c[:, 1].max() < .97 * h: return q
        return q
    P.t0 = np.array([0, rng.uniform(.33, .39) if cal and kind == 'overhead' else rng.uniform(.40, .47), -back]) - sh; pinches = {}; P.pose()
    for sd in 'LR':
        P.solve_arm(sd, np.array([(.15 if sd == 'L' else -.15), .15, -.45]), hand_axes(sd, .1, -.1, 0)); pinches[sd] = []
        for q in PINCHES: v, g = fit_pinch(P, sd, q, rng); pinches[sd].append(v)
    S = {sd: HandScript(rng, sd, area, T, pinches[sd], FISTS, area(rng, sd)) for sd in 'LR'}
    if cal:      # a participant whose hands stay in the picture throughout, as the page asks for (tilting the screen or moving the hands until they do)
        for tries in range(4000):
            q = dict(period=rng.uniform(2.3, 3.0), wx=rng.uniform(.08, .12), wz=rng.uniform(.05, .09), sag=rng.normal(0, .07), far=rng.uniform(.08, .14), up=rng.uniform(.10, .17)); hx = rng.uniform(.10, .14); hz = mid[0] + rng.uniform(-.05, .10); hy = rng.uniform(.10, .32) if kind == 'front' else lift + rng.uniform(-.02, .06)
            c = []
            for x in (hx - .65 * q['wx'], hx + 1.4 * q['wx']):
                for z, y in ((-hz - .55 * q['wz'], hy), (-hz + 1.45 * q['wz'], hy + .1 * q['sag']), (-hz, hy + q['up']), (-hz + q['far'], hy)): c += [cam.px([sx * x, y, z] + np.array(o)) for sx in (1, -1) for o in ((0, 0, 0), (0, -.02, .11), (0, .03, .08))]
            c = np.array(c)
            if c[:, 0].min() > .03 * w and c[:, 0].max() < .97 * w and c[:, 1].min() > .03 * h and c[:, 1].max() < .97 * h: break
            if tries % 40 == 39:      # tip the camera a little further toward the hands and try again
                tip = .01 * (1 + tries // 400) * np.sign(c[:, 1].mean() - .5 * h); f = rot(cam.R[0], -tip) @ cam.R[2]; cam.R = np.stack([cam.R[0], np.cross(f, cam.R[0]), f]); bg = cv2.GaussianBlur(Light(env, turn=0).background(cam), (0, 0), 2.0)
        S = {sd: CalScript(rng, q, sd, np.array([(hx if sd == 'L' else -hx) + rng.normal(0, .008), hy + rng.normal(0, .006), -hz + rng.normal(0, .008)]), S[sd], pinches[sd][rng.integers(3)], FISTS[rng.integers(2)]) for sd in 'LR'}
        for c in S.values(): c.shift = np.array([0, hy - lift - .03, mid[0] - hz])
        print('in view after', tries + 1, 'tries', flush=True)
    lt = Light(env, turn=rng.uniform(0, 6.28), key=(rng.uniform(-.9, .9), 1.0, rng.uniform(-.2, 1)), key_col=np.array([.75, .7, .62]) * rng.uniform(.3, 1.2), amb=1.3); bg = cv2.GaussianBlur(lt.background(cam), (0, 0), 2.0)
    expo = rng.uniform(.008, .022); nz = rng.uniform(.004, .012); df = rng.uniform(.3, .8); keep = None; ex = None; rec = []; sway = rng.uniform(0, 6.28, 3); base = P.t0.copy()
    def set_pose(t):
        P.t0 = base + np.array([.008 * np.sin(.9 * t + sway[0]), .003 * np.sin(1.4 * t + sway[1]), .010 * np.sin(.7 * t + sway[2])]); o = {}
        q = {sd: S[sd].at(t) for sd in 'LR'}
        # lean in when a hand goes farther than the arm comfortably reaches, as people do, rather than let the reach fall short
        lean = 0.0
        for sd in 'LR':
            h = P.head; arm = np.linalg.norm(h['lowerarm01.' + sd] - h['upperarm01.' + sd]) + np.linalg.norm(h['wrist.' + sd] - h['lowerarm01.' + sd]); v = q[sd][0] - (h['upperarm01.' + sd] + P.t0); flat = np.sqrt(max(1e-4, ((.985 if kind == 'overhead' else .93) * arm) ** 2 - v[0] ** 2 - v[1] ** 2)); lean = max(lean, v[2] - flat)
        P.t0[2] += lean
        for sd in 'LR': p, a, f, k, st = q[sd]; P.fing[sd] = f; P.solve_arm(sd, p, hand_axes(sd, *a)); o[sd] = (k, st)
        P.pose(); return o
    if keep is None: hip = P.head['spine05'][1]; keep = (P.V[P.m.T][:, :, 1].min(1) > hip - .05)
    for i in range(int(T * fps)):
        t = i / fps; a = set_pose(t - expo / 2); X0 = {sd: cam.px(P.landmarks(sd)) for sd in 'LR'}; set_pose(t + expo / 2); mv = max(np.abs(cam.px(P.landmarks(sd)) - X0[sd]).max() for sd in 'LR'); n = int(np.clip(np.ceil(mv / 2.5), 1, 5)); lin = 0; al = 0
        for j in range(n): set_pose(t + expo * ((j + .5) / n - .5)); l, q = shoot(P, cam, lt, only=keep); lin = lin + l / n; al = al + q / n
        o = set_pose(t)
        if ex is None: ex = min(2.6, .27 / max(.03, (lin * al[..., None]).sum() / 3 / max(1, al.sum())))
        im = develop(lin, al, bg, exposure=ex, noise=nz, blur=df, rng=rng); cv2.imwrite(f'{out}/{i:04d}.jpg', cv2.cvtColor(im, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 90])
        rec.append({sd: dict(J=np.round(cam.to(P.landmarks(sd)), 5).tolist(), k=round(float(o[sd][0]), 3), st=o[sd][1]) for sd in 'LR'})
    json.dump(dict(kind=kind, seed=seed, **(dict(cal=CAL, t_cal=T_CAL) if cal else {}), fps=fps, w=w, h=h, K=[float(x) for x in cam.K], R=cam.R.tolist(), pos=cam.pos.tolist(), frames=rec), open(f'{out}/truth.json', 'w'))
    return len(rec)

if __name__ == '__main__':
    root, kind, a, b = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    for s in range(a, b):
        o = f'{root}/{kind}_{s:02d}'
        if os.path.exists(o + '/truth.json'): continue
        t0 = time.time(); n = film(o, kind, s); print(kind, s, n, 'frames', f'{(time.time() - t0) / n:.2f} s each', flush=True)
