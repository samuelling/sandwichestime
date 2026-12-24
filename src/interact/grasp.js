// Is this hand open, pinching, or grabbing?
//
// The old rule measured the distance between thumb and index tip in the network's own 3D guess, one frame at a time.
// That guess is unreliable exactly where it matters (one fingertip hides the other). This reads all 21 image points
// at once, together with the direction the hand is seen from, with a small network taught on hands drawn from random
// poses and sides (tools/grasp; no photos, no recordings), and then weighs the evidence over frames: one odd frame
// neither closes the hand nor drops what it holds.
import { NET } from './graspnet.js';

const PC = [0, 5, 9, 13, 17], clamp = (x, a, b) => Math.min(b, Math.max(a, x)), sg = x => 1 / (1 + Math.exp(-x)), lgt = p => Math.log(p / (1 - p));
const W = Object.fromEntries(Object.entries(NET).map(([k, [s, b]]) => { const bin = atob(b), n = bin.length / 2, a = new Float32Array(n); for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v > 32767) v -= 65536; a[i] = v * s; } return [k, a]; }));
const layer = (x, w, b) => { const n = b.length, m = x.length, y = new Float32Array(n); for (let i = 0; i < n; i++) { let s = b[i]; for (let j = 0; j < m; j++) s += w[i * m + j] * x[j]; y[i] = s; } return y; };
const silu = v => { for (let i = 0; i < v.length; i++) v[i] *= sg(v[i]); return v; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const n = Math.hypot(...a) || 1; return a.map(x => x / n); };
const turn = (k, c, s, v) => { const q = cross(k, v), d = dot(k, v) * (1 - c); return [0, 1, 2].map(i => v[i] * c + q[i] * s + k[i] * d); };
const V0 = unit([0, 0.75, 0.65]), UP0 = unit([0, 0.65, -0.75]);

// xy: 42 normalized picture points of a left hand (a right hand mirrored); X: the fitted hand's 21 joints (camera axes, m)
export function graspFeatures(xy, X) {
  const T = [0, 1, 2].map(i => PC.reduce((a, j) => a + X[j][i], 0) / 5), Z = Math.hypot(...T), w = T.map(x => x / Z);
  const y = unit([0, 1, 2].map(i => X[9][i] - X[0][i])), a = [0, 1, 2].map(i => X[5][i] - X[17][i]), d = dot(a, y), x = unit([0, 1, 2].map(i => a[i] - d * y[i])), z = cross(x, y);
  // as if the camera looked straight at the palm
  let k = cross([0, 0, 1], w); const s = Math.hypot(...k), c = w[2]; k = s > 1e-9 ? k.map(v => v / s) : [1, 0, 0]; const back = v => turn(k, c, -s, v), R = [back(x), back(y), back(z)];
  const P = new Float64Array(42); let mx = 0, my = 0;
  for (let j = 0; j < 21; j++) { const r = back([xy[2 * j], xy[2 * j + 1], 1]); P[2 * j] = r[0] / r[2] * Z / 0.09; P[2 * j + 1] = r[1] / r[2] * Z / 0.09; }
  for (const j of PC) { mx += P[2 * j] / 5; my += P[2 * j + 1] / 5; }
  const v = R.map(r => -r[2]);      // toward the camera, in the hand's axes
  // turn the picture so that a hand seen from a given side is always the same way up
  const c0 = clamp(dot(v, V0), -1, 1); let q = cross(V0, v); const s0 = Math.hypot(...q); q = s0 > 1e-9 ? q.map(e => e / s0) : [1, 0, 0]; const u = turn(q, c0, s0, UP0), up = [0, 1, 2].map(i => R[0][i] * u[0] + R[1][i] * u[1] + R[2][i] * u[2]), th = Math.atan2(up[0], up[1]), cs = Math.cos(th), sn = Math.sin(th);
  const f = new Float32Array(46); for (let j = 0; j < 21; j++) { const a0 = P[2 * j] - mx, b0 = P[2 * j + 1] - my; f[2 * j] = a0 * cs - b0 * sn; f[2 * j + 1] = a0 * sn + b0 * cs; } f[42] = v[0]; f[43] = v[1]; f[44] = v[2]; f[45] = 0.1 / Z; return f;
}
// -> log-odds of a pinch and of a grab, thumb-index and thumb-middle gap (m), curl (fingertips to palm, in palm lengths)
export function readGrasp(xy, X) {
  const f = graspFeatures(xy, X); for (let i = 0; i < 46; i++) f[i] = (f[i] - W.mu[i]) / W.sd[i];
  const o = layer(silu(layer(silu(layer(f, W.l0w, W.l0b)), W.l2w, W.l2b)), W.l4w, W.l4b); return { pinch: clamp(o[0], -8, 8), grab: clamp(o[1], -8, 8), gapI: o[2] * 0.03, gapM: o[3] * 0.03, curl: o[4] * 0.2 + 1 };
}

export const GRASP_DEFAULTS = { tau: 1.2, weight: 0.8, cap: 4, on: 1.5, off: -2.0 };
export const GRASP_ZERO = { pinch: [-2.0, 1], grab: [-0.5, 1] };      // log-odds at which an average hand counts as closed, and how much one unit counts
// Weighs the evidence over time. `cal` holds this person's own zero points: { pinch: [zero, scale], grab: [zero, scale] }
export class Grasp {
  constructor(opts = {}) { this.o = { ...GRASP_DEFAULTS, ...opts }; this.cal = structuredClone(GRASP_ZERO); this.reset(); }
  reset() { this.L = -4; this.closed = false; this.kind = null; this.kp = 0; this.t = null; this.raw = null; this.amount = 0; }
  // r: readGrasp's answer for this frame, or null when the hand was not seen well enough
  step(r, t) {
    const o = this.o, dt = this.t === null ? 1 / 30 : clamp(t - this.t, 0.001, 0.25); this.t = t; if (!r) return this.closed;
    this.raw = r; const p = (r.pinch - this.cal.pinch[0]) * this.cal.pinch[1], g = (r.grab - this.cal.grab[0]) * this.cal.grab[1], e = lgt(clamp(1 - (1 - sg(p)) * (1 - sg(g)), 1e-6, 1 - 1e-6));
    const a = 1 - Math.exp(-dt / o.tau), q = sg(this.L), k = Math.min(1.5, dt * 30); this.L = clamp(lgt(q * (1 - a) + (1 - q) * a) + o.weight * k * clamp(e, -o.cap, o.cap), -7, 7);
    this.closed = this.closed ? this.L > o.off : this.L > o.on; this.kp += 0.35 * ((p > g ? 1 : -1) - this.kp); if (this.closed) this.kind ??= this.kp >= 0 ? 'pinch' : 'grab'; else this.kind = null;
    this.amount = sg(this.L / 1.5); return this.closed;
  }
}
