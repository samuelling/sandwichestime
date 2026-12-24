// Which way is up, forward and sideways for the participant, as this camera sees it?
//
// The counter mapping moves a hand in the kitchen the way it moves over a real counter: forward is farther, up is up.
// The camera may sit on the screen looking back, hang overhead, or stand to one side, so its axes are measured, not
// assumed. Hovering over the counter gives a first answer: the line between the hands is sideways, the backs of the
// hands face up. Wiping the counter settles it: whatever surface the hands stay on while wiping is, for this person,
// level. How far they wipe sets how far a hand has to move to cross the kitchen counter.
//
// Camera axes: x right in the unmirrored picture, y down, z away from the camera (m). Kitchen axes: x to the
// participant's right, y up, z toward them. M is the rotation from one to the other (9 numbers, row by row).
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, k) => a.map(x => x * k), add = (a, b) => a.map((x, i) => x + b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = a => Math.hypot(a[0], a[1], a[2]), unit = a => mul(a, 1 / (len(a) || 1)), flat = (a, n) => sub(a, mul(n, dot(a, n)));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), pct = (a, q) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.max(0, Math.round(q * (b.length - 1))))]; };
export const apply = (M, v) => [0, 1, 2].map(i => M[3 * i] * v[0] + M[3 * i + 1] * v[1] + M[3 * i + 2] * v[2]);
export const times = (A, B) => { const C = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C.push(A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]); return C; };
export const turned = A => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
const fromUp = (up, right) => { const u = unit(up), r = unit(flat(right, u)); return [...r, ...u, ...cross(r, u)]; };

// Before anything is measured: a camera on top of a screen, tipped down by 20 degrees, facing the participant
export const FRONT_CAMERA = (() => { const t = 20 * Math.PI / 180; return fromUp([0, -Math.cos(t), -Math.sin(t)], [-1, 0, 0]); })();

// A hand's directions from its 21 joints (camera axes): where the fingers point, and out of the back of the hand
export function handAxes(J, side) { const p = j => [J[3 * j], J[3 * j + 1], J[3 * j + 2]], f = unit(sub(p(9), p(0))), a = unit(flat(sub(p(5), p(17)), f)), b = cross(a, f); return { f, b: side === 'R' ? mul(b, -1) : b }; }

// hover: per hand { A: position, f: fingers, b: back } or null -> { M, c0: the point between the hands }
export function hoverFrame(hands) {
  const [L, R] = hands, H = hands.filter(Boolean); if (!H.length) return null;
  const up = unit(H.reduce((s, h) => add(s, h.b), [0, 0, 0])), f = H.reduce((s, h) => add(s, unit(flat(h.f, up))), [0, 0, 0]), byFingers = unit(cross(flat(f, up), up));      // forward x up = the participant's right
  let right = byFingers; if (L && R) { const line = flat(sub(R.A, L.A), up); if (len(line) > 0.06) { const l = unit(line); right = dot(l, byFingers) > 0.75 ? unit(add(mul(l, 0.65), mul(byFingers, 0.35))) : l; } }      // two witnesses for "sideways"; if they disagree badly, the hands' places win
  return { M: fromUp(up, right), c0: H.length === 2 ? mul(add(L.A, R.A), 0.5) : [...H[0].A], one: H.length === 1 ? (L ? 0 : 1) : null };
}

// wipe: positions per hand while wiping ([[x, y, z], ...] each) and the frame from hovering -> the level surface.
// The surface is the plane the hands kept to; where they never went (only side to side, say) the hover answer stands.
export function wipeFrame(M0, tracks, { sd = 0.012, n = 12, prior = 0.2 } = {}) {
  const up0 = M0.slice(3, 6), C = new Float64Array(9); let N = 0;
  for (const T of tracks) { if (!T || T.length < 8) continue; const m = [0, 1, 2].map(i => T.reduce((s, p) => s + p[i], 0) / T.length); for (const p of T) { const d = sub(p, m); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[3 * i + j] += d[i] * d[j]; N++; } }
  if (N < 16) return { M: M0, turned: 0, ok: false };
  // the direction with the least movement, given that it cannot be far from the backs of the hands
  const B = Array.from(C, (c, k) => c / N * n / (sd * sd) - up0[k / 3 | 0] * up0[k % 3] / (prior * prior)), big = Math.abs(B[0]) + Math.abs(B[4]) + Math.abs(B[8]) + 1; let u = [...up0];
  for (let it = 0; it < 400; it++) { const b = apply(B, u), v = unit(sub(u, mul(b, 1 / big))); if (dot(v, u) > 1 - 1e-12) { u = v; break; } u = v; }
  const off = Math.acos(clamp(dot(u, up0), -1, 1)); if (off > 0.7) return { M: M0, turned: off, ok: false }; return { M: fromUp(u, M0.slice(0, 3)), turned: off, ok: true };
}

// How far the hands went, in kitchen directions from c0: { left, right, near, far } (m, all positive outward)
export function extents(M, c0, tracks) { const X = [], Z = []; for (const T of tracks) for (const p of T || []) { const d = apply(M, sub(p, c0)); X.push(d[0]); Z.push(d[2]); } if (X.length < 8) return null; return { left: Math.max(0, -pct(X, 0.015)), right: Math.max(0, pct(X, 0.985)), near: Math.max(0, pct(Z, 0.985)), far: Math.max(0, -pct(Z, 0.015)) }; }

// Kitchen metres per real metre along x, y, z. The two level directions are kept similar, so that a hand moving
// diagonally moves diagonally on the counter too. halfW, depth: what the participant's own reach has to cover.
export const GAIN = { def: [2.2, 1.6, 1.8], min: 1, max: 2.8, skew: 1.35 };
export function gains(ext, halfW, depth) {
  if (!ext) return [...GAIN.def]; const w = (ext.left + ext.right) / 2, okW = w > 0.1, okF = ext.far > 0.06; let gx = okW ? halfW / (0.97 * w) : NaN, gz = okF ? depth / (0.97 * ext.far) : NaN;
  if (!okW && !okF) return [...GAIN.def]; if (!okW) gx = gz; if (!okF) gz = gx; gx = Math.max(gx, gz / GAIN.skew); gz = Math.max(gz, gx / GAIN.skew); gx = clamp(gx, GAIN.min, GAIN.max); gz = clamp(gz, GAIN.min, GAIN.max); return [gx, clamp(0.8 * (gx + gz) / 2, 1.2, 2.2), gz];
}

// The turn (kitchen axes) that makes a hand hovering at rest appear level: palm flat down, pointing where it points
export function levelling(M, h, most = 0.7) {
  const f = apply(M, h.f), b = unit(flat(apply(M, h.b), f)), f1 = unit([f[0], 0, f[2]]); if (len([f[0], 0, f[2]]) < 0.3) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const A = [f, b, cross(f, b)], B = [f1, [0, 1, 0], cross(f1, [0, 1, 0])], R = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R.push(A.reduce((s, a, k) => s + B[k][i] * a[j], 0));
  const t = Math.acos(clamp((R[0] + R[4] + R[8] - 1) / 2, -1, 1)); if (t <= most) return R;
  const k = most / t, ax = unit([R[7] - R[5], R[2] - R[6], R[3] - R[1]]), c = Math.cos(k * t), s = Math.sin(k * t), q = 1 - c, [x, y, z] = ax; return [c + x * x * q, x * y * q - z * s, x * z * q + y * s, y * x * q + z * s, c + y * y * q, y * z * q - x * s, z * x * q - y * s, z * y * q + x * s, c + z * z * q];
}
