"""The bread bag: a tube of thin film, laid around the loaf, gathered behind it and pulled tight there by the clip; the cloth solver finds
the wrinkles. Two shapes: closed (clip on), and open (clip off, the mouth fallen apart)."""
import bpy, bmesh, math, os
import numpy as np
from mathutils import Vector, noise
from kit_lib import TO_BLENDER, FROM_BLENDER
from slice_shape import outline, W as SW, H as SH, T as ST
S = bpy.context.scene; NS = 12; L = NS * ST + 0.004; X0, X1 = -L / 2 - 0.004, L / 2 + 0.002; CY = (SH + 0.008) / 2; BASE = SH / 2 + 0.004      # as in props.js: slices stand on y = 0.004
ns = lambda *p: noise.noise(Vector((*p, 0, 0)[:3]))

def loaf():
    """What the film rests on: the loaf, a little smaller than it is, and the worktop."""
    q = outline(120, 0.985); bm = bmesh.new(); R = [[bm.verts.new(TO_BLENDER @ Vector((x, y + BASE, -z))) for z, y in q] for x in (X0 + 0.006, X1 - 0.002)]
    for i in range(120): bm.faces.new((R[0][i], R[0][(i + 1) % 120], R[1][(i + 1) % 120], R[1][i]))
    bm.faces.new(R[0][::-1]); bm.faces.new(R[1]); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); me = bpy.data.meshes.new('loaf'); bm.to_mesh(me); bm.free(); o = bpy.data.objects.new('loaf', me); S.collection.objects.link(o)
    bpy.ops.mesh.primitive_plane_add(size=2, location=(0, 0, 0)); p = bpy.context.object; out = []
    for c in (o, p): m = c.modifiers.new('collision', 'COLLISION'); c.collision.thickness_outer = 0.0009; c.collision.cloth_friction = 4.0; c.collision.damping = 0.6; out.append(c)
    return out

def tube(opened, n=216, tail=0.052):
    """The film before the solver: (n around, rings along). Across the texture: along the loaf (0..1 = 160 mm); down: around it, from the middle of the base."""
    q = np.array(outline(n, 1.045)); d = np.hypot(*(np.diff(np.r_[q, q[:1]], axis=0)).T); i0 = int(np.argmin(np.abs(q[:, 0]) + 10 * (q[:, 1] > -SH / 2 + 0.004))); q = np.roll(q, -i0, 0); q[:, 1] += BASE; u = np.r_[0, np.cumsum(np.hypot(*(np.diff(q, axis=0)).T))]; u = u / (u[-1] + np.hypot(*(q[0] - q[-1])))
    xs = [X0 + 0.0001, X0 + 0.001] + list(np.linspace(X0 + 0.003, X1 + 0.002, 72)); neck = X1 + 0.050; xs += list(np.linspace(X1 + 0.004, neck, 26)) + list(np.linspace(neck + 0.002, neck + tail, 22)); P = np.zeros((len(xs), n, 3)); rng = np.random.default_rng(5); ph = rng.uniform(0, 2 * math.pi, 6); ang = np.arctan2(q[:, 1] - CY, q[:, 0])
    pleat = sum(a * np.sin(k * 2 * math.pi * u + p) for k, a, p in zip((17, 23, 11, 31, 7, 41), (1.0, 0.7, 0.5, 0.4, 0.35, 0.2), ph)); pleat /= np.abs(pleat).max(); cy = CY + 0.002
    for i, x in enumerate(xs):
        if x < X1 + 0.003: k = min(1.0, 0.90 + 0.10 * min(1, (x - X0) / 0.004)); y, z = CY + (q[:, 1] - CY) * k, q[:, 0] * k
        else:
            r_neck = 0.034 if opened else 0.0072; t = np.clip((x - X1 - 0.003) / (neck - X1 - 0.003), 0, 1); t = t * t * (3 - 2 * t); beyond = max(0.0, x - neck) / tail; r = r_neck + (0.030 if not opened else 0.012) * beyond ** 0.8; amp = (0.62 if not opened else 0.25) * r + 0.010 * math.sin(math.pi * t) * (1 - beyond); rad = r + amp * pleat * (1 if x > neck else t); twist = (0.9 if not opened else 0.0) * t; a = ang + twist
            y = (1 - t) * q[:, 1] + t * (cy + rad * np.sin(a)); z = (1 - t) * q[:, 0] + t * rad * np.cos(a)
        P[i] = np.stack([np.full(n, x), y, -z], 1)
    P[..., 1] = np.maximum(P[..., 1], 0.0012); return P, np.array(xs), u, neck

def clear_of_loaf(co):
    """The solver rests the film on a slightly smaller loaf: lift it just off the crust everywhere, also over the edge of the last slice."""
    q = np.array(outline(720, 1.0)); q[:, 1] += BASE; a0 = np.arctan2(q[:, 1] - CY, q[:, 0]); o = np.argsort(a0); a0, r0 = a0[o], np.hypot(q[:, 1] - CY, q[:, 0])[o]; x, z, y = co[:, 0], -co[:, 1], co[:, 2]
    a, r = np.arctan2(y - CY, z), np.hypot(y - CY, z); most = np.interp(a, a0, r0, period=2 * math.pi) + 0.0013; out = np.maximum(np.maximum(x - (X1 + 0.0005), (X0 + 0.0015) - x), 0); most = most - 1.3 * out; k = np.where((out < 0.02) & (x > X0 + 0.0008) & (r < most) & (r > 0.02), most / np.maximum(r, 1e-4), 1.0); print('film lifted off the crust at', int((k > 1).sum()), 'points, at most', ((k - 1) * r).max().round(4), 'm')
    c = co.copy(); c[:, 1] = -(z * k); c[:, 2] = np.maximum(CY + (y - CY) * k, 0.0007); return c

def build(M):
    for opened in (False, True):
        keep = os.path.join(os.environ.get('HOUSE_GEN', os.path.expanduser('~/kitchen/gen')), 'bag_%s.npz' % ('open' if opened else 'closed'))      # solving takes minutes: the result is kept, delete it to solve again
        P, xs, u, neck = tube(opened); m, n = P.shape[:2]; bm = bmesh.new(); vs = [[bm.verts.new(TO_BLENDER @ Vector(p)) for p in r] for r in P]; uv = bm.loops.layers.uv.new('UVMap'); U = [(x - X0) / 0.16 for x in xs]
        for i in range(m - 1):
            for j in range(n):
                f = bm.faces.new((vs[i][j], vs[i + 1][j], vs[i + 1][(j + 1) % n], vs[i][(j + 1) % n])); f.smooth = True
                for l, (a, b) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))): l[uv].uv = (1 - U[a], 1 - (u[b] if b < n else 1.0))
        # the sealed end: the film folded flat across the first slice
        prev = vs[0]
        for k, s in enumerate((0.93, 0.80, 0.60, 0.38, 0.16)):
            ring = [bm.verts.new(TO_BLENDER @ Vector((X0 - 0.0006 * math.sin(math.pi * s), CY + (p[1] - CY) * s, p[2] * s))) for p in P[0]]
            for j in range(n):
                f = bm.faces.new((ring[j], prev[j], prev[(j + 1) % n], ring[(j + 1) % n])); f.smooth = True
                for l, b in zip(f.loops, (j, j, j + 1, j + 1)): l[uv].uv = (1.01 + 0.02 * k, 1 - (u[b] if b < n else 1.0))
            prev = ring
        f = bm.faces.new(prev[::-1]); f.smooth = True; bmesh.ops.recalc_face_normals(bm, faces=bm.faces); (bmesh.ops.reverse_faces(bm, faces=bm.faces) if bm.calc_volume(signed=True) < 0 else None); name = 'bread_bag:' + ('open' if opened else 'closed'); me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); me.materials.append(M['film']); o = bpy.data.objects.new(name, me); S.collection.objects.link(o); o['entity'] = 'bread_bag'
        if os.path.exists(keep): me.vertices.foreach_set('co', clear_of_loaf(np.load(keep)['co']).astype(np.float32).ravel()); me.update(); continue
        hold = loaf()
        # the solver: thin, stiff against stretching, held where the clip is and at the sealed end
        g = o.vertex_groups.new(name='pin'); at = [i * n + j for i, x in enumerate(xs) for j in range(n) if abs(x - neck) < 0.0032] if not opened else []; end = [j for j in range(n)] + list(range(m * n, m * n + 5 * n)); g.add(at, 1.0, 'REPLACE'); g.add(end, 0.75, 'REPLACE')
        bpy.context.view_layer.objects.active = o; c = o.modifiers.new('cloth', 'CLOTH'); s = c.settings; s.quality = 9; s.mass = 0.02; s.air_damping = 2.5; s.tension_stiffness = s.compression_stiffness = 60; s.shear_stiffness = 30; s.bending_stiffness = 0.05; s.tension_damping = s.compression_damping = 12; s.shear_damping = 8; s.bending_damping = 0.5; s.vertex_group_mass = 'pin'; s.pin_stiffness = 1.0; s.shrink_min = -0.012
        k = c.collision_settings; k.collision_quality = 4; k.distance_min = 0.0006; k.use_self_collision = False; c.point_cache.frame_start, c.point_cache.frame_end = 1, 46; S.frame_start, S.frame_end = 1, 46; S.gravity = (0, 0, -9.81)
        for fr in range(1, 47): S.frame_set(fr)
        dg = bpy.context.evaluated_depsgraph_get(); e = o.evaluated_get(dg); new = bpy.data.meshes.new_from_object(e); new.name = name; o.modifiers.clear(); o.vertex_groups.clear(); o.data = new; o['entity'] = 'bread_bag'
        co = np.empty(len(new.vertices) * 3, np.float32); new.vertices.foreach_get('co', co); co = co.reshape(-1, 3); print(name, 'x', co[:, 0].min().round(3), co[:, 0].max().round(3), 'height', co[:, 2].min().round(4), co[:, 2].max().round(3), 'neck', round(float(neck), 4))
        np.savez_compressed(keep, co=co); new.vertices.foreach_set('co', clear_of_loaf(co).astype(np.float32).ravel()); new.update()
        for h in hold: bpy.data.objects.remove(h)
