"""The counter wall of the kitchen, modelled for baked light: worktop, tiles, cabinets, sink, tap, hob, hood, shelves,
cupboard, fridge. Used by build_house.py. App coordinates (metres, Y up, +z toward the participant), as in kit_lib.py.

Measurements that the task depends on (K) must stay in step with K in src/scene/house.js.
Every function returns Parts (kit_lib.Part), each tagged with what the page needs to know: which gaze target it belongs
to (aoi), whether things can rest on it (support), and which moving part it is (moves).
"""
import math, random
import bmesh
from mathutils import Vector, Matrix
from mathutils.geometry import tessellate_polygon
from kit_lib import *      # noqa: F401,F403

K = dict(Y=0.91, front=0.02, back=-0.62, x0=-1.9, x1=1.7, face=-0.02,
         sink=(0.80, 1.36, -0.50, -0.11), hob=(-1.78, -1.18), drawer=(-0.3, 0.3),
         shelves=(1.50, 1.86), shelf_x=(-0.44, 0.60), shelf_d=0.27,
         cup=(-1.06, -0.52, 1.45, 2.15, 0.34), fridge=(-2.66, -1.94, 1.9, 0.08),
         win=(0.72, 1.46, 1.15, 2.05), X0=-2.72, X1=1.72, Z1=3.0, ceil=2.6)

arc = lambda cx, cy, r, a0, a1, n: [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]

def rrect(x0, x1, z0, z1, r, n=8):
    """A rounded rectangle as a closed outline (counter-clockwise in its own plane), without a repeated last point."""
    P = arc(x1 - r, z1 - r, r, 0, 90, n) + arc(x0 + r, z1 - r, r, 90, 180, n) + arc(x0 + r, z0 + r, r, 180, 270, n) + arc(x1 - r, z0 + r, r, 270, 360, n)
    out = []
    for p in P:
        if not out or math.dist(p, out[-1]) > 1e-6: out.append(p)
    if math.dist(out[0], out[-1]) < 1e-6: out.pop()
    return out

def tb_flat(outline, holes=(), y=0.0, up=True):
    """A flat sheet in the xz plane: outline and holes are lists of (x, z)."""
    bm = tb_new(); loops = [[Vector((x, z, 0)) for x, z in L] for L in (outline, *holes)]; flat = [p for L in loops for p in L]
    vs = [bm.verts.new((p.x, y, p.y)) for p in flat]
    for t in tessellate_polygon(loops):
        a, b, c = (vs[i] for i in t); n = (b.co - a.co).cross(c.co - a.co)
        if n.length < 1e-12: continue
        try: bm.faces.new((a, b, c) if (n.y > 0) == up else (a, c, b))
        except ValueError: pass
    bmesh.ops.join_triangles(bm, faces=bm.faces[:], angle_face_threshold=0.02, angle_shape_threshold=3.1, topology_influence=0.3); return bm

def tb_wall(outline, y0, y1, inward=False):
    """Vertical faces along a closed outline (x, z)."""
    bm = tb_new(); n = len(outline); a = [bm.verts.new((x, y0, z)) for x, z in outline]; b = [bm.verts.new((x, y1, z)) for x, z in outline]
    for i in range(n): j = (i + 1) % n; bm.faces.new((a[i], b[i], b[j], a[j]) if not inward else (a[i], a[j], b[j], b[i]))
    return bm

def offset(outline, d):
    """Move a closed outline sideways by d (outward for a counter-clockwise one in (x, z))."""
    n = len(outline); out = []
    for i in range(n):
        p, a, b = Vector(outline[i]), Vector(outline[i - 1]), Vector(outline[(i + 1) % n]); d0, d1 = (p - a).normalized(), (b - p).normalized()
        n0, n1 = Vector((d0.y, -d0.x)), Vector((d1.y, -d1.x)); m = (n0 + n1); m = m / max(0.2, m.dot(n0)) if m.length > 1e-9 else n0; q = p + m * d; out.append((q.x, q.y))
    return out

def tb_rings(rings, close=True, cap0=False, cap1=False):
    """Skin a list of rings (each a list of points)."""
    bm = tb_new(); R = [[bm.verts.new(Vector(p)) for p in r] for r in rings]; n = len(R[0])
    for A, B in zip(R, R[1:]):
        for i in range(n if close else n - 1):
            j = (i + 1) % n
            try: bm.faces.new((A[i], A[j], B[j], B[i]))
            except ValueError: pass
    if cap0: bm.faces.new(R[0][::-1])
    if cap1: bm.faces.new(R[-1])
    return bm

def facing(bm, f):
    """Turn every face so that its normal agrees with f(centre) -> direction."""
    bm.normal_update(); bmesh.ops.reverse_faces(bm, faces=[x for x in bm.faces if x.normal.dot(Vector(f(x.calc_center_median()))) < 0]); return bm


class Kit:
    """Collects parts, with what the page needs to know about each."""
    def __init__(self, mats): self.m = mats; self.parts = []
    def part(self, name, aoi, support=False, moves=None, group='wall', density=1.0, smooth=False):
        P = Part(name, smooth_only=smooth); P.info = dict(aoi=aoi, support=support, moves=moves or '', group=group, density=density); self.parts.append(P); return P


# =====================================================================================================
def worktop(k):
    """A 30 mm stone slab with softened edges and a polished cut-out for the sink."""
    P = k.part('worktop', 'counter', support=True, density=2.0); M = k.m['stone']; Y, t, r = K['Y'], 0.03, 0.0035
    x0, x1, z0, z1 = K['x0'], K['x1'], K['back'] + 0.0005, K['front']; sx0, sx1, sz0, sz1 = K['sink']
    hole = rrect(sx0, sx1, sz0, sz1, 0.045, 10); wide = offset(hole, r)
    P.add(tb_flat([(x0 + r, z0), (x1 - r, z0), (x1 - r, z1 - r), (x0 + r, z1 - r)], [wide[::-1]], Y), M, uv='box', grain='x')
    q = [(r * math.sin(a), Y - r + r * math.cos(a)) for a in [math.pi / 2 * i / 4 for i in range(5)]]      # (outward, height) round the arris
    edge = lambda dx, dz: [(x0 + r - dx if s0 else x1 - r + dx, 0, zz) for s0, zz in ()]
    path = [(x0 + r, z0), (x0 + r, z1 - r), (x1 - r, z1 - r), (x1 - r, z0)]                                   # left, front, right
    rings = []
    for o, y in q + [(r, Y - t + 0.001), (r - 0.001, Y - t)]: rings.append([(path[0][0] - o, y, path[0][1]), (path[1][0] - o, y, path[1][1] + o), (path[2][0] + o, y, path[2][1] + o), (path[3][0] + o, y, path[3][1])])
    P.add(facing(tb_rings(rings, close=False), lambda c: (c.x - (x0 + x1) / 2 if abs(c.z - z1) > 0.01 else 0, 0.2, 1 if abs(c.z - z1) < 0.01 else 0)), M, uv='box', grain='x')
    mid = Vector(((sx0 + sx1) / 2, 0, (sz0 + sz1) / 2))
    P.add(facing(tb_rings([[(a, y, b) for a, b in offset(hole, r - o)] for o, y in q] + [[(a, Y - t, b) for a, b in hole]]), lambda c: (mid - c) * Vector((1, 0, 1)) + Vector((0, 0.001, 0))), M, uv='box', grain='x')
    P.add(tb_flat([(x0 + r, z0), (x1 - r, z0), (x1 - r, z1 - r), (x0 + r, z1 - r)], [hole[::-1]], Y - t, up=False), M, uv='box', grain='x')
    # the bead of sealant between stone and tiles
    S = k.part('sealant', 'counter'); prof = [(0, 0.004), (0.0012, 0.0016), (0.0040, 0)]
    S.add(facing(tb_rings([[(x, Y + b, K['back'] + 0.0078 + a) for a, b in prof] for x in (x0, x1)], close=False), lambda c: (0, 1, 1)), k.m['sealant'])


# =====================================================================================================
TILE = dict(w=0.150, h=0.0747, gap=0.0020, thick=0.0075)
def tiles(k, seed=5):
    """Hand-pressed glazed tiles in running bond, each a little out of true, set in grout."""
    rnd = random.Random(seed); P = k.part('tiles', 'backsplash', density=1.0); G = k.part('grout', 'backsplash'); tw, th, g, t = (TILE[a] for a in ('w', 'h', 'gap', 'thick'))
    zb = K['back']; y0 = K['Y'] + 0.003; wx0, wx1, wy0, wy1 = K['win']; hx0, hx1 = K['x0'], K['hob'][1] + 0.06
    fields = [(K['x0'], wx0 - 0.0, y0, 1.4500), (wx0 - 0.0, wx1 + 0.0, y0, wy0 - 0.034), (wx1 + 0.0, K['x1'] + 0.018, y0, 1.4500), (hx0, hx1, 1.4500, 1.9100)]
    bm = tb_new(); L = bm.loops.layers.uv.verify(); C = bm.loops.layers.float_color.new('tint')
    def one(x0, x1, ya, yb, key):
        r = random.Random(key); w, h = x1 - x0, yb - ya; rx, ry, dz = r.gauss(0, 0.0028), r.gauss(0, 0.0022), r.gauss(0, 0.00035); tone, warm = r.random(), r.random(); ou, ov = r.random() * 7, r.random() * 7
        e = 0.0032; xs = [0, e * 0.35, e, w * 0.5, w - e, w - e * 0.35, w]; ys = [0, e * 0.35, e, h * 0.5, h - e, h - e * 0.35, h]
        roll = lambda d: 0.0014 * max(0, 1 - d / e) ** 2                                                      # how far the glaze falls away near an edge
        V_ = [[bm.verts.new((x0 + a, ya + b, zb + t + dz - roll(min(a, w - a)) - roll(min(b, h - b)) + ry * (a - w / 2) + rx * (b - h / 2) - 0.0003 * ((2 * a / w - 1) ** 2 + (2 * b / h - 1) ** 2))) for a in xs] for b in ys]
        F = [bm.faces.new((V_[j][i], V_[j][i + 1], V_[j + 1][i + 1], V_[j + 1][i])) for j in range(6) for i in range(6)]
        rim = [V_[0][i] for i in range(7)] + [V_[j][6] for j in range(1, 7)] + [V_[6][i] for i in range(5, -1, -1)] + [V_[j][0] for j in range(5, 0, -1)]; back = [bm.verts.new((v.co.x, v.co.y, zb + 0.001)) for v in rim]
        F += [bm.faces.new((rim[i], back[i], back[(i + 1) % len(rim)], rim[(i + 1) % len(rim)])) for i in range(len(rim))]
        for f in F:
            for l in f.loops: l[L].uv = (l.vert.co.x + ou, l.vert.co.y + ov); l[C] = (tone, warm, 0, 1)
    for f, (fx0, fx1, fy0, fy1) in enumerate(fields):
        row = round((fy0 - y0) / (th + g)); y = y0 + row * (th + g)
        while y < fy1 - 0.006:
            yb = min(y + th, fy1 - (0 if fy1 > 1.44 else 0.001)); shift = (row % 2) * (tw + g) / 2; i = math.floor((fx0 - shift) / (tw + g)) - 1
            while True:
                a = i * (tw + g) + shift; b = a + tw; i += 1
                if a > fx1: break
                a, b = max(a, fx0 + (g / 2 if f else 0)), min(b, fx1 - g / 2)
                if b - a > 0.014 and yb - y > 0.01: one(a, b, y, yb, f'{f}:{row}:{i}')
            y += th + g; row += 1
    P.add(bm, k.m['glaze'])
    for fx0, fx1, fy0, fy1 in fields: G.add(tb_grid(2, 1, lambda u, v, A=(fx0, fx1, fy0, fy1): (A[0] + (A[1] - A[0]) * u, A[2] - 0.003 + (A[3] - A[2] + 0.003) * v, zb + t - 0.0022), uv=lambda u, v, A=(fx0, fx1, fy0, fy1): (A[0] + (A[1] - A[0]) * u, A[2] + (A[3] - A[2]) * v)), k.m['grout'])


# =====================================================================================================
def shaker(P, M, x0, x1, y0, y1, z, rail=0.060, t=0.020):
    """A framed door whose face lies at z: stiles running through, rails between them, and a recessed panel with a small moulding."""
    d = 0.0075; b = 0.0014
    for a, c in ((x0, x0 + rail), (x1 - rail, x1)): P.add(tb_box(a, c, y0, y1, z - t, z, b, 2), M, uv='box', grain='y')
    for a, c in ((y0, y0 + rail), (y1 - rail, y1)): P.add(tb_box(x0 + rail + 0.00012, x1 - rail - 0.00012, a, c, z - t, z - 0.00008, b * 0.6, 2), M, uv='box', grain='x')
    P.add(tb_box(x0 + rail - 0.004, x1 - rail + 0.004, y0 + rail - 0.004, y1 - rail + 0.004, z - t + 0.002, z - d, 0), M, uv='box', grain='y')
    bead = [(0, 0), (0.0006, -0.0012), (0.0016, -0.0022), (0.0034, -0.0046), (0.0062, -0.0062), (0.0074, -0.0075)]
    P.add(facing(tb_sweep(bead, [V(x0 + rail, y0 + rail, z), V(x1 - rail, y0 + rail, z), V(x1 - rail, y1 - rail, z), V(x0 + rail, y1 - rail, z)], up=(0, 0, 1), inside=((x0 + x1) / 2, (y0 + y1) / 2, z), closed=True), lambda c: (0, 0, 1)), M, uv='box', grain='x')

def bar_pull(P, M, x, y, z, length, vertical=False):
    """A solid brass bar on two posts."""
    s = length * 0.40; e = Vector((0, 1, 0)) if vertical else Vector((1, 0, 0)); c = Vector((x, y, z + 0.032)); h = length / 2
    prof = [(0, -h), (0.0042, -h), (0.0056, -h + 0.0014), (0.0056, h - 0.0014), (0.0042, h), (0, h)]
    P.add(tb_lathe(prof, c, e, 28), M, uv='box', grain='y' if vertical else 'x')
    for k_ in (-s, s):
        o = Vector((x, y, z)) + e * k_
        P.add(tb_lathe([(0.0078, 0), (0.0078, 0.0016), (0.0066, 0.0026), (0.0046, 0.0036), (0.0042, 0.006), (0.0042, 0.0275)], o, (0, 0, 1), 22), M)

def base_cabinets(k):
    C, B, D = k.m['paint_sage'], k.m['brass'], k.m['carcass']; zf, Y = K['face'], K['Y']; gap = 0.0015
    body = k.part('carcass', 'cabinet', density=0.35)
    body.add(tb_box(K['x0'] + 0.02, K['x1'] - 0.02, 0.0, 0.098, K['back'], zf - 0.062, 0.001), k.m['plinth'])
    body.add(tb_box(K['x0'] + 0.018, K['x1'] - 0.018, 0.098, 0.110, K['back'], zf - 0.022, 0), D); body.add(tb_box(K['x0'] + 0.018, K['drawer'][0] - 0.001, 0.110, Y - 0.031, zf - 0.040, zf - 0.0215, 0), D)
    body.add(tb_box(K['drawer'][1] + 0.001, K['x1'] - 0.018, 0.110, Y - 0.031, zf - 0.040, zf - 0.0215, 0), D); body.add(tb_box(K['drawer'][0] - 0.001, K['drawer'][1] + 0.001, 0.110, 0.7185, zf - 0.040, zf - 0.0215, 0), D)
    ends = k.part('cabinet_ends', 'cabinet', density=0.7)
    for a, b in ((K['x0'], K['x0'] + 0.018), (K['x1'] - 0.018, K['x1'])): ends.add(tb_box(a, b, 0.098, Y - 0.0305, K['back'], zf - 0.001, 0.001), C, uv='box', grain='y')
    # inside of the drawer opening
    x0, x1 = K['drawer']; well = k.part('drawer_well', 'drawer', density=0.6)
    for a, b, c, d, e, f in ((x0 - 0.001, x0 + 0.014, 0.7185, Y - 0.031, -0.60, zf - 0.0215), (x1 - 0.014, x1 + 0.001, 0.7185, Y - 0.031, -0.60, zf - 0.0215), (x0, x1, 0.7085, 0.7185, -0.60, zf - 0.0215), (x0, x1, 0.7185, Y - 0.031, -0.612, -0.60)): well.add(tb_box(a, b, c, d, e, f, 0), D)
    xs = [K['x0'], K['hob'][1] + 0.03, K['drawer'][0], K['drawer'][1], K['sink'][0] - 0.02, K['sink'][1] + 0.02, K['x1']]; top, split = Y - 0.0355, 0.72
    fronts = k.part('cabinet_fronts', 'cabinet', density=1.3); pulls = k.part('cabinet_pulls', 'cabinet')
    for i, (a, b) in enumerate(zip(xs, xs[1:])):
        if i != 2:
            fronts.add(tb_box(a + gap, b - gap, split + gap, top, zf - 0.020, zf, 0.0014, 3), C, uv='box', grain='x'); bar_pull(pulls, B, (a + b) / 2, (split + top) / 2, zf, min(0.22, (b - a) * 0.42))
        n = 2 if b - a > 0.62 else 1
        for j in range(n):
            p, q = a + (b - a) * j / n, a + (b - a) * (j + 1) / n; shaker(fronts, C, p + gap, q - gap, 0.112, split - gap, zf)
            bar_pull(pulls, B, (q - 0.032 if j == 0 else p + 0.032) if n == 2 else q - 0.032, split - 0.115, zf, 0.14, True)
    # the knife drawer: front, box and pull move together. Its origin is the closed face, so that the page can slide it along z.
    dr = k.part('drawer', 'drawer', moves='drawer', density=1.3); bottom = k.part('drawer_bottom', 'drawer', moves='drawer', support=True, density=0.8); dp = k.part('drawer_pull', 'drawer', moves='drawer')
    dr.add(tb_box(x0 + gap, x1 - gap, split + gap, top, zf - 0.020, zf, 0.0014, 3), C, uv='box', grain='x'); bar_pull(dp, B, 0, (split + top) / 2, zf, 0.2)
    bx, w, y0, y1, z0 = 0.016, 0.014, split + 0.010, top - 0.022, zf - 0.50
    bottom.add(tb_box(x0 + bx + w, x1 - bx - w, y0, y0 + 0.012, z0 + w, zf - 0.0205 - w, 0), k.m['birch'], uv='box', grain='z')
    for a, b, e, f in ((x0 + bx, x0 + bx + w, z0, zf - 0.0205), (x1 - bx - w, x1 - bx, z0, zf - 0.0205)): dr.add(tb_box(a, b, y0 - 0.004, y1, e, f, 0.0012), k.m['birch'], uv='box', grain='z')
    for e, f in ((z0, z0 + w), (zf - 0.0205 - w, zf - 0.0205)): dr.add(tb_box(x0 + bx + w, x1 - bx - w, y0 - 0.004, y1, e, f, 0.0012), k.m['birch'], uv='box', grain='x')


# =====================================================================================================
def sink(k):
    """An undermounted steel bowl with rounded corners, falling slightly to a strainer."""
    P = k.part('sink', 'sink', support=True, density=1.0); M = k.m['steel_brushed']; x0, x1, z0, z1 = K['sink']; Y = K['Y'] - 0.03; o = 0.004; depth = 0.185; f = 0.028
    top = rrect(x0 - o, x1 + o, z0 - o, z1 + o, 0.05, 10); cx, cz = (x0 + x1) / 2, (z0 + z1) / 2; rings = [[(a, Y, b) for a, b in offset(top, 0.018)], [(a, Y, b) for a, b in top], [(a, Y - 0.002, b) for a, b in offset(top, -0.0015)]]
    for i in range(7):      # walls, then the fillet to the floor
        a = math.pi / 2 * i / 6; rings.append([(p, Y - depth + f - f * math.sin(a), q) for p, q in offset(top, -0.006 - f * (1 - math.cos(a)))])
    inner = offset(top, -0.006 - f); R = 0.057
    for s in (0.25, 0.5, 0.75, 1.0):                                                                          # the floor, falling 5 mm to the drain
        ring = []
        for p, q in inner: d = Vector((p - cx, q - cz)); e = d.normalized() * R; ring.append((cx + d.x + (e.x - d.x) * s, Y - depth - 0.005 * s, cz + d.y + (e.y - d.y) * s))
        rings.append(ring)
    P.add(facing(tb_rings(rings), lambda c: (cx - c.x, 0.35, cz - c.z)), M, uv='box', grain='x')
    D = k.part('strainer', 'sink'); S = k.m['steel']; o_ = (cx, Y - depth - 0.005, cz)
    D.add(tb_lathe([(R + 0.0005, 0), (R - 0.004, 0.0012), (R - 0.010, 0.0006), (R - 0.013, -0.003), (R - 0.014, -0.012), (0.012, -0.014), (0.010, -0.010), (0.004, -0.009), (0.0035, 0.0), (0.008, 0.002), (0.008, 0.005), (0, 0.006)], o_, seg=48), S)
    for i in range(10):
        a = 2 * math.pi * i / 10
        for r in (0.022, 0.033): D.add(tb_cyl((cx + r * math.cos(a), o_[1] - 0.0125, cz + r * math.sin(a)), (cx + r * math.cos(a), o_[1] - 0.0122, cz + r * math.sin(a)), 0.0035, seg=12), k.m['slot_dark'])

def tap(k):
    P = k.part('tap', 'faucet'); M = k.m['steel_satin']; x = (K['sink'][0] + K['sink'][1]) / 2; z = K['sink'][2] - 0.055; Y = K['Y']
    P.add(tb_lathe([(0, 0), (0.027, 0), (0.027, 0.0035), (0.0255, 0.005), (0.0185, 0.0055), (0.0185, 0.118), (0.0178, 0.1195), (0.0130, 0.122), (0.0125, 0.13)], (x, Y, z), seg=48), M)
    R = 0.088; h = 0.30; path = [V(x, Y + 0.12, z), V(x, Y + 0.2, z)] + [V(x, Y + h + R * math.sin(a), z + R - R * math.cos(a)) for a in [math.pi * 1.06 * i / 26 for i in range(27)]]; d = (path[-1] - path[-2]).normalized()
    P.add(tb_tube(path + [path[-1] + d * 0.03], 0.0118, seg=28, caps=False), M)
    e = path[-1] + d * 0.028; P.add(tb_lathe([(0.0122, 0), (0.0150, 0.004), (0.0158, 0.03), (0.0168, 0.075), (0.0165, 0.0765), (0.0135, 0.077), (0.0132, 0.0745), (0, 0.0745)], e, d, 40), M)      # pull-down spray head
    P.add(tb_lathe([(0, 0.0762), (0.0128, 0.0762), (0.0128, 0.0745)], e, d, 30), k.m['slot_dark'])
    P.add(tb_lathe([(0, 0), (0.0150, 0), (0.0150, 0.020), (0.0135, 0.0225), (0, 0.0232)], (x + 0.0165, Y + 0.072, z), (1, 0, 0), 32), M)
    P.add(tb_tube([V(x + 0.030, Y + 0.074, z), V(x + 0.037, Y + 0.095, z + 0.004), V(x + 0.046, Y + 0.14, z + 0.012), V(x + 0.050, Y + 0.158, z + 0.015)], [0.0058, 0.0050, 0.0044, 0.0046], seg=18), M)

def soap(k):
    """A stoneware soap dispenser and a dish brush in a pot, behind the bowl."""
    P = k.part('soap', 'sink_things'); x, z, Y = 0.90, K['sink'][2] - 0.052, K['Y']; C = k.m['stoneware_cream']; B = k.m['steel_satin']
    P.add(tb_lathe([(0, 0.0005), (0.030, 0.0005), (0.0325, 0.003), (0.0335, 0.02), (0.0335, 0.105), (0.031, 0.114), (0.020, 0.121), (0.0135, 0.124), (0.0135, 0.131), (0, 0.131)], (x, Y, z), seg=48), C)
    P.add(tb_lathe([(0.0145, 0.130), (0.0145, 0.140), (0.0130, 0.1415), (0.0050, 0.142), (0.0050, 0.166), (0.0090, 0.167), (0.0090, 0.177), (0.0080, 0.178), (0, 0.178)], (x, Y, z), seg=32), B)
    P.add(tb_tube([V(x, Y + 0.172, z), V(x + 0.004, Y + 0.1725, z + 0.018), V(x + 0.008, Y + 0.170, z + 0.036), V(x + 0.0095, Y + 0.164, z + 0.043)], [0.0046, 0.0042, 0.0036, 0.0032], seg=16), B)


# =====================================================================================================
def hob(k):
    x0, x1 = K['hob']; Y = K['Y']; P = k.part('hob', 'cooktop', support=True, density=0.8); z0, z1 = -0.56, -0.06
    b = tb_box(x0, x1, Y + 0.0006, Y + 0.0060, z0, z1, 0.0016, 2); L = b.loops.layers.uv.verify()
    for f in b.faces:
        for l in f.loops: l[L].uv = ((l.vert.co.x - x0) / (x1 - x0), (z1 - l.vert.co.z) / (z1 - z0))
    P.add(b, k.m['hob_glass'])

def hood(k):
    """A steel chimney hood: a shallow box with a button panel, a canopy drawn up to the flue."""
    P = k.part('hood', 'hood', density=0.7); M = k.m['steel_brushed']; cx = sum(K['hob']) / 2; zb = K['back'] + 0.0085; hw, d, y0, h1, y1 = 0.30, 0.46, 1.66, 0.055, 1.93; fw, fd = 0.135, 0.25
    sq = lambda hw_, zf, r, y: [(p, y, q) for p, q in rrect(cx - hw_, cx + hw_, zb, zf, r, 3)]
    P.add(facing(tb_rings([sq(hw, zb + d, 0.004, y0), sq(hw, zb + d, 0.004, y0 + h1)]), lambda c: (c.x - cx, 0, c.z - zb - d / 2)), M, uv='box', grain='x')
    P.add(facing(tb_rings([sq(hw, zb + d, 0.004, y0 + h1), sq(hw - 0.001, zb + d - 0.001, 0.004, y0 + h1 + 0.001), sq(fw, zb + fd, 0.004, y1)]), lambda c: (c.x - cx, 0.3, c.z - zb - 0.1)), M, uv='box', grain='x')
    P.add(facing(tb_rings([sq(fw, zb + fd, 0.004, y1), sq(fw, zb + fd, 0.004, K['ceil'])]), lambda c: (c.x - cx, 0, c.z - zb - fd / 2)), M, uv='box', grain='y')
    P.add(tb_box(cx - hw + 0.02, cx + hw - 0.02, y0 + 0.004, y0 + 0.006, zb + 0.02, zb + d - 0.02, 0), M, uv='box', grain='x')      # filters, set up inside the rim
    P.add(facing(tb_rings([sq(hw, zb + d, 0.004, y0), sq(hw - 0.02, zb + d - 0.02, 0.003, y0), sq(hw - 0.02, zb + d - 0.02, 0.003, y0 + 0.004)]), lambda c: (0, -1, 0)), M, uv='box', grain='x')
    for i in range(5): P.add(tb_lathe([(0, 0.0022), (0.0055, 0.0022), (0.0065, 0.0012), (0.0065, 0)], (cx - 0.05 + 0.025 * i, y0 + h1 / 2, zb + d), (0, 0, 1), 20), k.m['steel'])


# =====================================================================================================
def shelves(k):
    """Two oak boards on bent brass brackets, with a strip of light under the lower one."""
    x0, x1 = K['shelf_x']; zb = K['back']; d = K['shelf_d']; W, B = k.m['oak'], k.m['brass']
    for i, y in enumerate(K['shelves']):
        P = k.part(f'shelf_{i}', 'shelf', support=True, density=1.4); b = tb_box(x0, x1, y - 0.03, y, zb + 0.0005 + (0.0 if y > 1.6 else 0.0), zb + d, 0.0022, 3); uv_box(b, 'x'); L = b.loops.layers.uv.active
        for f in b.faces:      # end grain on the two ends, and each board from another part of the tree
            for l in f.loops: l[L].uv = (l[L].uv[0] + 0.37 * i, l[L].uv[1] + 0.61 * i)
        P.add(b, W)
        H = k.part(f'brackets_{i}', 'shelf')
        for x in (x0 + 0.13, x1 - 0.13):
            w, t = 0.0125, 0.0045; r = 0.010; zw = zb + (0.0085 if y < 1.6 else 0.0005); yb = y - 0.0305
            line = [(zw + t / 2, y - 0.175), (zw + t / 2, yb - t / 2 - r)] + [(zw + t / 2 + r - r * math.cos(a), yb - t / 2 - r + r * math.sin(a)) for a in [math.pi / 2 * j / 6 for j in range(1, 7)]] + [(zb + d + 0.0035 - r, yb - t / 2)] + [(zb + d + 0.0035 - r + r * math.sin(a), yb - t / 2 + r - r * math.cos(a)) for a in [math.pi / 2 * j / 6 for j in range(1, 7)]] + [(zb + d + 0.0035, y - 0.004)]
            rings = []
            for j, (z, yy) in enumerate(line):
                a = Vector(line[max(0, j - 1)]); c = Vector(line[min(len(line) - 1, j + 1)]); T = (c - a).normalized(); N = Vector((T.y, -T.x)) * t / 2; e = 0.0009
                rings.append([(x + sx * (w - (e if edge else 0)), yy + s * N.y * (1 if edge else 1 - 2 * e / t), z + s * N.x * (1 if edge else 1 - 2 * e / t)) for s, sx, edge in ((1, -1, 1), (1, 1, 1), (1, 1, 0), (-1, 1, 0), (-1, 1, 1), (-1, -1, 1), (-1, -1, 0), (1, -1, 0))])
            tb = tb_rings(rings, cap0=True, cap1=True); bmesh.ops.recalc_face_normals(tb, faces=tb.faces[:]); H.add(tb, B, uv='box', grain='y')
            for yy in (y - 0.155, y - 0.075): H.add(tb_lathe([(0, 0.0016), (0.0022, 0.0017), (0.0040, 0.0010), (0.0046, 0)], (x, yy, zw + t), (0, 0, 1), 20), B)
    y = K['shelves'][0] - 0.03; zs = zb + 0.115; S = k.part('light_strip', 'shelf', density=0.3)
    S.add(tb_box(x0 + 0.05, x1 - 0.05, y - 0.0085, y, zs - 0.0085, zs + 0.0085, 0.0008), k.m['steel_satin']); Q = k.part('light_strip_lens', 'shelf'); Q.add(tb_box(x0 + 0.054, x1 - 0.054, y - 0.0098, y - 0.0080, zs - 0.0062, zs + 0.0062, 0.0005), k.m['lamp_strip'])

def cupboard(k):
    x0, x1, y0, y1, d = K['cup']; zb = K['back']; zc = zb + d; t = 0.018; C, I = k.m['paint_sage'], k.m['carcass']; P = k.part('cupboard', 'cupboard', density=1.0)
    for a, b in ((x0, x0 + t), (x1 - t, x1)): P.add(tb_box(a, b, y0, y1, zb + 0.0005, zc - 0.0205, 0.0010), C, uv='box', grain='y')
    P.add(tb_box(x0 + t, x1 - t, y1 - t, y1, zb + 0.0005, zc - 0.0205, 0), C, uv='box', grain='x')
    for n, a, b, e in (('cupboard_floor', y0, y0 + t, 0.0205), ('cupboard_shelf', 1.80, 1.80 + t, 0.04)):
        Q = k.part(n, 'cupboard', support=True, density=0.9); Q.add(tb_box(x0 + t, x1 - t, a, b, zb + 0.0065, zc - e, 0), C if n.endswith('floor') else I, uv='box', grain='x')
    P.add(tb_box(x0 + t, x1 - t, y0 + t, y1 - t, zb + 0.0005, zb + 0.0065, 0), I)
    D = k.part('cupboard_door', 'cupboard', moves='cupboard_door', density=1.3); shaker(D, C, x0 + 0.0015, x1 - 0.0015, y0 + 0.0015, y1 - 0.0015, zc); H = k.part('cupboard_pull', 'cupboard', moves='cupboard_door'); bar_pull(H, k.m['brass'], x1 - 0.031, y0 + 0.12, zc, 0.14, True)

def fridge(k):
    """An off-white enamelled fridge with a full-height door."""
    x0, x1, h, zf = K['fridge']; zb = K['back']; t = 0.03; E, I = k.m['fridge'], k.m['fridge_inner']; P = k.part('fridge', 'fridge', density=0.6)
    P.add(tb_box(x0, x0 + t, 0.02, h, zb, zf, 0.004, 2), E); P.add(tb_box(x1 - t, x1, 0.02, h, zb, zf, 0.004, 2), E); P.add(tb_box(x0 + t, x1 - t, h - t, h, zb, zf, 0.004, 2), E); P.add(tb_box(x0 + 0.02, x1 - 0.02, 0, 0.055, zb, zf - 0.04, 0.001), k.m['plinth'])
    Q = k.part('fridge_inside', 'fridge', moves='', density=0.5); b = tb_box(x0 + t + 0.0005, x1 - t - 0.0005, 0.06, h - t - 0.0005, zb + t, zf + 0.0005, 0.018, 3); bmesh.ops.delete(b, geom=[f for f in b.faces if f.calc_center_median().z > zf - 0.0005], context='FACES'); bmesh.ops.reverse_faces(b, faces=b.faces[:]); Q.add(b, I)
    for y in (0.55, 0.9, 1.22):
        S = k.part(f'fridge_shelf_{int(y * 100)}', 'fridge', support=True); S.add(tb_box(x0 + t + 0.004, x1 - t - 0.004, y, y + 0.006, zb + t + 0.02, zf - 0.052, 0.0008), k.m['glass_shelf']); S.add(tb_box(x0 + t + 0.004, x1 - t - 0.004, y - 0.004, y + 0.008, zf - 0.052, zf - 0.044, 0.002), k.m['plastic_white'])
    B = k.part('fridge_bin', 'fridge'); B.add(tb_box(x0 + t + 0.01, x1 - t - 0.01, 0.08, 0.3, zb + t + 0.02, zf - 0.04, 0.012, 3), k.m['plastic_clear'])
    D = k.part('fridge_door', 'fridge', moves='fridge_door', density=0.8); D.add(tb_box(x0 + 0.001, x1 - 0.001, 0.062, h - 0.003, zf + 0.007, zf + 0.070, 0.014, 5), E); D.add(tb_box(x0 + 0.018, x1 - 0.018, 0.08, h - 0.02, zf + 0.0005, zf + 0.0072, 0.002), k.m['gasket'])
    for y in (0.45, 0.85, 1.25): D.add(tb_box(x0 + 0.06, x1 - 0.06, y, y + 0.075, zf - 0.105, zf - 0.002, 0.012, 3), k.m['plastic_clear'])
    H = k.part('fridge_handle', 'fridge', moves='fridge_door'); x = x1 - 0.055; z = zf + 0.070
    H.add(tb_lathe([(0, -0.32), (0.0085, -0.32), (0.0105, -0.318), (0.0105, 0.318), (0.0085, 0.32), (0, 0.32)], (x, 1.15, z + 0.040), (0, 1, 0), 32), k.m['steel_satin'], uv='box', grain='y')
    for s in (-0.26, 0.26): H.add(tb_lathe([(0.0095, 0), (0.0085, 0.004), (0.0070, 0.032)], (x, 1.15 + s, z), (0, 0, 1), 20), k.m['steel_satin'])

def downlights(k):
    for i, x in enumerate((-1.0, 0.0, 1.0)):
        P = k.part(f'downlight_{i}', 'ceiling'); o = (x, K['ceil'], -0.05); P.add(tb_lathe([(0.052, 0), (0.0525, 0.0025), (0.049, 0.0045), (0.041, 0.0035), (0.038, -0.004), (0.036, -0.03)], o, (0, -1, 0), 40), k.m['paint_white']); P.add(tb_lathe([(0, -0.028), (0.0365, -0.028)], o, (0, -1, 0), 40), k.m['lamp_down'])

ALL = (worktop, tiles, base_cabinets, sink, tap, soap, hob, hood, shelves, cupboard, fridge, downlights)
