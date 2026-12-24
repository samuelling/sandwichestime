#!/usr/bin/env python3
"""Re-save the distractors' pictures (assets/models) as smaller JPEGs. Poly Haven's are near-lossless: a quarter of the size looks the same
on a counter. Normal maps keep their full colour resolution. Files already done (marked in their comment) are left alone.

    pip install pillow && python3 tools/squeeze_pictures.py
"""
import os
from PIL import Image
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "models"); was = now = 0
for d, _, files in os.walk(ROOT):
    for f in files:
        if not f.lower().endswith((".jpg", ".jpeg")): continue
        p = os.path.join(d, f); n = os.path.getsize(p); im = Image.open(p); was += n
        if im.info.get("comment") == b"squeezed": now += n; continue
        normal = "nor" in f; im.convert("RGB").save(p + ".tmp", "JPEG", quality=84 if normal else 82, subsampling=0 if normal else 2, optimize=True, comment=b"squeezed")
        if os.path.getsize(p + ".tmp") < 0.9 * n: os.replace(p + ".tmp", p)
        else: os.remove(p + ".tmp")
        now += os.path.getsize(p)
print(f"{was / 1e6:.1f} -> {now / 1e6:.1f} MB")
