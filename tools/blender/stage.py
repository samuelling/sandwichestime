"""Put the movable things on the counter for a path-traced picture: the scans from Poly Haven and the modelled sandwich things."""
import bpy, os
from mathutils import Matrix, Quaternion, Vector
from kit_lib import TO_BLENDER, FROM_BLENDER
SRC = os.environ.get('HOUSE_SRC', os.path.expanduser('~/kitchen/src'))
NODE = {'bananas': 'bananas_bunch', 'hamburger_buns': 'hamburger_buns_01'}; SCALE = {'vintage_electric_kettle': 0.85}; FIT = {'food_ginger_01': 0.11}; SPLIT = ('tea_set_01', 'wine_bottles_01', 'russian_food_cans_01', 'food_pears_asian_01')
cache = {}
def scan(model):
    if model not in cache:
        have = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, 'models', model, model + '.gltf')); new = [o for o in bpy.data.objects if o not in have]; bpy.context.view_layer.update(); cache[model] = [(o.data, FROM_BLENDER @ o.matrix_world.copy() @ TO_BLENDER, o.name, o.parent.name if o.parent else '') for o in new if o.type == 'MESH']
        for o in new: bpy.data.objects.remove(o)
    return cache[model]
def dress(layout, props):
    S = bpy.context.scene; made = []
    lib = {}
    if props:
        with bpy.data.libraries.load(os.path.abspath(props), link=False) as (src, dst): dst.objects = list(src.objects)
        lib = {o.name: o for o in dst.objects if o and o.type == 'MESH'}
    app = lambda m: Matrix([[m[c * 4 + r] for c in range(4)] for r in range(4)]); mine = set()
    for q in (layout or {}).get('parts', []):      # the modelled things, part by part, as the page has put them together
        src = lib.get(q['name']); mine.add(q['ent'])
        if not src: print('no part', q['name']); continue
        c = bpy.data.objects.new(q['name'], src.data); S.collection.objects.link(c); c.matrix_world = TO_BLENDER @ app(q['m']) @ FROM_BLENDER @ src.matrix_world; made.append(c)
    for id_, e in (layout or {'ents': {}})['ents'].items():
        if id_ in mine or not e.get('v', True): continue
        X = app(e['m'])
        k = e['kind']
        if e['role'] != 'distractor' or k == 'wall_clock' or not os.path.isdir(os.path.join(SRC, 'models', k)): continue
        node = id_ if k in SPLIT else NODE.get(k); L = [(d, m_, n) for d, m_, n, par in scan(k) if not node or n.startswith(node) or par.startswith(node)]
        if not L: print('nothing for', id_, [n for _, _, n, _ in scan(k)]); continue
        if node: q = Matrix.Translation(-L[0][1].translation); L = [(d, q @ m_, n) for d, m_, n in L]
        if e.get('turn'): x, y, z, w = e['turn']; q = Quaternion((w, x, y, z)).to_matrix().to_4x4(); L = [(d, q @ m_, n) for d, m_, n in L]      # fruit that lies on its side
        P = [m_ @ FROM_BLENDER @ v.co for d, m_, n in L for v in d.vertices]; lo = [min(p[i] for p in P) for i in range(3)]; hi = [max(p[i] for p in P) for i in range(3)]
        for d, m_, n in L: c = bpy.data.objects.new(id_, d); S.collection.objects.link(c); c.matrix_world = TO_BLENDER @ X @ Matrix.Translation((-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2)) @ m_ @ FROM_BLENDER; made.append(c)
    for o in made: o['stage'] = 1
    return made
