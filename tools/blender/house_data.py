"""The house as plain arrays: the same vertices are used to work out the light (bake_house.py) and by the page (export_house.py).

Every triangle gets its light in one of these ways (`kinds`):
  map     from a lightmap ('wall': the counter wall, or 'room'), through the texture layer 'Light'
  splash  the same, for the tiles: from one flat chart in front of them
  vertex  per vertex: scans, cloth, small shapely things, and all that is too slim for a lightmap (mouldings, the edges of panels: marked
          `slim` when the lightmaps are laid out); and metal, which only mirrors, but has to know how dark it is where it is
  none    glass and lamps
"""
import bpy, bmesh, os, sys, math
import numpy as np
from mathutils import Vector, Matrix
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit_lib import TO_BLENDER, FROM_BLENDER

METAL = {'brass', 'steel', 'steel_satin', 'steel_brushed', 'chrome', 'iron_black'}; GLASS = {'glass', 'glass_shelf', 'plastic_clear', 'picture_glass', 'glass_smoked'}; GLOW = {'lamp_strip', 'lamp_down', 'glass_opal'}
SPLASH = ('tiles', 'grout', 'sealant')      # share one flat chart, the plane of the wall
VERTEX = ('soap', 'outlet_plate', 'switch_plate', 'radiator', 'dresser_ware', 'apron', 'apron_straps', 'tea_towel', 'tea_towel_loop', 'table_runner', 'peg_rail', 'downlight_0', 'downlight_1', 'downlight_2', 'strainer', 'tap', 'blind_back', 'blind_side', 'gasket')
OPEN = ('cupboard', 'cupboard_floor', 'cupboard_shelf', 'fridge', 'fridge_inside', 'drawer_well', 'drawer', 'drawer_bottom')      # what is seen when the doors are open and the drawer is out
OUT = 0.42      # how far the drawer comes out
STRIPS = ('cornice', 'skirting', 'hall_trim', 'door_frame')      # long mouldings: lit per vertex, too
SLIM = 10      # pieces of a lightmap must be this many texels wide
LONGEST = 0.07      # edges of what is lit per vertex (m), near the participant; longer farther off
base = lambda o: o.name.split('.')[0]
mat = lambda m: m.name.split('.')[0] if m else ''
def how(o):
    if o.get('group') == 'scan' or base(o) in VERTEX: return 'vertex'
    return 'splash' if base(o) in SPLASH else 'map'
def kinds(pile):
    k = np.array([how(bpy.data.objects[n]) for n in pile.obs], object)[pile.ob] if len(pile) else np.zeros(0, object); k[(k == 'map') & pile.slim] = 'vertex'; m = pile.mat.astype(str); k[np.isin(m, list(METAL))] = 'vertex'; k[np.isin(m, list(GLASS | GLOW))] = 'none'; return k.astype(str)
def meshes(): return [o for o in bpy.context.scene.objects if o.type == 'MESH' and o.get('group') and not o.get('proxy')]

def corners(o, dg, shift=None):
    """One object: per triangle corner position, normal, uv, light uv, tint (app coordinates), and per triangle its material and flat polygon."""
    e = o.evaluated_get(dg); me = e.to_mesh(); me.calc_loop_triangles(); nt = len(me.loop_triangles)
    L = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get('loops', L); mi = np.empty(nt, np.int32); me.loop_triangles.foreach_get('material_index', mi); pi = np.empty(nt, np.int32); me.loop_triangles.foreach_get('polygon_index', pi)
    vi = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', vi); co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    no = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get('vector', no); no = no.reshape(-1, 3)
    def layer(name, default):
        l = me.uv_layers.get(name) or (me.uv_layers[0] if default and len(me.uv_layers) else None)
        if l is None: return np.zeros((nt * 3, 2), np.float32)
        q = np.empty(len(me.loops) * 2, np.float32); l.data.foreach_get('uv', q); return q.reshape(-1, 2)[L]
    U, UL = layer('UVMap', True), layer('Light', False); T = np.zeros((nt * 3, 2), np.float32); t = me.color_attributes.get('tint')
    if t is not None: q = np.empty(len(t.data) * 4, np.float32); t.data.foreach_get('color', q); q = q.reshape(-1, 4); T = (q[L] if t.domain == 'CORNER' else q[vi[L]])[:, :2]
    M = np.array(FROM_BLENDER @ o.matrix_world, np.float64); R = M[:3, :3]; P = co[vi[L]] @ R.T + M[:3, 3]; N = no[L] @ np.linalg.inv(R); N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    if shift: P = P + np.array(shift)
    P, N, U, UL, T = (x.reshape(nt, 3, -1) for x in (P, N, U, UL, T))
    if np.linalg.det(R) < 0: P, N, U, UL, T = (x[:, ::-1] for x in (P, N, U, UL, T))
    slim = np.zeros(len(me.polygons), bool); q = me.attributes.get('slim'); q and q.data.foreach_get('value', slim)
    names = [mat(m) for m in o.data.materials] or ['']; e.to_mesh_clear(); return dict(slim=slim[pi], P=P.astype(np.float32), N=N.astype(np.float32), U=U, UL=UL, T=T, mat=np.array(names, object)[np.minimum(mi, len(names) - 1)], poly=pi)

class Pile:
    """Objects heaped into one: triangles with corners, material names, and the object each belongs to."""
    def __init__(self, obs, shift=lambda o: None):
        dg = bpy.context.evaluated_depsgraph_get(); C = [corners(o, dg, shift(o)) for o in obs]; self.obs = [o.name for o in obs]
        for k in ('P', 'N', 'U', 'UL', 'T', 'mat', 'poly', 'slim'): setattr(self, k, np.concatenate([c[k] for c in C]) if C else np.zeros((0, 3, 3)))
        self.ob = np.concatenate([np.full(len(c['P']), i, np.int32) for i, c in enumerate(C)]) if C else np.zeros(0, np.int32); self.seen = np.ones(len(self.ob), bool)
    def __len__(self): return len(self.P)
    def keep(self, w):
        for k in ('P', 'N', 'U', 'UL', 'T', 'mat', 'poly', 'slim', 'ob', 'seen'): setattr(self, k, getattr(self, k)[w])
        return self
    def split(self, longest, only=None):
        """Cut edges longer than that (m; more, farther from the participant) in half until there are none, for light that is stored per vertex.
        Both triangles at an edge cut it in the same places. only: (n, 3), the edges (corner i to i + 1) that may be cut at all."""
        I = np.eye(3); m = [(I[i] + I[(i + 1) % 3]) / 2 for i in range(3)]; coarse = np.array([2.0 if base(bpy.data.objects[n]) in STRIPS else 1.0 for n in self.obs]); eye = np.array((0.0, 1.5, 0.35), np.float32); only = None if only is None else only.copy()
        for _ in range(8):
            A, B = self.P, self.P[:, (1, 2, 0)]; far = np.linalg.norm((A + B) / 2 - eye, axis=2); e = np.linalg.norm(B - A, axis=2) > longest * np.maximum(1.0, far / 0.8) * coarse[self.ob][:, None]
            if only is not None: e &= only
            if not e.any(): break
            code = e @ np.array([1, 2, 4]); src, tri, on_edge = [], [], []      # new corners as weights of the old three
            for c in range(8):
                w = np.nonzero(code == c)[0]
                if not len(w): continue
                on = [i for i in range(3) if c >> i & 1]
                if c == 0: T = [I]
                elif len(on) == 1: i = on[0]; T = [np.array([I[i], m[i], I[(i + 2) % 3]]), np.array([m[i], I[(i + 1) % 3], I[(i + 2) % 3]])]
                elif len(on) == 2: i = next(i for i in range(3) if i not in on); a, b, d = I[i], I[(i + 1) % 3], I[(i + 2) % 3]; p, q = m[(i + 1) % 3], m[(i + 2) % 3]; T = [np.array([p, d, q]), np.array([a, b, p]), np.array([a, p, q])]
                else: T = [np.array([I[0], m[0], m[2]]), np.array([m[0], I[1], m[1]]), np.array([m[2], m[1], I[2]]), np.array([m[0], m[1], m[2]])]
                for t in T: src.append(w); tri.append(np.repeat(t[None], len(w), 0)); on_edge.append(np.repeat(np.array([[next((i for i in range(3) if t[k, (i + 2) % 3] == 0 and t[(k + 1) % 3, (i + 2) % 3] == 0), 3) for k in range(3)]]), len(w), 0))      # which old edge a new one lies on (3: none)
            src = np.concatenate(src); tri = np.concatenate(tri); on_edge = np.concatenate(on_edge); o = np.argsort(src, kind='stable'); src, tri, on_edge = src[o], tri[o], on_edge[o]
            if only is not None: only = np.take_along_axis(np.concatenate([only, np.zeros((len(only), 1), bool)], 1)[src], on_edge, 1)
            for k in ('P', 'N', 'U', 'UL', 'T'): setattr(self, k, np.einsum('nij,njk->nik', tri, getattr(self, k)[src]).astype(np.float32))
            self.N /= np.maximum(np.linalg.norm(self.N, axis=2, keepdims=True), 1e-9)
            for k in ('mat', 'poly', 'slim', 'ob', 'seen'): setattr(self, k, getattr(self, k)[src])
        return self
    def edges(self):
        """Every triangle's three edges as numbers, the same for the same two places."""
        Q = np.round(self.P * 1e4).astype(np.int64) + (1 << 19); K = (Q[..., 0] << 40) | (Q[..., 1] << 20) | Q[..., 2]; L = K[:, (1, 2, 0)]; return np.minimum(K, L) * 1000003 ^ np.maximum(K, L)
    def area(self): return np.linalg.norm(np.cross(self.P[:, 1] - self.P[:, 0], self.P[:, 2] - self.P[:, 0]), axis=1) / 2
    def weld(self):
        """Corners that are the same in every way become one vertex -> (columns, faces)."""
        n = len(self.P) * 3; X = np.concatenate([self.P.reshape(n, 3), self.N.reshape(n, 3), self.U.reshape(n, 2), self.UL.reshape(n, 2), self.T.reshape(n, 2)], 1); Q = np.round(X * np.array([2e5] * 3 + [500] * 3 + [2e4] * 2 + [1e5] * 2 + [255] * 2)).astype(np.int64)
        Q = np.concatenate([Q, np.repeat(self.ob, 3)[:, None]], 1); h = np.ascontiguousarray(Q).view(np.dtype((np.void, Q.dtype.itemsize * Q.shape[1]))).ravel(); _, first, inv = np.unique(h, return_index=True, return_inverse=True)
        order = np.argsort(first); rank = np.empty(len(order), np.int64); rank[order] = np.arange(len(order)); return X[first[order]].astype(np.float32), rank[inv.ravel()].reshape(-1, 3).astype(np.int32)

def to_mesh(name, pile, materials=None):
    """A Blender object with exactly these vertices (for baking)."""
    X, F = pile.weld(); me = bpy.data.meshes.new(name); nv, nt = len(X), len(F); me.vertices.add(nv); me.loops.add(nt * 3); me.polygons.add(nt)
    B = np.array(TO_BLENDER.to_3x3()); me.vertices.foreach_set('co', (X[:, :3] @ B.T).astype(np.float32).ravel()); me.loops.foreach_set('vertex_index', F.ravel()); me.polygons.foreach_set('loop_start', np.arange(0, nt * 3, 3, dtype=np.int32))
    names = sorted(set(pile.mat)); at = {n: i for i, n in enumerate(names)}
    for n in names: me.materials.append(bpy.data.materials.get(n))
    me.polygons.foreach_set('material_index', np.array([at[m] for m in pile.mat], np.int32)); me.polygons.foreach_set('use_smooth', np.ones(nt, bool))
    for ln, c in (('UVMap', 6), ('Light', 8)): l = me.uv_layers.new(name=ln); l.data.foreach_set('uv', X[F.ravel(), c:c + 2].ravel())
    t = me.color_attributes.new('tint', 'BYTE_COLOR', 'POINT'); q = np.ones((nv, 4), np.float32); q[:, :2] = X[:, 10:12]; q[:, 2] = 0; t.data.foreach_set('color', q.ravel())
    me.uv_layers['UVMap'].active_render = True; me.update(); me.validate(); me.normals_split_custom_set_from_vertices((X[:, 3:6] @ B.T).astype(np.float64).tolist()); o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o, X, F

# ------------------------------------------------------------------ what can be seen
SEAT = [(x, y, z) for x in (-0.35, 0.0, 0.35) for y in (1.25, 1.62) for z in (0.22, 0.6)]
WALK = [(x, y, z) for x in (-2.25, -1.2, 0.0, 1.0, 1.55) for y in (0.35, 1.0, 1.6, 2.2) for z in (0.3, 1.0, 1.7, 2.7)] + [(-0.2, 1.6, 4.2), (0.1, 0.8, 3.6)]
class Eyes:
    """Which triangles are seen from the participant's place (2), from anywhere in the room (1), or never (0). blockers: (n, 3, 3) triangles."""
    def __init__(self, blockers):
        from embreex import rtcore_scene as rs; from embreex.mesh_construction import TriangleMesh
        self.s = rs.EmbreeScene(); self.m = TriangleMesh(self.s, np.ascontiguousarray(blockers.astype(np.float32)))
    def see(self, p, n, eyes):
        """p: points, n: their normals -> seen from any of the eyes?"""
        out = np.zeros(len(p), bool); o = p + n * 0.0008
        for e in eyes:
            d = np.array(e, np.float32) - o; w = (d * n).sum(1) > 1e-4 * np.linalg.norm(d, axis=1); w &= ~out; i = np.nonzero(w)[0]
            if not len(i): continue
            D = d[i]; dist = np.linalg.norm(D, axis=1); hit = self.s.run(np.ascontiguousarray(o[i].astype(np.float32)), np.ascontiguousarray((D / dist[:, None]).astype(np.float32)), dists=np.ascontiguousarray((dist - 0.002).astype(np.float32)), query='OCCLUDED'); out[i[np.asarray(hit) < 0]] = True
        return out
    def rate(self, P, rng=np.random.default_rng(1)):
        """P: (n, 3, 3) triangles, wound counter-clockwise."""
        nt = len(P); N = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); A = np.linalg.norm(N, axis=1); N = N / np.maximum(A, 1e-12)[:, None]; k = np.clip((A / 2 / 0.004).astype(int), 0, 60) + 4; t = np.repeat(np.arange(nt), k); r = rng.random((len(t), 2)); f = r.sum(1) > 1; r[f] = 1 - r[f]
        s = np.concatenate([[0], np.cumsum(k)[:-1]]); r[s] = (1 / 3, 1 / 3); r[s + 1] = (0.04, 0.04); r[s + 2] = (0.92, 0.04); r[s + 3] = (0.04, 0.92); p = P[t, 0] + (P[t, 1] - P[t, 0]) * r[:, :1] + (P[t, 2] - P[t, 0]) * r[:, 1:]; out = np.zeros(nt, np.int8); n = N[t]
        w = self.see(p, n, WALK); np.maximum.at(out, t[w], 1); w = self.see(p, n, SEAT); np.maximum.at(out, t[w], 2); return out
def solid(pile): return ~np.isin(pile.mat.astype(str), list(GLASS))
CLOTH = ('linen_', 'towel_')      # materials of cloth: a single sheet, drawn from both sides
def seen_from(P):
    """(n, 2): from how many places in the room each triangle's front is seen, and its back."""
    from embreex import rtcore_scene as rs; from embreex.mesh_construction import TriangleMesh
    s = rs.EmbreeScene(); TriangleMesh(s, np.ascontiguousarray(P.P.astype(np.float32))); N = np.cross(P.P[:, 1] - P.P[:, 0], P.P[:, 2] - P.P[:, 0]); N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12); C = P.P.mean(1); out = np.zeros((len(P), 2), np.int32)
    for e in WALK + SEAT:
        d = C - np.array(e, np.float32); d /= np.linalg.norm(d, axis=1, keepdims=True); f = (d * N).sum(1); w = np.nonzero(np.abs(f) > 0.05)[0]
        r = s.run(np.ascontiguousarray(np.repeat(np.array(e, np.float32)[None], len(w), 0)), np.ascontiguousarray(d[w].astype(np.float32)), query='INTERSECT', output=True); hit = w[r['primID'] == w]; out[hit, (f[hit] > 0).astype(int)] += 1
    return out
def right_way_out():
    """Turn faces round that show their backs to the room: the path tracer does not mind, the page does. Cloth is turned as a whole."""
    bpy.context.view_layer.update(); obs = [o for o in meshes() if o.get('group') != 'scan']; closed = Pile(meshes()); doors = [o.name for o in obs if o.get('moves') in ('cupboard_door', 'fridge_door')]; opened = Pile(meshes(), lambda o: (0, 0, OUT) if o.get('moves') == 'drawer' else None); opened.keep(~np.isin(np.array(opened.obs)[opened.ob], doors))
    score, turned = {}, {}
    for P in (closed, opened):
        q = seen_from(P); a = P.area()
        for i, n in enumerate(P.obs):
            w = P.ob == i
            if w.any(): k = P.poly[w].max() + 1; score[n] = score.get(n, 0) + np.pad(np.stack([np.bincount(P.poly[w], q[w, c] * a[w], k) for c in (0, 1)], 1), ((0, len(bpy.data.objects[n].data.polygons) - k), (0, 0)))
    for me in {o.data for o in obs}:
        S = sum(score[o.name] for o in obs if o.data == me and o.name in score); cloth = np.array([mat(m).startswith(CLOTH) for m in me.materials])[[p.material_index for p in me.polygons]] if len(me.materials) else np.zeros(len(me.polygons), bool)
        flip = S[:, 1] > S[:, 0]; flip[cloth] = S[cloth, 1].sum() > S[cloth, 0].sum()
        if flip.any(): b = bmesh.new(); b.from_mesh(me); b.faces.ensure_lookup_table(); bmesh.ops.reverse_faces(b, faces=[b.faces[i] for i in np.nonzero(flip)[0]]); b.to_mesh(me); b.free(); turned[me.name] = int(flip.sum())
    print('turned round:', turned)
