// The skeleton inside the drawn hand: 21 landmarks (what every input device gives) -> 25 joints with orientations, and the arm behind them.
//
// Landmarks carry positions only, so each bone's orientation is built from their geometry (bone direction + a reference axis of the palm).
// The construction is calibrated once against the mesh's own pose: C = F_bind^-1 * Q_bind, so at run time Q = F * C. That makes it
// independent of the rig's axis conventions.
import * as THREE from 'three';

const FINGER_NAMES = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
// 25 joints: [name, landmark or -1 (finger metacarpals are not landmarks), kind, finger]
export const RIG = [['wrist', 0, 'wrist', -1], ['thumb-metacarpal', 1, 'thumb', 0], ['thumb-phalanx-proximal', 2, 'thumb', 0], ['thumb-phalanx-distal', 3, 'thumb', 0], ['thumb-tip', 4, 'thumbtip', 0]];
FINGER_NAMES.forEach((f, k) => {
  const b = 5 + 4 * k;
  RIG.push([`${f}-metacarpal`, -1, 'meta', k], [`${f}-phalanx-proximal`, b, 'seg', k], [`${f}-phalanx-intermediate`, b + 1, 'seg', k], [`${f}-phalanx-distal`, b + 2, 'seg', k], [`${f}-tip`, b + 3, 'tip', k]);
});

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3(), _m = new THREE.Matrix4(), Y = new THREE.Vector3(0, 1, 0);
export function frameFrom(dir, ref, alt, out) {       // y = dir, x ≈ ref (perpendicular to dir), z = x × y
  _a.copy(ref).addScaledVector(dir, -ref.dot(dir));
  if (_a.lengthSq() < 0.03) _a.copy(alt).addScaledVector(dir, -alt.dot(dir));
  _a.normalize(); _b.crossVectors(_a, dir);
  return out.setFromRotationMatrix(_m.makeBasis(_a, dir, _b));
}
// landmarks (21 Vector3) -> 25 joint positions + constructed frames; returns the palm's frame
export function solve(L, metaLocal, sizeRef, P, F) {
  const fwd = _c.subVectors(L[9], L[0]); const size = fwd.length() || 0.09; fwd.divideScalar(size);
  const across = new THREE.Vector3().subVectors(L[5], L[17]).normalize();
  const normal = new THREE.Vector3().crossVectors(across, fwd).normalize();
  across.crossVectors(fwd, normal).normalize();
  const fwd0 = fwd.clone();
  const palmQ = new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(across, fwd0, normal));
  const s = sizeRef ? size / sizeRef : 1;
  RIG.forEach(([, li, kind, k], j) => {
    if (kind === 'wrist') { P[j].copy(L[0]); F[j].copy(palmQ); return; }
    if (kind === 'meta') {
      if (metaLocal) P[j].copy(metaLocal[k]).multiplyScalar(s).applyQuaternion(palmQ).add(L[0]); // else P[j] preset (bind)
      frameFrom(_d.subVectors(L[5 + 4 * k], P[j]).normalize(), across, normal, F[j]); return;
    }
    P[j].copy(L[li]);
    const tip = kind === 'tip' || kind === 'thumbtip';
    _d.subVectors(tip ? L[li] : L[li + 1], tip ? L[li - 1] : L[li]).normalize();
    frameFrom(_d, kind.startsWith('thumb') ? normal : across, kind.startsWith('thumb') ? across : normal, F[j]);
  });
  return palmQ;
}

// ---- the hand's own proportions and poses (left hand; frame: wrist at the origin, +y to the fingers, +x to the thumb, +z the back) ----
// Knuckles and bone lengths (m) of the drawn hand (tools/blender/build_hands.py).
const KNUCKLES = [[0.0223, 0.0823, -0.0043], [0, 0.0885, 0], [-0.0194, 0.0804, -0.001], [-0.0352, 0.0712, -0.0043]], SEGMENTS = [[0.0437, 0.024, 0.0179], [0.0485, 0.0259, 0.0184], [0.0462, 0.027, 0.0188], [0.0392, 0.0209, 0.0169]];
const THUMB = [0.0167, 0.0179, -0.0116], THUMB_SEGMENTS = [0.045, 0.0312, 0.0194];
// flex: degrees at the knuckle and the two finger joints; fan: degrees toward the thumb; thumb: the way its three bones point
export const SHAPES = {
  open: { flex: [[14, 20, 10], [16, 22, 12], [20, 24, 12], [24, 26, 12]], fan: [5, 0, -6, -14], thumb: [[0.60, 0.62, -0.50], [0.45, 0.82, -0.36], [0.36, 0.88, -0.32]] },
  pinch: { flex: [[52, 48, 24], [58, 50, 26], [60, 52, 28], [58, 50, 28]], fan: [2, 0, -3, -8], thumb: [[0.40, 0.62, -0.67], [0.02, 0.78, -0.63], [-0.10, 0.80, -0.60]] },
  fist: { flex: [[74, 98, 62], [80, 100, 64], [82, 100, 64], [82, 96, 62]], fan: [0, 0, -2, -4], thumb: [[0.46, 0.66, -0.59], [-0.25, 0.74, -0.62], [-0.80, 0.45, -0.40]] },
  span: { flex: [[26, 34, 18], [24, 36, 20], [26, 36, 20], [30, 34, 18]], fan: [13, 3, -9, -22], thumb: [[0.66, 0.36, -0.66], [0.62, 0.40, -0.68], [0.36, 0.46, -0.81]] },      // from above round something wide
  wrap: { flex: [[48, 36, 16], [50, 37, 16], [51, 38, 17], [50, 36, 18]], fan: [2, 0, -2, -6], thumb: [[0.55, 0.05, -0.83], [0.20, 0.10, -0.97], [0.00, 0.45, -0.89]] },      // from the side round a jar
};
const RAD = Math.PI / 180, mix = (a, b, t) => a + (b - a) * t;
// a shape as 25 numbers, which can be blended; joints turn on the way, so fingers keep their length
const VEC = Object.fromEntries(Object.entries(SHAPES).map(([k, s]) => [k, [...s.flex.flat(), ...s.fan, ...s.thumb.flatMap(v => { const l = Math.hypot(...v); return v.map(x => x / l); })]]));
export const shapeOf = (a, b = a, t = 0, out = new Array(25)) => { const A = VEC[a] || a, B = VEC[b] || b; for (let i = 0; i < 25; i++) out[i] = mix(A[i], B[i], t); return out; };
// 21 landmarks of the hand in a shape; m = -1 for the right hand
export function landmarksOf(V, out = Array.from({ length: 21 }, () => new THREE.Vector3()), m = 1) {
  out[0].set(0, 0, 0); out[1].fromArray(THUMB); for (let k = 0; k < 3; k++) out[2 + k].copy(out[1 + k]).addScaledVector(_a.set(V[16 + 3 * k], V[17 + 3 * k], V[18 + 3 * k]).normalize(), THUMB_SEGMENTS[k]);
  for (let f = 0; f < 4; f++) {
    const fan = V[12 + f] * RAD; let bend = 0; out[5 + 4 * f].fromArray(KNUCKLES[f]);
    for (let k = 0; k < 3; k++) { bend += V[3 * f + k] * RAD; _a.set(Math.sin(fan) * Math.cos(bend), Math.cos(fan) * Math.cos(bend), -Math.sin(bend)); out[6 + 4 * f + k].copy(out[5 + 4 * f + k]).addScaledVector(_a, SEGMENTS[f][k]); }
  }
  if (m < 0) for (const p of out) p.x = -p.x; return out;
}
export const landmarks = (a, b = a, t = 0, out) => landmarksOf(shapeOf(a, b, t), out);

// ---- moving the drawn mesh ----
// A skeleton whose bones are plain matrices. Besides moving and turning, every bone is stretched along itself so that it ends exactly
// where the next one begins, whatever the proportions of the tracked hand, and made thicker or thinner with the hand's size.
export class HandBones extends THREE.Skeleton {
  constructor(n) { super(Array.from({ length: n }, () => new THREE.Bone()), Array.from({ length: n }, () => new THREE.Matrix4())); this.now = this.bones.map(() => new THREE.Matrix4()); }
  update() { this.now.forEach((m, j) => m.toArray(this.boneMatrices, 16 * j)); if (this.boneTexture) this.boneTexture.needsUpdate = true; }
}
const _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _x = new THREE.Matrix4(), _z = new THREE.Matrix4(), ONE = new THREE.Vector3(1, 1, 1), _u = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const FORE = 25, UPPER = 29, LEAD = { L: 1, R: -1 };      // bones 25..28 along the forearm, 29 the upper arm (sleeve)
export class ArmRig {
  // bind: positions of the 25 joints and the 4 forearm bones, the elbow and the shoulder, all in the mesh's own coordinates
  constructor(side, { J, elbow, shoulder }) {
    const flip = side === 'R' ? -1 : 1, V = p => new THREE.Vector3(p[0] * flip, p[1], p[2]); this.side = side; this.B = J.map(V); this.elbow = V(elbow); this.shoulder = V(shoulder); this.bones = new HandBones(30);
    const L = Array.from({ length: 21 }, () => new THREE.Vector3()); RIG.forEach(([, li], j) => { if (li >= 0) L[li].copy(this.B[j]); });
    this.P = this.B.slice(0, 25).map(p => p.clone()); this.F = this.P.map(() => new THREE.Quaternion()); const palm = solve(L, null, 0, this.P, this.F), inv = palm.clone().invert();
    this.size = L[9].distanceTo(L[0]); this.meta = [0, 1, 2, 3].map(k => this.B[5 + 5 * k].clone().sub(this.B[0]).applyQuaternion(inv)); this.F0 = this.F.map(f => f.clone());
    this.next = RIG.map(([, , kind], j) => (kind === 'wrist' || kind === 'tip' || kind === 'thumbtip' ? -1 : j + 1)); this.len = this.next.map((n, j) => (n < 0 ? 1 : this.B[j].distanceTo(this.B[n])));
    // the forearm at rest: along elbow -> wrist, turned like the palm
    this.foreLen = this.elbow.distanceTo(this.B[0]); this.upperLen = this.shoulder.distanceTo(this.elbow); const across = _u.set(LEAD[side], 0, 0).applyQuaternion(_q.identity()), hand = this.across(palm, _w).clone();
    this.fore0 = frameFrom(_v.subVectors(this.B[0], this.elbow).normalize(), hand, across, new THREE.Quaternion()); this.upper0 = frameFrom(_v.subVectors(this.elbow, this.shoulder).normalize(), hand, across, new THREE.Quaternion());
    this.at = { elbow: new THREE.Vector3(), shoulder: new THREE.Vector3() };
  }
  across(q, out) { return out.set(1, 0, 0).applyQuaternion(q); }
  set(j, from, frame0, to, frame, thick, along) {      // the place `from` with its frame goes to `to` with frame `frame`; thickness and length change
    _z.makeRotationFromQuaternion(_q.copy(frame0).invert()).multiply(_x.makeTranslation(-from.x, -from.y, -from.z)); this.bones.now[j].compose(to, frame, _s.set(thick, along, thick)).multiply(_z);
  }
  // L: 21 landmarks (world); shoulder: where the arm comes from (world) or null; yaw: the way the body faces
  pose(L, shoulder, yaw = 0) {
    const palm = solve(L, this.meta, this.size, this.P, this.F), k = L[9].distanceTo(L[0]) / this.size, thick = THREE.MathUtils.clamp(k, 0.7, 1.35);
    for (let j = 0; j < 25; j++) { const n = this.next[j]; this.set(j, this.B[j], this.F0[j], this.P[j], this.F[j], thick, n < 0 ? thick : this.P[j].distanceTo(this.P[n]) / this.len[j]); }
    this.arm(L, palm, shoulder, yaw, thick);
  }
  arm(L, palm, shoulder, yaw, thick) {
    const W = L[0], back = _u.subVectors(L[0], L[9]).normalize(), E = this.at.elbow, S = this.at.shoulder, f = this.foreLen * thick; E.copy(W).addScaledVector(back, f);
    if (shoulder) {      // the elbow hangs below the shoulder, a little outward; the wrist bends toward it
      S.copy(shoulder); _v.set(LEAD[this.side] * -0.07, -0.30, -0.06).applyAxisAngle(Y, yaw).add(S).sub(W).normalize(); back.multiplyScalar(0.3).addScaledVector(_v, 0.7); if (back.lengthSq() < 0.02) back.copy(_v); back.normalize(); E.copy(W).addScaledVector(back, f);
    } else S.copy(E).addScaledVector(back, this.upperLen);
    if (E.z < 0.05 && E.y < 0.965 && W.y > 0.9) { E.y = 0.965; back.subVectors(E, W).normalize(); E.copy(W).addScaledVector(back, f); }      // not through the counter
    // turned like the palm at the wrist, only half as far at the elbow
    const dir = _v.subVectors(W, E).normalize(), across = this.across(palm, _w), F = frameFrom(dir, across, _p.set(0, 0, 1).applyQuaternion(palm), new THREE.Quaternion()), side = _p.set(LEAD[this.side], 0, 0).applyAxisAngle(Y, yaw);
    const x = _a.set(1, 0, 0).applyQuaternion(F), rest = side.addScaledVector(dir, -side.dot(dir)).normalize(), roll = Math.atan2(_b.crossVectors(rest, x).dot(dir), rest.dot(x)), along = W.distanceTo(E) / this.foreLen;
    for (let n = 0; n < 4; n++) { const t = n / 3, q = new THREE.Quaternion().setFromAxisAngle(dir, -(1 - t) * 0.5 * roll).multiply(F); this.set(FORE + n, this.elbow, this.fore0, E, q, thick, along); if (n === 0) this.foreQ = q; }
    const up = _e.subVectors(E, S), u = up.length(); this.set(UPPER, this.elbow, this.upper0, E, frameFrom(up.divideScalar(u || 1), _a.set(1, 0, 0).applyQuaternion(this.foreQ), side, new THREE.Quaternion()), thick, u / this.upperLen);
  }
}
