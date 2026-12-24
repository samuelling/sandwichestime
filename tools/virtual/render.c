// Small software renderer for the virtual participant: textured, shadowed, skin-like shading, supersampled.
// gcc -O3 -march=native -ffast-math -fopenmp -shared -fPIC render.c -o render.so -lm
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
static float LIN[256]; static int init_done = 0;
static void init(void) { if (init_done) return; for (int i = 0; i < 256; i++) { float c = i / 255.f; LIN[i] = c <= 0.04045f ? c / 12.92f : powf((c + 0.055f) / 1.055f, 2.4f); } init_done = 1; }
static inline float clampf(float x, float a, float b) { return x < a ? a : x > b ? b : x; }

// depth map from the light: v (n x 3) already in light space (x, y in 0..S, z depth)
void shadow_map(const float *v, const int32_t *tri, int nt, float *zb, int S) {
  for (int i = 0; i < S * S; i++) zb[i] = 1e9f;
  for (int t = 0; t < nt; t++) {
    const float *a = v + 3 * tri[3 * t], *b = v + 3 * tri[3 * t + 1], *c = v + 3 * tri[3 * t + 2];
    float ar = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); if (fabsf(ar) < 1e-9f) continue; float ia = 1.f / ar;
    int x0 = (int)floorf(fminf(a[0], fminf(b[0], c[0]))), x1 = (int)ceilf(fmaxf(a[0], fmaxf(b[0], c[0]))), y0 = (int)floorf(fminf(a[1], fminf(b[1], c[1]))), y1 = (int)ceilf(fmaxf(a[1], fmaxf(b[1], c[1])));
    if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0; if (x1 > S - 1) x1 = S - 1; if (y1 > S - 1) y1 = S - 1;
    for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) {
      float px = x + .5f, py = y + .5f, w1 = ((px - a[0]) * (c[1] - a[1]) - (py - a[1]) * (c[0] - a[0])) * ia, w2 = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) * ia, w0 = 1 - w1 - w2;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue; float z = w0 * a[2] + w1 * b[2] + w2 * c[2]; float *d = zb + y * S + x; if (z < *d) *d = z;
    }
  }
}
// v, n: camera space (x right, y down, z forward). uv: per corner index into uvs. mat: 0 skin (texture), k>0 flat cloth colour cols[k]. ls: light-space position per vertex.
// lin: float RGB accumulation (H*W*3, linear), alpha: coverage. Supersampled ss x ss.
void render(int W, int H, int ss, const float *v, const float *n, const float *ls, const float *uvs, const int32_t *tri, const int32_t *triuv, const int32_t *mat, int nt,
            const uint8_t *tex, int tw, int th, const float *cols, const float *K, const float *L, const float *Lc, const float *sh, const float *zs, int S, float bias, float gloss, float *lin, float *alpha) {
  init(); int w = W * ss, h = H * ss; float fx = K[0] * ss, fy = K[1] * ss, cx = K[2] * ss, cy = K[3] * ss;
  float *zb = malloc(sizeof(float) * w * h), *col = calloc((size_t)w * h * 3, sizeof(float)); for (int i = 0; i < w * h; i++) zb[i] = 1e9f;
  const int BAND = 32, nb = (h + BAND - 1) / BAND;
  int *id = malloc(sizeof(int) * w * h); float *b1 = malloc(sizeof(float) * w * h), *b2 = malloc(sizeof(float) * w * h); memset(id, 255, sizeof(int) * w * h);
  float *P = malloc(sizeof(float) * 9 * nt); uint8_t *ok = malloc(nt);
  for (int t = 0; t < nt; t++) { ok[t] = 1; for (int k = 0; k < 3; k++) { const float *q = v + 3 * tri[3 * t + k]; if (q[2] < 0.04f) { ok[t] = 0; break; } P[9 * t + 3 * k] = q[0] / q[2] * fx + cx; P[9 * t + 3 * k + 1] = q[1] / q[2] * fy + cy; P[9 * t + 3 * k + 2] = 1.f / q[2]; } if (ok[t]) { const float *a = P + 9 * t; float ar = (a[3] - a[0]) * (a[7] - a[1]) - (a[4] - a[1]) * (a[6] - a[0]); if (fabsf(ar) < 1e-7f) ok[t] = 0; } }
#pragma omp parallel for schedule(dynamic)
  for (int bd = 0; bd < nb; bd++) { int by0 = bd * BAND, by1 = by0 + BAND - 1; if (by1 > h - 1) by1 = h - 1;
    for (int t = 0; t < nt; t++) { if (!ok[t]) continue; const float *a = P + 9 * t, *b = a + 3, *c = a + 6;
      float mny = fminf(a[1], fminf(b[1], c[1])), mxy = fmaxf(a[1], fmaxf(b[1], c[1])); if (mxy < by0 || mny > by1 + 1) continue;
      int x0 = (int)floorf(fminf(a[0], fminf(b[0], c[0]))), x1 = (int)ceilf(fmaxf(a[0], fmaxf(b[0], c[0]))), y0 = (int)floorf(mny), y1 = (int)ceilf(mxy); if (x0 < 0) x0 = 0; if (x1 > w - 1) x1 = w - 1; if (y0 < by0) y0 = by0; if (y1 > by1) y1 = by1;
      float ia = 1.f / ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) { float px = x + .5f, py = y + .5f, w1 = ((px - a[0]) * (c[1] - a[1]) - (py - a[1]) * (c[0] - a[0])) * ia, w2 = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) * ia, w0 = 1 - w1 - w2;
        if (w0 < -1e-5f || w1 < -1e-5f || w2 < -1e-5f) continue; float iz = w0 * a[2] + w1 * b[2] + w2 * c[2], z = 1.f / iz; int i = y * w + x; if (z < zb[i]) { zb[i] = z; id[i] = t; b1[i] = w1 * b[2] * z; b2[i] = w2 * c[2] * z; } } } }
#pragma omp parallel for schedule(dynamic, 8)
  for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { int i = y * w + x, t = id[i]; if (t < 0) continue; const int32_t *T = tri + 3 * t; float w1 = b1[i], w2 = b2[i], w0 = 1 - w1 - w2; float N[3], X[3], Q[3];
    for (int k = 0; k < 3; k++) { N[k] = w0 * n[3 * T[0] + k] + w1 * n[3 * T[1] + k] + w2 * n[3 * T[2] + k]; X[k] = w0 * v[3 * T[0] + k] + w1 * v[3 * T[1] + k] + w2 * v[3 * T[2] + k]; Q[k] = w0 * ls[3 * T[0] + k] + w1 * ls[3 * T[1] + k] + w2 * ls[3 * T[2] + k]; }
    float l = 1.f / sqrtf(N[0] * N[0] + N[1] * N[1] + N[2] * N[2] + 1e-12f); N[0] *= l; N[1] *= l; N[2] *= l; float d = sqrtf(X[0] * X[0] + X[1] * X[1] + X[2] * X[2]), V[3] = { -X[0] / d, -X[1] / d, -X[2] / d }; float nv = N[0] * V[0] + N[1] * V[1] + N[2] * V[2]; if (nv < 0) { N[0] = -N[0]; N[1] = -N[1]; N[2] = -N[2]; nv = -nv; }
    float A[3]; int m = mat[t];
    if (m == 0) { const int32_t *U = triuv + 3 * t; float u = w0 * uvs[2 * U[0]] + w1 * uvs[2 * U[1]] + w2 * uvs[2 * U[2]], vv = 1 - (w0 * uvs[2 * U[0] + 1] + w1 * uvs[2 * U[1] + 1] + w2 * uvs[2 * U[2] + 1]); float tx = clampf(u, 0, 1) * (tw - 1), ty = clampf(vv, 0, 1) * (th - 1); int ix = (int)tx, iy = (int)ty; int jx = ix + 1 < tw ? ix + 1 : ix, jy = iy + 1 < th ? iy + 1 : iy; float fxx = tx - ix, fyy = ty - iy;
      for (int k = 0; k < 3; k++) A[k] = (LIN[tex[3 * (iy * tw + ix) + k]] * (1 - fxx) + LIN[tex[3 * (iy * tw + jx) + k]] * fxx) * (1 - fyy) + (LIN[tex[3 * (jy * tw + ix) + k]] * (1 - fxx) + LIN[tex[3 * (jy * tw + jx) + k]] * fxx) * fyy; }
    else for (int k = 0; k < 3; k++) A[k] = cols[3 * m + k];
    // shadow: 3 x 3 percentage-closer filtering
    float s = 0; int qx = (int)Q[0], qy = (int)Q[1], c = 0; float nl = N[0] * L[0] + N[1] * L[1] + N[2] * L[2], bb = bias * (1.f + 3.f * (1.f - clampf(nl, 0, 1))); for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) { int ax = qx + dx, ay = qy + dy; if (ax < 0 || ay < 0 || ax >= S || ay >= S) { s += 1; c++; continue; } s += Q[2] - bb < zs[ay * S + ax]; c++; } s /= c;
    // ambient from 9 spherical-harmonic coefficients (irradiance), key light with a soft, red-tinted terminator on skin
    float e[3]; for (int k = 0; k < 3; k++) { const float *g = sh + 9 * k; e[k] = g[0] + g[1] * N[1] + g[2] * N[2] + g[3] * N[0] + g[4] * N[0] * N[1] + g[5] * N[1] * N[2] + g[6] * (3 * N[2] * N[2] - 1) + g[7] * N[0] * N[2] + g[8] * (N[0] * N[0] - N[1] * N[1]); if (e[k] < 0.02f) e[k] = 0.02f; }
    float wrap[3] = { m ? 0.05f : 0.32f, m ? 0.05f : 0.14f, m ? 0.05f : 0.09f }; float Hh[3] = { L[0] + V[0], L[1] + V[1], L[2] + V[2] }, hl = 1.f / sqrtf(Hh[0] * Hh[0] + Hh[1] * Hh[1] + Hh[2] * Hh[2] + 1e-9f), nh = clampf((N[0] * Hh[0] + N[1] * Hh[1] + N[2] * Hh[2]) * hl, 0, 1); float spec = m ? 0 : gloss * powf(nh, 28.f) * s * (nl > 0 ? 1 : 0), fr = m ? 0 : 0.05f * powf(1 - nv, 4.f);
    for (int k = 0; k < 3; k++) { float df = clampf((nl + wrap[k]) / (1 + wrap[k]), 0, 1); col[3 * i + k] = A[k] * (e[k] + Lc[k] * df * (0.12f * wrap[k] / 0.32f + (1 - 0.12f * wrap[k] / 0.32f) * s)) + Lc[k] * spec + fr * e[k]; } }
  float inv = 1.f / (ss * ss);
#pragma omp parallel for
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { float r = 0, g = 0, b = 0, a = 0; for (int j = 0; j < ss; j++) for (int i = 0; i < ss; i++) { int q = (y * ss + j) * w + x * ss + i; if (id[q] >= 0) { r += col[3 * q]; g += col[3 * q + 1]; b += col[3 * q + 2]; a += 1; } } int o = y * W + x; lin[3 * o] += r * inv; lin[3 * o + 1] += g * inv; lin[3 * o + 2] += b * inv; alpha[o] += a * inv; }
  free(zb); free(col); free(id); free(b1); free(b2); free(P); free(ok);
}
