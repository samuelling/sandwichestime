#!/usr/bin/env python3
"""Pictures for the page's kitchen: surface textures at the size they are seen, the baked light, the garden, the film curve.

    python3 tools/house_textures.py SRC GEN BAKEDIR assets/house [--only tex,light,env,garden,curve]
                                                     # SRC: scans; GEN: tools/make_textures.py; BAKEDIR: tools/blender/bake_house.py
Writes assets/house/*.jpg|png|exr|bin and textures.json (sizes and scales the page needs to undo the packing).
"""
import os, sys, json, math, argparse
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
ap = argparse.ArgumentParser(); ap.add_argument('src'); ap.add_argument('gen'); ap.add_argument('bake'); ap.add_argument('out'); ap.add_argument('--raw', default='', help='from export_house.py (for the lamps)'); ap.add_argument('--only', default='tex,light,env,garden,curve'); ap.add_argument('--rest', type=int, default=0, help='size of the bounced-light maps (default: as baked)'); ap.add_argument('--turn', type=float, default=7.0); ap.add_argument('--power', type=float, default=9.0); ap.add_argument('--plain', action='store_true', help='the light of the room without its furnishing, for assets/house/plain')
a = ap.parse_args(); todo = a.only.split(',')
if a.plain: a.out = os.path.join(a.out, 'plain')
os.makedirs(a.out if a.plain else os.path.join(a.out, 'tex'), exist_ok=True); jp = os.path.join(a.out, 'textures.json'); info = json.load(open(jp)) if os.path.exists(jp) else {}
kb = lambda f: os.path.getsize(f) // 1000
def picture(src, name, size, q=86, gray=False, sub=2):
    """A colour or grey picture, made smaller; kept as JPEG."""
    im = Image.open(src); im = im.convert('L' if gray else 'RGB')
    if max(im.size) > size: im = im.resize([round(s * size / max(im.size)) for s in im.size], Image.LANCZOS)
    f = os.path.join(a.out, 'tex', name + '.jpg'); im.save(f, quality=q, subsampling=sub, optimize=True, progressive=False); return kb(f)
def relief(src, name, size, q=92):
    """A normal map: resized as directions, and with full colour resolution."""
    im = Image.open(src); im = im.convert('RGB')
    if max(im.size) > size: im = im.resize([round(s * size / max(im.size)) for s in im.size], Image.BOX if max(im.size) % size == 0 else Image.LANCZOS)
    n = np.asarray(im, np.float32) / 127.5 - 1; n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6); f = os.path.join(a.out, 'tex', name + '.jpg'); Image.fromarray(np.clip(np.round(n * 127.5 + 127.5), 0, 255).astype(np.uint8)).save(f, quality=q, subsampling=0, optimize=True); return kb(f)
s = lambda *p: os.path.join(a.src, *p); g = lambda f: os.path.join(a.gen, f)

if 'tex' in todo:
    total = 0
    for src, name, size, q in ((g('stone_color.jpg'), 'stone', 4096, 84), (s('oak_veneer_01/oak_veneer_01_diffuse_4k.jpg'), 'oak', 2048, 88), (s('herringbone_parquet/herringbone_parquet_diffuse_4k.jpg'), 'parquet', 2048, 86), (g('print_1.jpg'), 'print_1', 1024, 88), (g('hob_print.png'), 'hob', 1200, 88), (g('table_diff.jpg'), 'table_diff', 1024, 88)): total += picture(src, name, size, q)
    for src, name, size in ((s('Smear004/Smear004_2K-JPG_Roughness.jpg'), 'smear', 1024), (g('paint_rough.jpg'), 'paint_rough', 1024), (g('grain.jpg'), 'grain', 512), (s('Metal009/Metal009_2K-JPG_Roughness.jpg'), 'brushed_rough', 1024), (s('oak_veneer_01/oak_veneer_01_rough_4k.jpg'), 'oak_rough', 1024), (s('herringbone_parquet/herringbone_parquet_rough_4k.jpg'), 'parquet_rough', 1024)): total += picture(src, name, size, 88, gray=True)
    for src, name, size in ((g('glaze_normal.png'), 'glaze_n', 1024), (g('paint_normal.png'), 'paint_n', 1024), (g('grain_normal.png'), 'grain_n', 512), (s('Metal009/Metal009_2K-JPG_NormalGL.jpg'), 'brushed_n', 1024), (s('oak_veneer_01/oak_veneer_01_nor_gl_4k.jpg'), 'oak_n', 2048), (s('herringbone_parquet/herringbone_parquet_nor_gl_4k.jpg'), 'parquet_n', 2048), (s('beige_wall_001/beige_wall_001_nor_gl_2k.jpg'), 'plaster_n', 1024), (s('rough_linen/rough_linen_nor_gl_2k.jpg'), 'linen_n', 1024)): total += relief(src, name, size)
    # the sandwich things
    for src, name, size, q in ((g('bread.jpg'), 'bread', 2048, 88), (g('crust.jpg'), 'crust', 2048, 88), (g('label_pb.png'), 'label_pb', 3072, 90), (g('label_jelly.png'), 'label_jelly', 3072, 90), (g('plate.jpg'), 'plate', 1024, 88), (g('shirt.jpg'), 'shirt', 1024, 86), (s('gingham_check/gingham_check_diffuse_2k.jpg'), 'gingham', 1024, 88)): total += picture(src, name, size, q)
    for src, name, size in ((g('bread_n.jpg'), 'bread_n', 2048), (g('crust_n.png'), 'crust_n', 2048), (g('spread_n.png'), 'spread_n', 512), (s('gingham_check/gingham_check_nor_gl_2k.jpg'), 'gingham_n', 1024)): total += relief(src, name, size)
    im = Image.open(g('label_bag.png')); f = os.path.join(a.out, 'tex', 'label_bag.webp'); im.save(f, quality=90, alpha_quality=95, method=6); total += kb(f)
    # the scanned furniture: which pictures each of its materials uses
    SCANS = dict(modern_ceiling_lamp_01=1024, wooden_table_02=1024, painted_wooden_chair_01=1024, wooden_bowl_01=1024, food_apple_01=512, lemon=512, ceramic_vase_04=1024, potted_plant_04=1024, hanging_picture_frame_01=1024, hanging_picture_frame_02=1024, book_encyclopedia_set_01=1024, ceramic_vase_02=512, standing_picture_frame_01=512, potted_plant_01=1024, bar_chair_round_01=1024, wooden_broom=1024, wicker_basket_02=512, potted_plant_02=512, wall_clock=1024)
    mats = {}
    for m, size in SCANS.items():
        G = json.load(open(s('models', m, m + '.gltf'))); uri = [i['uri'] for i in G['images']]; tx = [t.get('source') for t in G['textures']]
        for M in G['materials']:
            if M['name'].endswith('_glass') or M['name'] == 'modern_ceiling_globe': continue
            P = M.get('pbrMetallicRoughness', {}); at = lambda d, k: uri[tx[d[k]['index']]] if k in d else None; b, r, n = at(P, 'baseColorTexture'), at(P, 'metallicRoughnessTexture'), at(M, 'normalTexture'); e = {}
            def best(u):      # the 2k copy, if there is one
                f = s('models', m, u.replace('_1k.', '_2k.')); return f if size > 1024 and os.path.exists(f) else s('models', m, u)
            own = {'hanging_picture_frame_01_artwork': 'print_1', 'wooden_table_02': 'table_diff'}.get(M['name'])
            if own: e['map'] = own
            elif b: k = os.path.basename(b).rsplit('_', 1)[0]; total += picture(best(b), k, size, 86); e['map'] = k
            if r and not M['name'].endswith('_artwork'): k = os.path.basename(r).rsplit('_', 1)[0]; arm = '_arm' in k; total += picture(best(r), k, size // 2 if size < 2048 else 1024, 88, gray=not arm); e['arm' if arm else 'rough'] = k
            if n and not M['name'].endswith('_artwork'): k = os.path.basename(n).rsplit('_', 1)[0]; total += relief(best(n), k, size // 2 if size < 1024 else min(size, 1024)); e['normal'] = k
            if P.get('metallicFactor', 1) == 0 or M['name'].endswith('_artwork'): e['metal'] = 0
            mats[M['name']] = e
    info['scans'] = mats; print('textures', round(total / 1000, 1), 'MB')

if 'light' in todo:
    import OpenEXR
    info['light'] = {}; SUN = json.load(open(a.raw + '.json'))['sun']['energy']
    for k in ('room',) if a.plain else ('wall', 'room'):
        z = np.load(os.path.join(a.bake, k + '.npz')); ok = np.load(os.path.join(a.bake, k + '_raw.npz'))['ok']; r = z['rest'].astype(np.float32); d = z['direct'].astype(np.float32); n = a.rest or r.shape[0]
        if n < r.shape[0]: f = r.shape[0] // n; r = r.reshape(n, f, n, f, 3).mean((1, 3))
        f = os.path.join(a.out, f'light_{k}.exr')
        with OpenEXR.File({'compression': OpenEXR.DWAA_COMPRESSION, 'type': OpenEXR.scanlineimage, 'dwaCompressionLevel': 60.0}, {'RGB': OpenEXR.Channel('RGB', np.ascontiguousarray(r[::-1].astype(np.float16)))}) as F: F.write(f)
        sc = [float(min(5.0, max(1e-3, np.percentile(d[..., c][ok], 99.97) * 1.02))) for c in range(3)]; q = np.sqrt(np.clip(d / np.array(sc, np.float32), 0, 1)) * 255; q = np.clip(q + np.random.default_rng(1).uniform(-0.5, 0.5, q.shape), 0, 255); f2 = os.path.join(a.out, f'direct_{k}.jpg'); Image.fromarray(np.round(q[::-1]).astype(np.uint8)).save(f2, quality=94, subsampling=0, optimize=True)
        sun = np.clip(z['sun'].astype(np.float32) / (SUN / math.pi), 0, 1); f3 = os.path.join(a.out, f'sun_{k}.jpg'); Image.fromarray(np.round(np.sqrt(sun[::-1]) * 255).astype(np.uint8)).save(f3, quality=92, optimize=True)      # 1: full sun, straight on
        info['light'][k] = dict(direct=[round(x, 5) for x in sc]); print(k, r.shape, kb(f), 'kB +', d.shape, kb(f2), 'kB +', kb(f3), 'kB, direct up to', np.round(sc, 2))
    P = np.load(os.path.join(a.bake, 'probes.npz')); nx, ny, nz = (int(x) for x in P['n']); R = P['rest'].reshape(nz, ny, nx, 6, 3).copy(); D = P['direct'].reshape(nz, ny, nx, 6, 3).copy(); bad = P['inside'].reshape(nz, ny, nx).copy()
    while bad.any():      # points inside a cabinet or a wall take the light of those around them
        s_r = np.zeros_like(R); s_d = np.zeros_like(D); c = np.zeros(bad.shape)
        for ax, sh in ((0, 1), (0, -1), (1, 1), (1, -1), (2, 1), (2, -1)):
            ok = np.roll(~bad, sh, ax); e = [slice(None)] * 3; e[ax] = 0 if sh == 1 else -1; ok = ok.copy(); ok[tuple(e)] = False; s_r += np.roll(R, sh, ax) * ok[..., None, None]; s_d += np.roll(D, sh, ax) * ok[..., None, None]; c += ok
        new = bad & (c > 0)
        if not new.any(): break
        R[new] = s_r[new] / c[new][:, None, None]; D[new] = s_d[new] / c[new][:, None, None]; bad &= ~new
    # two volumes, the six directions one after the other along z: bounced light and the back window's sky; the side window's sky and the shelf lamp
    A = np.concatenate([R, D[..., :1]], -1).transpose(3, 0, 1, 2, 4); B = np.concatenate([D[..., 1:3], np.zeros_like(D[..., :2])], -1).transpose(3, 0, 1, 2, 4); f = os.path.join(a.out, 'probes.bin'); open(f, 'wb').write(np.concatenate([A.ravel(), B.ravel()]).astype('<f2').tobytes()); info['probes'] = dict(lo=[float(x) for x in P['lo']], hi=[float(x) for x in P['hi']], n=[nx, ny, nz], bend=[float(P['bend'][0]), int(P['bend'][1])]); print('probes', kb(f), 'kB')

if 'env' in todo:
    import OpenEXR
    for k in ('room',) if a.plain else ('counter', 'room'):
        x = OpenEXR.File(os.path.join(a.bake, f'env_{k}.exr')).parts[0].channels; c = next(v for n, v in x.items() if n.startswith('RGB') or n.endswith('RGB') or v.pixels.ndim == 3).pixels[..., :3].astype(np.float32); c = np.roll(np.minimum(c, 60.0), -c.shape[1] // 4, 1);      # three.js counts from +x, Blender's middle is straight ahead
        f = os.path.join(a.out, f"env_{k}.exr")
        with OpenEXR.File({'compression': OpenEXR.DWAA_COMPRESSION, 'type': OpenEXR.scanlineimage, 'dwaCompressionLevel': 45.0}, {'RGB': OpenEXR.Channel('RGB', np.ascontiguousarray(c.astype(np.float16)))}) as F: F.write(f)
        print('surroundings', k, c.shape, kb(f), 'kB')
    info['env'] = dict(counter=dict(at=[0.05, 1.28, -0.12]), room=dict(at=[-0.35, 1.45, 1.35]))

if 'garden' in todo:      # what the windows show: directions from 40 degrees left of straight back to 165 right, 38 down to 39 up
    import cv2
    az, el, W, H, top = (-40.0, 165.0), (-38.0, 39.0), 4096, 1536, 1.8 * a.power; hdr = cv2.imread(s('studio_garden_8k.hdr'), -1)[..., ::-1]; h, w = hdr.shape[:2]; back = 90 - a.turn
    x = ((back + az[0] + (np.arange(W) + 0.5) / W * (az[1] - az[0])) / 360 * w - 0.5).astype(np.float32); y = ((90 - el[1] + (np.arange(H) + 0.5) / H * (el[1] - el[0])) / 180 * h - 0.5).astype(np.float32); mx, my = np.meshgrid(x % w, y)
    c = cv2.remap(hdr, mx, my, cv2.INTER_AREA if False else cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP) * a.power; c = cv2.GaussianBlur(c, (0, 0), 0.8); q = np.sqrt(np.clip(c / top, 0, 1)) * 255; f = os.path.join(a.out, 'garden.jpg'); Image.fromarray(np.round(q).astype(np.uint8)).save(f, quality=84, optimize=True); info['garden'] = dict(az=az, el=el, top=top); print('garden', kb(f), 'kB')

if 'curve' in todo:      # the film curve (AgX with a medium high contrast), sampled from Blender so that the page and the path tracer agree
    import bpy
    n, lo, hi = 32, -10.0, 6.5; S = bpy.context.scene; S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Medium High Contrast'; S.view_settings.exposure = 0; S.view_settings.gamma = 1; S.render.image_settings.file_format = 'PNG'; S.render.image_settings.color_depth = '16'; S.render.image_settings.color_mode = 'RGB'
    v = 2.0 ** (lo + (hi - lo) * np.arange(n) / (n - 1)) - 2.0 ** lo; b, g_, r = np.meshgrid(v, v, v, indexing='ij'); px = np.stack([r, g_, b, np.ones_like(r)], -1).reshape(n * n, n, 4).astype(np.float32); im = bpy.data.images.new('lut', n, n * n, float_buffer=True, alpha=False); im.colorspace_settings.name = 'Linear Rec.709'; im.pixels.foreach_set(px.ravel()); im.update(); t = '/tmp/lut.png'; im.save_render(t, scene=S)
    import cv2; q = cv2.imread(t, -1)[::-1, :, ::-1]; assert q.dtype == np.uint16 and q.shape == (n * n, n, 3), (q.dtype, q.shape); f = os.path.join(a.out, 'curve.bin'); open(f, 'wb').write(np.concatenate([q.astype('<u2'), np.full((n * n, n, 1), 65535, '<u2')], -1).tobytes()); info['curve'] = dict(n=n, lo=lo, hi=hi); print('curve', kb(f), 'kB; white, mid grey, black ->', [q.reshape(n, n, n, 3)[k, k, k].tolist() for k in (n - 1, int((math.log2(0.18) - lo) / (hi - lo) * (n - 1) + 0.5), 0)])
json.dump(info, open(jp, 'w'), indent=0, separators=(',', ':'))
