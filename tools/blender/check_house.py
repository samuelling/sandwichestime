#!/usr/bin/env python3
"""Looks for faces that are inside out: those whose back can be seen from somewhere in the room (the page does not draw backs).

    python3 tools/blender/check_house.py HOUSE.blend        # prints the area per object and material (cm2); scans, cloth and glass are left out
"""
import bpy, os, sys, collections
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import house_data as H
bpy.ops.wm.open_mainfile(filepath=os.path.abspath(sys.argv[1])); P = H.Pile(H.meshes()); A = P.area(); front, back = H.seen_from(P).T; names = np.array(P.obs)[P.ob]
skip = np.isin(P.mat.astype(str), list(H.GLASS)) | np.char.startswith(P.mat.astype(str), 'linen_') | np.char.startswith(P.mat.astype(str), 'towel_') | np.array([bpy.data.objects[n].get('group') == 'scan' for n in P.obs])[P.ob]; T = collections.Counter()
for i in np.nonzero((back > front) & ~skip)[0]: T[(names[i], str(P.mat[i]))] += A[i] * 1e4
for (n, m), a in T.most_common(40): print(f'{a:9.1f} cm2  {n}  ({m})')
print('faces inside out:', int(((back > front) & ~skip).sum()))
