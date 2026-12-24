#!/usr/bin/env python3
"""Put the whole house together in Blender: counter wall, room, hall, furniture, windows, lamps, and what can be seen outside.

    python3 tools/blender/build_house.py OUT.blend        # HOUSE_SRC, HOUSE_GEN: scans and generated textures

The file is then used by render_house.py (reference pictures), bake_house.py (light) and export_house.py (what the page loads).
App coordinates throughout (metres, Y up); see counter_wall.py and build_room_kit.py for the parts.
"""
import bpy, math, os, sys, json
from mathutils import Matrix, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_room_kit as RK            # (resets the scene)
import house_data as HD
import counter_wall as CW, house_mats as HM
from kit_lib import *                  # noqa: F401,F403
SRC = HM.SRC; GEN = os.environ.get('HOUSE_GEN', os.path.expanduser('~/kitchen/gen')); K = CW.K
D, H, W = dict(cx=0.2, w=0.9, h=2.1, wall=0.14, open=78), dict(x0=-0.7, x1=0.75, z1=5.2, ceil=2.4), dict(z=1.75, w=1.0, y0=0.95, h=1.2, reveal=0.16)      # door, hall, side window: as R in room.js
T = dict(x=1.35, z=1.75); L90 = math.pi / 2
app = lambda at=(0, 0, 0), ry=0.0, rx=0.0, rz=0.0, s=1.0: Matrix.Translation(at) @ Matrix.Rotation(rx, 4, 'X') @ Matrix.Rotation(ry, 4, 'Y') @ Matrix.Rotation(rz, 4, 'Z') @ Matrix.Scale(s, 4)      # three.js's XYZ order
to_blender = lambda M: TO_BLENDER @ M @ FROM_BLENDER

def tag(ob, aoi, support=False, moves='', group='room', density=1.0, furnishing=False):
    for k, v in dict(aoi=aoi, support=int(support), moves=moves, group=group, density=density, furnishing=int(furnishing)).items(): ob[k] = v

def quad(P, pts, mat, holes=()):
    """A flat polygon (app coordinates) with holes, box-mapped in metres."""
    from mathutils.geometry import tessellate_polygon
    bm = tb_new(); loops = [[Vector(p) for p in Lp] for Lp in (pts, *holes)]; flat = [p for Lp in loops for p in Lp]; vs = [bm.verts.new(p) for p in flat]; n = (loops[0][1] - loops[0][0]).cross(loops[0][2] - loops[0][1])
    for t in tessellate_polygon(loops):
        a, b, c = (vs[i] for i in t); m = (b.co - a.co).cross(c.co - a.co)
        if m.length < 1e-12: continue
        bm.faces.new((a, b, c) if m.dot(n) > 0 else (a, c, b))
    bmesh.ops.join_triangles(bm, faces=bm.faces[:], angle_face_threshold=0.02, angle_shape_threshold=3.1); P.add(bm, mat, uv='box', grain='y')

def architecture(k):
    X0, X1, Z0, Z1, C = K['X0'], K['X1'], K['back'], K['Z1'], K['ceil']; Pl, Ce, Fl = k.m['plaster'], k.m['ceiling'], k.m['parquet']; wx0, wx1, wy0, wy1 = K['win']; R = W['reveal']
    P = k.part('floor', 'floor', support=True, group='room'); P.add(tb_grid(6, 6, lambda u, v: (X0 + (X1 - X0) * u, 0, Z1 + (Z0 - Z1) * v), uv=lambda u, v: (X0 + (X1 - X0) * u, Z1 + (Z0 - Z1) * v)), Fl); P.add(tb_grid(2, 3, lambda u, v: (H['x0'] + (H['x1'] - H['x0']) * u, 0, H['z1'] + (Z1 - H['z1']) * v), uv=lambda u, v: (H['x0'] + (H['x1'] - H['x0']) * u, H['z1'] + (Z1 - H['z1']) * v)), Fl)
    P = k.part('ceiling', 'ceiling', group='room'); quad(P, [(X0, C, Z0), (X1, C, Z0), (X1, C, Z1), (X0, C, Z1)], Ce, [[(x + 0.05 * math.cos(a), C, -0.05 + 0.05 * math.sin(a)) for a in [math.pi * 2 * i / 24 for i in range(24)]] for x in (-1.0, 0.0, 1.0)])
    P = k.part('wall_back', 'wall', group='wall', density=0.8); quad(P, [(X0, 0, Z0), (X1, 0, Z0), (X1, C, Z0), (X0, C, Z0)], Pl, [[(wx0, wy0, Z0), (wx1, wy0, Z0), (wx1, wy1, Z0), (wx0, wy1, Z0)]])
    for a, b, c, d in (((wx0, wy0, Z0), (wx0, wy0, Z0 - R), (wx0, wy1, Z0 - R), (wx0, wy1, Z0)), ((wx1, wy0, Z0 - R), (wx1, wy0, Z0), (wx1, wy1, Z0), (wx1, wy1, Z0 - R)), ((wx0, wy1, Z0), (wx0, wy1, Z0 - R), (wx1, wy1, Z0 - R), (wx1, wy1, Z0))): quad(P, [a, b, c, d], Pl)
    P = k.part('walls', 'wall', group='room'); quad(P, [(X0, 0, Z1), (X0, 0, Z0), (X0, C, Z0), (X0, C, Z1)], Pl)
    z0, z1, y0, y1 = W['z'] - W['w'] / 2, W['z'] + W['w'] / 2, W['y0'], W['y0'] + W['h']
    quad(P, [(X1, 0, Z0), (X1, 0, Z1), (X1, C, Z1), (X1, C, Z0)], Pl, [[(X1, y0, z0), (X1, y0, z1), (X1, y1, z1), (X1, y1, z0)]])
    for q in (((X1, y0, z0), (X1, y1, z0), (X1 + R, y1, z0), (X1 + R, y0, z0)), ((X1, y0, z1), (X1 + R, y0, z1), (X1 + R, y1, z1), (X1, y1, z1)), ((X1, y1, z0), (X1, y1, z1), (X1 + R, y1, z1), (X1 + R, y1, z0))): quad(P, list(q), Pl)
    dx0, dx1 = D['cx'] - D['w'] / 2, D['cx'] + D['w'] / 2; quad(P, [(X1, 0, Z1), (dx1, 0, Z1), (dx1, D['h'], Z1), (dx0, D['h'], Z1), (dx0, 0, Z1), (X0, 0, Z1), (X0, C, Z1), (X1, C, Z1)], Pl)
    P = k.part('hall_walls', 'hall', group='room', density=0.6); hz, hx0, hx1, hz1, hc = Z1 + D['wall'], H['x0'], H['x1'], H['z1'], H['ceil']
    quad(P, [(hx0, 0, hz), (dx0, 0, hz), (dx0, D['h'], hz), (dx1, D['h'], hz), (dx1, 0, hz), (hx1, 0, hz), (hx1, hc, hz), (hx0, hc, hz)], Pl)
    for q in (((hx0, 0, hz1), (hx0, 0, hz), (hx0, hc, hz), (hx0, hc, hz1)), ((hx1, 0, hz), (hx1, 0, hz1), (hx1, hc, hz1), (hx1, hc, hz)), ((hx1, 0, hz1), (hx0, 0, hz1), (hx0, hc, hz1), (hx1, hc, hz1))): quad(P, list(q), Pl)
    quad(P, [(hx0, hc, hz), (hx1, hc, hz), (hx1, hc, hz1), (hx0, hc, hz1)], Ce)

# ---- the room kit's parts and where they go (room.js until v0.9): name, position, turn, what it stands on, gaze target, furnishing?
def kit_places():
    X0, X1, Z0, Z1 = K['X0'], K['X1'], K['back'], K['Z1']; wx0, wx1, wy0, wy1 = K['win']; wy = W['y0'] + W['h']; I = Matrix.Identity(4); frame = app((D['cx'], 0, Z1), math.pi); dz = app((-1.55, 0, Z1), math.pi); rail = app((X0, 1.62, 1.36), L90); table = app((T['x'], 0, T['z']), L90)
    return [('cornice', I, 'ceiling', 0), ('skirting', I, 'wall', 0), ('hall_trim', I, 'hall', 0), ('door_frame', frame, 'door', 0), ('door_leaf', frame @ app((-D['w'] / 2 + 0.03, 0, -D['wall']), math.radians(D['open'])), 'door', 0),
        ('window_side', app((X1, W['y0'] + W['h'] / 2, W['z']), -L90), 'window_side', 0), ('window_back', app(((wx0 + wx1) / 2, (wy0 + wy1) / 2, Z0)), 'window', 0), ('radiator', app((1.23, 0, Z1), math.pi), 'radiator', 0), ('switch_plate', app((D['cx'] + D['w'] / 2 + 0.2, 1.18, Z1), math.pi), 'switch', 0),
        ('outlet_plate', app((-0.84, 1.13, Z0 + 0.0078)), 'socket', 0), ('outlet_plate', app((0.5, 1.13, Z0 + 0.0078)), 'socket', 0), ('outlet_plate', app((X1, 0.32, 0.55), -L90), 'socket', 0), ('hall_light', app(((H['x0'] + H['x1']) / 2, H['ceil'], 4.15)), 'hall', 0),
        ('blind_side', app((X1, wy + 0.07, W['z']), -L90), 'blind', 1), ('blind_side_rail', app((X1, wy + 0.07, W['z']), -L90), 'blind', 1), ('blind_back', app(((wx0 + wx1) / 2, wy1 + 0.06, Z0)), 'blind', 1), ('blind_back_rail', app(((wx0 + wx1) / 2, wy1 + 0.06, Z0)), 'blind', 1),
        ('table_runner', table, 'table', 1), ('dresser', dz, 'dresser', 1), ('dresser_ware', dz, 'dresser', 1), ('peg_rail', rail, 'peg_rail', 1), ('apron', rail, 'apron', 1), ('apron_straps', rail, 'apron', 1), ('tea_towel', rail, 'tea_towel', 1), ('tea_towel_loop', rail, 'tea_towel', 1)]

# ---- Poly Haven scans: model, name, position, gaze target
def scan_places():
    X0, X1, Z0, Z1 = K['X0'], K['X1'], K['back'], K['Z1']; table = app((T['x'], 0, T['z']), L90); dz = app((-1.55, 0, Z1), math.pi); bowl = table @ app((-0.22, 0.81, 0.02), 0.6)
    fruit = [(i, 'fruit', bowl @ app((x, y, z), ry, 0, rz), 'fruit_bowl') for i, x, y, z, ry, rz in (('food_apple_01', 0.045, 0.022, 0.03, 0.4, 0.15), ('food_apple_01', -0.055, 0.02, -0.02, 2.2, -0.2), ('lemon', 0.0, 0.065, -0.065, 1.0, 1.3), ('lemon', -0.02, 0.07, 0.075, 2.6, 1.5))]
    return [('modern_ceiling_lamp_01', 'pendant', app((T['x'], K['ceil'] - 1.173, T['z'])), 'pendant'), ('wooden_table_02', 'table', table, 'table'), ('painted_wooden_chair_01', 'chair_1', app((T['x'] - 0.03, 0, T['z'] - 0.75), 0.06), 'chair'), ('painted_wooden_chair_01', 'chair_2', app((T['x'] + 0.02, 0, T['z'] + 0.71), math.pi - 0.1), 'chair'), ('painted_wooden_chair_01', 'chair_3', app((T['x'] - 0.66, 0, T['z'] + 0.1), L90 + 0.35), 'chair'),
        ('wooden_bowl_01', 'fruit_bowl', bowl, 'fruit_bowl'), *fruit, ('ceramic_vase_04', 'jug', table @ app((0.3, 0.81, -0.06), 2.2), 'table'), ('potted_plant_04', 'sill_plant', app((X1 + 0.07, W['y0'], W['z'] - 0.3), 1.1), 'plant'), ('hanging_picture_frame_01', 'picture_1', app((X1, 1.56, 0.62), -L90), 'picture'), ('hanging_picture_frame_02', 'picture_2', app((1.23, 1.6, Z1), math.pi), 'picture'),
        ('book_encyclopedia_set_01', 'books', dz @ app((-0.67, 0.9, 0.17)), 'dresser'), ('ceramic_vase_02', 'vase', dz @ app((0.13, 0.9, 0.25)), 'dresser'), ('standing_picture_frame_01', 'photo', dz @ app((-0.02, 0.9, 0.3), -L90 + 0.25), 'dresser'), ('potted_plant_01', 'floor_plant', app((-2.5, 0, 2.6), 2.0), 'plant'), ('bar_chair_round_01', 'stool', app((-2.36, 0, 1.1), 0.7), 'stool'),
        ('wooden_broom', 'broom', Matrix.Translation((X0 + 0.27, 0.122, 2.12)) @ Matrix.Rotation(0.19, 4, 'Z') @ Matrix.Rotation(L90, 4, 'Y'), 'broom'), ('wicker_basket_02', 'basket', app((-0.33, 0, 4.9), 0.5), 'hall'), ('potted_plant_02', 'hall_plant', app((0.32, 0, 4.82), 2.4), 'hall'), ('wall_clock', 'wall_clock', app((0.08, 2.22, Z0 + 0.002)), 'wall_clock')]

def load_scan(model, folder=None):
    """Import a scan once; returns [(object, its matrix)] kept out of the scene for copying."""
    if model not in load_scan.cache:
        have = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=os.path.join(folder or os.path.join(SRC, 'models'), model, model + '.gltf')); new = [o for o in bpy.data.objects if o not in have]; bpy.context.view_layer.update()
        for o in new:      # heavy scans that only stand about across the room
            k = THIN.get(model)
            if o.type == 'MESH' and k and not folder:
                bpy.context.view_layer.objects.active = o; m = o.modifiers.new('thin', 'DECIMATE'); m.ratio = k; dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); o.data = me
        load_scan.cache[model] = [(o, o.matrix_world.copy(), o.name) for o in new if o.type == 'MESH']
        for o in new:
            for c in list(o.users_collection): c.objects.unlink(o)
    return load_scan.cache[model]
load_scan.cache = {}; THIN = dict(potted_plant_01=0.25, potted_plant_02=0.15, book_encyclopedia_set_01=0.12, wicker_basket_02=0.2, wooden_broom=0.4, bar_chair_round_01=0.5, wooden_bowl_01=0.4, food_apple_01=0.25, lemon=0.25, ceramic_vase_02=0.5, ceramic_vase_04=0.5)
def place_scan(model, name, M, node=None):
    out = []
    for o, m, n in load_scan(model):
        if node and not n.startswith(node): continue
        c = bpy.data.objects.new(name, o.data); bpy.context.scene.collection.objects.link(c); c.matrix_world = to_blender(M) @ m; c['model'] = model; out.append(c)
    return out

def lamps():
    """Lights of the house. The daylight comes in through two bright sheets just outside the windows (which the camera does not see). How
    strong each lamp is was chosen from pictures of every lamp by itself (render_house.py --lamps), mixed in different ways."""
    def area(name, at, look, size, color, watts, portal=False):
        L = bpy.data.lights.new(name, 'AREA'); L.shape = 'RECTANGLE'; L.size, L.size_y = size; L.color = color; L.energy = watts; o = bpy.data.objects.new(name, L); bpy.context.scene.collection.objects.link(o)
        d = (TO_BLENDER.to_3x3() @ (Vector(look) - Vector(at))).normalized(); o.location = TO_BLENDER @ Vector(at); o.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler(); o.visible_camera = o.visible_glossy = o.visible_transmission = False; return o
    wx0, wx1, wy0, wy1 = K['win']; sky = (0.86, 0.95, 1.0); z = K['back'] - 0.17
    area('sky_back', ((wx0 + wx1) / 2, (wy0 + wy1) / 2, z), ((wx0 + wx1) / 2, (wy0 + wy1) / 2, 0), (wx1 - wx0 + 0.02, wy1 - wy0 + 0.02), sky, 77)
    area('sky_side', (K['X1'] + W['reveal'] + 0.01, W['y0'] + W['h'] / 2, W['z']), (0, W['y0'] + W['h'] / 2, W['z']), (W['w'] + 0.02, W['h'] + 0.02), sky, 80)
    S = bpy.data.lights.new('sun', 'SUN'); S.energy = 48.0; S.angle = math.radians(1.1); S.color = (1.0, 0.90, 0.74); o = bpy.data.objects.new('sun', S); bpy.context.scene.collection.objects.link(o); d = TO_BLENDER.to_3x3() @ (Vector((0.6, 0.91, -0.3)) - Vector((3.05, 4.36, -2.3))); o.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    y = K['shelves'][0] - 0.0402; x0, x1 = K['shelf_x']; area('strip', ((x0 + x1) / 2, y, K['back'] + 0.115), ((x0 + x1) / 2, 0, K['back'] + 0.115), (x1 - x0 - 0.11, 0.012), (1.0, 0.78, 0.52), 2.4)
    P = bpy.data.lights.new('pendant_bulb', 'POINT'); P.energy = 5; P.color = (1.0, 0.80, 0.56); P.shadow_soft_size = 0.05; o = bpy.data.objects.new('pendant_bulb', P); bpy.context.scene.collection.objects.link(o); o.location = TO_BLENDER @ Vector((T['x'], K['ceil'] - 0.98, T['z'])); o.visible_camera = o.visible_glossy = False
    P = bpy.data.lights.new('hall_bulb', 'POINT'); P.energy = 7.8; P.color = (1.0, 0.84, 0.62); P.shadow_soft_size = 0.09; o = bpy.data.objects.new('hall_bulb', P); bpy.context.scene.collection.objects.link(o); o.location = TO_BLENDER @ Vector(((H['x0'] + H['x1']) / 2, H['ceil'] - 0.14, 4.15)); o.visible_camera = o.visible_glossy = False

def outside(hdr, turn=0.0, power=1.0):
    """The garden: seen directly, mirrored and through glass, but not used as a light (the two sheets are)."""
    w = bpy.data.worlds.new('garden'); bpy.context.scene.world = w
    try: w.use_nodes = True
    except Exception: pass
    t = w.node_tree; t.nodes.clear(); n = t.nodes.new; out = n('ShaderNodeOutputWorld'); bg = n('ShaderNodeBackground'); e = n('ShaderNodeTexEnvironment'); e.image = bpy.data.images.load(hdr); m = n('ShaderNodeMapping'); m.inputs['Rotation'].default_value = (0, 0, turn); c = n('ShaderNodeTexCoord'); lp = n('ShaderNodeLightPath'); mu = n('ShaderNodeMath'); mu.operation = 'MULTIPLY_ADD'; mu.inputs[1].default_value = -power; mu.inputs[2].default_value = power
    t.links.new(c.outputs['Generated'], m.inputs[0]); t.links.new(m.outputs[0], e.inputs[0]); t.links.new(e.outputs[0], bg.inputs[0]); t.links.new(lp.outputs['Is Diffuse Ray'], mu.inputs[0]); t.links.new(mu.outputs[0], bg.inputs[1]); t.links.new(bg.outputs[0], out.inputs[0]); w.cycles.sampling_method = 'NONE'; w.cycles_visibility.diffuse = False

OWN = {'hanging_picture_frame_01_artwork': 'print_1.jpg', 'wooden_table_02': 'table_diff.jpg'}      # our picture in place of the scan's (a placeholder card; a red table)
def main(out):
    M = HM.build(GEN); k = CW.Kit(M)
    for f in CW.ALL: f(k)
    architecture(k)
    for P in k.parts: ob = P.finish(); tag(ob, **P.info); ob.data.name = ob.name
    # room kit: same material names, better materials
    parts = {p.name: p for p in RK.build_all()}; obs = {n: p.finish() for n, p in parts.items()}
    for n, ob in obs.items():
        for i, m in enumerate(ob.data.materials): ob.data.materials[i] = M[m.name.split('.')[0]]
    done = set()
    for n, X, aoi, fur in kit_places():
        ob = obs[n] if n not in done else bpy.data.objects.new(n, obs[n].data)
        if n in done:
            bpy.context.scene.collection.objects.link(ob)
            for md in obs[n].modifiers: ob.modifiers.new(md.name, md.type).keep_sharp = True
        done.add(n); ob.matrix_world = to_blender(X); near = n in ('window_back', 'blind_back', 'blind_back_rail') or (n == 'outlet_plate' and X.translation.z < 0); tag(ob, aoi, group='wall' if near else 'room', density=1.2 if near else 1.0, furnishing=fur)
    for model, name, X, aoi in scan_places():
        for ob in place_scan(model, name, X): tag(ob, aoi, group='scan', furnishing=name not in ('pendant', 'wall_clock'))
    for m in bpy.data.materials:      # the lamp's globe glows; the glass of the scanned pictures and the clock is see-through
        own = OWN.get(m.name.split('.')[0])
        if own and m.node_tree: [setattr(n, 'image', HM.img(os.path.join(GEN, own), True)) for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and 'diff' in n.image.name.lower()]
        if m.name.split('.')[0].endswith('_artwork') and m.node_tree:      # paper, not metal
            for n in m.node_tree.nodes:
                if n.type == 'BSDF_PRINCIPLED':
                    for k, v in (('Metallic', 0.0), ('Roughness', 0.85)): [m.node_tree.links.remove(l) for l in list(n.inputs[k].links)]; n.inputs[k].default_value = v
        new = M['glass_opal'] if 'ceiling_globe' in m.name else M['glass_smoked'] if m.name.startswith('modern_ceiling_lamp_01_glass') else M['picture_glass'] if m.name.split('.')[0].endswith('_glass') and any(t in m.name for t in ('picture', 'clock')) else None
        if new:
            for o in bpy.data.objects:
                if o.type == 'MESH':
                    for sl in o.material_slots:
                        if sl.material == m: sl.material = new
    lamps(); outside(os.path.join(SRC, 'studio_garden_4k.hdr'), turn=math.radians(7), power=9.0)
    HD.right_way_out()
    bpy.context.view_layer.update(); n = sum(len(o.data.polygons) for o in bpy.context.scene.objects if o.type == 'MESH'); print('objects', len([o for o in bpy.context.scene.objects if o.type == 'MESH']), 'polygons', n)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(out), compress=True); print('saved', out)

if __name__ == '__main__': main(sys.argv[1])
