#!/usr/bin/env python3
"""Download the source material for the kitchen (about 1 GB, not in this repository): CC0 scans from Poly Haven and ambientCG, Blender's CC0
human base meshes, and the open fonts on the labels.

    python3 tools/fetch_sources.py SRC [--only surfaces,models,sky,hands,fonts]

tools/blender/README.md says what is made from it, and how. Files that are already there are skipped.
"""
import argparse, io, json, os, urllib.request, zipfile
ACG = {'Marble001': '4K', 'Marble012': '4K', 'Metal009': '2K', 'Smear004': '2K', 'FoodCrossSectionSet005': '4K'}      # stone (two), brushed steel, smears, bread
PH = {'oak_veneer_01': '4k', 'herringbone_parquet': '4k', 'beige_wall_001': '2k', 'rough_linen': '2k', 'gingham_check': '2k'}
MODELS = ('modern_ceiling_lamp_01 wooden_table_02 painted_wooden_chair_01 wooden_bowl_01 food_apple_01 lemon ceramic_vase_02 ceramic_vase_04 potted_plant_01 potted_plant_02 potted_plant_04 '
          'hanging_picture_frame_01 hanging_picture_frame_02 standing_picture_frame_01 book_encyclopedia_set_01 bar_chair_round_01 wooden_broom wicker_basket_02 wall_clock periwinkle_plant').split()
SKY, HANDS = ('studio_garden', '8k'), 'https://download.blender.org/demo/asset-bundles/human-base-meshes/human-base-meshes-bundle-v1.4.1.zip'
FONTS = ['lobster/Lobster-Regular.ttf', 'pacifico/Pacifico-Regular.ttf', 'playball/Playball-Regular.ttf', 'abrilfatface/AbrilFatface-Regular.ttf']      # SIL Open Font License
UA = {'User-Agent': 'sandwichestime-asset-fetch/1.0 (research; CC0 assets)'}
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=600).read()
def put(path, url):
    if os.path.exists(path): return
    os.makedirs(os.path.dirname(path), exist_ok=True); b = get(url); open(path, 'wb').write(b); print(path, len(b) // 1000, 'kB')
ap = argparse.ArgumentParser(); ap.add_argument('src'); ap.add_argument('--only', default='surfaces,models,sky,hands,fonts'); a = ap.parse_args(); todo = a.only.split(','); at = lambda *p: os.path.join(a.src, *p); files = lambda i: json.loads(get('https://api.polyhaven.com/files/' + i))
if 'surfaces' in todo:
    for i, res in ACG.items():
        if not os.path.isdir(at(i)): zipfile.ZipFile(io.BytesIO(get(f'https://ambientcg.com/get?file={i}_{res}-JPG.zip'))).extractall(at(i)); print(i, res)
    for i, res in PH.items():
        J = files(i)
        for m in ('Diffuse', 'nor_gl', 'Rough'): put(at(i, f'{i}_{m.lower()}_{res}.jpg'), J[m][res]['jpg']['url'])
if 'sky' in todo: put(at(f'{SKY[0]}_{SKY[1]}.hdr'), files(SKY[0])['hdri'][SKY[1]]['hdr']['url'])
if 'models' in todo:
    for i in MODELS:
        g = files(i)['gltf']['1k']['gltf']; put(at('models', i, i + '.gltf'), g['url'])
        for rel, e in g['include'].items(): put(at('models', i, rel), e['url'])
if 'hands' in todo and not os.path.isdir(at('human_base_meshes')): zipfile.ZipFile(io.BytesIO(get(HANDS))).extractall(at('human_base_meshes')); print('human base meshes')
if 'fonts' in todo:      # for tools/make_labels.py: install them (~/.fonts)
    for f in FONTS: put(at('fonts', os.path.basename(f)), 'https://raw.githubusercontent.com/google/fonts/main/ofl/' + f)
