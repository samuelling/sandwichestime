#!/usr/bin/env python3
"""Work out the light in the house once, with a path tracer, for the page to use.

    python3 tools/blender/bake_house.py HOUSE.blend OUTDIR [--size 2048] [--spp 64] [--only unwrap,wall,room,vertex,probes,env] [--plain]

Values are irradiance / pi (what a white surface would show), linear, in the scene's own units. Numpy files in OUTDIR:
  wall, room   two lightmaps: the counter wall, and everything else
                 rest    RGB  light that has bounced at least once, from all lamps, and the two bulbs (pendant, hall) directly
                 direct  the sky through the window over the sink, the sky through the side window, the lamp under the shelf:
                         directly, one number each. Kept apart because things that move can stand in their way
                 sun     the same for the sun
  vertex       the same per vertex, for the scans, cloth and small shapely things
  probes       the same in the air, from six directions at the points of a grid, for things that move
  env_*.exr    what a mirror at a few places would see (panoramas), for reflections
house_uv.blend is the house with its lightmap coordinates. --plain: the room without its furnishing (after the full one, with a copy of
its house_uv.blend, atlas.json and seen.npz in OUTDIR; only room, probes and env are used).
"""
import bpy, bmesh, sys, os, math, argparse, time, json
import numpy as np
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import house_data as H
from house_data import TO_BLENDER, FROM_BLENDER, Pile, base, how, kinds, mat
DARK = H.METAL | H.GLASS | H.GLOW      # nothing of these in the lightmaps
ap = argparse.ArgumentParser(); ap.add_argument('blend'); ap.add_argument('out'); ap.add_argument('--size', type=int, default=2048); ap.add_argument('--spp', type=int, default=64); ap.add_argument('--only', default='unwrap,wall,room,vertex,probes,env'); ap.add_argument('--seen', help='seen.npz of an earlier layout: what could be seen then counts, so that the lightmaps stay as they were'); ap.add_argument('--passes', default='', help='only these (bounced, small, direct, sun, or none) are worked out again, the others kept: after a lamp has got stronger or weaker'); ap.add_argument('--plain', action='store_true')
a = ap.parse_args(sys.argv[1:]); os.makedirs(a.out, exist_ok=True); todo = a.only.split(','); T0 = time.time(); log = lambda *x: print(f'[{time.time() - T0:6.0f} s]', *x, flush=True); put = lambda file_, **k: np.savez_compressed(os.path.join(a.out, file_), **k)
UVB = os.path.join(a.out, 'house_uv.blend'); bpy.ops.wm.open_mainfile(filepath=os.path.abspath(a.blend if 'unwrap' in todo else UVB)); S = bpy.context.scene
if a.plain: [bpy.data.objects.remove(o) for o in list(S.objects) if o.get('furnishing')]

# ------------------------------------------------------------------ unwrapping
def charts(bm, W, limit):
    """Cut a mesh into pieces that are flat or nearly so -> [(faces, {vertex: (u, v) in metres})]: from the largest face outwards, as long
    as the surface stays within `limit` degrees of it, then flattened along that face's normal."""
    bm.faces.ensure_lookup_table(); N = [(W @ f.normal).normalized() for f in bm.faces]; done = [False] * len(bm.faces); cl = math.cos(math.radians(limit)); out = []
    for f0 in sorted(bm.faces, key=lambda f: -f.calc_area()):
        if done[f0.index]: continue
        n = N[f0.index]; done[f0.index] = True; st = [f0]; isl = []
        while st:
            f = st.pop(); isl.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if not done[g.index] and N[g.index].dot(n) > cl: done[g.index] = True; st.append(g)
        def flatten(isl):
            t = Vector((0, 0, 1)) if abs(n.z) < 0.9 else Vector((1, 0, 0)); u = (t - n * t.dot(n)).normalized(); v = n.cross(u); vs = list({w for f in isl for w in f.verts}); P = np.array([((W @ w.co).dot(u), (W @ w.co).dot(v)) for w in vs]); q = P
            if len(P) > 3:      # turned so that it fills its rectangle best
                ang = np.radians(np.arange(0, 90, 2.0)); c, s = np.cos(ang), np.sin(ang); x = P[:, :1] * c + P[:, 1:] * s; y = P[:, 1:] * c - P[:, :1] * s; area = np.ptp(x, 0) * np.ptp(y, 0); k = int(np.argmin(area)); k = 0 if area[0] < 1.03 * area[k] else k; q = np.stack([x[:, k], y[:, k]], 1)
            return isl, {w: tuple(p) for w, p in zip(vs, q)}, float(np.prod(np.ptp(q, 0)))
        one = flatten(isl)
        if len(isl) > 1 and one[2] > 0.3 and sum(f.calc_area() for f in isl) < 0.3 * one[2]: out += [flatten([f])[:2] for f in isl]      # a frame that runs around the room: one piece per side
        else: out.append(one[:2])
    return out
def pack(rects, size, gap):
    """Skyline packing of (w, h) in pixels into size x size -> [(x, y, turned)] or None."""
    sky = np.zeros(size, int); order = sorted(range(len(rects)), key=lambda i: -max(rects[i])); at = [None] * len(rects)
    for i in order:
        best = None
        for turned in (False, True):
            w, h = (rects[i][1], rects[i][0]) if turned else rects[i]; w, h = w + gap, h + gap
            if w > size: continue
            step = 1 if w > 24 else 2; tops = np.lib.stride_tricks.sliding_window_view(sky, w)[::step].max(1); waste = tops + h * 0.5; j = int(np.argmin(waste)); y = int(tops[j])
            if y + h <= size and (best is None or waste[j] < best[0]): best = (waste[j], j * step, y, turned, w, h)
        if best is None: return None
        _, x, y, turned, w, h = best; sky[x:x + w] = y + h; at[i] = (x, y, turned)
    return at

def unwrap(group, obs, size, rated):
    import counter_wall as CW
    K = CW.K; splash = None
    if group == 'wall':      # tiles and grout share one flat chart: the plane of the wall
        bm = bmesh.new(); x0, x1, y0, y1, z = K['x0'] - 0.01, K['x1'] + 0.02, K['Y'] - 0.004, 1.955, max((FROM_BLENDER @ (o.matrix_world @ v.co)).z for o in H.meshes() if base(o) == 'tiles' for v in o.data.vertices) + 0.0008; bm.faces.new([bm.verts.new(TO_BLENDER @ Vector(p)) for p in ((x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z))]); me = bpy.data.meshes.new('splash'); bm.to_mesh(me); bm.free()
        splash = bpy.data.objects.new('splash', me); S.collection.objects.link(splash); me.materials.append(bpy.data.materials['glaze']); splash.hide_render = True
        for k, v in dict(group='wall', density=1.5, proxy=1, box=[x0, x1, y0, y1]).items(): splash[k] = v
        for v in ('visible_diffuse', 'visible_glossy', 'visible_shadow', 'visible_transmission', 'visible_camera'): setattr(splash, v, False)
        obs = obs + [splash]
    data = []
    for o in obs:
        if o.data.users > 1: o.data = o.data.copy()
        me = o.data; me.uv_layers.get('Light') or me.uv_layers.new(name='Light'); bm = bmesh.new(); bm.from_mesh(me); uv = bm.loops.layers.uv['Light']; slim = bm.faces.layers.bool.new('slim'); names = [mat(m) for m in me.materials]; own = rated.get(o.name)
        for isl, at in charts(bm, o.matrix_world.to_3x3(), 40 if base(o) in ('cornice', 'skirting', 'hall_trim', 'door_frame') else 72):
            seen = 2 if o is splash else max(int(own[f.index]) for f in isl)
            if seen == 0 or all(names[f.material_index] in DARK for f in isl):
                for f in isl:
                    for l in f.loops: l[uv].uv = (0, 0)
                continue
            c = [FROM_BLENDER @ (o.matrix_world @ v.co) for v in at]; c.append(sum(c, Vector()) / len(c)); d = min(max(0.35, (q - Vector((0, 1.5, 0.35))).length) for q in c); far = min(1.0, max(0.42, 1.5 / d))
            P = np.array(list(at.values())); s = o.get('density', 1.0) * far * (1.0 if seen == 2 else 0.55); lo = P.min(0)
            for f in isl:
                for l in f.loops: l[uv].uv = at[l.vert]
            data.append([o, isl, lo, s, (P.max(0) - lo) * s, bm])
        data.append([o, None, None, 0, None, bm])
    I = [d for d in data if d[1] is not None]; log(group, 'islands', len(I), 'weighted area %.1f m2' % sum(d[4][0] * d[4][1] for d in I)); lo, hi, best = 0.0006, 0.05, None
    for _ in range(10):      # the finest texel that fits
        t = math.sqrt(lo * hi); R = [(max(1, math.ceil(d[4][0] / t)) + 1, max(1, math.ceil(d[4][1] / t)) + 1) for d in I]; at = pack(R, size, 3) if sum((w + 3) * (h + 3) for w, h in R) < size * size else None
        if at: best = (t, at); hi = t
        else: lo = t
    t, at = best; log(group, 'texel %.2f mm (at density 1)' % (t * 1000))
    for d, (x, y, turned) in zip(I, at):
        o, isl, lo_, s, wh, bm = d; uv = bm.loops.layers.uv['Light']; k = s / t
        if base(o) in H.STRIPS or (min(wh) / t < H.SLIM and o is not splash):      # (it keeps its place in the picture, but is lit per vertex)
            for f in isl: f[bm.faces.layers.bool['slim']] = True
        for f in isl:
            for l in f.loops: p = ((l[uv].uv.x - lo_[0]) * k + 2.0, (l[uv].uv.y - lo_[1]) * k + 2.0); p = (p[1], p[0]) if turned else p; l[uv].uv = ((x + p[0]) / size, (y + p[1]) / size)
    for d in data:
        if d[1] is None: d[5].to_mesh(d[0].data); d[5].free()
    if splash:      # hand the flat chart on to the tiles: (x, y) on the wall -> texture
        me = splash.data; L = me.uv_layers['Light'].data; q = {}
        for p in me.polygons:
            for li in p.loop_indices: v = FROM_BLENDER @ me.vertices[me.loops[li].vertex_index].co; q[(round((v.x - x0) / (x1 - x0)), round((v.y - y0) / (y1 - y0)))] = L[li].uv.copy()
        o00, ex, ey = q[(0, 0)], q[(1, 0)] - q[(0, 0)], q[(0, 1)] - q[(0, 0)]
        for o in H.meshes():
            if base(o) not in H.SPLASH: continue
            me = o.data; Lt = me.uv_layers.get('Light') or me.uv_layers.new(name='Light')
            for l in me.loops: v = FROM_BLENDER @ (o.matrix_world @ me.vertices[l.vertex_index].co); Lt.data[l.index].uv = o00 + ex * ((v.x - x0) / (x1 - x0)) + ey * ((v.y - y0) / (y1 - y0))
    return t

if 'unwrap' in todo:
    # what can be seen at all, with everything shut or everything open
    all_ = [o for o in H.meshes() if o.get('group') in ('wall', 'room')]; P = Pile([o for o in H.meshes()]); solid = H.solid(P); names = np.array(P.obs)[P.ob]; kind = np.array([base(bpy.data.objects[n]) for n in P.obs])[P.ob]; moves = np.array([bpy.data.objects[n].get('moves', '') for n in P.obs])[P.ob]
    shut = H.Eyes(P.P[solid]).rate(P.P); Q = P.P.copy(); Q[moves == 'drawer', :, 2] += H.OUT; doors = np.isin(moves, ('cupboard_door', 'fridge_door')); open_ = H.Eyes(Q[solid & ~doors]).rate(Q); r = np.maximum(shut, np.minimum(open_, np.where(np.isin(kind, H.OPEN), 2, 0))); log('triangles', len(P), 'seen from the place', int((r == 2).sum()), 'from elsewhere', int((r == 1).sum()), 'never', int((r == 0).sum()))
    rated = {}
    for i, n in enumerate(P.obs): w = P.ob == i; q = np.zeros(max(P.poly[w].max() + 1, len(bpy.data.objects[n].data.polygons)), np.int8); np.maximum.at(q, P.poly[w], r[w]); rated[n] = q
    if a.seen: was = np.load(a.seen); rated.update({n: was[n] for n in was.files if n in rated and len(was[n]) == len(rated[n])})
    json.dump(dict(texel={g: unwrap(g, [o for o in all_ if o.get('group') == g and how(o) == 'map'], a.size, rated) for g in ('wall', 'room')}, size=a.size), open(os.path.join(a.out, 'atlas.json'), 'w'))
    put('seen.npz', **{n: q for n, q in rated.items()}); bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(UVB), compress=True); log('unwrapped')

# ------------------------------------------------------------------ light
S.render.engine = 'CYCLES'; C = S.cycles; C.device = 'CPU'; C.use_adaptive_sampling = False; C.max_bounces = 8; C.diffuse_bounces = 7; C.glossy_bounces = 2; C.transparent_max_bounces = 8; C.transmission_bounces = 4; C.caustics_reflective = C.caustics_refractive = False; C.sample_clamp_indirect = 6.0; C.use_denoising = False
if set(todo) & {'wall', 'room', 'vertex', 'probes'}:
    for m in bpy.data.materials:      # relief finer than a texel only makes the bake noisy
        if m.node_tree:
            for n in m.node_tree.nodes:
                if n.type == 'BSDF_PRINCIPLED':
                    for l in list(n.inputs['Normal'].links): m.node_tree.links.remove(l)
LAMPS = {o.name: (o, tuple(o.data.color)) for o in S.objects if o.type == 'LIGHT'}; RGB = dict(sky_back=(1, 0, 0), sky_side=(0, 1, 0), strip=(0, 0, 1))
# pass -> which lamps, which light, share of the samples. The three broad lamps are told apart by colour: one pass instead of three.
PASSES = dict(bounced=(list(LAMPS), {'INDIRECT'}, 1.0), small=(['pendant_bulb', 'hall_bulb'], {'DIRECT'}, 0.3), direct=(list(RGB), {'DIRECT'}, 0.6), sun=(['sun'], {'DIRECT'}, 0.3))
NEW = [p for p in a.passes.split(',') if p in PASSES] if a.passes else list(PASSES); WATTS = {n: o.data.energy for n, (o, c) in LAMPS.items()}
def kept(name):
    """The passes from last time, brought to what the lamps give now."""
    z = np.load(os.path.join(a.out, name + '_raw.npz')); was = json.loads(str(z['watts'])); f = {n: WATTS[n] / was[n] for n in WATTS}; out = {}
    for which in PASSES:
        if which in NEW: continue
        if which == 'direct': g = np.array([f[n] for n in RGB], np.float32)
        else: g = [f[n] for n in PASSES[which][0]]; assert max(g) < 1.02 * min(g), 'the lamps of this pass have changed by different amounts'; g = float(np.mean(g))
        out[which] = z[which].astype(np.float32) * g
    return out
SUN = np.array(LAMPS['sun'][1], np.float32); STRIP = np.array(LAMPS['strip'][1], np.float32)
def lamps(which):
    for n, (o, c) in LAMPS.items(): o.hide_render = n not in PASSES[which][0]; o.data.color = RGB[n] if which == 'direct' and n in RGB else c
def select(o): bpy.ops.object.select_all(action='DESELECT'); o.hide_viewport = False; o.select_set(True); bpy.context.view_layer.objects.active = o
def bake_image(o, w, h, which, spp):
    lamps(which); C.samples = max(8, int(spp * PASSES[which][2])); img = bpy.data.images.new('bake', w, h, float_buffer=True, alpha=False); img.colorspace_settings.name = 'Non-Color'; o.data.uv_layers.active = o.data.uv_layers['Light']
    for m in o.data.materials:
        t = m.node_tree; n = t.nodes.get('BAKE') or t.nodes.new('ShaderNodeTexImage'); n.name = 'BAKE'; n.image = img; [setattr(x, 'select', False) for x in t.nodes]; n.select = True; t.nodes.active = n
    select(o); bpy.ops.object.bake(type='DIFFUSE', pass_filter=PASSES[which][1], margin=0, use_clear=True, target='IMAGE_TEXTURES'); p = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(p); bpy.data.images.remove(img); return p.reshape(h, w, 4)[..., :3].copy()
def bake_points(P, N, which, spp, e=0.0005):
    """The light that falls on points P (app coordinates) of surfaces that look along N: tiny faces that nothing else sees take their place."""
    n, side = len(P), math.ceil(math.sqrt(len(P))); N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9); U = np.cross(np.where(np.abs(N[:, 1:2]) < 0.9, (0.0, 1.0, 0.0), (1.0, 0.0, 0.0)), N); U /= np.linalg.norm(U, axis=1, keepdims=True); V = np.cross(N, U)
    q = np.stack([P + e * (s_ * U + t_ * V) for s_, t_ in ((-1, -1), (1, -1), (1, 1), (-1, 1))], 1).reshape(-1, 3) @ np.array(TO_BLENDER.to_3x3()).T; me = bpy.data.meshes.new('points'); me.vertices.add(4 * n); me.loops.add(4 * n); me.polygons.add(n); me.vertices.foreach_set('co', q.astype(np.float32).ravel())
    me.loops.foreach_set('vertex_index', np.arange(4 * n, dtype=np.int32)); me.polygons.foreach_set('loop_start', np.arange(0, 4 * n, 4, dtype=np.int32)); x, y = np.arange(n) % side, np.arange(n) // side; uv = np.stack([np.stack([x * 2 + 0.1 + 1.8 * a1, y * 2 + 0.1 + 1.8 * b1], 1) for a1, b1 in ((0, 0), (1, 0), (1, 1), (0, 1))], 1) / (2 * side)
    me.uv_layers.new(name='Light').data.foreach_set('uv', uv.astype(np.float32).ravel()); m = bpy.data.materials.get('probe') or bpy.data.materials.new('probe'); me.materials.append(m); me.update(calc_edges=True); ob = bpy.data.objects.new('points', me); S.collection.objects.link(ob)
    try: m.use_nodes = True
    except Exception: pass
    for v in ('visible_diffuse', 'visible_glossy', 'visible_shadow', 'visible_transmission', 'visible_camera'): setattr(ob, v, False)
    out = bake_image(ob, 2 * side, 2 * side, which, spp).reshape(side, 2, side, 2, 3).mean((1, 3)).reshape(-1, 3)[:n]; bpy.data.objects.remove(ob); return out
def shell():
    """The house is made of sheets that are seen from inside. Black boards just behind them keep the daylight off what reaches through (the back of a
    moulding), which would otherwise count as standing in the sun."""
    x0, x1, z0, z1, y1 = -2.725, 1.725, -0.625, 5.3, 2.605; bm = bmesh.new()
    def board(axis, at, u0, u1, v0, v1, hole=None):
        P = lambda u, v: bm.verts.new(TO_BLENDER @ Vector({'x': (at, v, u), 'y': (u, at, v), 'z': (u, v, at)}[axis])); us, vs = [u0, u1], [v0, v1]
        if hole: us, vs = [u0, hole[0], hole[1], u1], [v0, hole[2], hole[3], v1]
        for i in range(len(us) - 1):
            for j in range(len(vs) - 1):
                if not (hole and i == 1 and j == 1): bm.faces.new([P(us[i], vs[j]), P(us[i + 1], vs[j]), P(us[i + 1], vs[j + 1]), P(us[i], vs[j + 1])])
    board('y', y1, x0 - 0.3, x1 + 0.3, z0 - 0.3, z1); board('z', z0, x0 - 0.3, x1 + 0.3, 0, y1, (0.66, 1.52, 1.08, 2.11)); board('x', x1, z0 - 0.3, z1, 0, y1, (1.18, 2.32, 0.88, 2.22)); board('x', x0, z0 - 0.3, z1, 0, y1)
    me = bpy.data.meshes.new('shell'); bm.to_mesh(me); bm.free(); o = bpy.data.objects.new('shell', me); S.collection.objects.link(o); m = bpy.data.materials.new('black'); me.materials.append(m)
    try: m.use_nodes = True
    except Exception: pass
    for n in m.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED': n.inputs['Base Color'].default_value = (0, 0, 0, 1); n.inputs['Specular IOR Level'].default_value = 0
    return o
def coverage(pile, size):
    """Which texels belong to something."""
    from PIL import Image, ImageDraw
    im = Image.new('L', (size, size), 0); d = ImageDraw.Draw(im); q = pile.UL * size - 0.5
    for t in q:
        if abs((t[1, 0] - t[0, 0]) * (t[2, 1] - t[0, 1]) - (t[2, 0] - t[0, 0]) * (t[1, 1] - t[0, 1])) > 1e-6: d.polygon([tuple(p) for p in t], fill=255, outline=255)
    return np.asarray(im) > 0
def dilate(x, ok, n, only=None):
    """Spread values into the texels around them that have none (only: where they may go) -> values, and where there are some now."""
    x = x.copy(); ok = ok.copy()
    for _ in range(n):
        s = np.zeros_like(x); c = np.zeros(ok.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)): r = np.roll(ok, (dy, dx), (0, 1)); s += np.roll(x, (dy, dx), (0, 1)) * r[..., None]; c += r
        new = ~ok & (c > 0) & (True if only is None else only); x[new] = s[new] / c[new][:, None]; ok |= new
    return x, ok
def lit(raw, ok):
    """Texels in the open. Where something else sits on a surface (tiles on a wall, a wall on a floor) it is dark, and that must not creep
    out at the edges: such places, and the texels next to them, take their light from their neighbours. So do the outermost texels of
    a piece, which are only half covered or touch the next wall, unless little else would be left."""
    from scipy.ndimage import binary_opening, binary_dilation, binary_erosion, gaussian_filter, label, maximum, uniform_filter
    q = np.ones((3, 3)); mean = lambda x, w, s_: gaussian_filter(x * w, s_, truncate=3) / np.maximum(gaussian_filter(w, s_, truncate=3), 1e-4)
    v = ((raw['bounced'].sum(-1) + raw['direct'].sum(-1)) * ok).astype(np.float32); dark = ok & (uniform_filter(v, 3) < 0.004 * np.maximum(uniform_filter(ok.astype(np.float32), 3), 0.1)); see = ok & ~binary_dilation(binary_opening(dark, q), q)
    # ... and what is much darker than all around it, right beside a hidden place: the light only just gets in there
    rim = binary_dilation(~see, q, iterations=8) & see; f = see.astype(np.float32); low = rim & (mean(v, f, 1.0) < 0.3 * mean(v, f, 12.0)); see &= ~binary_dilation(low & ~binary_opening(low, np.ones((6, 6))), q)      # (slivers only: a wide dark place is a dark place)
    piece, n = label(see, q); all_ = np.maximum(np.bincount(piece.ravel(), minlength=n + 1), 1); one, two = (binary_erosion(see, q, iterations=i) for i in (1, 2)); l1, l2 = (np.bincount(piece[c], minlength=n + 1) / all_ for c in (one, two))
    out = np.where((l2 > 0.7)[piece], two, np.where((l1 > 0.35)[piece], one, see))
    # A stray texel or two in a hidden corner are not a place in the open: their noise would spread over all that is hidden around them.
    bit, n = label(out, q); whole, m = label(ok, q); size = np.bincount(bit.ravel(), minlength=n + 1)[1:]; home = maximum(whole, bit, np.arange(1, n + 1)).astype(int); most = np.zeros(m + 1); np.maximum.at(most, home, size)
    out &= ~np.r_[False, (size < 60) & (size < 0.25 * most[home])][bit]; big = np.r_[False, (size >= 60) & (np.bincount(bit[binary_opening(out, q)], minlength=n + 1)[1:] > 0.9 * size)][bit]
    return out & (~big | binary_opening(out, q))      # (nor are single texels that stick out at an edge)
def soften(x, ok, sigma, slim=26):
    """A last bit of smoothing (4 mm). At the edge of a piece, and all over a narrow one, the noise filter has too little to go by, and
    clouds remain: those are averaged away along the edge (sigma, in texels). Piece by piece, so that nothing runs over into the next."""
    from scipy.ndimage import find_objects, gaussian_filter, gaussian_filter1d, label
    x = x.copy(); piece, n = label(ok, np.ones((3, 3)))
    def reach(m):      # how far it is to the piece's edge, along the rows
        k = np.arange(m.shape[1]); out = ~m; l = np.maximum.accumulate(np.where(out, k, -1), 1); r = np.minimum.accumulate(np.where(out, k, m.shape[1])[:, ::-1], 1)[:, ::-1]; return np.minimum(k - l, r - k)
    for i, (r, c) in enumerate(find_objects(piece), 1):
        m = piece[r, c] == i; f = m.astype(np.float32); X = x[r, c] * f[..., None]
        soft = lambda g: g(X) / np.maximum(g(f[..., None]), 1e-6)
        a = soft(lambda q: gaussian_filter(q, (1.1, 1.1, 0), mode='constant', truncate=3)); down, across = (soft(lambda q, k=k: gaussian_filter1d(q, sigma, axis=k, mode='constant', truncate=3)) for k in (0, 1))
        h, w = m.shape; near = lambda d: np.clip(1.25 - d / 10, 0, 1).astype(np.float32); side, end = near(reach(m)), near(reach(m.T).T)
        if min(h, w) <= slim: side, end = (np.ones_like(side), end) if h > w else (side, np.ones_like(end))
        if min(h, w) <= slim and max(h, w) > 2 * min(h, w): side, end = (side, 0 * end) if h > w else (0 * side, end)
        both = side * end; x[r, c] = np.where(m[..., None], down * (side - both)[..., None] + across * (end - both)[..., None] + 0.5 * (down + across) * both[..., None] + a * (1 - side - end + both)[..., None], x[r, c])
    return x
def fill(x, ok):
    """Smooth values where there are none: from ever coarser averages of the texels that have some."""
    v, w = [np.where(ok[..., None], x, 0).astype(np.float32)], [ok.astype(np.float32)]
    while len(w[-1]) > 1: h = len(w[-1]) // 2; v.append(v[-1].reshape(h, 2, h, 2, -1).sum((1, 3))); w.append(w[-1].reshape(h, 2, h, 2).sum((1, 3)))
    y = v[-1] / np.maximum(w[-1], 1e-6)[..., None]
    for V, W in zip(v[-2::-1], w[-2::-1]): W = np.minimum(W, 1)[..., None]; y = y.repeat(2, 0).repeat(2, 1); y = 0.25 * (y + np.roll(y, 1, 0) + np.roll(y, 1, 1) + np.roll(y, 1, (0, 1))); y = W * (V / np.maximum(W, 1e-6) if len(V) == len(x) else V / np.maximum(w[int(np.log2(len(x) // len(V)))], 1e-6)[..., None]) + (1 - W) * y
    return y
def calmed(x):
    """The noise filter, at two scales. At full size it takes some of the noise for a pattern: faint streaks on a bare wall. So wherever
    the light changes slowly it comes from a picture a quarter the size, which has sixteen times the samples per texel."""
    import pyoidn, cv2
    calm = lambda q: np.maximum(np.asarray(pyoidn.denoise(np.ascontiguousarray(q.astype(np.float32)), hdr=True, filter_type='RTLightmap')), 0); wide = lambda q, s: cv2.GaussianBlur(q.astype(np.float32), (0, 0), s)
    n = len(x); y = calm(x); c = np.maximum(cv2.resize(calm(x.reshape(n // 4, 4, n // 4, 4, -1).mean((1, 3))), (n, n), interpolation=cv2.INTER_CUBIC), 0); off = np.abs(wide(y, 2) - c).sum(-1) / np.maximum(c.sum(-1), 1e-3)
    w = wide(np.clip((0.05 - np.maximum(wide(off, 3), 0.7 * cv2.dilate(wide(off, 1), np.ones((5, 5))))) / 0.03, 0, 1), 2)[..., None]; return y * (1 - w) + c * w
def clean(x, see, ok, along=0):
    """see: texels in the open; ok: all that belong to something."""
    from scipy.ndimage import gaussian_filter      # (what lies between is filled smoothly first: the noise at the edges, spread outward, would pass for a pattern and stay)
    y = calmed(fill(x, see)); y = soften(y, see, along) if along else y
    y, have = dilate(y, see, 12, ok); f = ok.astype(np.float32); own = np.stack([gaussian_filter(x[..., k] * f, 1.5) for k in range(x.shape[-1])], -1) / np.maximum(gaussian_filter(f, 1.5), 1e-4)[..., None]; y = np.where((ok & ~have)[..., None], own, y)      # deep inside something it stays as dark as it is
    return dilate(y, ok, 6)[0]

def save_map(g, out, ok):
    put(g + '_raw.npz', watts=json.dumps(WATTS), ok=ok, **{k: v.astype(np.float16) for k, v in out.items()}); see = lit(out, ok); log(g, 'texels covered', round(ok.mean(), 3), 'in the open', round(see.mean(), 3))
    put(g + '.npz', rest=clean(out['bounced'] + out['small'], see, ok, 14).astype(np.float16), direct=clean(out['direct'], see, ok, 4).astype(np.float16), sun=clean(out['sun'] / SUN, see, ok)[..., 1].astype(np.float16))

# The house as a few heaps of triangles instead of 130 objects: what gets its light worked out, and all the rest around it.
# (Lamps are left out: they light the room through their light sources, not through their glowing faces.)
splash = bpy.data.objects.get('splash')
if set(todo) & {'wall', 'room', 'vertex'}:
    ALL = Pile(H.meshes()); ALL.keep(~np.isin(ALL.mat.astype(str), list(H.GLOW))); KIND = kinds(ALL); NAME = np.array(ALL.obs); GROUP = np.array([bpy.data.objects[n].get('group') for n in ALL.obs])[ALL.ob]; MOVES = np.array([bpy.data.objects[n].get('moves', '') for n in ALL.obs])[ALL.ob]; BASE = np.array([n.split('.')[0] for n in ALL.obs])[ALL.ob]
    import copy; part = lambda w: copy.copy(ALL).keep(np.nonzero(w)[0])
    for o in H.meshes(): o.hide_render = True
    grey = bpy.data.materials.new('grey_matt')      # metal takes no diffuse light; to learn how much would fall on it, it is baked as something that does
    try: grey.use_nodes = True
    except Exception: pass
    for n in grey.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED': n.inputs['Base Color'].default_value = (0.5, 0.5, 0.5, 1); n.inputs['Roughness'].default_value = 1.0
for g in ('wall', 'room'):
    if g not in todo: continue
    me = (KIND == 'map') & (GROUP == g); pile = part(me); full, X, F = H.to_mesh('bake_' + g, pile); around, _, _ = H.to_mesh('around', part(~me)); out = {} if len(NEW) == len(PASSES) else kept(g)
    for which in NEW: t = time.time(); out[which] = bake_image(full, a.size, a.size, which, a.spp); log(g, which, round(time.time() - t), 's, mean', np.round(out[which][out[which].sum(-1) > 0].mean(0), 3))
    ok = coverage(pile, a.size)
    if g == 'wall':
        ok |= coverage(Pile([splash]), a.size); splash.hide_render = False      # the tiles' light, on a sheet just in front of them that nothing else sees
        for which in NEW: x = bake_image(splash, a.size, a.size, which, a.spp); w = x.sum(-1) > 0; out[which][w] = x[w]
        splash.hide_render = True; log('tiles')
        # cupboard, fridge and drawer once more, standing open
        for o in (full, around): o.hide_render = True
        inner = me & np.isin(BASE, H.OPEN); door = np.isin(MOVES, ('cupboard_door', 'fridge_door')); slid = copy.copy(ALL); slid.P = ALL.P.copy(); slid.P[MOVES == 'drawer', :, 2] += H.OUT; pick = lambda w: copy.copy(slid).keep(np.nonzero(w)[0]); opened, _, _ = H.to_mesh('bake_open', pick(inner)); rest, _, _ = H.to_mesh('around_open', pick(~inner & ~door))
        for which in NEW: t = time.time(); out[which] = np.maximum(out[which], bake_image(opened, a.size, a.size, which, a.spp)); log('open', which, round(time.time() - t), 's')
        for o in (opened, rest): bpy.data.objects.remove(o)
    for o in (full, around): bpy.data.objects.remove(o)
    save_map(g, out, ok)

if 'vertex' in todo:
    me = KIND == 'vertex'; pile = part(me).split(H.LONGEST); own = pile.mat.copy(); X, F = pile.weld(); everything, _, _ = H.to_mesh('everything', part(np.ones(len(KIND), bool)))
    # each corner is moved a little way into the triangles it belongs to (2 mm at most) and off the surface: right in a corner, chance would decide
    # whether it is lit or stuck in the next wall
    T = X[F, :3]; D = np.zeros((len(X), 3)); C_ = np.zeros(len(X))
    for c in range(3):
        for o_ in (1, 2): d = T[:, (c + o_) % 3] - T[:, c]; l = np.linalg.norm(d, axis=1); np.add.at(D, F[:, c], d * (np.minimum(0.25 * l, 0.002) / np.maximum(l, 1e-9))[:, None])
        np.add.at(C_, F[:, c], 1)
    D /= np.maximum(C_, 1)[:, None]; D -= X[:, 3:6] * (D * X[:, 3:6]).sum(1, keepdims=True); AT = X[:, :3] + D + X[:, 3:6] * 0.0005; walls = shell(); log('vertices', len(X), 'triangles', len(F))
    # neighbours, also across seams (same place, about the same normal), to calm the noise a little
    q = np.concatenate([np.round(X[:, :3] * 4000), np.round(X[:, 3:6] * 2)], 1).astype(np.int64); _, same = np.unique(q, axis=0, return_inverse=True); same = same.ravel(); e = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]); e = np.unique(np.sort(same[e], 1), axis=0); e = np.concatenate([e, e[:, ::-1]]); k = same.max() + 1; share = np.bincount(same, minlength=k)
    def calm(v, w, times):
        v = np.stack([np.bincount(same, v[:, c], k) for c in range(3)], 1) / share[:, None]; n = np.bincount(e[:, 0], minlength=k); no = hidden.copy()
        for _ in range(12):      # corners stuck inside something else take the light of those next to them
            g = ~no[e[:, 1]]; c_ = np.bincount(e[g, 0], minlength=k); w_ = no & (c_ > 0)
            if not w_.any(): break
            v[w_] = np.stack([np.bincount(e[g, 0], v[e[g, 1], c], k) for c in range(3)], 1)[w_] / c_[w_][:, None]; no &= ~w_
        for _ in range(times): v = (1 - w) * v + w * np.stack([np.bincount(e[:, 0], v[e[:, 1], c], k) for c in range(3)], 1) / np.maximum(n, 1)[:, None]
        return v[same]
    if len(NEW) == len(PASSES): out = {}
    else: out = kept('vertex'); assert np.array_equal(np.load(os.path.join(a.out, 'vertex_raw.npz'))['X'], X), 'the shapes have changed'
    # cloth and leaves are thin: light on the other side comes through, and which side a scan calls the front is chance
    thin = np.zeros(len(X), bool); thin[F[np.array([m.startswith(('linen_', 'towel_')) or m.startswith('potted_plant') and not m.endswith('_pot') for m in own.astype(str)])].ravel()] = True
    for which in NEW:
        t = time.time(); q = bake_points(AT, X[:, 3:6], which, a.spp * 0.75).astype(np.float32); r = bake_points(AT[thin] - X[thin, 3:6] * 0.001, -X[thin, 3:6], which, a.spp * 0.75); q[thin] = 0.75 * np.maximum(q[thin], r) + 0.25 * np.minimum(q[thin], r); out[which] = q; log('vertex', which, round(time.time() - t), 's')
    put('vertex_raw.npz', watts=json.dumps(WATTS), X=X, **{n_: q.astype(np.float32) for n_, q in out.items()}); q = out['bounced'].sum(1) + out['direct'].sum(1); hidden = np.bincount(same, q, k) / share < 0.004; log('corners inside other things', int(hidden.sum()), 'of', int(k)); out = {n_: calm(q, *((0.5, 2) if n_ in ('bounced', 'small') else (0.4, 1))) for n_, q in out.items()}
    sunny = np.bincount(same, out['sun'].sum(1), k) / share > 0.02      # can the sun get there at all? (not where only a crack in the shapes lets it through)
    for _ in range(2): sunny |= np.bincount(e[:, 0], sunny[e[:, 1]].astype(float), k) > 0
    put('vertex.npz', X=X, F=F, ob=pile.ob, mat=own.astype(str), poly=pile.poly, obs=np.array(pile.obs), rest=(out['bounced'] + out['small']).astype(np.float32), direct=out['direct'].astype(np.float32), sun=(out['sun'] / SUN).mean(-1).astype(np.float32), sunny=sunny[same])
    for o in (everything, walls): bpy.data.objects.remove(o)
if set(todo) & {'wall', 'room', 'vertex'}:
    for o in H.meshes(): o.hide_render = False

if 'probes' in todo:      # six small faces at every point of a grid, seen by nothing else
    for o in H.meshes():
        if any(mat(m) in H.GLOW for m in o.data.materials) and base(o) != 'pendant': o.hide_render = True
    # (close to the worktop the layers lie close together: there the light changes within centimetres. Above `bend` their heights grow with the square of their number)
    lo, hi, n, bend = (-1.75, 0.60, -0.575), (1.65, 2.20, 0.865), (36, 13, 15), (0.915, 2); D6 = [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]
    heights = [lo[1] + (bend[0] - lo[1]) * j / bend[1] if j < bend[1] else bend[0] + (hi[1] - bend[0]) * ((j - bend[1]) / (n[1] - 1 - bend[1])) ** 2 for j in range(n[1])]; pts = np.array([[lo[0] + (hi[0] - lo[0]) * i / (n[0] - 1), heights[j], lo[2] + (hi[2] - lo[2]) * k / (n[2] - 1)] for k in range(n[2]) for j in range(n[1]) for i in range(n[0])])
    N = len(pts) * 6; side = math.ceil(math.sqrt(N)); bm = bmesh.new(); uv = bm.loops.layers.uv.new('Light'); e = 0.0015
    for q, p in enumerate(pts):
        for d, v in enumerate(D6):
            v = Vector(v); u = v.cross(Vector((0, 1, 0)) if abs(v.y) < 0.5 else Vector((1, 0, 0))).normalized(); w = v.cross(u); c = Vector(p) + v * e; f = bm.faces.new([bm.verts.new(TO_BLENDER @ (c + (u * s1 + w * s2) * e)) for s1, s2 in ((-1, -1), (1, -1), (1, 1), (-1, 1))]); f.normal_update()
            if f.normal.dot(TO_BLENDER.to_3x3() @ v) < 0: f.normal_flip()
            i = q * 6 + d; x, y = i % side, i // side
            for l, (a1, b1) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))): l[uv].uv = ((x * 2 + 0.1 + 1.8 * a1) / (2 * side), (y * 2 + 0.1 + 1.8 * b1) / (2 * side))
    me = bpy.data.meshes.new('probes'); bm.to_mesh(me); bm.free(); ob = bpy.data.objects.new('probes', me); S.collection.objects.link(ob); m = bpy.data.materials.new('probe'); me.materials.append(m)
    try: m.use_nodes = True
    except Exception: pass
    for v in ('visible_diffuse', 'visible_glossy', 'visible_shadow', 'visible_transmission', 'visible_camera'): setattr(ob, v, False)
    out = {}
    for which in PASSES: t = time.time(); x = bake_image(ob, 2 * side, 2 * side, which, max(256, a.spp * 4)); out[which] = x.reshape(side, 2, side, 2, 3).mean((1, 3)).reshape(-1, 3)[:N].reshape(len(pts), 6, 3); log('probes', which, round(time.time() - t), 's')
    P = Pile([o for o in H.meshes()]); P.keep(H.solid(P)); inside = np.zeros(len(pts), bool); from embreex import rtcore_scene as rs; from embreex.mesh_construction import TriangleMesh; sc = rs.EmbreeScene(); TriangleMesh(sc, np.ascontiguousarray(P.P)); W = np.cross(P.P[:, 1] - P.P[:, 0], P.P[:, 2] - P.P[:, 0])
    votes = np.zeros(len(pts))      # a point is inside something if most of what it sees are the backs of faces
    for v in D6 + [(.6, .6, .5), (-.6, .6, .5), (.6, .6, -.5), (-.6, .6, -.5)]:
        d = np.tile((np.array(v) / np.linalg.norm(v)).astype(np.float32), (len(pts), 1)); r = sc.run(np.ascontiguousarray(pts.astype(np.float32)), np.ascontiguousarray(d), query='INTERSECT', output=True); h = r['primID']; votes += (h >= 0) & ((W[np.maximum(h, 0)] * d).sum(1) > 0)
    inside = votes >= 5; log('probe points inside things', int(inside.sum()), 'of', len(pts)); put('probes.npz', rest=(out['bounced'] + out['small']).astype(np.float32), direct=out['direct'].astype(np.float32), sun=(out['sun'] / SUN).mean(-1).astype(np.float32), lo=lo, hi=hi, n=n, bend=bend, inside=inside); bpy.data.objects.remove(ob)

if 'env' in todo:
    bpy.ops.wm.open_mainfile(filepath=os.path.abspath(UVB)); S = bpy.context.scene; S.render.engine = 'CYCLES'; C = S.cycles; C.device = 'CPU'; C.samples = max(32, a.spp); C.use_adaptive_sampling = True; C.adaptive_threshold = 0.02; C.use_denoising = True; C.denoiser = 'OPENIMAGEDENOISE'; C.max_bounces = 7; C.diffuse_bounces = 5; C.caustics_reflective = C.caustics_refractive = False; C.sample_clamp_indirect = 6.0; bpy.data.objects['splash'].hide_render = True
    cam = bpy.data.cameras.new('pano'); cam.type = 'PANO'; co = bpy.data.objects.new('pano', cam); S.collection.objects.link(co); S.camera = co; cam.clip_start = 0.005; S.render.resolution_x, S.render.resolution_y = (1024, 512) if a.size >= 2048 else (512, 256); S.render.resolution_percentage = 100; S.render.image_settings.file_format = 'OPEN_EXR'; S.render.image_settings.color_depth = '16'
    try: cam.panorama_type = 'EQUIRECTANGULAR'
    except Exception: cam.cycles.panorama_type = 'EQUIRECTANGULAR'
    for name, at in dict(counter=(0.05, 1.28, -0.12), room=(-0.35, 1.45, 1.35)).items(): co.location = TO_BLENDER @ Vector(at); co.rotation_euler = (math.pi / 2, 0, 0); S.render.filepath = os.path.abspath(os.path.join(a.out, f'env_{name}.exr')); t = time.time(); bpy.ops.render.render(write_still=True); log('panorama', name, round(time.time() - t), 's')
log('all done')
