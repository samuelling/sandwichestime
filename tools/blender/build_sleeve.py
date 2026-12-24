"""A shirt sleeve, rolled up to the middle of the forearm, for the drawn arms: cloth pushed up a real arm until it folds.

    python3 tools/blender/build_sleeve.py hands.npz OUT.npz

The sleeve starts as a smooth tube round the sculpted arm (tools/blender/build_hands.py), longer than the arm it covers; its lower end is
then pushed up toward the elbow, and gravity and the arm do the rest. The rolled cuff is added below it. OUT.npz: P, N, UV, F, joints, weights
in the hand's own frame, ready to be moved by the same bones as the skin. uv is in metres of cloth."""
import sys, numpy as np, bpy
from mathutils import Vector
d = np.load(sys.argv[1]); out = sys.argv[2]; AP, AQ, J = d['armP'], d['armQ'], d['J']; W, E, S = J[0], d['elbow'], d['shoulder']; rng = np.random.default_rng(4)
Lf, Lu = np.linalg.norm(E - W), np.linalg.norm(S - E); START, PUSH, END, AROUND, ALONG = 0.150, 0.085, Lf + Lu * 0.92, 48, 88
f1, f2 = (E - W) / Lf, (S - E) / Lu; smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
def path(s):      # centre line and direction, s metres from the wrist, bending gently at the elbow
    k = smooth(Lf - 0.05, Lf + 0.05, s); a, b = W + f1 * s, E + f2 * (s - Lf); p = a * (1 - k) + b * k; t = f1 * (1 - k) + f2 * k; return p, t / np.linalg.norm(t)
# true middle and radius of the arm at each place
tri = np.vstack([AQ[:, [0, 1, 2]], AQ[:, [0, 2, 3]]])
def section(s):
    p, t = path(s); h = (AP - p) @ t; a = h[tri]; k = (a.min(1) < 0) & (a.max(1) > 0); T, A = tri[k], a[k]; pts = []
    for i, j in ((0, 1), (1, 2), (2, 0)): m = A[:, i] * A[:, j] < 0; f = (A[m, i] / (A[m, i] - A[m, j]))[:, None]; pts.append(AP[T[m, i]] * (1 - f) + AP[T[m, j]] * f)
    q = np.vstack(pts); q = q[np.linalg.norm(q - p, axis=1) < 0.085]; c = (q.min(0) + q.max(0)) / 2; return c, t, q - c
ref = np.array([1.0, 0, 0])
def frame(t): x = ref - t * (ref @ t); x /= np.linalg.norm(x); return x, np.cross(t, x)
def ring(s, ease, extra=0.0):
    c, t, q = section(min(s, Lf + 0.165)); c = c + (path(s)[0] - path(min(s, Lf + 0.165))[0]); x, y = frame(t); ang = np.arctan2(q @ y, q @ x); r = np.linalg.norm(q - np.outer(q @ t, t), axis=1); th = np.linspace(0, 2 * np.pi, AROUND, endpoint=False); o = np.argsort(ang); R = np.interp(th, np.r_[ang[o] % (2 * np.pi)][np.argsort(ang[o] % (2 * np.pi))], r[o][np.argsort(ang[o] % (2 * np.pi))], period=2 * np.pi)
    for _ in range(4): R = 0.5 * R + 0.25 * (np.roll(R, 1) + np.roll(R, -1))
    R = R + ease + extra; return c + np.outer(np.cos(th) * R, x) + np.outer(np.sin(th) * R, y), t
# the tube before it is pushed up: begins PUSH further down the arm than it will end
ss = np.linspace(START + 0.03 - PUSH, END, ALONG); V = []; base = ring(START + 0.03, 0.0)[0] - path(START + 0.03)[0]; wide = np.linalg.norm(base, axis=1).mean()
for s in ss: r, _ = ring(max(s, 0.03), 0.013 + 0.004 * smooth(Lf, END, s)); c = r.mean(0); rad = np.linalg.norm(r - c, axis=1).mean(); V.append(c + (r - c) * max(1, (wide + 0.011) / rad) + rng.normal(0, 0.0004, (AROUND, 3)))
V = np.vstack(V); F = [(i * AROUND + j, i * AROUND + (j + 1) % AROUND, (i + 1) * AROUND + (j + 1) % AROUND, (i + 1) * AROUND + j) for i in range(ALONG - 1) for j in range(AROUND)]
SC = 10.0      # the solver likes things ten times larger
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
arm = bpy.data.meshes.new('arm'); arm.from_pydata((AP * SC).tolist(), [], AQ.tolist()); ao = bpy.data.objects.new('arm', arm); sc.collection.objects.link(ao); ao.modifiers.new('c', 'COLLISION'); ao.collision.thickness_outer = 0.02; ao.collision.cloth_friction = 12
me = bpy.data.meshes.new('sleeve'); me.from_pydata((V * SC).tolist(), [], F); so = bpy.data.objects.new('sleeve', me); sc.collection.objects.link(so)
low, high = so.vertex_groups.new(name='low'), so.vertex_groups.new(name='pin'); low.add(range(AROUND), 1, 'REPLACE'); high.add(list(range(AROUND)) + list(range((ALONG - 1) * AROUND, ALONG * AROUND)), 1, 'REPLACE')
goal, _ = ring(START + 0.03, 0.0085); key = so.shape_key_add(name='basis'); k1 = so.shape_key_add(name='up'); T0 = V[:AROUND]
for j in range(AROUND): k1.data[j].co = Vector(goal[j] * SC)
FR = 60; k1.value = 0; k1.keyframe_insert('value', frame=1); k1.value = 1; k1.keyframe_insert('value', frame=40)
m = so.modifiers.new('cloth', 'CLOTH'); c = m.settings; c.quality = 10; c.mass = 0.25; c.tension_stiffness = c.compression_stiffness = 12; c.shear_stiffness = 6; c.bending_stiffness = 9; c.bending_damping = 1.5; c.vertex_group_mass = 'pin'; c.pin_stiffness = 1; c.effector_weights.gravity = 0.6
m.collision_settings.collision_quality = 4; m.collision_settings.distance_min = 0.02; m.collision_settings.use_self_collision = True; m.collision_settings.self_distance_min = 0.018
# gravity as on an arm held out over a counter: the back of the hand up
sc.gravity = Vector((0, 0, -9.81 * 1.0)); sc.frame_start, sc.frame_end = 1, FR; m.point_cache.frame_end = FR
for f in range(1, FR + 1): sc.frame_set(f)
ev = so.evaluated_get(bpy.context.evaluated_depsgraph_get()); co = np.empty(len(V) * 3, np.float32); ev.data.vertices.foreach_get('co', co); X = co.reshape(-1, 3).astype(float) / SC; Z = X.reshape(ALONG, AROUND, 3)
for _ in range(2): Z = np.concatenate([Z[:1], 0.4 * Z[1:-1] + 0.15 * (Z[2:] + Z[:-2] + np.roll(Z, 1, 1)[1:-1] + np.roll(Z, -1, 1)[1:-1]), Z[-1:]])      # no crinkles finer than cloth makes
X = Z.reshape(-1, 3)
print('cloth moved', np.abs(X - V).max().round(3), 'fold depth (mm)', (np.linalg.norm(X.reshape(ALONG, AROUND, 3) - X.reshape(ALONG, AROUND, 3).mean(1, keepdims=True), axis=2).std(0).mean() * 1000).round(2))
for i in range(ALONG):      # what lies under the cuff stays under it
    c = Z[i].mean(0); a = (c - W) @ f1
    if a < START + 0.052: r, _ = ring(max(a, START + 0.03), 0.0062); g = r - r.mean(0); most = np.linalg.norm(g, axis=1); v = Z[i] - c; l = np.linalg.norm(v, axis=1); Z[i] = c + v * np.minimum(1, (most / l) + smooth(START + 0.040, START + 0.052, a) * 9)[:, None]
X = Z.reshape(-1, 3)
sleeve_uv = np.stack(np.meshgrid(np.linspace(0, 1, ALONG) * (END - START - 0.03 + PUSH), np.linspace(0, 1, AROUND + 1) * 2 * np.pi * (wide + 0.012), indexing='ij'), -1)
# the cuff: cloth turned over twice, so a thick soft band; a slightly uneven edge
prof = [(0.044, 0.0035), (0.047, 0.0062), (0.045, 0.0090), (0.040, 0.0100), (0.030, 0.0104), (0.018, 0.0104), (0.008, 0.0100), (0.002, 0.0090), (0.0, 0.0072), (0.002, 0.0052), (0.008, 0.0042), (0.020, 0.0036), (0.030, 0.0032)]
th = np.linspace(0, 2 * np.pi, AROUND, endpoint=False); wob = sum(a * np.sin(k * th + q) for a, k, q in ((0.0011, 2, 0.4), (0.0007, 3, 2.0), (0.0005, 5, 1.1))); C = []; lay = 0.0
for s, h in prof: r, t = ring(START + s, h + 0.0006); mid = r.mean(0); n = r - mid; n /= np.linalg.norm(n, axis=1, keepdims=True); C.append(r + n * (wob * (0.4 + h / 0.012))[:, None] - np.outer(0.0035 * np.sin(th + 0.9) + 0.0012 * np.sin(3 * th), t) * (1 if s < 0.03 else 0.6))
C = np.vstack(C); run = np.r_[0, np.cumsum(np.hypot(np.diff([a for a, _ in prof]), np.diff([b for _, b in prof])))]; cuff_uv = np.stack(np.meshgrid(run, np.linspace(0, 1, AROUND + 1) * 2 * np.pi * (wide + 0.012), indexing="ij"), -1) + [3.0, 0]
def grid(X, uv, n):      # rows of rings -> mesh with a seam
    X = X.reshape(n, AROUND, 3); X = np.concatenate([X, X[:, :1]], 1); u = np.gradient(X, axis=0); v = np.concatenate([X[:, 1:2] - X[:, -2:-1], X[:, 2:] - X[:, :-2], X[:, 1:2] - X[:, -2:-1]], 1); N = np.cross(v, u); N /= np.linalg.norm(N, axis=2, keepdims=True) + 1e-12
    i, j = np.meshgrid(np.arange(n - 1), np.arange(AROUND), indexing='ij'); a = i * (AROUND + 1) + j; q = np.stack([a, a + 1, a + AROUND + 2, a + AROUND + 1], -1).reshape(-1, 4); return X.reshape(-1, 3), N.reshape(-1, 3), uv.reshape(-1, 2), np.vstack([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
A, B = grid(X, sleeve_uv, ALONG), grid(C, cuff_uv, len(prof)); P = np.vstack([A[0], B[0]]); N = np.vstack([A[1], B[1]]); UV = np.vstack([A[2], B[2]]); F = np.vstack([A[3], B[3] + len(A[0])])
mid = np.array([path(s)[0] for s in np.linspace(0, END, 60)]); outward = ((P - mid[np.argmin(np.linalg.norm(P[:, None] - mid[None], axis=2), 1)]) * N).sum(1)[:len(A[0])].mean()
if outward < 0: N = -N; F = F[:, ::-1]
s = np.array([(lambda a, b: a if a < Lf - 0.05 else Lf + b if b > 0.05 else (a + Lf + b) / 2)((p - W) @ f1, (p - E) @ f2) for p in P]); t = np.clip(1 - s / Lf, 0, 1) * 3; w = np.zeros((len(P), 30)); up = smooth(Lf - 0.055, Lf + 0.055, s)
for k in range(4): w[:, 25 + k] = (1 - up) * np.clip(1 - np.abs(t - k), 0, 1)
w[:, 29] = up; top = np.argsort(-w, 1)[:, :4]; w4 = np.take_along_axis(w, top, 1); w4 /= w4.sum(1, keepdims=True)
np.savez_compressed(out, P=P, N=N, UV=UV, F=F, joints=top, weights=w4); print('sleeve', len(P), 'points', len(F), 'triangles')
