#!/usr/bin/env python3
"""The botanical plate in the tall picture frame: scanned periwinkles (Poly Haven, CC0) laid out on old paper.

    python3 tools/blender/render_print.py SRC OUT.jpg
"""
import bpy, sys, os, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
src, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]); W, H = 1086, 1536; bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=f'{src}/models/periwinkle_plant/periwinkle_plant.gltf'); P = {o.name.split('_')[2]: o for o in S.objects if o.type == 'MESH'}
# one tall plant, a young shoot beside it, a flowering tip: seen from the side, as if pressed (metres on the sheet)
for k, (x, y, s, turn, lean) in {'02': (0.0, -0.185, 1.02, 0.5, 0.0), '06': (0.140, -0.195, 0.72, 1.2, -0.10), '04': (-0.128, -0.200, 0.44, 2.4, 0.12)}.items():
    o = P.pop(k); o.location = (x, 0, y); o.rotation_mode = 'XYZ'; o.rotation_euler = (0, lean, turn); o.scale = (s, s, s)
for o in P.values(): bpy.data.objects.remove(o)
cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; cam.ortho_scale = 0.62; co = bpy.data.objects.new('c', cam); S.collection.objects.link(co); S.camera = co; co.location = (0, -2, 0.0); co.rotation_euler = (math.pi / 2, 0, 0)
w = bpy.data.worlds.new('w'); S.world = w; w.node_tree.nodes['Background'].inputs[0].default_value = (1, 0.98, 0.94, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1.15
L = bpy.data.lights.new('l', 'AREA'); L.energy = 25; L.size = 1.2; lo = bpy.data.objects.new('l', L); S.collection.objects.link(lo); lo.location = (-1.1, -1.6, 1.4); lo.rotation_euler = (math.radians(55), 0, math.radians(-35))
S.render.engine = 'CYCLES'; S.cycles.samples = 48; S.cycles.use_denoising = True; S.render.film_transparent = True; S.render.resolution_x, S.render.resolution_y = W, H; S.view_settings.view_transform = 'Standard'; S.render.image_settings.file_format = 'PNG'; S.render.image_settings.color_mode = 'RGBA'; S.render.filepath = '/tmp/plate.png'; bpy.ops.render.render(write_still=True)
im = np.asarray(Image.open('/tmp/plate.png').convert('RGBA')).astype(np.float32) / 255; rgb, a = im[..., :3], im[..., 3:]
rng = np.random.default_rng(4); sm = lambda n, r: np.asarray(Image.fromarray((rng.random((max(2, H // n), max(2, W // n))) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC).filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255 - 0.5
y, x = np.mgrid[0:H, 0:W]; edge = np.minimum(np.minimum(x, W - x), np.minimum(y, H - y)) / 130.0; paper = np.array([0.925, 0.888, 0.795], np.float32) * (1 + 0.05 * sm(180, 40) + 0.035 * sm(24, 6) + 0.030 * sm(2, 0.6))[..., None] - np.exp(-edge)[..., None] * np.array([0.035, 0.055, 0.085])
g = lambda q, r: np.asarray(Image.fromarray((q * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255; sh = np.roll(g(a[..., 0], 5), (7, 6), (0, 1)); paper *= 1 - 0.20 * sh[..., None]      # a little shadow under the leaves
ink = rgb.mean(-1, keepdims=True); rgb = np.clip((rgb * 0.80 + ink * 0.20) * 1.12 + 0.03, 0, 1) * np.array([1.0, 0.985, 0.93]); c = paper * (1 - a) + (rgb * 0.94 + 0.06 * paper) * a * 1.0
im = Image.fromarray((np.clip(c, 0, 1) * 255).astype(np.uint8)); d = ImageDraw.Draw(im); fonts = [f for f in ('/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf') if os.path.exists(f)]
F = lambda s: ImageFont.truetype(fonts[0], s) if fonts else ImageFont.load_default(); col = (72, 62, 46)
def mid(t, yy, s): f = F(s); d.text(((W - d.textlength(t, font=f)) / 2, yy), t, fill=col, font=f)
mid('Catharanthus roseus', H - 190, 46); mid('1. entire plant    2. young shoot    3. flowering tip', H - 128, 23); d.rectangle((52, 52, W - 52, H - 52), outline=(150, 134, 104), width=2)
for t, px, py in (('2', 0.140, -0.205), ('1', 0.0, -0.195), ('3', -0.128, -0.210)): d.text((W / 2 + px / 0.62 * H - 6, H / 2 - py / 0.62 * H + 2), t, fill=col, font=F(24))
im = im.filter(ImageFilter.GaussianBlur(0.5)); im.resize((1024, 1024), Image.LANCZOS).save(out, quality=93); im.save('/tmp/plate_view.jpg'); print('print', out)
