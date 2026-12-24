"""A virtual participant: a CC0 MakeHuman body with posable arms and fingers, filmed by a virtual camera.

Used to test hand tracking on pixels with the truth known, in poses that public hand datasets lack (palms down,
fingers toward a webcam, pinching and grabbing nothing). Needs a checkout of the MakeHuman base mesh, rig, targets and
skins (all CC0); set MH to it. World axes: x to the participant's left as the camera sees it on the right, i.e.
x right in the camera's picture when the participant faces it, y up, z toward the camera. Metres.
"""
import ctypes, glob, json, os, numpy as np, cv2

MH = os.environ.get('MH', '/tmp/mh'); D = MH + '/mh/makehuman/data/'
_lib = ctypes.CDLL(os.environ.get('MH_RENDER', MH + '/render.so'))
fp, ip, up = [np.ctypeslib.ndpointer(t, flags='C_CONTIGUOUS') for t in (np.float32, np.int32, np.uint8)]
_lib.shadow_map.argtypes = [fp, ip, ctypes.c_int, fp, ctypes.c_int]
_lib.render.argtypes = [ctypes.c_int] * 3 + [fp, fp, fp, fp, ip, ip, ip, ctypes.c_int, up, ctypes.c_int, ctypes.c_int, fp, fp, fp, fp, fp, fp, ctypes.c_int, ctypes.c_float, ctypes.c_float, fp, fp]
FING = {'index': '2', 'middle': '3', 'ring': '4', 'little': '5'}

def rot(axis, a):
    k = np.asarray(axis, float); n = np.linalg.norm(k)
    if n < 1e-12 or abs(a) < 1e-12: return np.eye(3)
    k = k / n; K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]]); return np.eye(3) + np.sin(a) * K + (1 - np.cos(a)) * K @ K
unit = lambda v: np.asarray(v) / (np.linalg.norm(v) + 1e-12)
def basis(y, z):                       # columns x, y, z with y kept and z made square to it
    y = unit(y); z = unit(np.asarray(z) - np.dot(z, y) * y); return np.stack([np.cross(y, z), y, z], 1)

class _Mesh:
    def __init__(s):
        V, VT, F, g = [], [], {}, None
        for l in open(D + '3dobjs/base.obj'):
            if l.startswith('v '): V.append([float(x) for x in l.split()[1:4]])
            elif l.startswith('vt '): VT.append([float(x) for x in l.split()[1:3]])
            elif l.startswith('g '): g = l.split()[1]; F.setdefault(g, [])
            elif l.startswith('f '): F[g].append([[int(y) if y else 0 for y in x.split('/')] for x in l.split()[1:]])
        s.V = np.array(V); s.VT = np.array(VT, np.float32); T, U, G = [], [], []
        for name, gi in (('body', 0), ('helper-l-eye', 1), ('helper-r-eye', 1), ('helper-hair', 2)):
            for f in F[name]:
                for a, b, c in ((0, 1, 2), (0, 2, 3)): T.append([f[i][0] - 1 for i in (a, b, c)]); U.append([f[i][1] - 1 for i in (a, b, c)]); G.append(gi)
        s.T, s.U, s.G = np.array(T, np.int32), np.array(U, np.int32), np.array(G)
        k = json.load(open(D + 'rigs/default.mhskel')); s.bones = k['bones']; s.jv = k['joints']
        order, seen = [], set()
        def visit(b):
            if b in seen: return
            p = s.bones[b]['parent']
            if p: visit(p)
            seen.add(b); order.append(b)
        for b in s.bones: visit(b)
        s.order = order; w = json.load(open(D + 'rigs/default_weights.mhw'))['weights']; s.ix = {b: i for i, b in enumerate(order)}
        W = np.zeros((len(V), len(order)), np.float32)
        for b, L in w.items():
            for i, x in L: W[int(i), s.ix[b]] += x
        W[W.sum(1) == 0, s.ix['head']] = 1; W /= W.sum(1, keepdims=True); top = np.argsort(-W, 1)[:, :4]; s.wi = top; s.ww = np.take_along_axis(W, top, 1); s.ww /= s.ww.sum(1, keepdims=True)
MESH = None; _targets = {}
def target(path):
    if path not in _targets:
        a = [l.split() for l in open(D + 'targets/' + path) if l.strip() and not l.startswith('#')]; _targets[path] = (np.array([int(x[0]) for x in a], int), np.array([[float(y) for y in x[1:4]] for x in a], float).reshape(-1, 3))
    return _targets[path]
SKINS = sorted(glob.glob(MH + '/skins/skins/*/*diffuse*.png') + glob.glob(MH + '/skins/skins/*/skin_texture.png') + glob.glob(MH + '/sys/skins/*/*diffuse*.png'))
_tex = {}
def skin(path, size=2048):
    if path not in _tex:
        if len(_tex) > 3: _tex.clear()
        _tex[path] = cv2.cvtColor(cv2.resize(cv2.imread(path), (size, size), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
    return _tex[path]

class Person:
    def __init__(s, rng=None, gender='male', race='caucasian', age='young', muscle='average', weight='average', hand=0.0, fingers=0.0, girth=0.0, sleeve=0.45, cloth=(0.10, 0.16, 0.30), tex=None, hair=(0.03, 0.02, 0.015), tone=1.0):
        global MESH
        MESH = MESH or _Mesh(); m = s.m = MESH; V = m.V.copy()
        def add(p, w):
            i, d = target(p); V[i] += w * d
        add(f'macrodetails/{race}-{gender}-{age}.target', 1); add(f'macrodetails/universal-{gender}-{age}-{muscle}muscle-{weight}weight.target', 1)
        for sd in 'lr':
            for nm, w in (('scale', hand), ('fingers-length', fingers), ('fingers-diameter', girth)):
                if abs(w) > 1e-6: add(f"armslegs/{sd}-hand-{nm}-{'incr' if w > 0 else 'decr'}.target", abs(w))
        s.V = V * 0.1; s.J = {k: s.V[v].mean(0) for k, v in m.jv.items()}                       # metres
        s.head = {b: s.J[q['head']] for b, q in m.bones.items()}; s.tail = {b: s.J[q['tail']] for b, q in m.bones.items()}
        s.tex = skin(tex or SKINS[0]); s.gain = tone; s.hair = hair; s.setup_cloth(sleeve, cloth); s.R = {}; s.root = np.eye(3); s.t0 = np.zeros(3); s.rest_hand()
    def setup_cloth(s, sleeve, cloth):
        """shirt: torso and arms down to `sleeve` (0 shoulder .. 1 wrist), pushed out a little from the skin"""
        m = s.m; V = s.V; n = len(V); on = np.zeros(n); arm = lambda b: m.ww[(m.wi == m.ix[b])].sum()
        bodyb = [b for b in m.order if any(b.startswith(x) for x in ('spine', 'clavicle', 'shoulder', 'breast', 'root', 'pelvis', 'special01', 'special02'))]; upper = lambda sd: ['upperarm01.' + sd, 'upperarm02.' + sd, 'lowerarm01.' + sd, 'lowerarm02.' + sd]
        wt = np.zeros(n); 
        for k in range(4): wt += m.ww[:, k] * np.isin(m.wi[:, k], [m.ix[b] for b in bodyb])
        on = np.maximum(on, (wt > 0.5) * 1.0)
        for sd in 'LR':
            a = np.array([s.head['upperarm01.' + sd], s.head['lowerarm01.' + sd], s.head['wrist.' + sd]]); L1, L2 = np.linalg.norm(a[1] - a[0]), np.linalg.norm(a[2] - a[1]); w = np.zeros(n)
            for k in range(4): w += m.ww[:, k] * np.isin(m.wi[:, k], [m.ix[b] for b in upper(sd)])
            t1 = ((V - a[0]) @ (a[1] - a[0])) / L1 ** 2; t2 = ((V - a[1]) @ (a[2] - a[1])) / L2 ** 2; pos = np.where(t2 > 0, (L1 + np.clip(t2, 0, 1.2) * L2) / (L1 + L2), np.clip(t1, 0, 1) * L1 / (L1 + L2)); on = np.maximum(on, ((w > 0.5) & (pos < sleeve)) * 1.0)
        neck = s.head['neck01']; on[(V[:, 1] > neck[1] + 0.005)] = 0
        T = m.T; tri_on = on[T].mean(1) > 0.5; hd = s.head['head']; q = V - hd; cap = ((q[:, 1] > 0.115 - 0.55 * np.maximum(0, q[:, 2] - 0.045) * -1 * 0 + 0.9 * np.clip(q[:, 2] - 0.02, -0.12, 0.10)) & (np.abs(q[:, 0]) < 0.12)) * 1.0      # hair: the scalp, lower at the back than at the brow
        legs = (V[:, 1] < s.head['spine05'][1] + 0.01) & (np.abs(V[:, 0]) < 0.32); s.cap = cap
        s.mat = np.where(m.G == 0, np.where(tri_on, 1, np.where(cap[T].mean(1) > 0.5, 3, np.where(legs[T].mean(1) > 0.5, 4, 0))), np.where(m.G == 1, 2, 5)).astype(np.int32); s.on = on
        s.cols = np.array([[1, 1, 1], cloth, [0.55, 0.53, 0.5], s.hair, [0.05, 0.05, 0.07], s.hair], np.float32); s.show = s.mat != 5
        N = s.normals(V); s.V = V + N * (on * 0.007 + cap * 0.012)[:, None]
    def normals(s, V):
        T = s.m.T; n = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]); N = np.zeros_like(V)
        for k in range(3): 
            for c in range(3): N[:, c] += np.bincount(T[:, k], n[:, c], len(V))
        return N / (np.linalg.norm(N, axis=1, keepdims=True) + 1e-12)
    # ---- the hand at rest: palm axes, finger hinges and the angles the rest pose already has ----
    def rest_hand(s):
        s.H = {}
        for sd in 'LR':
            h = lambda b: s.head[f'{b}.{sd}']; tl = lambda b: s.tail[f'{b}.{sd}']; w = h('wrist'); mc = {f: h(f'finger{k}-1') for f, k in FING.items()}
            y = unit(mc['middle'] - w); a = mc['index'] - mc['little']; x = unit(a - a @ y * y); z = np.cross(x, y) if sd == 'L' else np.cross(y, x)
            # z must point out of the back of the hand: fingers curl away from it
            tip = tl('finger3-3') - mc['middle']; z = z if tip @ z < 0 else -z; P = np.stack([x, y, z], 1); q = {}
            for f, k in FING.items():
                p = [h(f'finger{k}-{i}') for i in (1, 2, 3)] + [tl(f'finger{k}-3')]; b = [unit(p[i + 1] - p[i]) for i in range(3)]; ax = np.cross(b[0], b[2]); ax = unit(ax) if np.linalg.norm(ax) > 0.08 else unit(np.cross(y, -z)); ax = ax if np.cross(ax, b[0]) @ z < 0 else -ax      # turning by + about ax flexes
                th1 = np.arctan2(-(b[0] @ z), b[0] @ y); q[f] = dict(ax=ax, rest=(np.arctan2(b[0] @ x, b[0] @ y), th1, np.arccos(np.clip(b[0] @ b[1], -1, 1)), np.arccos(np.clip(b[1] @ b[2], -1, 1))))
            p = [h('finger1-1'), h('finger1-2'), h('finger1-3'), tl('finger1-3')]; b = [unit(p[i + 1] - p[i]) for i in range(3)]; n = np.cross(b[1], b[2]); n = unit(n) if np.linalg.norm(n) > 0.05 else unit(np.cross(b[0], b[2]))
            s.H[sd] = dict(P=P, w=w, f=q, th=dict(ax=n, b=b)); 
        s.fing = {sd: dict(index=(0, .2, .35, .2), middle=(0, .25, .4, .22), ring=(0, .3, .42, .22), little=(0, .32, .4, .22), thumb=(0, 0, 0, 0)) for sd in 'LR'}
        s.wrist_target = {}; s.arm_R = {}
    # fingers: (sideways, knuckle, middle joint, end joint) in radians, 0 = straight; thumb: (across the palm, away from the palm, middle bend, end bend), relative to rest
    def finger_rot(s, sd):
        H = s.H[sd]; P = H['P']; R = {}; sgn = 1 if sd == 'L' else -1
        for f, k in FING.items():
            a, t1, t2, t3 = s.fing[sd][f]; q = H['f'][f]; r = q['rest']; ax = q['ax']
            R[f'finger{k}-1.{sd}'] = rot(P[:, 2], -sgn * (a) * 1.0) @ rot(ax, t1 - r[1]); R[f'finger{k}-2.{sd}'] = rot(ax, t2 - r[2]); R[f'finger{k}-3.{sd}'] = rot(ax, t3 - r[3])
        c, o, b1, b2 = s.fing[sd]['thumb']; n = H['th']['ax']; b0 = H['th']['b'][0]
        toward = P[:, 0]; ax_c = unit(np.cross(b0, -toward)); ax_o = unit(np.cross(b0, -P[:, 2]))
        R[f'finger1-1.{sd}'] = rot(ax_c, c) @ rot(ax_o, o); R[f'finger1-2.{sd}'] = rot(n, b1); R[f'finger1-3.{sd}'] = rot(n, b2); return R
    # ---- arm: put the wrist at a place with the hand's axes given (columns thumb-side, fingers, back of hand), elbow hanging down and out ----
    def solve_arm(s, sd, wrist, A, elbow_dir=None):
        h = s.head; S0, E0, W0 = h['upperarm01.' + sd], h['lowerarm01.' + sd], h['wrist.' + sd]; Rt = s.root; S = Rt @ S0 + s.t0; a, b = np.linalg.norm(E0 - S0), np.linalg.norm(W0 - E0); d = wrist - S; L = np.linalg.norm(d); Lm = (a + b) * 0.995; W = wrist
        if L > Lm: W = S + d / L * Lm; L = Lm; d = W - S
        L = max(L, abs(a - b) + 0.03); u = unit(d); out = np.array([1.0 if sd == 'L' else -1.0, 0, 0]); hint = elbow_dir if elbow_dir is not None else np.array([0, -1.0, -0.15]) + 0.45 * (Rt @ out); hint = unit(hint - hint @ u * u); ca = np.clip((a * a + L * L - b * b) / (2 * a * L), -1, 1); E = S + a * (ca * u + np.sqrt(1 - ca * ca) * hint)
        def fr(p, q, r): y = unit(q - p); n = np.cross(q - p, r - q); n = unit(n - n @ y * y); return np.stack([np.cross(y, n), y, n], 1)
        G_u = fr(S, E, W) @ fr(S0, E0, W0).T; y = unit(W - E); n1 = np.cross(E - S, W - E); n1 = unit(n1 - n1 @ y * y); y0 = unit(W0 - E0); n0 = np.cross(E0 - S0, W0 - E0); n0 = unit(n0 - n0 @ y0 * y0); G_l = np.stack([np.cross(y, n1), y, n1], 1) @ np.stack([np.cross(y0, n0), y0, n0], 1).T
        G_h = A @ s.H[sd]['P'].T; rel = G_l.T @ G_h
        # forearm twist: the part of the hand's turn about the forearm's own axis
        z0 = s.H[sd]['P'][:, 2]; z0p = unit(z0 - z0 @ y0 * y0); z1 = rel @ z0; z1p = z1 - z1 @ y0 * y0; ang = np.arctan2(np.cross(z0p, z1p) @ y0, z0p @ z1p) if np.linalg.norm(z1p) > 0.05 else 0
        s.arm_G = getattr(s, 'arm_G', {}); s.arm_G[sd] = dict(u=G_u, l1=G_l @ rot(y0, 0.25 * ang), l2=G_l @ rot(y0, 0.7 * ang), h=G_h, S=S, E=E, W=W)
    def fk(s):
        """global rotation and head position of every bone"""
        m = s.m; G, O = {}, {}
        for b in m.order:
            p = m.bones[b]['parent']
            if p is None: G[b] = s.root; O[b] = s.root @ s.head[b] + s.t0; continue
            O[b] = O[p] + G[p] @ (s.head[b] - s.head[p]); G[b] = G[p] @ s.R[b] if b in s.R else G[p]; sd = b[-1]
            ag = getattr(s, 'arm_G', {}).get(sd) if b[-2:] in ('.L', '.R') else None
            if ag:
                k = b[:-2]
                if k == 'upperarm01': G[b], O[b] = ag['u'], ag['S']
                elif k == 'upperarm02': G[b] = ag['u']
                elif k == 'lowerarm01': G[b], O[b] = ag['l1'], ag['E']
                elif k == 'lowerarm02': G[b] = ag['l2']; O[b] = ag['E'] + (ag['W'] - ag['E']) * (np.linalg.norm(s.head[b] - s.head['lowerarm01.' + sd]) / np.linalg.norm(s.head['wrist.' + sd] - s.head['lowerarm01.' + sd]))
                elif k == 'wrist': G[b], O[b] = ag['h'], ag['W']
        return G, O
    def pose(s):
        for sd in 'LR': s.R.update(s.finger_rot(sd))
        s.G, s.O = s.fk(); m = s.m; GR = np.stack([s.G[b] for b in m.order]); T = np.stack([s.O[b] - s.G[b] @ s.head[b] for b in m.order]); V = np.zeros_like(s.V)
        for k in range(4): i = m.wi[:, k]; V += m.ww[:, k:k + 1] * (np.einsum('nij,nj->ni', GR[i], s.V) + T[i])
        s.X = V; return V
    def landmarks(s, sd):
        """the 21 hand points in MediaPipe's order, world metres"""
        o = lambda b: s.O[f'{b}.{sd}']; tl = lambda b: s.O[f'{b}.{sd}'] + s.G[f'{b}.{sd}'] @ (s.tail[f'{b}.{sd}'] - s.head[f'{b}.{sd}']); L = [o('wrist'), o('finger1-1'), o('finger1-2'), o('finger1-3'), tl('finger1-3')]
        for k in '2345': L += [o(f'finger{k}-1'), o(f'finger{k}-2'), o(f'finger{k}-3'), tl(f'finger{k}-3')]
        return np.array(L)

class Camera:
    """pos: metres; look: point looked at; fov: horizontal degrees"""
    def __init__(s, pos, look, fov=65, w=640, h=360, roll=0.0):
        s.pos = np.array(pos, float); f = unit(np.array(look, float) - s.pos); r = unit(np.cross(f, [0, 1, 0])) if abs(f[1]) < 0.98 else np.array([1.0, 0, 0]); d = np.cross(f, r); c, q = np.cos(roll), np.sin(roll); s.R = np.stack([c * r + q * d, -q * r + c * d, f]); s.w, s.h = w, h; s.f = w / 2 / np.tan(np.radians(fov / 2)); s.K = np.array([s.f, s.f, w / 2, h / 2], np.float32)
    def to(s, X): return (np.asarray(X) - s.pos) @ s.R.T
    def px(s, X): c = s.to(X); return np.stack([c[..., 0] / c[..., 2] * s.f + s.w / 2, c[..., 1] / c[..., 2] * s.f + s.h / 2], -1)

class Light:
    def __init__(s, env=None, turn=0.0, key=None, key_col=(1.1, 1.0, 0.9), amb=1.0, exposure=1.0):
        """env: equirectangular photo (8-bit RGB); gives both the background and the ambient light"""
        s.env, s.turn, s.exposure = env, turn, exposure; s.sh = np.zeros((3, 9), np.float32); s.sh[:, 0] = 0.5
        if env is not None:
            e = cv2.resize(env, (64, 32), interpolation=cv2.INTER_AREA).astype(np.float32) / 255; e = np.where(e > 0.04045, ((e + 0.055) / 1.055) ** 2.4, e / 12.92); th = (np.arange(32) + 0.5) / 32 * np.pi; ph = (np.arange(64) + 0.5) / 64 * 2 * np.pi + turn; d = np.stack([np.sin(th)[:, None] * np.cos(ph), np.repeat(np.cos(th)[:, None], 64, 1), np.sin(th)[:, None] * np.sin(ph)], -1); dw = np.sin(th)[:, None] * (np.pi / 32) * (2 * np.pi / 64)
            s.dirs, s.rad, s.dw = d, e, dw
        s.key = unit(key if key is not None else (0.4, 0.9, 0.5)); s.key_col = np.array(key_col, np.float32); s.amb = amb
    def for_camera(s, cam):
        if s.env is None: return s.sh * s.amb
        d = s.dirs @ cam.R.T; x, y, z = d[..., 0], d[..., 1], d[..., 2]; B = np.stack([0.282095 * np.ones_like(x), 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)], 0); A = np.array([3.141593] + [2.094395] * 3 + [0.785398] * 5); k = np.array([0.282095, .488603, .488603, .488603, 1.092548, 1.092548, .315392, 1.092548, .546274])
        return ((np.einsum('bhw,hwc,hw->cb', B, s.rad, s.dw) * A * k) / np.pi * s.amb).astype(np.float32)
    def background(s, cam):
        if s.env is None: return np.full((cam.h, cam.w, 3), 0.25, np.float32)
        u, v = np.meshgrid((np.arange(cam.w) + 0.5 - cam.w / 2) / cam.f, (np.arange(cam.h) + 0.5 - cam.h / 2) / cam.f); d = np.stack([u, v, np.ones_like(u)], -1) @ cam.R; d /= np.linalg.norm(d, axis=-1, keepdims=True); H, W = s.env.shape[:2]; ph = np.arctan2(d[..., 2], d[..., 0]) - s.turn; mx = ((ph / (2 * np.pi)) % 1 * W).astype(np.float32); my = (np.arccos(np.clip(d[..., 1], -1, 1)) / np.pi * H).astype(np.float32); im = cv2.remap(s.env, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP).astype(np.float32) / 255
        return np.where(im > 0.04045, ((im + 0.055) / 1.055) ** 2.4, im / 12.92).astype(np.float32)

def shoot(person, cam, light, ss=2, S=1024, only=None):
    """one exposure: linear RGB and coverage of the person"""
    m = person.m; X = person.X; N = person.normals(X); v = cam.to(X).astype(np.float32); n = (N @ cam.R.T).astype(np.float32); L = light.key; lx = unit(np.cross(L, [0.1, 1, 0.2])); ly = np.cross(L, lx); keep = person.show if only is None else person.show & only
    idx = np.unique(m.T[keep & (v[m.T][:, :, 2].min(1) > 0.05)]); c = X[idx] if len(idx) else X; lo = np.array([(c @ lx).min(), (c @ ly).min()]); sp = max((c @ lx).max() - lo[0], (c @ ly).max() - lo[1]) * 1.02; ls = np.stack([((X @ lx) - lo[0]) / sp * S, ((X @ ly) - lo[1]) / sp * S, -(X @ L)], 1).astype(np.float32)
    T, U, M = m.T[keep], m.U[keep], person.mat[keep]; zs = np.empty(S * S, np.float32); _lib.shadow_map(np.ascontiguousarray(ls), np.ascontiguousarray(T), len(T), zs, S); lin = np.zeros(cam.w * cam.h * 3, np.float32); al = np.zeros(cam.w * cam.h, np.float32); col = person.cols.copy()
    _lib.render(cam.w, cam.h, ss, np.ascontiguousarray(v), np.ascontiguousarray(n), np.ascontiguousarray(ls), m.VT, np.ascontiguousarray(T), np.ascontiguousarray(U), np.ascontiguousarray(M), len(T), person.tex, person.tex.shape[1], person.tex.shape[0], col, cam.K, (cam.R @ L).astype(np.float32), light.key_col, np.ascontiguousarray(light.for_camera(cam)), zs, S, sp / S * 1.6, 0.10, lin, al)
    return lin.reshape(cam.h, cam.w, 3) * person.gain, al.reshape(cam.h, cam.w)

def develop(lin, al, bg, exposure=1.0, noise=0.006, blur=0.0, rng=None, jpeg=None):
    """sensor and camera: exposure, tone curve, defocus, noise, compression -> 8-bit RGB"""
    im = (lin + bg * (1 - al[..., None])) * exposure; rng = rng or np.random.default_rng(0)
    if blur > 0: im = cv2.GaussianBlur(im, (0, 0), blur)
    if noise > 0: im = im + rng.standard_normal(im.shape).astype(np.float32) * (noise * noise + noise * 0.02 * np.maximum(im, 0)) ** 0.5
    im = np.clip(im, 0, None); im = im / (1 + im * 0.18); im = np.where(im > 0.0031308, 1.055 * np.power(np.maximum(im, 1e-9), 1 / 2.4) - 0.055, 12.92 * im); out = (np.clip(im, 0, 1) * 255 + 0.5).astype(np.uint8)
    if jpeg: out = cv2.cvtColor(cv2.imdecode(cv2.imencode('.jpg', cv2.cvtColor(out, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, jpeg])[1], 1), cv2.COLOR_BGR2RGB)
    return out
