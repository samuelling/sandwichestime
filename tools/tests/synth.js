// Generated hands for the control tests: a jointed hand at a real place in front of a pinhole camera, projected into
// what MediaPipe would report (image landmarks, its 3D hand, and the true left/right label, which is what this build
// gives for an unmirrored picture). The camera's lens differs from the one the tracker assumes, as real ones do.
// How well tracking works on pixels is measured elsewhere (tools/virtual); this checks everything after that.
import { HandFit, rayRotation } from '/src/interact/handfit.js';
import { apply, turned, times } from '/src/interact/counterframe.js';

export const LENS = 1.2, ASPECT = 1280 / 720;      // focal length in image heights (73 degrees across)
const unit = a => { const n = Math.hypot(...a); return a.map(x => x / n); }, mix = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k), H = new HandFit();
const OPEN = { q: [0.05, 0.2, 0.35, 0.2, 0, 0.22, 0.38, 0.2, -0.03, 0.26, 0.4, 0.2, -0.08, 0.3, 0.4, 0.2], t: [[0.31, 0.82, -0.46], [0.02, 0.88, -0.46], [-0.05, 0.8, -0.58]] };
const PINCH = { q: [-0.03, 0.77, 0.92, 0.49, 0, 0.65, 0.75, 0.4, 0, 0.62, 0.75, 0.4, 0, 0.6, 0.7, 0.35], t: [[0.09, 0.87, -0.49], [-0.11, 0.84, -0.52], [-0.17, 0.81, -0.56]] };
const FIST = { q: [0, 1.15, 1.5, 0.8, 0, 1.25, 1.55, 0.8, 0, 1.3, 1.5, 0.8, 0, 1.25, 1.4, 0.8], t: [[0.05, 0.75, -0.65], [-0.62, 0.5, -0.6], [-0.85, 0.3, -0.42]] };
// 21 joints in the palm frame of a left hand (thumb side, fingers, back), from the middle of the palm
export function joints(pinch = 0, fist = 0) { const q = mix(mix(OPEN.q, PINCH.q, pinch), FIST.q, fist), t = [0, 1, 2].map(k => unit(mix(mix(OPEN.t[k], PINCH.t[k], pinch), FIST.t[k], fist))); H.q.set(q); H.t = t; H.shape(false); return H.p.map(p => [...p]); }

let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; export const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(6.2832 * rnd());
export const rot = (k, a) => { const [x, y, z] = unit(k), c = Math.cos(a), s = Math.sin(a), q = 1 - c; return [c + x * x * q, x * y * q - z * s, x * z * q + y * s, y * x * q + z * s, c + y * y * q, y * z * q - x * s, z * x * q - y * s, z * y * q + x * s, c + z * z * q]; };

// One hand. at: palm centre in camera axes (x right in the unmirrored picture, y down, z away; m). axes: the camera's view
// of the hand's own directions, 9 numbers by row (columns: thumb side, fingers, out of the back). size: against an average hand.
export function hand(side, { at, axes, pinch = 0, fist = 0, size = 1.05, noise = 0.0008 }) {
  const P = joints(pinch, fist), pc = [0, 5, 17].reduce((s, j) => s.map((x, i) => x + P[j][i] / 3), [0, 0, 0]);
  const X = P.map(p => { const d = apply(axes, p.map((x, i) => (x - pc[i]) * size)); return at.map((x, i) => x + d[i]); }), nx = noise * gauss(), ny = noise * gauss();
  const Rt = turned(rayRotation(at[0] / at[2], at[1] / at[2])), wl = X.map(p => { const [x, y, z] = apply(Rt, p.map((v, i) => v - at[i])); return { x, y, z }; });
  return { lm: X.map(p => ({ x: 0.5 + LENS * p[0] / p[2] / ASPECT + nx + 0.4 * noise * gauss(), y: 0.5 + LENS * p[1] / p[2] + ny + 0.4 * noise * gauss(), z: 0 })), wl, label: side === 'R' ? 'Right' : 'Left' };
}
export const result = hs => ({ landmarks: hs.map(h => h.lm), worldLandmarks: hs.map(h => h.wl), handednesses: hs.map(h => [{ categoryName: h.label, score: 0.97 }]) });

// ---- a participant working over a counter (palms down). Places in metres: right, up, forward of a point `c0` in front of
// the camera. M: camera axes -> the participant's right / up / toward them (counterframe.js), i.e. where the camera stands.
export function overCounter(side, st, M, c0) {
  const m = side === 'R' ? -1 : 1, inv = turned(M), B = [m, 0, 0, 0, 0, 1, 0, -1, 0];      // thumb inward, fingers forward, back of the hand up
  const turn = times(rot([0, 1, 0], st.yaw || 0), times(rot([1, 0, 0], st.pitch || 0), rot([0, 0, 1], st.roll || 0))), d = apply(inv, [st.X, st.Y, -st.Z]);
  return hand(side, { at: c0.map((x, i) => x + d[i]), axes: times(inv, times(turn, B)), pinch: st.pinch, fist: st.fist });
}
// ---- a participant with palms to the screen, given in the mirrored picture: (u, v) of the palm, k: image heights per metre
// there; phi: turned in the picture's plane; roll: turned over about the fingers
export function toScreen(side, { u, v, k, pinch = 0, fist = 0, phi = 0, roll = 0, noise = 0.0008 }) {
  const z = LENS / k, at = [(0.5 - u) * ASPECT / k, (v - 0.5) / k, z], m = side === 'R' ? 1 : -1;      // mirrored picture: the right hand is on the right, its thumb points left, which is right in the camera's own picture
  const B = [m, 0, 0, 0, -1, 0, 0, 0, 1], S = side === 'R' ? 1 : -1; return hand(side, { at, axes: times(rot([0, 0, 1], phi), times(B, rot([0, 1, 0], S * roll))), pinch, fist, noise });
}
