# How the kitchen, the sandwich things and the arms are made

Everything here runs without a screen, in Blender's Python module. The page needs none of it: it loads the results in `assets/`.

```bash
pip install "bpy>=5" embreex pyoidn openexr opencv-python pillow scipy numpy playwright
npm i meshoptimizer                 # in any folder; run the pack_*.mjs scripts from there
export HOUSE_SRC=~/kitchen/src HOUSE_GEN=~/kitchen/gen
W=~/kitchen
```

About 1 GB of sources and 8 GB of memory are needed. Only the light takes long: about an hour and a half on two processor cores.

## 1. Sources and pictures

```bash
python3 tools/fetch_sources.py $HOUSE_SRC          # CC0 scans (Poly Haven, ambientCG), Blender's CC0 human base meshes, open fonts
python3 tools/make_textures.py $HOUSE_SRC $HOUSE_GEN     # glaze, brushed paint, grout, the stone (mixed from two scans), cloth
python3 tools/make_bread.py    $HOUSE_SRC $HOUSE_GEN     # crumb and crust, cut from scanned slices
python3 tools/make_labels.py   $HOUSE_GEN                # the printed labels (tools/labels/labels.html)
python3 tools/blender/render_print.py $HOUSE_SRC $HOUSE_GEN/print_1.jpg      # the botanical print on the wall
```

## 2. The house

```bash
python3 tools/blender/build_house.py  $W/house.blend     # counter_wall.py (cabinets, tiles, sink …) + build_room_kit.py (joinery, cloth) + scans + lamps
python3 tools/blender/render_house.py $W/house.blend look.png --view main       # a path-traced picture, to judge by
python3 tools/blender/check_house.py  $W/house.blend                            # faces that are inside out (they would be black)
python3 tools/blender/bake_house.py   $W/house.blend $W/bake --size 2048 --spp 128   # the light (long)
python3 tools/blender/export_house.py $W/bake $W/house_raw
node    tools/pack_house.mjs          $W/house_raw assets/house
python3 tools/house_textures.py       $HOUSE_SRC $HOUSE_GEN $W/bake assets/house --raw $W/house_raw
```

`bake_house.py` keeps the light of the broad lamps apart from the light that has bounced. After a lamp has been made stronger or weaker in
`build_house.py` only the bounced part has to be worked out again: `--passes bounced`. `--passes none` only cleans the
stored passes up again (noise, hidden corners, edges). `render_house.py --lamps mix.npz` renders one
picture per lamp, from which any balance can be mixed in a second; the present one was chosen that way.

The room without its furniture (`room=plain`) has light of its own:

```bash
mkdir $W/bake_plain && cp $W/bake/{house_uv.blend,atlas.json,seen.npz} $W/bake_plain/
python3 tools/blender/bake_house.py $W/house.blend $W/bake_plain --plain --only room,probes,env --size 1024 --spp 64
python3 tools/house_textures.py $HOUSE_SRC $HOUSE_GEN $W/bake_plain assets/house --raw $W/house_raw --only light,env --plain
```

## 3. The sandwich things

```bash
python3 tools/blender/build_props.py  $W/props.blend     # bread, jars, lids, knife, plate, towel, bell; the bag comes from bag.py (cloth)
python3 tools/blender/export_props.py $W/props.blend $W/things_raw
node    tools/pack_house.mjs          $W/things_raw assets/house things
```

The sizes that matter to the task (mouths, rims, blades) are those of `src/scene/props.js`; `slice_shape.py` is its slice.

## 4. The arms

```bash
python3 tools/blender/build_hands.py  $HOUSE_SRC/human_base_meshes_bundle.blend $W/hands.npz      # the sculpt, its joints, how each moves the skin
python3 tools/blender/build_sleeve.py $W/hands.npz $W/sleeve.npz                                  # a sleeve pushed up the arm (cloth)
python3 tools/hands/make_skin.py      $W/hands.npz assets/hands                                   # five skin tones, relief, roughness
python3 tools/hands/export_hands.py   $W/hands.npz $W/sleeve.npz $W/hands_raw
node    tools/pack_hands.mjs          $W/hands_raw assets/hands
```

## 5. Smaller pictures for phones

```bash
python3 tools/make_lite.py          # assets/lite: the same paths, half the size
```

## Comparing the page with the path tracer

`render_house.py --layout layout.json --props props.blend` puts the movable things where the page has put them; `layout_dump.js`, pasted into
the page's console, prints the layout. The two pictures should differ only in small things: how soft a shadow is, what a curved piece of metal
mirrors. Hands are not in the path-traced picture.
