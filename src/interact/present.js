// From the tracker's last answer to where the hand is on this screen refresh.
//
// The worker's answers arrive at the camera's rate and describe the past (exposure, transfer, networks: 50 to 100 ms).
// Each refresh carries the last answer forward to now (handfit.js: carry). When a new answer arrives it never agrees
// exactly with where the old one had got to; that difference is faded out over a few hundredths of a second instead of
// being shown as a jump. A hand held still is steadied a little; a moving hand is not touched, so nothing lags.
import { carry } from './handfit.js';

// In the fitted hand's palm frame (metres from the palm centre): where thumb and index meet; the point that steers the hand
// (fixed in the palm, so that closing the fingers does not move it, and part of the way out toward the fingertips: turning
// the wrist then moves it as it should, without passing on all of the noise in the hand's measured direction); and a
// pinch posed on this skeleton.
export const GRIP_P = [0.0143, 0.0359, -0.0677], STEER_P = GRIP_P.map(x => 0.6 * x), GRIP = 63, STEER = 66;
const NP = 69;
const PINCH_P = { 2: [0.0279, -0.0086, -0.0406], 3: [0.0246, 0.0166, -0.0563], 4: [0.0204, 0.0363, -0.0698], 6: [0.0187, 0.0485, -0.03], 7: [0.0123, 0.0457, -0.0517], 8: [0.0081, 0.0356, -0.0655] };

// Where a hand's 21 joints are in the picture at time `when`, x, y in 0..1 of the unmirrored picture. The camera picture on
// screen is newer than the last one analysed, so a skeleton drawn from the answer alone would trail behind the hand.
const Q = new Float64Array(NP), OUT = [new Float32Array(42), new Float32Array(42)];
export function onPicture(H, R, when) {
  const lead = Math.min(0.2, (when ?? 0) - R.t), out = OUT[H.side]; if (!(lead > 0.002)) return H.img;
  carry(H, lead, Q); for (let j = 0; j < 21; j++) { const z = Math.max(0.05, Q[3 * j + 2]); out[2 * j] = 0.5 + (H.mir < 0 ? -1 : 1) * Q[3 * j] / z * R.f / R.w; out[2 * j + 1] = 0.5 + Q[3 * j + 1] / z * R.f / R.h; } return out;
}
export const FOLLOW_DEFAULTS = { leadMax: 0.16, blend: 0.035, still: 2.5, gain: 45, display: 0.01 };

export class Follower {
  constructor(opts = {}) { this.o = { ...FOLLOW_DEFAULTS, ...opts }; this.J = new Float64Array(NP); this.N = new Float64Array(NP); this.off = new Float64Array(NP); this.reset(); }
  reset() { this.H = null; this.t = null; this.f = null; this.sp = 0; }
  // H: one hand of a snapshot (pipeline.js), taken at time tH; t: now; w: 0..1, how far thumb and index are drawn together
  // because a pinch has been recognised. Returns the 21 joints, then the point where they meet, then the steering point, in
  // camera axes (metres).
  step(H, tH, t, w = 0) {
    const o = this.o, dt = this.t === null ? 0 : Math.min(0.1, t - this.t), N = this.N, lead = (a, b) => Math.min(o.leadMax, Math.max(0, a - b + o.display)); this.t = t;
    const at = (h, th, out) => { const p = h.p.length === NP ? h.p : (h.p = [...h.p, ...GRIP_P, ...STEER_P]), q = this.q || (this.q = new Float64Array(NP)); for (let i = 0; i < NP; i++) q[i] = p[i];
      if (w > 0) for (const j in PINCH_P) for (let i = 0; i < 3; i++) q[3 * j + i] += w * (PINCH_P[j][i] - q[3 * j + i]);
      carry({ T: h.T, R: h.R, v: h.v, w: h.w, a: h.a, kv: h.kv, kw: h.kw, p: q }, lead(t, th), out); if (h.mir < 0) for (let i = 0; i < NP; i += 3) out[i] = -out[i]; return out; };
    if (this.H && H !== this.H) { const O = at(this.H, this.tH, this.O || (this.O = new Float64Array(NP))); at(H, tH, N); for (let i = 0; i < NP; i++) this.off[i] = O[i] + this.off[i] - N[i]; } else { at(H, tH, N); if (!this.H) this.off.fill(0); }
    this.H = H; this.tH = tH; const d = Math.exp(-dt / o.blend); for (let i = 0; i < NP; i++) { this.off[i] *= d; N[i] += this.off[i]; }
    // steadying: a low-pass whose cutoff rises with speed (One-Euro), moving the whole hand by the same amount
    const g = [N[STEER], N[STEER + 1], N[STEER + 2]];
    if (!this.f || dt === 0) { this.f = [...g]; this.fv = [0, 0, 0]; this.lp = [...g]; }
    else {
      const a = 1 - Math.exp(-dt / 0.06); for (let i = 0; i < 3; i++) { this.fv[i] += a * ((g[i] - this.lp[i]) / dt - this.fv[i]); this.lp[i] = g[i]; }
      const v = Math.hypot(...this.fv), k = 1 - Math.exp(-2 * Math.PI * (o.still + o.gain * v) * dt); for (let i = 0; i < 3; i++) this.f[i] += k * (g[i] - this.f[i]);
    }
    for (let i = 0; i < NP; i++) this.J[i] = N[i] + this.f[i % 3] - g[i % 3]; this.speed = Math.hypot(...this.fv); return this.J;
  }
}
