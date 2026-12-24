// A jointed hand fitted to the picture over time.
//
// A hand network looks at each frame afresh and returns 21 image points plus its own guess at the 3D hand. The image
// points are good (about 9 mm at the hand). The 3D guess is not: measured on real reaches (DexYCB), the hand it
// reports changes size by about 17% from frame to frame and its palm points 25-40 degrees off, so distance read from
// it wanders by 20-25%. Hands do not stretch. So this keeps one hand with bones of fixed length and joints that bend
// the way joints bend, and finds the pose of that hand which explains the picture, given where it was a moment ago.
//
// It is a Kalman filter with an iterated (Gauss-Newton) update. Every cue counts according to its reliability:
// sideways position is well measured, so it follows almost at once; distance is poorly measured, so it leans more on
// the hand's own motion; the network's 3D guess only breaks ties (is this finger pointing toward or away from me?).
// The velocity it carries is used to predict where the hand is *now*, which cancels most of the camera's delay.
//
// No dependencies: runs in the page, in a worker, and in node for the tests. Coordinates are the camera's: x right in
// the unmirrored picture, y down, z away from the camera, metres. Internally every hand is a left hand; a right hand
// is solved in a mirror (x negated) and mirrored back.

// ---- the hand: palm frame with x toward the thumb, y toward the fingers, z out of the back (metres) ----
// Mean of four people's true hands (DexYCB), moved to where the network puts its landmarks on them.
const P_WRIST = [0, 0, 0], P_CMC = [0.0216, 0.0239, -0.0204];
const FINGERS = [                    // knuckle, hinge axis of the finger's joints, bone lengths
  { at: [0.0227, 0.0830, -0.0001], ax: [0.96, 0.01, -0.28], L: [0.0397, 0.0228, 0.0176] },      // index
  { at: [0.0035, 0.0828, 0.0059], ax: [0.98, 0.16, -0.10], L: [0.0440, 0.0251, 0.0186] },       // middle
  { at: [-0.0138, 0.0780, 0.0066], ax: [0.97, 0.24, 0.02], L: [0.0391, 0.0230, 0.0166] },       // ring
  { at: [-0.0285, 0.0707, 0.0034], ax: [0.91, 0.40, 0.14], L: [0.0312, 0.0180, 0.0132] }];      // little
const THUMB = { L: [0.0350, 0.0299, 0.0242], rest: [[0.31, 0.82, -0.46], [0.02, 0.88, -0.46], [-0.05, 0.80, -0.58]] };
export const PALM_PTS = [0, 5, 9, 13, 17];

// ---- small vector / matrix helpers (plain arrays and Float64Array, no allocation in the inner loops) ----
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const n = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
const mv = (R, a) => [R[0] * a[0] + R[1] * a[1] + R[2] * a[2], R[3] * a[0] + R[4] * a[1] + R[5] * a[2], R[6] * a[0] + R[7] * a[1] + R[8] * a[2]];
const mm = (A, B) => { const C = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[3 * i + j] = A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]; return C; };
const tr3 = A => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
export function expSO3(w) {
  const t = Math.hypot(w[0], w[1], w[2]); if (t < 1e-9) return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  const k = [w[0] / t, w[1] / t, w[2] / t], s = Math.sin(t), c = 1 - Math.cos(t);
  return [1 - c * (k[1] * k[1] + k[2] * k[2]), -s * k[2] + c * k[0] * k[1], s * k[1] + c * k[0] * k[2],
    s * k[2] + c * k[0] * k[1], 1 - c * (k[0] * k[0] + k[2] * k[2]), -s * k[0] + c * k[1] * k[2],
    -s * k[1] + c * k[0] * k[2], s * k[0] + c * k[1] * k[2], 1 - c * (k[0] * k[0] + k[1] * k[1])];
}
export function logSO3(R) {
  const c = Math.min(1, Math.max(-1, (R[0] + R[4] + R[8] - 1) / 2)), t = Math.acos(c);
  const v = [R[7] - R[5], R[2] - R[6], R[3] - R[1]];
  if (t < 1e-6) return v.map(x => x / 2);
  const s = Math.sin(t); if (s < 1e-4) { const u = unit([Math.sqrt(Math.max(0, (R[0] + 1) / 2)), Math.sqrt(Math.max(0, (R[4] + 1) / 2)) * Math.sign(R[1] || 1), Math.sqrt(Math.max(0, (R[8] + 1) / 2)) * Math.sign(R[2] || 1)]); return u.map(x => x * t); }
  return v.map(x => x * t / (2 * s));
}
const orthonormal = R => { const x = unit([R[0], R[3], R[6]]); let y = [R[1], R[4], R[7]]; const d = dot(x, y); y = unit([y[0] - d * x[0], y[1] - d * x[1], y[2] - d * x[2]]); const z = cross(x, y); return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]]; };
// in-place Cholesky of a symmetric n x n matrix; returns false if not positive definite
function chol(A, n) {
  for (let j = 0; j < n; j++) {
    let d = A[j * n + j]; for (let k = 0; k < j; k++) d -= A[j * n + k] * A[j * n + k];
    if (!(d > 0)) return false;
    d = Math.sqrt(d); A[j * n + j] = d;
    for (let i = j + 1; i < n; i++) { let s = A[i * n + j]; for (let k = 0; k < j; k++) s -= A[i * n + k] * A[j * n + k]; A[i * n + j] = s / d; }
  }
  return true;
}
function cholSolve(L, b, n) {      // solves in place
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i * n + k] * b[k]; b[i] = s / L[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * b[k]; b[i] = s / L[i * n + i]; }
  return b;
}
function invSPD(A, n, out, L) {
  L.set(A); let j = 1e-9; while (!chol(L, n)) { L.set(A); for (let i = 0; i < n; i++) L[i * n + i] += j * (1 + A[i * n + i]); j *= 10; if (j > 1) return false; }
  const e = invSPD._e && invSPD._e.length >= n ? invSPD._e : (invSPD._e = new Float64Array(n));
  for (let c = 0; c < n; c++) { e.fill(0, 0, n); e[c] = 1; cholSolve(L, e, n); for (let r = 0; r < n; r++) out[r * n + c] = e[r]; }
  for (let r = 0; r < n; r++) for (let c = 0; c < r; c++) out[r * n + c] = out[c * n + r] = (out[r * n + c] + out[c * n + r]) / 2;
  return true;
}

// ---- state layout ----
// 0-2 position of the palm centre, 3-5 rotation, 6-8 velocity, 9-11 angular velocity,
// 12-14 acceleration, 15-30 four fingers x (sideways, knuckle, middle joint, end joint), 31-36 thumb: three bone directions x 2
const N = 37, T0 = 0, R0 = 3, V0 = 6, W0 = 9, A0 = 12, F0 = 15, TH0 = 31;
const FREST = [0, 0.35, 0.6, 0.3], FSD = [0.16, 0.5, 0.6, 0.33];             // relaxed finger and how far fingers normally are from it (rad)
const LIM = [[-0.45, 0.45], [-0.45, 1.65], [-0.08, 1.95], [-0.2, 1.4]];
const THSD = [0.3, 0.38, 0.45];
export const FIT_DEFAULTS = {
  sdA: 2.2, tauA: 0.13,       // a reach speeds up and brakes: typical acceleration (m/s^2) and how long one lasts (s)
  tauV: 0.4,                  // how long a velocity persists (s)
  qw: 60, tauW: 0.25,         // the same for turning (rad^2/s^3)
  tauQ: 0.22,                 // fingers drift back to a relaxed hand this fast when nothing is seen (s)
  sig: 0.0085, sigFloorPx: 0.8, cauchy: 2.2, // landmark noise at the hand (m), pixel floor, and where a landmark starts to count as an outlier (in SDs)
  sigDir: [0.55, 0.55, 0.8],  // the network's own 3D bone directions: weak evidence (x, y, z)
  dirScale: 1.0, iters: 4, scale: 1.0, useA: 1,
  shrink: 3, vStill: 0.03, wStill: 0.4,        // prediction: how far a velocity must stand out from its own uncertainty (plus this much, m/s and rad/s) before it is used
};
// finger joints move together: neighbours by 0.6, middle and end joint of one finger by 0.8
const POSE_COV = (() => {
  const C = new Float64Array(16 * 16), c = [1, 0.55, 0.3, 0.2];
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const near = a === b ? 1 : (a === 0 || b === 0 ? 0.6 : 1) * c[Math.abs(a - b)];
    const inn = i === j ? 1 : (i === 0 || j === 0) ? 0 : (i + j === 5 ? 0.8 : 0.35);
    C[(4 * a + i) * 16 + 4 * b + j] = FSD[i] * FSD[j] * near * inn * (i === 0 && a !== b ? 0.4 : 1);
  }
  return C;
})();
// each finger's own frame in the palm: hinge axis a, straight-out direction d, dorsal n
const FF = FINGERS.map(f => { const a = unit(f.ax), y = [0, 1, 0], k = dot(y, a), d = unit([y[0] - k * a[0], y[1] - k * a[1], y[2] - k * a[2]]); return { ...f, a, d, n: cross(a, d) }; });
const TREST = THUMB.rest.map(unit);
const CENTRE = PALM_PTS.reduce((s, j) => { const p = j === 0 ? P_WRIST : FINGERS[(j - 5) / 4].at; return [s[0] + p[0] / 5, s[1] + p[1] / 5, s[2] + p[2] / 5]; }, [0, 0, 0]);
const tangent = t => { const r = Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], e1 = unit(cross(r, t)); return [e1, cross(t, e1)]; };
const BONES3 = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [0, 9], [9, 10], [10, 11], [11, 12], [0, 13], [13, 14], [14, 15], [15, 16], [0, 17], [17, 18], [18, 19], [19, 20], [17, 5]];

export class HandFit {
  constructor(opts = {}) {
    this.o = { ...FIT_DEFAULTS, ...opts };
    this.T = [0, 0, 0.5]; this.R = [1, 0, 0, 0, 1, 0, 0, 0, 1]; this.v = [0, 0, 0]; this.w = [0, 0, 0]; this.a = [0, 0, 0];
    this.q = new Float64Array(16); this.t = TREST.map(x => [...x]);
    this.P = new Float64Array(N * N); this.Pi = new Float64Array(N * N); this.H = new Float64Array(N * N); this.A = new Float64Array(N * N); this.Lc = new Float64Array(N * N); this.g = new Float64Array(N); this.b = new Float64Array(N);
    this.p = Array.from({ length: 21 }, () => [0, 0, 0]);         // joints in the palm frame, relative to the palm centre
    this.X = Array.from({ length: 21 }, () => [0, 0, 0]);         // joints in the camera frame
    this.dq = Array.from({ length: 21 }, () => []);               // per joint: [state index, dp/dq in the palm frame]
    this.fr = Array.from({ length: 21 }, () => [1, 0, 0, 0, 1, 0, 0, 0, 1]);      // per joint: its own axes in the palm frame (columns: thumb side, along the bone, back of the hand)
    this.alive = false; this.cost = 0; this.age = 0; this.wt = new Float64Array(64);
  }

  // joint positions (and, with grad, their derivatives) from the finger angles
  shape(grad) {
    const s = this.o.scale, p = this.p, D = this.dq, c = CENTRE, q = this.q;
    if (grad) for (let j = 0; j < 21; j++) D[j].length = 0;
    const put = (j, a) => { p[j][0] = a[0]; p[j][1] = a[1]; p[j][2] = a[2]; };
    put(0, [-c[0] * s, -c[1] * s, -c[2] * s]);
    let a = [(P_CMC[0] - c[0]) * s, (P_CMC[1] - c[1]) * s, (P_CMC[2] - c[2]) * s]; put(1, a);
    for (let k = 0; k < 3; k++) {
      const L = THUMB.L[k] * s, t = this.t[k]; a = [a[0] + L * t[0], a[1] + L * t[1], a[2] + L * t[2]]; put(2 + k, a);
      if (grad) { const e = tangent(t); for (let j = 2 + k; j <= 4; j++) for (let i = 0; i < 2; i++) D[j].push([TH0 + 2 * k + i, [L * e[i][0], L * e[i][1], L * e[i][2]]]); }
    }
    for (let f = 0; f < 4; f++) {
      const F = FF[f], j0 = 5 + 4 * f, i0 = 4 * f, ph = q[i0], cp = Math.cos(ph), sp = Math.sin(ph);
      // hinge axis and straight direction after the sideways (abduction) turn about n
      const ax = [cp * F.a[0] + sp * F.d[0], cp * F.a[1] + sp * F.d[1], cp * F.a[2] + sp * F.d[2]], d = [cp * F.d[0] - sp * F.a[0], cp * F.d[1] - sp * F.a[1], cp * F.d[2] - sp * F.a[2]], n = F.n;
      const at = [(F.at[0] - c[0]) * s, (F.at[1] - c[1]) * s, (F.at[2] - c[2]) * s]; put(j0, at);
      let th = 0, o = at; const org = [at];
      for (let k = 0; k < 3; k++) {
        th += q[i0 + 1 + k]; const L = F.L[k] * s, ct = Math.cos(th), st = Math.sin(th);
        const y = [ct * d[0] - st * n[0], ct * d[1] - st * n[1], ct * d[2] - st * n[2]];
        o = [o[0] + L * y[0], o[1] + L * y[1], o[2] + L * y[2]]; org.push(o); put(j0 + 1 + k, o); if (k) this.axes(j0 + k, y); if (k === 2) this.axes(j0 + 3, y);
        if (grad) {
          const r0 = [o[0] - at[0], o[1] - at[1], o[2] - at[2]]; D[j0 + 1 + k].push([F0 + i0, cross(n, r0)]);
          for (let m = 0; m <= k; m++) { const r = [o[0] - org[m][0], o[1] - org[m][1], o[2] - org[m][2]]; D[j0 + 1 + k].push([F0 + i0 + 1 + m, cross(r, ax)]); }      // turning by -theta about the hinge
        }
      }
    }
  }
  axes(j, y) { const z = unit([-y[2] * y[0], -y[2] * y[1], 1 - y[2] * y[2]]), x = cross(y, z), F = this.fr[j]; for (let i = 0; i < 3; i++) { F[3 * i] = x[i]; F[3 * i + 1] = y[i]; F[3 * i + 2] = z[i]; } }
  place() { const R = this.R, T = this.T; for (let j = 0; j < 21; j++) { const a = this.p[j], X = this.X[j]; X[0] = T[0] + R[0] * a[0] + R[1] * a[1] + R[2] * a[2]; X[1] = T[1] + R[3] * a[0] + R[4] * a[1] + R[5] * a[2]; X[2] = T[2] + R[6] * a[0] + R[7] * a[1] + R[8] * a[2]; } }

  // Start from the network's own 3D guess: its palm gives the orientation, its bones the finger angles, and the
  // picture the position. x: normalized image points (42), W: the 3D guess (63, camera axes, any scale)
  init(x, W, sigN) {
    const at = j => [W[3 * j], W[3 * j + 1], W[3 * j + 2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const y = unit(sub(at(9), at(0))); let a = sub(at(5), at(17)); const k = dot(a, y); a = unit([a[0] - k * y[0], a[1] - k * y[1], a[2] - k * y[2]]); const z = cross(a, y);
    this.R = [a[0], y[0], z[0], a[1], y[1], z[1], a[2], y[2], z[2]];
    const Ri = tr3(this.R), loc = (i, j) => unit(mv(Ri, sub(at(j), at(i))));
    for (let f = 0; f < 4; f++) {
      const F = FF[f], j0 = 5 + 4 * f; let prev = 0;
      for (let m = 0; m < 3; m++) { const b = loc(j0 + m, j0 + m + 1), th = Math.atan2(-dot(b, F.n), dot(b, F.d)); let d = m ? th - prev : th; d = Math.atan2(Math.sin(d), Math.cos(d)); prev = m ? prev + d : th; this.q[4 * f + 1 + m] = Math.min(LIM[m + 1][1], Math.max(LIM[m + 1][0], d)) * 0.7 + FREST[m + 1] * 0.3; }
      this.q[4 * f] = 0;
    }
    for (let m = 0; m < 3; m++) this.t[m] = unit(loc(1 + m, 2 + m).map((b, i) => 0.6 * b + 0.4 * TREST[m][i]));
    this.v = [0, 0, 0]; this.w = [0, 0, 0]; this.a = [0, 0, 0]; this.shape(false);
    // position: linear least squares on the projection equations, with the hand's shape as it now is
    const M = [0, 0, 0, 0, 0, 0, 0, 0, 0], r = [0, 0, 0];
    for (let j = 0; j < 21; j++) { const X = mv(this.R, this.p[j]);
      for (let i = 0; i < 2; i++) { const u = x[2 * j + i], row = [i ? 0 : 1, i ? 1 : 0, -u], c = u * X[2] - X[i]; for (let m = 0; m < 3; m++) { r[m] += row[m] * c; for (let n = 0; n < 3; n++) M[3 * m + n] += row[m] * row[n]; } } }
    const L = Float64Array.from(M); if (!chol(L, 3)) return false; const T = cholSolve(L, Float64Array.from(r), 3);
    if (!(T[2] > 0.08 && T[2] < 5)) { let sx = 0, sy = 0, lo = 9, hi = -9; for (let j = 0; j < 21; j++) { sx += x[2 * j] / 21; sy += x[2 * j + 1] / 21; lo = Math.min(lo, x[2 * j], x[2 * j + 1]); hi = Math.max(hi, x[2 * j], x[2 * j + 1]); } const Z = Math.min(3, 0.17 / Math.max(0.03, hi - lo)); T[0] = sx * Z; T[1] = sy * Z; T[2] = Z; }
    this.T = [T[0], T[1], T[2]];
    const o0 = this.o, P = this.P; P.fill(0); const set = (i, v) => (P[i * N + i] = v);
    for (let i = 0; i < 3; i++) { set(T0 + i, (i === 2 ? 0.25 : 0.05) ** 2); set(R0 + i, 0.6 ** 2); set(V0 + i, 0.25 ** 2); set(W0 + i, 1.5 ** 2); set(A0 + i, o0.sdA ** 2); }
    for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) P[(F0 + i) * N + F0 + j] = POSE_COV[16 * i + j];
    for (let i = 0; i < 6; i++) set(TH0 + i, THSD[i >> 1] ** 2);
    this.alive = true; this.age = 0;
    this.update([{ x, sig: sigN }], W, { iters: 12 });
    return this.alive;
  }

  predict(dt) {
    const o = this.o, P = this.P, eV = Math.exp(-dt / o.tauV), eW = Math.exp(-dt / o.tauW), eQ = Math.exp(-dt / o.tauQ), eA = Math.exp(-dt / o.tauA), gV = o.tauV * (1 - eV), gW = o.tauW * (1 - eW), gA = o.tauA * (1 - eA), hA = o.tauA * (dt - gA);
    for (let i = 0; i < 3; i++) { this.T[i] += this.v[i] * gV + this.a[i] * hA; this.v[i] = this.v[i] * eV + this.a[i] * gA; this.a[i] *= eA; }
    this.R = orthonormal(mm(expSO3([this.w[0] * gW, this.w[1] * gW, this.w[2] * gW]), this.R));
    for (let i = 0; i < 3; i++) this.w[i] *= eW;
    for (let i = 0; i < 16; i++) this.q[i] = FREST[i & 3] + (this.q[i] - FREST[i & 3]) * eQ;
    for (let m = 0; m < 3; m++) this.t[m] = unit(this.t[m].map((a, i) => a * eQ + TREST[m][i] * (1 - eQ)));
    // covariance: P <- F P F' + Q. F: position <- velocity, acceleration; velocity <- acceleration; decay on the diagonal
    const mix = row => { for (let i = 0; i < 3; i++) for (let c = 0; c < N; c++) { const at = r => (row ? r * N + c : c * N + r), a = P[at(A0 + i)], v = P[at(V0 + i)]; P[at(T0 + i)] += gV * v + hA * a; P[at(V0 + i)] = eV * v + gA * a; P[at(A0 + i)] = eA * a; P[at(R0 + i)] += gW * P[at(W0 + i)]; P[at(W0 + i)] *= eW; } for (let i = F0; i < N; i++) for (let c = 0; c < N; c++) P[row ? i * N + c : c * N + i] *= eQ; };
    mix(true); mix(false);
    const qa = 2 * o.sdA * o.sdA / o.tauA, d2 = dt * dt, d3 = d2 * dt, add = (i, j, v) => { P[i * N + j] += v; if (i !== j) P[j * N + i] += v; };
    for (let i = 0; i < 3; i++) {
      add(T0 + i, T0 + i, qa * d3 * d2 / 20); add(T0 + i, V0 + i, qa * d2 * d2 / 8); add(T0 + i, A0 + i, qa * d3 / 6); add(V0 + i, V0 + i, qa * d3 / 3); add(V0 + i, A0 + i, qa * d2 / 2); add(A0 + i, A0 + i, qa * dt);
      add(R0 + i, R0 + i, o.qw * d3 / 3); add(R0 + i, W0 + i, o.qw * d2 / 2); add(W0 + i, W0 + i, o.qw * dt);
    }
    const k = 1 - eQ * eQ; for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) P[(F0 + i) * N + F0 + j] += k * POSE_COV[16 * i + j];
    for (let i = 0; i < 6; i++) P[(TH0 + i) * N + TH0 + i] += k * THSD[i >> 1] ** 2;
    this.age += dt;
  }

  // obs: one or more networks' image points, each { x: normalized points (42), sig: SD per landmark (21, normalized),
  // off: where that network puts its landmarks relative to this hand's joints, in each joint's axes (63, m), if different };
  // W: 3D guess for the bone directions, or null. Returns the mean squared residual in SDs (about 1 when it fits).
  update(obs, W, { iters = this.o.iters } = {}) {
    const o = this.o, Pi = this.Pi, H = this.H, g = this.g, A = this.A, b = this.b;
    if (!invSPD(this.P, N, Pi, this.Lc)) { this.alive = false; return Infinity; }
    const Tp = [...this.T], Rp = this.R.slice(), vp = [...this.v], wp = [...this.w], ap = [...this.a], qp = Float64Array.from(this.q), dth = new Float64Array(6), dx = this._dx || (this._dx = new Float64Array(N));
    let cost = 0;
    for (let it = 0; it < iters; it++) {
      this.shape(true); this.place(); H.fill(0); g.fill(0); cost = 0; let nc = 0;
      const R = this.R, X = this.X, c2 = o.cauchy * o.cauchy;
      for (const ob of obs) for (let j = 0; j < 21; j++) {
        const s = ob.sig[j]; if (!(s > 0) || !(s < 1)) continue;
        let Xj = X[j]; if (ob.off) { const F = this.fr[j], a = 3 * j, q = ob.off, e = mv(R, [F[0] * q[a] + F[1] * q[a + 1] + F[2] * q[a + 2], F[3] * q[a] + F[4] * q[a + 1] + F[5] * q[a + 2], F[6] * q[a] + F[7] * q[a + 1] + F[8] * q[a + 2]]); Xj = [Xj[0] + e[0], Xj[1] + e[1], Xj[2] + e[2]]; }
        const z = Math.max(0.05, Xj[2]), u = Xj[0] / z, v = Xj[1] / z, ru = (u - ob.x[2 * j]) / s, rv = (v - ob.x[2 * j + 1]) / s, r2 = ru * ru + rv * rv, wt = 1 / (1 + r2 / (2 * c2));
        cost += r2 * wt; nc += 2;
        const iz = 1 / (z * s), J = this._J || (this._J = { i: new Int32Array(24), u: new Float64Array(24), v: new Float64Array(24) }); let n = 0;
        const add = (i, a) => { J.i[n] = i; J.u[n] = (a[0] - u * a[2]) * iz; J.v[n++] = (a[1] - v * a[2]) * iz; };
        add(T0, [1, 0, 0]); add(T0 + 1, [0, 1, 0]); add(T0 + 2, [0, 0, 1]);
        const r = [Xj[0] - this.T[0], Xj[1] - this.T[1], Xj[2] - this.T[2]];
        add(R0, [0, -r[2], r[1]]); add(R0 + 1, [r[2], 0, -r[0]]); add(R0 + 2, [-r[1], r[0], 0]);
        for (const [i, d] of this.dq[j]) add(i, mv(R, d));
        for (let a = 0; a < n; a++) { const ia = J.i[a], wu = wt * J.u[a], wv = wt * J.v[a]; g[ia] += wu * ru + wv * rv; for (let e = 0; e <= a; e++) { const h = wu * J.u[e] + wv * J.v[e], ie = J.i[e]; H[ia * N + ie] += h; if (ia !== ie) H[ie * N + ia] += h; } }
      }
      this.cost = nc ? cost / nc : 0;
      if (W) for (const [a, e] of BONES3) {      // the network's 3D guess: only the direction of each bone, weakly
        const m = [X[e][0] - X[a][0], X[e][1] - X[a][1], X[e][2] - X[a][2]], L = Math.hypot(...m) || 1, d = [m[0] / L, m[1] / L, m[2] / L];
        const n = [W[3 * e] - W[3 * a], W[3 * e + 1] - W[3 * a + 1], W[3 * e + 2] - W[3 * a + 2]], M = Math.hypot(...n) || 1;
        const rs = [0, 1, 2].map(i => (d[i] - n[i] / M) / (o.sigDir[i] * o.dirScale)), wt = 1 / (1 + (rs[0] ** 2 + rs[1] ** 2 + rs[2] ** 2) / 8);
        // derivative of a unit vector: (I - d d') / L times the derivative of the bone
        const cols = [[R0, cross([1, 0, 0], d)], [R0 + 1, cross([0, 1, 0], d)], [R0 + 2, cross([0, 0, 1], d)]], seen = new Map();
        for (const [i, q] of this.dq[e]) seen.set(i, mv(R, q)); for (const [i, q] of this.dq[a]) { const y = mv(R, q), p = seen.get(i) || [0, 0, 0]; seen.set(i, [p[0] - y[0], p[1] - y[1], p[2] - y[2]]); }
        for (const [i, q] of seen) { const k = dot(q, d); cols.push([i, [(q[0] - k * d[0]) / L, (q[1] - k * d[1]) / L, (q[2] - k * d[2]) / L]]); }
        const S = [0, 1, 2].map(i => 1 / (o.sigDir[i] * o.dirScale));
        for (let p = 0; p < cols.length; p++) { const [ip, cp] = cols[p]; g[ip] += wt * (cp[0] * S[0] * rs[0] + cp[1] * S[1] * rs[1] + cp[2] * S[2] * rs[2]);
          for (let q = 0; q <= p; q++) { const [iq, cq] = cols[q], h = wt * (cp[0] * cq[0] * S[0] * S[0] + cp[1] * cq[1] * S[1] * S[1] + cp[2] * cq[2] * S[2] * S[2]); H[ip * N + iq] += h; if (ip !== iq) H[iq * N + ip] += h; } }
      }
      for (let i = 0; i < 16; i++) { const [lo, hi] = LIM[i & 3], a = this.q[i], e = a < lo ? a - lo : a > hi ? a - hi : 0; if (e) { const k = 1 / 0.05 ** 2; g[F0 + i] += k * e; H[(F0 + i) * N + F0 + i] += k; } }      // joints do not bend past their limits
      // distance from the prediction
      for (let i = 0; i < 3; i++) { dx[T0 + i] = this.T[i] - Tp[i]; dx[V0 + i] = this.v[i] - vp[i]; dx[W0 + i] = this.w[i] - wp[i]; dx[A0 + i] = this.a[i] - ap[i]; }
      const lr = logSO3(mm(this.R, tr3(Rp))); for (let i = 0; i < 3; i++) dx[R0 + i] = lr[i]; for (let i = 0; i < 16; i++) dx[F0 + i] = this.q[i] - qp[i]; for (let i = 0; i < 6; i++) dx[TH0 + i] = dth[i];
      for (let i = 0; i < N; i++) { let s = -g[i]; for (let j = 0; j < N; j++) { s -= Pi[i * N + j] * dx[j]; A[i * N + j] = Pi[i * N + j] + H[i * N + j]; } b[i] = s; }
      if (!chol(A, N)) { this.alive = false; return Infinity; }
      cholSolve(A, b, N);
      let k = 1; const big = Math.max(Math.hypot(b[3], b[4], b[5]) / 0.7, Math.hypot(b[0], b[1], b[2]) / 0.25); if (big > 1) k = 1 / big;      // keep each step within reason
      for (let i = 0; i < 3; i++) { this.T[i] += k * b[T0 + i]; this.v[i] += k * b[V0 + i]; this.w[i] += k * b[W0 + i]; this.a[i] += k * b[A0 + i]; }
      this.R = orthonormal(mm(expSO3([k * b[R0], k * b[R0 + 1], k * b[R0 + 2]]), this.R));
      for (let i = 0; i < 16; i++) this.q[i] += k * b[F0 + i];
      for (let m = 0; m < 3; m++) { const e = tangent(this.t[m]), p = k * b[TH0 + 2 * m], q = k * b[TH0 + 2 * m + 1]; this.t[m] = unit(this.t[m].map((a, i) => a + p * e[0][i] + q * e[1][i])); dth[2 * m] += p; dth[2 * m + 1] += q; }
      if (this.T[2] < 0.06) this.T[2] = 0.06;
      let mx = 0; for (let i = 0; i < N; i++) if (i < 6 || i >= F0) mx = Math.max(mx, Math.abs(b[i])); if (mx < 2e-4) break;
    }
    // posterior covariance = (prior information + picture information)^-1
    for (let i = 0; i < N * N; i++) A[i] = Pi[i] + H[i];
    if (!invSPD(A, N, this.P, this.Lc)) { this.alive = false; return Infinity; }
    this.shape(false); this.place();
    return this.cost;
  }

  // the 21 joints `lead` seconds ahead (camera axes, metres). The velocity is trusted only as far as it stands out from
  // its own uncertainty (shrinkage), so a fast reach is carried forward in full and a still hand is not made to tremble.
  trusts() { return [this.trust(V0, this.v, this.o.vStill), this.trust(W0, this.w, this.o.wStill)]; }
  ahead(lead, out) { const [kv, kw] = this.trusts(); return carry({ T: this.T, R: this.R, v: this.v, w: this.w, a: this.a, kv, kw, p: this.p.flat() }, lead, out, this.o); }
  // how much of an estimated velocity to believe: 1 - k / chi^2, chi^2 being how far it is from zero in units of its own covariance
  trust(i0, v, still) {
    const P = this.P, M = new Float64Array(9), b = Float64Array.from(v); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[3 * i + j] = P[(i0 + i) * N + i0 + j] + (i === j ? still * still : 0);
    if (!chol(M, 3)) return 0; cholSolve(M, b, 3); const c2 = b[0] * v[0] + b[1] * v[1] + b[2] * v[2]; return Math.max(0, 1 - this.o.shrink / Math.max(1e-9, c2));
  }
  get sd() { return [0, 1, 2].map(i => Math.sqrt(this.P[i * N + i])); }
}

// A hand's state carried `lead` seconds on. Separate from the class so that the page can do it at every screen refresh
// from the numbers the worker sends: { T, R, v, w, a, kv, kw: how far to believe v and w, p: 63 joint coordinates in the palm frame }.
export function carry(S, lead, out, o = FIT_DEFAULTS) {
  const gV = o.tauV * (1 - Math.exp(-lead / o.tauV)) * S.kv, gW = o.tauW * (1 - Math.exp(-lead / o.tauW)) * S.kw, hA = o.tauA * (lead - o.tauA * (1 - Math.exp(-lead / o.tauA))) * S.kv * o.useA;
  const T = [0, 1, 2].map(i => S.T[i] + S.v[i] * gV + S.a[i] * hA), R = mm(expSO3([S.w[0] * gW, S.w[1] * gW, S.w[2] * gW]), S.R), p = S.p;
  for (let j = 0; j < p.length; j += 3) for (let i = 0; i < 3; i++) out[j + i] = T[i] + R[3 * i] * p[j] + R[3 * i + 1] * p[j + 1] + R[3 * i + 2] * p[j + 2];
  return out;
}

// the rotation that carries the camera's axis onto the ray toward the hand. The network sees a crop, as if the camera
// looked straight at the hand, so its 3D guess has to be turned by this before it is in camera axes.
export function rayRotation(u, v) { const n = Math.hypot(u, v, 1), s = Math.hypot(u, v) / n; if (s < 1e-6) return [1, 0, 0, 0, 1, 0, 0, 0, 1]; const t = Math.atan2(s, 1 / n), k = Math.hypot(u, v); return expSO3([-v / k * t, u / k * t, 0]); }
