#!/usr/bin/env python3
"""Path-traced pictures of the house, to judge the look and to compare the page with.

    python3 tools/blender/render_house.py HOUSE.blend OUT.png --view main --size 960x540 --spp 96 [--layout layout.json] [--props PROPS.blend]

--layout: where things stand, as saved from the page (see README.md here). --lamps: every lamp by itself, to mix them afterwards.
"""
import bpy, sys, os, json, math, argparse, time
from mathutils import Matrix, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
ap = argparse.ArgumentParser(); ap.add_argument('blend'); ap.add_argument('out'); ap.add_argument('--view', default='main'); ap.add_argument('--size', default='960x540'); ap.add_argument('--spp', type=int, default=64); ap.add_argument('--layout'); ap.add_argument('--props'); ap.add_argument('--exposure', type=float, default=0.0); ap.add_argument('--look', default='AgX - Medium High Contrast'); ap.add_argument('--off', default=''); ap.add_argument('--set', default='', help='light=watts,...'); ap.add_argument('--crop', default=''); ap.add_argument('--py', default='', help='a few lines run before rendering')
ap.add_argument('--lamps', help='a file (.npz): the light of each lamp by itself, linear, to try other balances'); a = ap.parse_args(sys.argv[1:]); bpy.ops.wm.open_mainfile(filepath=os.path.abspath(a.blend)); S = bpy.context.scene
from kit_lib import TO_BLENDER, FROM_BLENDER
VIEWS = dict(counter=(0.0, 1.38, 0.25, 0.0, 0.93, -0.35, 50), wall=(0.0, 1.6, 1.7, 0.0, 1.35, -0.62, 56), window=(0.35, 1.45, 0.5, 1.1, 1.35, -0.62, 50), left=(0.1, 1.55, 0.6, -2.2, 1.2, -0.3, 56), right=(-0.6, 1.55, 0.7, 1.7, 1.2, 1.6, 60), rear=(0.0, 1.6, 0.2, -0.2, 1.2, 3.0, 66), tiles=(-0.2, 1.35, 0.0, -0.35, 1.2, -0.62, 40), jars=(-0.35, 1.15, 0.12, -0.25, 0.98, -0.36, 38), bread=(0.25, 1.2, 0.15, -0.05, 0.95, -0.33, 34), sink=(0.75, 1.5, 0.35, 1.05, 0.98, -0.42, 48))
W, Hh = map(int, a.size.split('x')); cam = bpy.data.cameras.new('cam'); co = bpy.data.objects.new('cam', cam); S.collection.objects.link(co); S.camera = co; cam.sensor_fit = 'VERTICAL'; cam.clip_start = 0.02
layout = json.load(open(a.layout)) if a.layout else None
if a.view == 'main':
    m = layout['camera']['m'] if layout else None; fov = 56
    M = Matrix([[m[c * 4 + r] for c in range(4)] for r in range(4)]) if m else Matrix.Translation((0, 1.6, 0.35))
else:
    v = VIEWS[a.view]; eye, at = Vector(v[:3]), Vector(v[3:6]); fov = v[6]; z = (eye - at).normalized(); x = Vector((0, 1, 0)).cross(z).normalized(); y = z.cross(x); M = Matrix(((x.x, y.x, z.x, eye.x), (x.y, y.y, z.y, eye.y), (x.z, y.z, z.z, eye.z), (0, 0, 0, 1)))
cam.angle_y = math.radians(fov); co.matrix_world = TO_BLENDER @ M
if a.props or layout:
    import stage; stage.dress(layout, a.props)
for n in [x for x in a.off.split(',') if x]:
    for o in S.objects:
        if o.name.startswith(n): o.hide_render = True
for kv in [x for x in a.set.split(',') if x]: k, v = kv.split('='); bpy.data.objects[k].data.energy = float(v)
if a.py: exec(a.py)
S.render.engine = 'CYCLES'; C = S.cycles; C.device = 'CPU'; C.samples = a.spp; C.use_adaptive_sampling = True; C.adaptive_threshold = 0.03; C.use_denoising = True; C.denoiser = 'OPENIMAGEDENOISE'; C.max_bounces = 7; C.diffuse_bounces = 5; C.glossy_bounces = 4; C.transmission_bounces = 8; C.transparent_max_bounces = 12; C.caustics_reflective = C.caustics_refractive = False; C.sample_clamp_indirect = 4.0
S.render.resolution_x, S.render.resolution_y = W, Hh; S.render.resolution_percentage = 100; S.view_settings.view_transform = 'AgX'
try: S.view_settings.look = a.look
except Exception as e: print('look', e, [l for l in ()])
S.view_settings.exposure = a.exposure; S.render.filepath = os.path.abspath(a.out); S.render.image_settings.file_format = 'PNG'
if a.crop: x0, x1, y0, y1 = map(float, a.crop.split(',')); S.render.use_border = True; S.render.use_crop_to_border = True; S.render.border_min_x, S.render.border_max_x, S.render.border_min_y, S.render.border_max_y = x0, x1, y0, y1
t = time.time()
if a.lamps:      # one picture per lamp, with all the light that comes from it, denoised; what glows by itself is in 'glow'
    import numpy as np, tempfile; L = S.view_layers[0]; G = {}
    for o in S.objects:
        if o.type == 'LIGHT': G[o.name] = 'bulbs' if o.name.endswith('_bulb') else o.name; o.lightgroup = G[o.name]
        elif o.type == 'MESH': o.lightgroup = 'glow'
    for g in sorted(set(G.values()) | {'glow'}): L.lightgroups.add(name=g)
    L.cycles.denoising_store_passes = True; C.use_denoising = False; C.use_adaptive_sampling = False; f = os.path.join(tempfile.mkdtemp(), 'p.exr'); im = S.render.image_settings
    try: im.media_type = 'MULTI_LAYER_IMAGE'
    except Exception: pass
    im.file_format = 'OPEN_EXR_MULTILAYER'; im.color_depth = '16'; S.render.filepath = f; bpy.ops.render.render(write_still=True); print('rendered', round(time.time() - t), 's', flush=True)
    import OpenEXR, pyoidn; P = {}
    for part in OpenEXR.File(f, separate_channels=True).parts:
        for n, c in part.channels.items(): q = n.split('.'); P.setdefault(q[-2] if len(q) > 1 else part.name().split('.')[-1], {})[q[-1]] = np.asarray(c.pixels, np.float32)
    print(sorted(P)); rgb = lambda q: np.ascontiguousarray(np.stack([q[c] for c in ('RGB' if 'R' in q else 'XYZ')], -1)); alb = np.clip(rgb(P['Denoising Albedo']), 0, 1); nor = rgb(P['Denoising Normal']); out = {}
    for k in P:
        if k.startswith('Combined_'): out[k[9:]] = np.asarray(pyoidn.denoise(rgb(P[k]), albedo=alb, normal=nor, hdr=True)).astype(np.float16)
    print({k: float(v.mean()) for k, v in out.items()}); np.savez(a.lamps, **out)
else: bpy.ops.render.render(write_still=True); print('rendered', a.out, round(time.time() - t), 's')
