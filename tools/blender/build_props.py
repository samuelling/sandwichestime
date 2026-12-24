#!/usr/bin/env python3
"""The things a sandwich is made with, modelled for looking at closely.

    python3 tools/blender/build_props.py PROPS.blend [--only slice,jar,...]      # HOUSE_GEN: pictures from tools/make_bread.py, make_labels.py, make_textures.py

One object per part, named `entity:part`, in the entity's own coordinates (metres, y up, origin at the middle of its base): the
sizes that matter to the task (mouth, rim, blade, ...) are those of src/scene/props.js.
"""
import bpy, bmesh, sys, os, math, random
import numpy as np
from mathutils import Vector, Matrix, noise
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit_lib import TO_BLENDER, FROM_BLENDER, V
import house_mats as HM
from slice_shape import outline, W as SW, H as SH, T as ST
GEN = os.environ.get('HOUSE_GEN', os.path.expanduser('~/kitchen/gen')); S = bpy.context.scene

class Shape:
    """Vertices, faces, texture coordinates per corner and a material per face, all in the page's coordinates."""
    def __init__(self): self.v, self.f, self.uv, self.m = [], [], [], []
    def add(self, v, f, uv, m): n = len(self.v); self.v += [tuple(p) for p in v]; self.f += [tuple(i + n for i in q) for q in f]; self.uv += uv; self.m += [m] * len(f); return self
    def rings(self, R, m, uv, closed=True, flip=False, cap0=None, cap1=None):
        """Quads between rings of points; uv(i, j) for ring i, point j. cap: close with a fan (texture coordinates from capuv(point))."""
        n = len(R[0]); v = [p for r in R for p in r]; f, u = [], []
        for i in range(len(R) - 1):
            for j in range(n if closed else n - 1):
                q = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]; q = q[::-1] if flip else q; f.append([a * n + b % n for a, b in q]); u.append([uv(a, b) for a, b in q])
        for end, cap in ((0, cap0), (len(R) - 1, cap1)):
            if cap:
                c = tuple(sum(p[k] for p in R[end]) / n for k in range(3)); v.append(c); k = len(v) - 1
                for j in range(n): q = [(k, c), (end * n + (j + 1) % n, R[end][(j + 1) % n]), (end * n + j, R[end][j])]; q = q[::-1] if (end != 0) != flip else q; f.append([a for a, _ in q]); u.append([cap(p) for _, p in q])
        return self.add(v, f, u, m)
    def lathe(self, prof, m, seg=96, uv=None, flip=False, wobble=None):
        """prof: (radius, height), from the axis outwards or upwards. uv(t along the profile in m, angle 0..1, r, h)."""
        L = [0.0]
        for a, b in zip(prof, prof[1:]): L.append(L[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
        R = []
        for i, (r, h) in enumerate(prof):
            ring = []
            for j in range(seg): a = 2 * math.pi * j / seg; q = wobble(r, h, a) if wobble else (r, h); ring.append((q[0] * math.cos(a), q[1], -q[0] * math.sin(a)))
            R.append(ring)
        uv = uv or (lambda t, a, r, h: (a * 2 * math.pi * max(r, 0.01), t)); f, u = [], []; v = [p for r in R for p in r]; n = seg
        for i in range(len(prof) - 1):
            for j in range(n):
                q = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
                if prof[i][0] < 1e-6: q = [q[0], q[2], q[3]]
                elif prof[i + 1][0] < 1e-6: q = [q[0], q[1], q[2]]
                q = q[::-1] if flip else q; f.append([a * n + b % n for a, b in q]); u.append([uv(L[a], b / n, *prof[a]) for a, b in q])
        return self.add(v, f, u, m)
    def finish(self, name, sharp=38, weld=1e-6):
        me = bpy.data.meshes.new(name); me.from_pydata([TO_BLENDER @ Vector(p) for p in self.v], [], self.f); names = list(dict.fromkeys(self.m)); [me.materials.append(M[n]) for n in names]; l = me.uv_layers.new(name='UVMap'); flat = [c for f in self.uv for c in f]; l.data.foreach_set('uv', np.array(flat, np.float32).ravel()); me.polygons.foreach_set('material_index', [names.index(m) for m in self.m]); me.polygons.foreach_set('use_smooth', [True] * len(self.f)); me.validate()
        if weld: bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld); bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-7); bm.to_mesh(me); bm.free()
        me.set_sharp_from_angle(angle=math.radians(sharp)); o = bpy.data.objects.new(name, me); S.collection.objects.link(o); o['entity'] = name.split(':')[0]; return o
rnd = random.Random(7); ns = lambda x, y=0.0, z=0.0: noise.noise(Vector((x, y, z)))
def arc(cx, cy, r, a0, a1, n): return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]

# ------------------------------------------------------------------ materials (same names in src/scene/things.js)
def materials():
    M = HM.build(GEN); g = lambda f: os.path.join(GEN, f)
    m = HM.N('bread'); u = m.uv(1); m.bsdf(m.tex(g('bread.jpg'), u, True), 0.92, 0.0, m.tex(g('bread_n.jpg'), u), 1.0, **{'Subsurface Weight': 0.25, 'Subsurface Radius': [0.004, 0.0025, 0.0012], 'Subsurface Scale': 1.0}); M['bread'] = m.mat
    m = HM.N('crust'); u = m.uv(1); m.bsdf(m.tex(g('crust.jpg'), u, True), 0.58, 0.0, m.tex(g('crust_n.png'), u), 1.0); M['crust'] = m.mat
    for n in ('pb', 'jelly'): m = HM.N('label_' + n); m.bsdf(m.tex(g(f'label_{n}.png'), m.uv(1), True), 0.32, 0.0); M['label_' + n] = m.mat
    m = HM.N('pb'); u = m.uv(0.12); m.bsdf((0.44, 0.215, 0.066), 0.30, 0.0, m.tex(g('spread_n.png'), u), 0.8, **{'Subsurface Weight': 0.35, 'Subsurface Radius': [0.006, 0.003, 0.001], 'Subsurface Scale': 1.0}); M['pb'] = m.mat
    m = HM.N('jelly'); u = m.uv(0.10); m.bsdf((0.052, 0.006, 0.036), 0.07, 0.0, m.tex(g('spread_n.png'), u), 1.0, **{'Coat Weight': 0.4, 'Coat Roughness': 0.04}); M['jelly'] = m.mat
    def flat(n, c, r, metal=0.0, **k): m = HM.N(n); m.bsdf(c, r, metal, **k); M[n] = m.mat
    flat('lid_red', (0.42, 0.018, 0.014), 0.30); flat('clip_blue', (0.05, 0.19, 0.46), 0.33); flat('bell_black', (0.012, 0.012, 0.013), 0.22); flat('rubber', (0.02, 0.02, 0.02), 0.8); flat('liner', (0.80, 0.78, 0.72), 0.5)
    m = HM.N('lid_gold'); m.bsdf((0.70, 0.47, 0.17), m.math('MULTIPLY_ADD', m.tex('Smear004/Smear004_2K-JPG_Roughness.jpg', m.uv(0.35)), 0.12, 0.20), 1.0); M['lid_gold'] = m.mat
    m = HM.N('walnut'); uv, c, r, n = HM.scanned(m, 'oak_veneer_01', 0.6); m.bsdf(m.mix(c, (0.045, 0.018, 0.009), 0.82), 0.34, 0.0, n, 0.6); M['walnut'] = m.mat
    m = HM.N('plate_glaze'); m.bsdf(m.tex(g('plate.jpg'), m.uv(1), True), m.math('MULTIPLY_ADD', m.tex(g('grain.jpg'), m.uv(0.4)), 0.10, 0.10), 0.0, m.tex(g('glaze_normal.png'), m.uv(0.25)), 0.10); M['plate_glaze'] = m.mat; flat('bisque', (0.46, 0.33, 0.22), 0.85)
    m = HM.N('gingham'); u = m.uv(0.284); m.bsdf(m.tex('gingham_check/gingham_check_diffuse_2k.jpg', u, True), 0.95, 0.0, m.tex('gingham_check/gingham_check_nor_gl_2k.jpg', u), 0.9, **{'Sheen Weight': 0.3, 'Sheen Roughness': 0.5}); M['gingham'] = m.mat
    # clear plastic and glass, thin: they mirror and let through; the bag also carries its print
    def film(n, tint, haze, art=None, bump=None):
        m = HM.N(n); t = m.n('ShaderNodeBsdfTransparent'); t.inputs[0].default_value = (*tint, 1); gl = m.n('ShaderNodeBsdfGlossy'); gl.inputs['Roughness'].default_value = 0.06; f = HM.thin(m, 1.52); d = m.n('ShaderNodeBsdfDiffuse'); d.inputs[0].default_value = (0.9, 0.9, 0.9, 1); a = m.n('ShaderNodeMixShader'); a.inputs[0].default_value = haze; m.link(t.outputs[0], a.inputs[1]); m.link(d.outputs[0], a.inputs[2]); base = a.outputs[0]
        if art: x = m.n('ShaderNodeTexImage', image=HM.img(g(art), True)); m.link(m.uv(1), x.inputs[0]); x.extension = 'CLIP'; q = m.n('ShaderNodeBsdfDiffuse'); m.link(x.outputs[0], q.inputs[0]); b = m.n('ShaderNodeMixShader'); m.link(x.outputs[1], b.inputs[0]); m.link(base, b.inputs[1]); m.link(q.outputs[0], b.inputs[2]); base = b.outputs[0]
        x = m.n('ShaderNodeMixShader'); m.link(f.outputs[0], x.inputs[0]); m.link(base, x.inputs[1]); m.link(gl.outputs[0], x.inputs[2]); m.link(x.outputs[0], m.out.inputs[0]); M[n] = m.mat
    film('film', (0.975, 0.98, 0.98), 0.035, 'label_bag.png'); film('jar_clear', (0.97, 0.985, 0.975), 0.0); return M

# ------------------------------------------------------------------ bread
def slices():
    n = 168
    for k in range(5):
        heel = k == 4; q = outline(n); sh = Shape(); P = [Vector((x, y)) for x, y in q]; N = []
        for i in range(n): d = P[(i + 1) % n] - P[i - 1]; N.append(Vector((-d.y, d.x)).normalized() * -1)      # inwards
        N = [(-a if (P[i] + a * 0.01).length > P[i].length else a) for i, a in enumerate(N)]; tx, ty = (k % 2) if not heel else 0, (k // 2) if not heel else 0; face = lambda p: ((p[0] / 0.13 + 0.5 + tx) / 2, (-p[2] / 0.13 + 0.5 + (1 - ty)) / 2)
        edge = [Vector(p) for p in P]; wob = [0.00045 * ns(i / n * 14, k * 3.1) + 0.00025 * ns(i / n * 40, k * 7.7) for i in range(n)]; per = 0.4222
        def ring(inset, y, amp=1.0, shrink=1.0): return [((p.x + a.x * (inset + w * amp)) * shrink, y + 0.00035 * amp * ns(p.x * 60, p.y * 60, k + 9 * (y > 0)), -(p.y + a.y * (inset + w * amp)) * shrink) for p, a, w in zip(edge, N, wob)]
        t = ST / 2; prof = [(0.0022, -t), (0.0010, -t + 0.00025), (0.0003, -t + 0.0010), (0.0, -t + 0.0026), (-0.00025, 0.0), (0.0, t - 0.0026), (0.0003, t - 0.0010), (0.0010, t - 0.00025), (0.0022, t)]; R = [ring(i, y) for i, y in prof]; sh.rings(R, 'crust', lambda i, j: (j / n, 0.04 + 0.92 * i / (len(prof) - 1)))
        for s in (-1, 1):
            r = [R[0] if s < 0 else R[-1]] + [ring(0.0022 + d, s * t + (0 if heel and s < 0 else -s * 0.00012), 1.2) for d in (0.0025, 0.007)] + [[(x * f, y0 + 0.0003 * ns(x * f * 50, z * f * 50, k + 5 * s), z * f) for x, y0, z in ring(0.007, s * t, 0.5)] for f in (0.72, 0.46, 0.2)]
            if heel and s < 0: cr = lambda p: (p[0] / per * 0.9 + 0.30, 0.5 + p[2] / 0.13 * 0.9); sh.rings(r, 'crust', lambda i, j, r=r: cr(r[i][j % n]), flip=True, cap1=cr)
            else: sh.rings(r, 'bread', lambda i, j, r=r: face(r[i][j % n]), flip=s < 0, cap1=face)
        sh.f = [q[::-1] for q in sh.f]; sh.uv = [q[::-1] for q in sh.uv]; sh.finish(f'slice:{"heel" if heel else k}', 50)      # (the outline runs clockwise)

# ------------------------------------------------------------------ jars
def jars():
    for kind, R, H, wall in (('pb', 0.046, 0.112, 0.0025), ('jelly', 0.041, 0.118, 0.0025)):
        pb = kind == 'pb'; g = Shape(); rn = R - 0.006      # the shell, inside and out in one line: foot, body, shoulder, neck with its thread, lip, and down again
        out = [(0, 0.0016), (R - 0.016, 0.0016), (R - 0.0125, 0.0004), (R - 0.009, 0)] + arc(R - 0.0055, 0.0055, 0.0055, -72, 0, 6) + [(R, 0.012), (R, H - 0.0235)] + arc(R - 0.005, H - 0.0205, 0.005, 0, 70, 6) + [(rn + 0.0004, H - 0.0135), (rn, H - 0.0125)]
        for i in range(2): y = H - 0.0105 + 0.0042 * i; out += [(rn, y), (rn + 0.0009, y + 0.0007), (rn + 0.0009, y + 0.0013), (rn, y + 0.0020)]
        out += [(rn, H - 0.0012)] + arc(rn - 0.0012, H - 0.0012, 0.0012, 0, 90, 4)[1:] + arc(rn - wall + 0.001, H - 0.001, 0.001, 90, 180, 3) + [(rn - wall, H - 0.013), (R - wall - 0.0045, H - 0.0165)] + arc(R - wall - 0.0045, H - 0.021, 0.0045, 80, 0, 5) + [(R - wall, 0.012)] + arc(R - wall - 0.006, 0.0095, 0.006, 0, -90, 5) + [(0, 0.0035)]
        g.lathe(out, 'jar_clear', 112); g.finish(f'{kind}_jar:glass', 40)
        l = Shape(); y0, y1 = 0.021, 0.079; r = R + 0.00012; prof = [(R - 0.0001, y0), (r, y0 + 0.00012), (r, y1 - 0.00012), (R - 0.0001, y1)]; l.lathe(prof, 'label_' + kind, 128, uv=lambda t, a, r_, h: (a, (h - y0) / (y1 - y0))); l.finish(f'{kind}_jar:label', 60)
        # what is in it: the side (stretched by the page to the filling height, 1 m high here) and the top, stirred by a knife
        ri = R - wall - 0.0004; c = Shape(); c.lathe([(ri, 0.0), (ri, 0.25), (ri, 0.5), (ri, 0.75), (ri, 1.0)], kind, 72, uv=lambda t, a, r_, h: (a * 2 * math.pi * ri, h * 0.085)); c.finish(f'{kind}_jar:side', 60)
        c = Shape(); nr, na = 40, 120; rr = []
        for i in range(nr + 1):
            q = i / nr; ring = []
            for j in range(na):
                a = 2 * math.pi * j / na; x, z = q * math.cos(a), q * math.sin(a); sw = a + 5.5 * q      # a spiral the knife has left, deepest half way out
                h = 0.0026 * math.sin(2 * sw) * math.sin(math.pi * min(1, q * 1.02)) + 0.0010 * math.sin(5 * sw + 3 * q) * q * (1 - q) * 4 + 0.0016 * ns(x * 2.2, z * 2.2, 3) + 0.0005 * ns(x * 7, z * 7, 9) if pb else 0.0011 * ns(x * 3.0, z * 3.0, 21) + 0.0016 * max(0, ns(x * 1.6 + 4, z * 1.6, 5)) - 0.0008 * math.cos(math.pi * q)
                h += 0.0022 * max(0.0, (q - 0.86) / 0.14) ** 2; ring.append((x * ri, h, -z * ri))
            rr.append(ring)
        c.rings(rr[1:], kind, lambda i, j, rr=rr: (rr[i + 1][j % na][0], rr[i + 1][j % na][2]), cap0=lambda p: (p[0], p[2])); c.finish(f'{kind}_jar:top', 80)
        # lid
        lh = 0.022 if pb else 0.016; lr = R + 0.002; seg = 72 * 6 if pb else 60 * 4; L = Shape(); top = lh
        def ribs(r, h, a, pb=pb):
            if r < lr - 0.0012 or h < 0.0012 or h > lh - 0.0030: return r, h
            p = (a / (2 * math.pi) * (72 if pb else 60)) % 1.0; return r - (0.00085 * (0.5 - 0.5 * math.cos(2 * math.pi * p)) ** 3 if pb else 0.00035 * (0.5 - 0.5 * math.cos(2 * math.pi * p))), h
        if pb: prof = [(lr - 0.0022, 0.0), (lr - 0.0002, 0.0), (lr, 0.0006), (lr, 0.0014), (lr, 0.0020), (lr, lh - 0.0040), (lr, lh - 0.0032), (lr, lh - 0.0026)] + arc(lr - 0.0024, lh - 0.0024, 0.0024, 0, 90, 6) + [(lr - 0.006, lh), (lr - 0.0068, lh - 0.0005), (lr - 0.0076, lh - 0.0011), (lr - 0.0090, lh - 0.0012), (0.0120, lh - 0.0012), (0.0112, lh - 0.0011), (0.0106, lh - 0.0008), (0.0100, lh - 0.0008), (0, lh - 0.0008)]
        else: prof = [(lr - 0.0016, 0.0)] + arc(lr - 0.0008, 0.0008, 0.0008, -120, 60, 6) + [(lr - 0.0009, 0.0020), (lr - 0.0009, 0.0030), (lr - 0.0009, lh - 0.0042)] + arc(lr - 0.0029, lh - 0.0021, 0.0021, 0, 90, 6) + [(lr - 0.0052, lh), (lr - 0.0060, lh - 0.0007), (lr - 0.0072, lh - 0.0010), (lr - 0.0125, lh - 0.0010), (lr - 0.0132, lh - 0.0006), (lr - 0.0142, lh - 0.0003), (0.013, lh - 0.0003), (0.0122, lh - 0.0008), (0.0112, lh - 0.0010), (0, lh - 0.0010)]
        L.lathe(prof, 'lid_red' if pb else 'lid_gold', seg, wobble=ribs, uv=lambda t, a, r_, h: (r_ * math.cos(2 * math.pi * a), r_ * math.sin(2 * math.pi * a) + h)); L.lathe([(0, lh - 0.0026), (lr - 0.0024, lh - 0.0026), (lr - 0.0022, 0.0)], 'liner' if not pb else 'lid_red', 72, flip=True); L.finish(f'{kind}_lid:lid', 32)

# ------------------------------------------------------------------ knife and cutlery
def loft(sh, path, m, seg=28, caps=True, uv=0.1):
    """path: (x, y, half width, half thickness, power): superellipse sections along x."""
    R = []
    for x, y, w, t, p in path:
        ring = []
        for j in range(seg): a = 2 * math.pi * j / seg; c, s = math.cos(a), math.sin(a); ring.append((x, y + t * math.copysign(abs(s) ** (2 / p), s), w * math.copysign(abs(c) ** (2 / p), c)))
        R.append(ring)
    f = lambda p: (p[0], p[2]); sh.rings(R, m, lambda i, j: (R[i][j % seg][0], R[i][j % seg][2] + R[i][j % seg][1]), flip=True, cap0=f if caps else None, cap1=f if caps else None)
def blade(sh, xs, y, half, thick, m, flat=0.55, seg=18):
    """A blade along x: half(x) -> (z of the back, z of the edge); lens-shaped across, thickest near the back."""
    R = []
    for x in xs:
        z0, z1 = half(x); t = thick(x); ring = []
        for i in range(seg + 1): u = i / seg; ring.append((x, y + t * min(1, (min(u, (1 - u) * 1.6) / 0.10) ** 0.6 if min(u, (1 - u) * 1.6) < 0.10 else 1.0) * (1 - 0.55 * u), z0 + (z1 - z0) * u))
        for i in range(seg - 1, 0, -1): u = i / seg; ring.append((x, y - t * min(1, (min(u, (1 - u) * 1.6) / 0.10) ** 0.6 if min(u, (1 - u) * 1.6) < 0.10 else 1.0) * (1 - 0.55 * u), z0 + (z1 - z0) * u))
        R.append(ring)
    f = lambda p: (p[0], p[2]); sh.rings(R, m, lambda i, j: (R[i][j % len(R[0])][0], R[i][j % len(R[0])][2]), cap0=f, cap1=f)
def knife():
    k = Shape(); Y = 0.009
    def half(x):      # a spreader: nearly straight back, belly towards the round tip
        u = max(0.0, min(1.0, (x - 0.006) / 0.106)); w0 = 0.0078 + 0.0032 * math.sin(math.pi * 0.5 * min(1, u * 1.15)); e = max(0.0, (u - 0.84) / 0.16); r = math.sqrt(max(0.0, 1 - e * e)); return -w0 * r * 0.98, w0 * r * 1.04
    xs = [0.004 + 0.092 * i / 16 for i in range(17)] + [0.096 + 0.0158 * math.sin(math.pi / 2 * i / 12) for i in range(1, 13)]; blade(k, xs, Y, half, lambda x: 0.00115 - 0.0004 * max(0, (x - 0.02) / 0.09), 'steel')
    loft(k, [(-0.0145, Y, 0.0068, 0.0064, 2.3), (-0.0135, Y, 0.0074, 0.0070, 2.3), (-0.010, Y, 0.0075, 0.0071, 2.3), (-0.006, Y, 0.0072, 0.0060, 2.2), (-0.001, Y, 0.0072, 0.0036, 2.2), (0.004, Y, 0.0076, 0.0019, 2.2), (0.008, Y, 0.0078, 0.0011, 2.2)], 'steel_satin', 40)
    loft(k, [(-0.0140, Y, 0.0070, 0.0066, 2.4), (-0.018, Y, 0.0074, 0.0070, 2.5), (-0.030, Y, 0.0078, 0.0072, 2.6), (-0.050, Y, 0.0086, 0.0076, 2.6), (-0.072, Y, 0.0088, 0.0078, 2.6), (-0.092, Y, 0.0084, 0.0076, 2.5), (-0.104, Y, 0.0076, 0.0070, 2.4), (-0.1095, Y, 0.0062, 0.0056, 2.2), (-0.1118, Y, 0.0040, 0.0034, 2.1), (-0.1126, Y, 0.0012, 0.0010, 2.0)][::-1], 'walnut', 40)
    for x in (-0.034, -0.062, -0.090):
        for s in (-1, 1): r = Shape(); r.lathe([(0.0026, 0.0070), (0.0026, 0.00770), (0.0022, 0.0079), (0, 0.0080)], 'brass', 20); k.add([(a + x, Y + s * b, c * s) for a, b, c in r.v], r.f, r.uv, 'brass')
    k.finish('knife:knife', 34)
    # a lump of spread for the blade
    G = Shape(); R = []
    for i in range(1, 16):
        th = math.pi * i / 16; ring = []
        for j in range(32): a = 2 * math.pi * j / 32; d = Vector((math.sin(th) * math.cos(a), math.cos(th), math.sin(th) * math.sin(a))); r = 0.012 * (1 + 0.22 * ns(d.x * 1.7, d.y * 1.7, d.z * 1.7) + 0.10 * ns(d.x * 4, d.y * 4, d.z * 4 + 5)); ring.append((d.x * r, d.y * r, -d.z * r))
        R.append(ring)
    f = lambda p: (p[0], p[2]); G.rings(R, 'pb', lambda i, j: (R[i][j % 32][0] * 3, R[i][j % 32][2] * 3 + R[i][j % 32][1] * 3), flip=True, cap0=f, cap1=f); G.finish('knife:glob', 80)
def cutlery():
    s = Shape(); Y = 0.004; loft(s, [(-0.1095, Y + 0.0012, 0.0012, 0.0006, 2), (-0.108, Y + 0.0012, 0.0062, 0.0010, 2.4), (-0.103, Y + 0.0010, 0.0088, 0.0012, 2.6), (-0.085, Y, 0.0080, 0.0012, 2.6), (-0.05, Y, 0.0052, 0.0013, 2.6), (-0.01, Y + 0.0022, 0.0030, 0.0014, 2.4), (0.012, Y + 0.0030, 0.0036, 0.0013, 2.4), (0.022, Y + 0.0018, 0.0090, 0.0011, 2.6), (0.034, Y + 0.0002, 0.0112, 0.0010, 2.8), (0.040, Y, 0.0114, 0.0010, 2.8)], 'steel', 36)
    for i in range(4): z = -0.0092 + 0.00613 * i; loft(s, [(0.038, Y, 0.0021, 0.0010, 2.6), (0.052, Y + 0.0006, 0.0018, 0.0010, 2.6), (0.070, Y + 0.0030, 0.0013, 0.0009, 2.4), (0.0785, Y + 0.0046, 0.0008, 0.0007, 2.2), (0.080, Y + 0.005, 0.0003, 0.0003, 2)], 'steel', 14); v = s.v; n = 14 * 5 + 2; v[-n:] = [(a, b, c + z) for a, b, c in v[-n:]]
    s.finish('fork:fork', 40)
    s = Shape(); loft(s, [(-0.1095, Y + 0.0012, 0.0012, 0.0006, 2), (-0.108, Y + 0.0012, 0.0062, 0.0010, 2.4), (-0.103, Y + 0.0010, 0.0088, 0.0012, 2.6), (-0.085, Y, 0.0080, 0.0012, 2.6), (-0.05, Y, 0.0052, 0.0013, 2.6), (-0.005, Y + 0.0030, 0.0030, 0.0014, 2.4), (0.010, Y + 0.0032, 0.0036, 0.0011, 2.3), (0.016, Y + 0.0026, 0.0050, 0.0008, 2.2)], 'steel', 36); R1, R2 = [], []; nr, na = 10, 40
    for i in range(nr + 1):
        q = i / nr; r1, r2 = [], []
        for j in range(na): a = 2 * math.pi * j / na; x = 0.040 + 0.027 * q * math.cos(a) * (1.0 if math.cos(a) > 0 else 1.06); z = 0.0185 * q * math.sin(a) * (1 - 0.13 * math.cos(a)); y = Y + 0.0032 - 0.0068 * (1 - q * q); r1.append((x, y + 0.0004, z)); r2.append((x, y - 0.0005, z))
        R1.append(r1); R2.append(r2)
    f = lambda p: (p[0], p[2]); s.rings(R1[1:] + R2[1:][::-1], 'steel', lambda i, j: (i * 0.004, j * 0.003), flip=True, cap0=f, cap1=f); s.finish('spoon:spoon', 50)
    s = Shape(); Y = 0.012; prof = lambda x: (-0.019 + 0.019 * max(0, (x - 0.05) / 0.125) ** 2.2, 0.0225 - 0.0415 * max(0, (x - 0.04) / 0.135) ** 1.9 * 0 - 0.0225 * max(0, (x - 0.02) / 0.155) ** 2.4); blade(s, [0.0 + 0.175 * i / 30 for i in range(31)], Y, prof, lambda x: 0.0011 * (1 - 0.6 * x / 0.175), 'steel_satin', seg=20)
    loft(s, [(0.004, Y, 0.0150, 0.0064, 2.6), (0.000, Y, 0.0148, 0.0082, 2.8), (-0.010, Y, 0.0132, 0.0086, 2.8), (-0.016, Y, 0.0126, 0.0084, 2.8)][::-1], 'steel_satin', 40); loft(s, [(-0.0155, Y, 0.0124, 0.0083, 2.8), (-0.030, Y, 0.0112, 0.0084, 2.8), (-0.055, Y, 0.0122, 0.0090, 2.8), (-0.080, Y, 0.0116, 0.0088, 2.8), (-0.100, Y, 0.0128, 0.0090, 2.8), (-0.110, Y, 0.0122, 0.0084, 2.6), (-0.1145, Y, 0.0090, 0.0064, 2.4), (-0.116, Y, 0.0030, 0.0020, 2.0)][::-1], 'bell_black', 40)
    for x in (-0.028, -0.055, -0.082):
        for q in (-1, 1): r = Shape(); r.lathe([(0.0030, 0.0080), (0.0030, 0.0091), (0.0026, 0.0093), (0, 0.0094)], 'steel_satin', 20); s.add([(a + x, Y + q * b, c * q) for a, b, c in r.v], r.f, r.uv, 'steel_satin')
    s.finish('chef_knife:chef', 34)

# ------------------------------------------------------------------ plate, towel, bell, clip
def plate():
    R = 0.135; p = Shape(); wob = lambda r, h, a: (r * (1 + 0.0022 * ns(math.cos(a) * 1.3, math.sin(a) * 1.3, 2)), h + 0.0006 * (r / R) ** 2 * ns(math.cos(a) * 1.1, math.sin(a) * 1.1, 8)); flat = lambda t, a, r, h: (0.5 + r * math.cos(2 * math.pi * a) / 0.28, 0.5 + r * math.sin(2 * math.pi * a) / 0.28)
    top = [(0, 0.0060), (0.02, 0.0060), (0.04, 0.0060), (0.06, 0.0060), (0.076, 0.0061), (0.084, 0.0066), (0.091, 0.0078), (0.097, 0.0098), (0.103, 0.0125), (0.110, 0.0156), (0.118, 0.0188), (0.126, 0.0212), (0.1315, 0.0222), (0.1340, 0.0223)] + arc(R - 0.0011, 0.0210, 0.0013, 80, -70, 7); under = [(0.1325, 0.0192), (0.124, 0.0166), (0.114, 0.0128), (0.105, 0.0088), (0.097, 0.0056), (0.088, 0.0036), (0.0760, 0.0026), (0.0748, 0.0016), (0.0742, 0.0002)]
    p.lathe(top + under, 'plate_glaze', 192, uv=flat, wobble=wob, flip=True); p.lathe([(0.0742, 0.0002), (0.0736, 0.0), (0.0700, 0.0), (0.0694, 0.0002), (0.0686, 0.0016)], 'bisque', 192, flip=True); p.lathe([(0.0686, 0.0016), (0.066, 0.0026), (0, 0.0028)], 'plate_glaze', 96, uv=flat, flip=True); p.finish('plate:plate', 40)
def bell():
    b = Shape(); b.lathe([(0, 0.0012), (0.040, 0.0012), (0.0425, 0.0)] + arc(0.0478, 0.0022, 0.0022, -90, 0, 5) + [(0.0500, 0.0030), (0.0496, 0.0070), (0.0482, 0.0102), (0.0468, 0.0122)] + arc(0.0452, 0.0118, 0.0017, 20, 90, 4) + [(0.040, 0.0138), (0, 0.0142)], 'bell_black', 112, flip=False)
    r = 0.039; dome = [(r - 0.0010, 0.0152), (r + 0.0006, 0.0150), (r + 0.0012, 0.0157), (r + 0.0006, 0.0166)] + [(r * math.cos(a), 0.0166 + 0.0375 * math.sin(a)) for a in [math.pi / 2 * i / 26 for i in range(27)]][:-1] + [(0.0045, 0.05395), (0.0040, 0.0546)]; b.lathe(dome, 'steel', 144); b.lathe([(0.0062, 0.0538), (0.0062, 0.0552), (0.0050, 0.0560), (0.0036, 0.0562)], 'steel_satin', 48); b.finish('bell:body', 40)
    k = Shape(); k.lathe([(0.0030, -0.012), (0.0030, 0.0065), (0.0034, 0.0068)] + [(0.0062 * math.cos(a), 0.0092 + 0.0040 * math.sin(a)) for a in [math.radians(-62 + 152 * i / 16) for i in range(17)]][:-1] + [(0, 0.0132)], 'steel', 48); k.finish('bell:plunger', 40)
def clip():
    c = Shape(); q = [(-0.0135, -0.012), (0.0135, -0.012), (0.0150, -0.0105), (0.0162, 0.0105), (0.0150, 0.012), (0.0050, 0.012), (0.0036, 0.0105), (0.0030, 0.0050)]; hole = [(0.0052 * math.sin(math.radians(a)), -0.0005 + 0.0052 * math.cos(math.radians(a))) for a in range(40, 330, 18)]; o = q + hole + [(-0.0030, 0.0050), (-0.0036, 0.0105), (-0.0050, 0.012), (-0.0150, 0.012), (-0.0162, 0.0105), (-0.0150, -0.0105)]
    from mathutils.geometry import tessellate_polygon
    n = len(o); T = tessellate_polygon([[Vector((x, y, 0)) for x, y in o]])
    for z, s in ((0.0009, 1), (-0.0009, -1)): c.add([(x, y + 0.012, z) for x, y in o], [t if ((Vector((*o[t[1]], 0)) - Vector((*o[t[0]], 0))).cross(Vector((*o[t[2]], 0)) - Vector((*o[t[0]], 0))).z > 0) == (s > 0) else t[::-1] for t in T], [[(0, 0)] * 3 for t in T], 'clip_blue')
    c.add([(x, y + 0.012, z) for z in (0.0009, -0.0009) for x, y in o], [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)], [[(0, 0)] * 4] * n, 'clip_blue'); ob = c.finish('bread_clip:clip', 40); bm = bmesh.new(); bm.from_mesh(ob.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bmesh.ops.bevel(bm, geom=[e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle() > 1.2], offset=0.0003, segments=2, profile=0.5, affect='EDGES'); bm.to_mesh(ob.data); bm.free(); ob.data.set_sharp_from_angle(angle=math.radians(50))
def towel():
    """A tea towel folded in four, lying as it was put down: the sheet runs back and forth, its folds are round, the layers do not quite meet."""
    X, Z, th, lay = 0.24, 0.16, 0.0011, 4; s = Shape(); nx = 72; path = []      # (y, z) of the sheet's middle line, folded in z
    gap = 0.0030; r = gap / 2
    for l in range(lay):
        y = 0.0017 + l * gap; z0, z1 = -Z / 2 + r + 0.001 * (l % 2), Z / 2 - r - 0.0012 * (l == 2); seq = [z0 + (z1 - z0) * i / 26 for i in range(27)]; seq = seq if l % 2 == 0 else seq[::-1]; path += [(y, z) for z in seq]
        if l < lay - 1: zc = seq[-1]; sg = 1 if l % 2 == 0 else -1; path += [(y + r - r * math.cos(math.pi * i / 8), zc + sg * r * math.sin(math.pi * i / 8)) for i in range(1, 8)]
    L = [0.0]
    for a, b in zip(path, path[1:]): L.append(L[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    def lift(x, y, z, i): k = y / (gap * lay); e = 1 - abs(x) / (X / 2); return y + (0.0010 * ns(x * 16, z * 18, 3) + 0.0016 * ns(x * 6 + 7, z * 6, 1)) * k * 1.4 + 0.0010 * k * math.exp(-e * 22) * ns(z * 20, i * 0.01, 4) - 0.0011 * k * math.exp(-e * 30)
    out, inn = [], []
    for i, (y, z) in enumerate(path):
        a = path[max(0, i - 1)]; b = path[min(len(path) - 1, i + 1)]; d = Vector((b[0] - a[0], b[1] - a[1])).normalized(); n = Vector((-d.y, d.x)) * -1; ed = 0.0007 * ns(i * 0.09, 2.2); r1, r2 = [], []
        for j in range(nx + 1): u = j / nx; x = -X / 2 + X * u + (ed + 0.0012 * ((i // 34) % 2)) * (1 if u > 0.5 else -1) * abs(2 * u - 1) ** 6; r1.append((x, lift(x, y + n.x * th / 2, z, i), z + n.y * th / 2)); r2.append((x, lift(x, y - n.x * th / 2, z, i), z - n.y * th / 2))
        out.append(r1); inn.append(r2)
    ring = [a + b[::-1] for a, b in zip(out, inn)]; w = len(ring[0]); hem = lambda i, j: (ring[i][j % w][0] + X / 2, L[i] * 0.284 / 0.297); s.rings(ring, 'gingham', hem); f = lambda p: (p[0] + X / 2, p[2]); a, b = ring[0], ring[-1]; m = nx + 1
    for R, fl in ((a, True), (b, False)): s.add(R, [(j, j + 1, w - 2 - j, w - 1 - j)[::-1 if fl else 1] for j in range(nx)], [[f(R[q]) for q in (j, j + 1, w - 2 - j, w - 1 - j)[::-1 if fl else 1]] for j in range(nx)], 'gingham')
    o = s.finish('towel:towel', 60); bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()

M = {}
if __name__ == '__main__':
    out = os.path.abspath(sys.argv[1]); only = sys.argv[sys.argv.index('--only') + 1].split(',') if '--only' in sys.argv else None
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    M.update(materials())
    for name, f in dict(slice=slices, jar=jars, knife=knife, cutlery=cutlery, plate=plate, bell=bell, clip=clip, towel=towel).items():
        if not only or name in only: f(); print(name)
    if (not only and '--nobag' not in sys.argv) or (only and 'bag' in only):
        import bag; bag.build(M); print('bag')
    print('parts', len(S.objects), 'triangles', sum(len(p.vertices) - 2 for o in S.objects if o.type == 'MESH' for p in o.data.polygons)); bpy.ops.wm.save_as_mainfile(filepath=out, compress=True); print('saved', out)
