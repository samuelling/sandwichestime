#!/usr/bin/env python3
"""The house's geometry for the page: one draw per material and region, with the light of vertex-lit things in it.

    python3 tools/blender/export_house.py BAKEDIR RAW        # writes RAW.bin and RAW.json; BAKEDIR is from bake_house.py; next: node tools/pack_house.mjs RAW assets/house

A draw is a run of vertices and triangles with one material. `ranges` says which triangles belong to which object: the page makes
its (unseen) targets for gaze and for things to stand on from them. Triangles nobody can ever see are left out.
"""
import bpy, os, sys, json
import numpy as np
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import house_data as H
from house_data import Pile, base, how, kinds, FROM_BLENDER
bake, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]); bpy.ops.wm.open_mainfile(filepath=os.path.join(bake, 'house_uv.blend'))
obs = H.meshes(); seen = np.load(os.path.join(bake, 'seen.npz')); vx = np.load(os.path.join(bake, 'vertex.npz'), allow_pickle=True)
SHELL = ('walls', 'ceiling', 'floor', 'cornice', 'skirting'); info = {}
def region(o):
    if o.get('group') == 'wall': return 'wall'
    if base(o) in SHELL: return 'shell'
    c = sum((FROM_BLENDER @ (o.matrix_world @ Vector(b)) for b in o.bound_box), Vector()) / 8
    return 'wall' if c.z < -0.3 else 'hall' if c.z > 3.08 else 'right' if c.x > 0.55 else 'left' if c.x < -1.85 else 'rear'
for o in obs: info[o.name] = dict(name=o.name, aoi=o.get('aoi', base(o)), support=int(o.get('support', 0)), moves=o.get('moves', ''), furnishing=int(o.get('furnishing', 0)), region=region(o), light=how(o), group=o.get('group'), model=o.get('model', ''))

# ---- which triangles can be seen (a triangle stays if anything that touches it is seen)
def visible(pile):
    r = np.concatenate([seen[n][pile.poly[pile.ob == i]] for i, n in enumerate(pile.obs)]) if len(pile) else np.zeros(0, int); q = np.round(pile.P.reshape(-1, 3) * 2000).astype(np.int64); _, inv = np.unique(q, axis=0, return_inverse=True); inv = inv.ravel().reshape(-1, 3); best = np.zeros(inv.max() + 1, np.int8)
    np.maximum.at(best, inv.ravel(), np.repeat(r, 3)); return best[inv].max(1) > 0
draws = []
def draw(pile, X, F, light, extra=None):
    """Split by material, region, what moves; keep each object's triangles together."""
    names = pile.obs; reg = np.array([info[n]['region'] for n in names])[pile.ob]; mov = np.array([info[n]['moves'] for n in names])[pile.ob]; m = pile.mat.astype(str); keys = np.char.add(np.char.add(np.char.add(m, '|'), reg), np.char.add('|', mov))
    for k in sorted(set(keys)):
        t = np.nonzero(keys == k)[0]; t = t[np.argsort(pile.ob[t], kind='stable')]; f = F[t]; u, inv = np.unique(f.ravel(), return_inverse=True); material, region_, moves = k.split('|'); ob = pile.ob[t]; r = []
        for i in dict.fromkeys(ob.tolist()): w = np.nonzero(ob == i)[0]; r.append([names[i], int(w[0]), int(len(w))])
        d = dict(material=material, region=region_, moves=moves, light=light, ranges=r, X=X[u], F=inv.ravel().reshape(-1, 3).astype(np.int32))
        if extra is not None and d['light'] == 'vertex': d['rest'], d['direct'], d['sunny'] = (q[u] for q in extra)
        draws.append(d)
ALL = Pile(obs); ALL.seen = visible(ALL); KIND = kinds(ALL); GROUP = np.array([o.get('group') for o in obs])[ALL.ob]
import copy; part = lambda w: copy.copy(ALL).keep(np.nonzero(w)[0])
CUT = np.unique(part(KIND == 'vertex').edges())      # what is lit per vertex is cut finer; its neighbours are cut in the same places, or cracks would show
for light, w in (('wall', np.isin(KIND, ('map', 'splash')) & (GROUP == 'wall')), ('room', (KIND == 'map') & (GROUP == 'room')), ('none', KIND == 'none')): P = part(w); n = len(P); P.split(H.LONGEST, only=np.isin(P.edges(), CUT)) if light in ('wall', 'room') else P; P.keep(P.seen); X, F = P.weld(); draw(P, X, F, light); print(light, n, '->', len(P), 'triangles,', len(X), 'vertices')
P = part(KIND == 'vertex').split(H.LONGEST); assert P.obs == list(vx['obs']) and len(P) == len(vx['F']) and (P.ob == vx['ob']).all(); n = len(P); w = P.seen; F = vx['F'][w]; P.keep(w); draw(P, vx['X'], F, 'vertex', (vx['rest'], vx['direct'], vx['sunny'].astype(np.float32))); print('vertex', n, '->', len(P), 'triangles')
meta, at = [], 0
with open(out + '.bin', 'wb') as f:
    for d in draws:
        d['vertices'], d['triangles'] = len(d['X']), len(d['F'])
        for k in ('X', 'F', 'rest', 'direct', 'sunny'):
            if k in d: b = d.pop(k); b = b.astype('<i4' if k == 'F' else '<f4').tobytes(); f.write(b); d[k] = [at, len(b)]; at += len(b)
        meta.append(d)
sun = bpy.data.objects['sun']; dirn = FROM_BLENDER.to_3x3() @ (sun.matrix_world.to_3x3() @ Vector((0, 0, 1))); lamps = {o.name: dict(color=list(o.data.color), energy=o.data.energy, at=list(FROM_BLENDER @ o.matrix_world.translation), size=[o.data.size, o.data.size_y] if o.data.type == 'AREA' else None) for o in bpy.context.scene.objects if o.type == 'LIGHT'}
used = {r[0] for d in meta for r in d['ranges']}
json.dump(dict(draws=meta, objects={k: v for k, v in info.items() if k in used}, lamps=lamps, sun=dict(dir=list(dirn), color=list(sun.data.color), energy=sun.data.energy, angle=sun.data.angle)), open(out + '.json', 'w'))
print('draws', len(meta), 'triangles', sum(d['triangles'] for d in meta), 'vertices', sum(d['vertices'] for d in meta))
