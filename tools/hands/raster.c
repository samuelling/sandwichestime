// Small fast helpers for tools/hands/make_skin.py (gcc -O3 -shared -fPIC): triangles into pictures, and noise in space.
#include <math.h>
#include <stdint.h>
#include <string.h>
// draws triangles given in pixels (x, y; y down) with C numbers per corner into out (H x W x C); hit counts what was covered
void raster(int nt, const float *xy, const float *val, int C, int W, int H, float *out, uint8_t *hit) {
  for (int t = 0; t < nt; t++) {
    const float *p = xy + 6 * t, *v = val + 3 * C * t; float x0 = p[0], y0 = p[1], x1 = p[2], y1 = p[3], x2 = p[4], y2 = p[5], d = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (fabsf(d) < 1e-9f) continue;
    int ax = (int)floorf(fminf(x0, fminf(x1, x2)) - 0.5f), bx = (int)ceilf(fmaxf(x0, fmaxf(x1, x2)) + 0.5f), ay = (int)floorf(fminf(y0, fminf(y1, y2)) - 0.5f), by = (int)ceilf(fmaxf(y0, fmaxf(y1, y2)) + 0.5f); if (ax < 0) ax = 0; if (ay < 0) ay = 0; if (bx > W - 1) bx = W - 1; if (by > H - 1) by = H - 1;
    for (int y = ay; y <= by; y++) for (int x = ax; x <= bx; x++) {
      float px = x + 0.5f, py = y + 0.5f, b = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / d, c = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / d, a = 1 - b - c; const float e = -0.02f; if (a < e || b < e || c < e) continue;
      float *o = out + (size_t)C * ((size_t)y * W + x); for (int k = 0; k < C; k++) o[k] = a * v[k] + b * v[C + k] + c * v[2 * C + k]; hit[(size_t)y * W + x] = 1; } }
}
static inline uint32_t hash(int x, int y, int z) { uint32_t h = (uint32_t)x * 374761393u + (uint32_t)y * 668265263u + (uint32_t)z * 2147483647u; h = (h ^ (h >> 13)) * 1274126177u; return h ^ (h >> 16); }
static inline float rnd(uint32_t h) { return (h & 0xffffff) / 16777216.0f; }
static float value(float x, float y, float z) {
  int i = (int)floorf(x), j = (int)floorf(y), k = (int)floorf(z); float u = x - i, v = y - j, w = z - k; u = u * u * u * (u * (6 * u - 15) + 10); v = v * v * v * (v * (6 * v - 15) + 10); w = w * w * w * (w * (6 * w - 15) + 10); float s = 0;
  for (int a = 0; a < 2; a++) for (int b = 0; b < 2; b++) for (int c = 0; c < 2; c++) s += rnd(hash(i + a, j + b, k + c)) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w); return 2 * s - 1; }
// smooth noise (about -1..1) at n points, several octaves
void noise(int n, const float *P, float freq, int octaves, float gain, float seed, float *out) {
#pragma omp parallel for
  for (int i = 0; i < n; i++) { float f = freq, a = 1, s = 0, t = 0; for (int o = 0; o < octaves; o++) { s += a * value(P[3 * i] * f + seed, P[3 * i + 1] * f + 1.7f * seed, P[3 * i + 2] * f - seed); t += a; a *= gain; f *= 2.03f; } out[i] = s / t; } }
// distance to the nearest and second nearest of scattered points
void cells(int n, const float *P, float freq, float seed, float *f1, float *f2, float *id) {
#pragma omp parallel for
  for (int i = 0; i < n; i++) { float x = P[3 * i] * freq + seed, y = P[3 * i + 1] * freq - seed, z = P[3 * i + 2] * freq + 0.5f * seed; int I = (int)floorf(x), J = (int)floorf(y), K = (int)floorf(z); float a = 9, b = 9, who = 0;
    for (int c = -1; c < 2; c++) for (int d = -1; d < 2; d++) for (int e = -1; e < 2; e++) { uint32_t h = hash(I + c, J + d, K + e); float px = I + c + rnd(h), py = J + d + rnd(h * 7919u + 13u), pz = K + e + rnd(h * 104729u + 77u), r = (px - x) * (px - x) + (py - y) * (py - y) + (pz - z) * (pz - z); if (r < a) { b = a; a = r; who = rnd(h * 31337u + 5u); } else if (r < b) b = r; }
    f1[i] = sqrtf(a); f2[i] = sqrtf(b); id[i] = who; } }
