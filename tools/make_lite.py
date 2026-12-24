#!/usr/bin/env python3
"""Build the light asset set for phones and slow lines: assets/lite/ has the pictures of assets/ at half their size or less, under the
same paths (things that lie about 512 px; the kitchen, its light and the hands half). Shapes are shared with the full set.

    pip install pillow openexr numpy && python3 tools/make_lite.py [models] [house] [hands]
"""
import os, sys, numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets"); OUT = os.path.join(ROOT, "lite"); todo = sys.argv[1:] or ["models", "house", "hands"]; total = 0
def unit(im):      # directions stay directions
    n = np.asarray(im, np.float32) / 127.5 - 1; n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6); return Image.fromarray(np.clip(np.round(n * 127.5 + 127.5), 0, 255).astype(np.uint8))
for sub in todo:
    for d, _, files in os.walk(os.path.join(ROOT, sub)):
        for f in files:
            src = os.path.join(d, f); rel = os.path.relpath(src, ROOT); dst = os.path.join(OUT, rel); ext = f.lower().rsplit(".", 1)[-1]
            if ext not in ("jpg", "jpeg", "png", "webp", "exr") or "/plain" in d: continue
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if ext == "exr":
                import OpenEXR
                x = next(iter(OpenEXR.File(src).parts[0].channels.values())).pixels[..., :3].astype(np.float32); h, w = x.shape[:2]
                if f.startswith("light"): x = x.reshape(h // 2, 2, w // 2, 2, 3).mean((1, 3))
                with OpenEXR.File({"compression": OpenEXR.DWAA_COMPRESSION, "type": OpenEXR.scanlineimage, "dwaCompressionLevel": 60.0}, {"RGB": OpenEXR.Channel("RGB", np.ascontiguousarray(x.astype(np.float16)))}) as F: F.write(dst)
            else:
                im = Image.open(src); normal = "nor_gl" in f or f.endswith("_n.jpg"); cap = 512 if sub == "models" else max(256, max(im.size) // 2)
                if max(im.size) > cap: im = im.resize([max(1, round(s * cap / max(im.size))) for s in im.size], Image.BOX if normal else Image.LANCZOS)
                if ext == "webp": im.save(dst, quality=82, method=6)
                elif ext == "png": im.save(dst, optimize=True)
                elif normal: unit(im.convert("RGB")).save(dst, quality=86, subsampling=0, optimize=True)
                else: (im if im.mode == "L" else im.convert("RGB")).save(dst, quality=82, optimize=True)
            total += os.path.getsize(dst)
print(f"light set: {total / 1e6:.1f} MB in {os.path.normpath(OUT)}")
