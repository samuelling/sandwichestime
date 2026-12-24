#!/usr/bin/env python3
"""The sandwich things for the page: one draw per part and material.

    python3 tools/blender/export_props.py PROPS.blend RAW        # next: node tools/pack_house.mjs RAW assets/house things
"""
import bpy, os, sys, json
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from house_data import Pile
src, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]); bpy.ops.wm.open_mainfile(filepath=src); draws, at = [], 0
with open(out + '.bin', 'wb') as f:
    for o in sorted((o for o in bpy.context.scene.objects if o.type == 'MESH' and ':' in o.name), key=lambda o: o.name):
        P = Pile([o]); m = P.mat.astype(str)
        for k in dict.fromkeys(m.tolist()):
            q = Pile([o]).keep(np.nonzero(m == k)[0]); X, F = q.weld(); d = dict(material=k, part=o.name, region='', moves='', light='air', ranges=[[o.name, 0, len(F)]], vertices=len(X), triangles=len(F))
            for n, b in (('X', X.astype('<f4').tobytes()), ('F', F.astype('<i4').tobytes())): f.write(b); d[n] = [at, len(b)]; at += len(b)
            draws.append(d); print(o.name, k, len(F))
json.dump(dict(draws=draws, objects={}), open(out + '.json', 'w'))
