"""The outline of a slice: a sandwich loaf with a flat base and a crown. The same curve as `sliceShape` in src/scene/props.js, which
paints and measures the spreads on it. Metres, x to the right, y up, clockwise from the lower left."""
W, H, T = 0.112, 0.118, 0.013
def _bez(p, n): return [tuple(sum(c * q[k] for c, q in zip(_w(i / n, len(p)), p)) for k in (0, 1)) for i in range(1, n + 1)]
def _w(t, n): return ((1 - t) ** 2, 2 * t * (1 - t), t * t) if n == 3 else ((1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3)
def outline(n=160, scale=1.0):
    w, h = W / 2, H / 2; p = [(-w, -h + 0.01), (-w - 0.002, h - 0.045)]; half = _bez([(-w - 0.002, h - 0.045), (-w - 0.012, h - 0.02), (-w * 0.55, h + 0.004), (-0.012, h - 0.008)], 48) + _bez([(-0.012, h - 0.008), (0, h - 0.013), (0.012, h - 0.008)], 16)
    p += half + [(-x, y) for x, y in [q for q in half[:48]][::-1]][1:] + [(w + 0.002, h - 0.045), (w, -h + 0.01)] + _bez([(w, -h + 0.01), (w, -h), (w - 0.01, -h)], 10) + [(-w + 0.01, -h)] + _bez([(-w + 0.01, -h), (-w, -h), (-w, -h + 0.01)], 10)[:-1]
    q = [p[0]]      # evenly spaced
    for a in p[1:]:
        if (a[0] - q[-1][0]) ** 2 + (a[1] - q[-1][1]) ** 2 > 1e-12: q.append(a)
    q.append(q[0]); L = [0.0]
    for a, b in zip(q, q[1:]): L.append(L[-1] + ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5)
    out, j = [], 0
    for i in range(n):
        s = L[-1] * i / n
        while L[j + 1] < s: j += 1
        t = (s - L[j]) / (L[j + 1] - L[j]); out.append(((q[j][0] * (1 - t) + q[j + 1][0] * t) * scale, (q[j][1] * (1 - t) + q[j + 1][1] * t) * scale))
    return out
