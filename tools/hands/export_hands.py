"""hands.npz (tools/blender/build_hands.py) + sleeve.npz (build_sleeve.py) -> RAW.json, RAW.bin for tools/pack_hands.mjs.   python3 tools/hands/export_hands.py hands.npz sleeve.npz RAW"""
import json, sys, numpy as np
hands, sleeve, raw = sys.argv[1:4]; h, s = np.load(hands), np.load(sleeve); J, b = {'parts': {}}, b''
for name, d in (('skin', h), ('sleeve', s)):
    part = J['parts'][name] = {}
    for k, t in (('P', 'f4'), ('N', 'f4'), ('UV', 'f4'), ('F', 'u4'), ('joints', 'u1'), ('weights', 'f4')): a = np.ascontiguousarray(d[k]).astype(t).tobytes(); part[k] = [len(b), len(a)]; b += a + b'\0' * (-len(a) % 4)
J.update(J=h['J'].round(5).tolist(), names=h['names'].tolist(), elbow=h['elbow'].round(5).tolist(), shoulder=h['shoulder'].round(5).tolist()); open(raw + '.json', 'w').write(json.dumps(J)); open(raw + '.bin', 'wb').write(b); print({k: v['F'][1] // 12 for k, v in J['parts'].items()}, 'triangles')
