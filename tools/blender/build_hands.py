"""The participant's arm, from the CC0 sculpt "realistic male body" in Blender's Human Base Meshes bundle.

    python3 tools/blender/build_hands.py human_base_meshes_bundle.blend OUT.npz

Takes the left arm at two levels of the sculpt, turns it into the hand's own frame (metres; origin near the wrist, +y toward the
fingers, +z the back of the hand, +x the thumb), puts the 25 joints of a WebXR hand and five of the arm inside it, and lets Blender
work out how much each bone moves each point. The right hand is this one mirrored, in the page (src/interact/hand.js).
OUT.npz: mesh (P, N, UV, F, joints, weights), the finer sculpt for the pictures (HP, HN, HUV, HF), joints J with names."""
import sys, json, numpy as np, bpy
from mathutils import Vector
src, out = sys.argv[1:3]
MESH, FINE = 2, 3           # levels of the sculpt: what is drawn, and what its pictures are taken from
# hand frame in the body's coordinates
f = np.array([0.437, -0.155, -0.886]); f /= np.linalg.norm(f); n = np.array([0.887, -0.091, 0.454]); n -= f * (n @ f); n /= np.linalg.norm(n); R = np.stack([np.cross(f, n), f, n]); O = np.array([0.375, -0.062, 0.885])
loc = lambda p: (np.asarray(p, float) - O) @ R.T
# joints in centimetres in that frame: from the centre line of each finger (centroids of its cross-sections), at the creases; the
# knuckles 1 cm under the skin of the back of the hand
J = {'wrist': (0.41, 1.30, -0.40),
     'thumb': [(2.75, 2.55, -0.95), (6.72, 4.42, -1.95), (8.61, 6.83, -2.56), (9.86, 8.26, -2.95)],
     'index-finger': [(2.05, 3.30, -0.05), (4.87, 8.52, 0.55), (6.82, 12.41, 0.13), (7.74, 14.46, -0.70), (8.30, 15.89, -1.61)],
     'middle-finger': [(1.00, 3.30, 0.05), (2.87, 9.75, 0.51), (4.34, 14.36, 0.12), (5.08, 16.63, -0.89), (5.59, 18.19, -1.72)],
     'ring-finger': [(0.00, 3.10, 0.00), (0.87, 9.55, -0.12), (1.50, 14.12, -0.40), (2.06, 16.41, -1.71), (2.57, 17.90, -2.74)],
     'pinky-finger': [(-0.95, 2.90, -0.20), (-0.77, 9.15, -0.90), (-1.74, 12.90, -1.49), (-2.10, 14.84, -2.19), (-2.14, 16.37, -2.91)]}
NAMES, PTS = ['wrist'], [J['wrist']]
for part, s in zip(('metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'), J['thumb']): NAMES.append(f'thumb-{part}'); PTS.append(s)
for g in ('index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'):
    for part, s in zip(('metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'), J[g]): NAMES.append(f'{g}-{part}'); PTS.append(s)
PTS = np.array(PTS) / 100; ELBOW, SHOULDER = loc((0.281, 0.004, 1.105)), loc((0.200, 0.002, 1.375))
SKIN_END = 0.190      # metres from the wrist: the skin stops inside the rolled cuff (build_sleeve.py)

bpy.ops.wm.open_mainfile(filepath=src); body = bpy.data.objects['GEO-body_male_realistic']; S = bpy.data.scenes.new('hands'); bpy.context.window.scene = S
def level(k):
    o = body.copy(); o.data = body.data.copy(); S.collection.objects.link(o)
    for m in o.modifiers:
        if m.type == 'MULTIRES': m.levels = m.render_levels = k
    me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); S.collection.objects.unlink(o)
    get = lambda c, a, w, t: (lambda x: (c.foreach_get(a, x), x)[1])(np.empty(len(c) * w, t)); V = get(me.vertices, 'co', 3, np.float32).reshape(-1, 3).astype(float); N = get(me.vertices, 'normal', 3, np.float32).reshape(-1, 3).astype(float)
    Q = get(me.loops, 'vertex_index', 1, np.int32).reshape(-1, 4); T = get(me.uv_layers[0].data, 'uv', 2, np.float32).reshape(-1, 4, 2).astype(float); tile = np.floor(T.mean(1))
    keep = (tile[:, 1] == 2) & ((tile[:, 0] == 2) | (tile[:, 0] == 3)); return V, N, Q[keep], T[keep], tile[keep][:, 0]
def atlas(T, tile):       # the hand's pictures fill the square; the forearm's go into the free corner, a little smaller
    U = T - np.array([2.0, 2.0]); a = tile == 3; w = T[a] - np.array([3.0, 2.0]); U[a] = np.stack([0.565 + (w[..., 0] - 0.20) * 0.62, 0.985 - (w[..., 1] - 0.03) * 0.62], -1); return U
V, N, Q, T, tile = level(MESH); HV, HN, HQ, HT, Htile = level(FINE)
def used(V, N, Q, *per): u = np.unique(Q); re = np.full(len(V), -1); re[u] = np.arange(len(u)); return V[u], N[u], re[Q], *per
along = lambda v: (loc(v) - PTS[0]) @ (ELBOW - PTS[0]) / np.linalg.norm(ELBOW - PTS[0])
skin = along(V)[Q].max(1) < SKIN_END; sv, sn, sq, st = used(V, N, Q[skin], atlas(T, tile)[skin]); hk = along(HV)[HQ].max(1) < SKIN_END + 0.004; hv, hn, hq, ht = used(HV, HN, HQ[hk], atlas(HT, Htile)[hk])
arm = used(V, N, Q)
print('skin', len(sv), 'points', len(sq), 'quads; fine', len(hv), '; pictures', st.reshape(-1, 2).min(0).round(3), st.reshape(-1, 2).max(0).round(3), 'forearm', st[tile[skin] == 3].reshape(-1, 2).min(0).round(3), st[tile[skin] == 3].reshape(-1, 2).max(0).round(3))

# ---- bones and weights ----
P = loc(sv); bones = []
for k in range(4): bones.append((NAMES[1 + k], PTS[1 + k], PTS[2 + k])) if k < 3 else None
for g in range(4):
    for k in range(4): a = 5 + 5 * g + k; bones.append((NAMES[a], PTS[a], PTS[a + 1]))
bones += [('wrist', PTS[0], PTS[[1, 5, 10, 15, 20]].mean(0)), ('forearm', ELBOW, PTS[0])]
me = bpy.data.meshes.new('skin'); me.from_pydata((P * 10).tolist(), [], sq.tolist()); ob = bpy.data.objects.new('skin', me); S.collection.objects.link(ob)      # ten times larger: the heat solver dislikes millimetres
ar = bpy.data.armatures.new('rig'); rig = bpy.data.objects.new('rig', ar); S.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode='EDIT')
for name, a, b in bones: e = ar.edit_bones.new(name); e.head = Vector(a * 10); e.tail = Vector(b * 10)
bpy.ops.object.mode_set(mode='OBJECT'); [x.select_set(False) for x in S.objects]; ob.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig; print(bpy.ops.object.parent_set(type='ARMATURE_AUTO'))
ALL = NAMES + ['forearm-0', 'forearm-1', 'forearm-2', 'forearm-3']; W = np.zeros((len(P), len(ALL))); fore = np.zeros(len(P)); gi = {g.index: g.name for g in ob.vertex_groups}
for i, v in enumerate(me.vertices):
    for g in v.groups:
        if gi[g.group] == 'forearm': fore[i] += g.weight
        else: W[i, NAMES.index(gi[g.group])] += g.weight
print('points without any bone', int(((W.sum(1) + fore) < 1e-4).sum()))
# smooth the weights a little over the surface, so joints bend round
import scipy.sparse as sp
E = np.vstack([sq[:, [a, (a + 1) % 4]] for a in range(4)]); A = sp.coo_matrix((np.ones(len(E)), (E[:, 0], E[:, 1])), (len(P), len(P))).tocsr(); A = ((A + A.T) > 0).astype(float); A = sp.diags(1 / np.maximum(np.asarray(A.sum(1)).ravel(), 1)) @ A
X = np.c_[W, fore]
for _ in range(6): X = 0.5 * X + 0.5 * (A @ X)
W, fore = X[:, :-1], X[:, -1]
# the forearm turns gradually from the elbow to the wrist: four bones along it share its weight
axis = PTS[0] - ELBOW; L = np.linalg.norm(axis); t = np.clip((P - ELBOW) @ axis / L ** 2, 0, 1) * 3
for k in range(4): W[:, 25 + k] = fore * np.clip(1 - np.abs(t - k), 0, 1)
W /= W.sum(1, keepdims=True); top = np.argsort(-W, 1)[:, :4]; w4 = np.take_along_axis(W, top, 1); w4 /= w4.sum(1, keepdims=True); print('weight lost to the limit of four bones: largest', (1 - np.take_along_axis(W, top, 1).sum(1)).max().round(3))

# ---- one point per place in the picture ----
def split(q, uv):
    k = np.c_[q.reshape(-1), np.round(uv.reshape(-1, 2) * 1e5)].astype(np.int64); u, first, inv = np.unique(k, axis=0, return_index=True, return_inverse=True); inv = inv.ravel().reshape(-1, 4); return u[:, 0], uv.reshape(-1, 2)[first], np.vstack([inv[:, [0, 1, 2]], inv[:, [0, 2, 3]]])
vi, uv, F = split(sq, st); hi, huv, HF = split(hq, ht)
np.savez_compressed(out, P=P[vi], N=sn[vi] @ R.T, UV=uv, F=F, joints=top[vi], weights=w4[vi], HP=loc(hv)[hi], HN=hn[hi] @ R.T, HUV=huv, HF=HF, J=np.vstack([PTS, [ELBOW + axis * k / 3 for k in range(4)]]), names=np.array(ALL), elbow=ELBOW, shoulder=SHOULDER,
    armP=loc(arm[0]), armN=arm[1] @ R.T, armQ=arm[2])
print('drawn', len(vi), 'points', len(F), 'triangles; fine', len(hi), len(HF), '; forearm', round(L, 3), 'm, upper arm', round(float(np.linalg.norm(ELBOW - SHOULDER)), 3))
