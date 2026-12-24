// A Hand is the common currency of every input device: a 21-landmark skeleton
// (MediaPipe topology) in world space, a grip point, a pinch state, an
// orientation, and an accumulated wrist roll (for unscrewing lids / flipping).
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { SHADOW, MOVES } from '../scene/view.js';
import { dress, surface, texture, getJSON, getBytes, lite } from '../scene/surfaces.js';
import { ArmRig, landmarks } from './rig.js';
import { Grasps } from './grasps.js';

export const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];

// The hand's three shapes as 21 landmarks: LEFT hand, wrist at the origin, +y toward the fingers, +x toward the thumb, +z = back of the
// hand (mirrored in x for the right hand), metres.
export const POSE = { OPEN: landmarks('open').map(p => p.toArray()), PINCH: landmarks('pinch').map(p => p.toArray()), FIST: landmarks('fist').map(p => p.toArray()) };
// How closed the hand is: mean distance of the four fingertips from the palm centre, in palm lengths (3D, so it does
// not depend on the view). About 1.2 open, 0.4 in a fist. pts: 21 points with x, y, z.
export function curlOf(pts) {
  const c = [0, 5, 17].reduce((a, i) => [a[0] + pts[i].x / 3, a[1] + pts[i].y / 3, a[2] + pts[i].z / 3], [0, 0, 0]);
  const size = Math.hypot(pts[9].x - pts[0].x, pts[9].y - pts[0].y, pts[9].z - pts[0].z) || 1;
  return [8, 12, 16, 20].reduce((a, i) => a + Math.hypot(pts[i].x - c[0], pts[i].y - c[1], pts[i].z - c[2]), 0) / 4 / size;
}
export const GRIP_LOCAL = new THREE.Vector3(...POSE.PINCH[4]).add(new THREE.Vector3(...POSE.PINCH[8])).multiplyScalar(0.5);      // between the tips of thumb and index finger when they pinch

const _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _a = new THREE.Vector3(), _b = new THREE.Vector3();

export class Hand {
  constructor(side) {
    this.side = side;                    // 'L' | 'R'
    this.joints = Array.from({ length: 21 }, () => new THREE.Vector3());
    this.grip = new THREE.Vector3();     // pinch point, world
    this.quat = new THREE.Quaternion();  // hand frame, world
    this.closure = 0;                    // 0 open .. 1 pinched (rendering)
    this.pinch = false;                  // logical grasp state
    this.press = false;                  // desktop "apply" (space) — natural contact elsewhere
    this.roll = 0;                       // accumulated wrist roll (rad)
    this.yawOffset = 0;                  // desktop Q/E rotation of held object
    this.flip = false;                   // desktop F toggle
    this.tracked = false;
    this.twistGain = 1;                  // multiplies hand rotation when unscrewing (webcam uses > 1)
    this.holding = null;                 // Entity
    this.hover = null;                   // Entity under/near the hand
    this.pickHint = null;                // desktop: entity under the cursor
    this.path = 0;                       // cumulative grip path length (m)
    this._last = null;
    this.velocity = new THREE.Vector3();
  }
  // Pose the canonical skeleton at a grip point with a frame (desktop / synthetic).
  poseSynthetic(grip, quat, closure) {
    this.closure = closure; this.quat.copy(quat); this.posed = true;      // (not a tracked hand)
    const mirror = this.side === 'R' ? -1 : 1;
    const off = _v.copy(GRIP_LOCAL); off.x *= mirror; off.applyQuaternion(quat);
    const wrist = grip.clone().sub(off);
    landmarks('open', 'pinch', closure, this.joints); for (const j of this.joints) { j.x *= mirror; j.applyQuaternion(quat).add(wrist); }
    this.grip.copy(grip);
  }
  // From world-space landmarks (webcam, XR): derive grip, frame and closure.
  fromJoints(pts) {
    this.posed = false; for (let i = 0; i < 21; i++) this.joints[i].copy(pts[i]);
    const J = this.joints;
    this.grip.copy(J[4]).add(J[8]).multiplyScalar(0.5);
    const fwd = _v.copy(J[9]).sub(J[0]).normalize();
    const across = new THREE.Vector3().subVectors(J[5], J[17]).normalize(); // pinky -> index
    if (this.side === 'R') across.negate();   // so that across × fwd is the back of the hand for both hands
    const back = new THREE.Vector3().crossVectors(across, fwd).normalize();
    across.crossVectors(fwd, back).normalize();
    _m.makeBasis(across, fwd, back); this.quat.setFromRotationMatrix(_m);
    const size = J[0].distanceTo(J[9]) || 0.09;
    const d = J[4].distanceTo(J[8]) / size;
    this.closure = THREE.MathUtils.clamp(1 - (d - 0.15) / 0.55, 0, 1);
    return d;
  }
  // Roll about the forward axis, unwrapped and accumulated.
  updateRoll() {
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.quat);
    const fwd = new THREE.Vector3(0, 1, 0).applyQuaternion(this.quat);
    // reference: world up projected perpendicular to fwd
    const ref = new THREE.Vector3(0, 1, 0).addScaledVector(fwd, -fwd.y);
    if (ref.lengthSq() < 1e-4) return;
    ref.normalize();
    const ang = Math.atan2(new THREE.Vector3().crossVectors(ref, right).dot(fwd), ref.dot(right));
    if (this._rollPrev !== undefined) { let d = ang - this._rollPrev; d = Math.atan2(Math.sin(d), Math.cos(d)); this.roll += d; }
    this._rollPrev = ang;
  }
  track(dt) {
    if (this._last) {
      const d = this.grip.distanceTo(this._last);
      if (d < 0.5) { this.path += d; this.velocity.subVectors(this.grip, this._last).divideScalar(Math.max(dt, 1e-3)); }
      this._last.copy(this.grip);
    } else this._last = this.grip.clone();
  }
}

// ---------------------------------------------------------------------------
// HandRig: the drawn hand, forearm and rolled-up sleeve (assets/hands, made by tools/blender/build_hands.py, build_sleeve.py and
// tools/hands), moved by the 21 landmarks that every input device provides (rig.js).
// ---------------------------------------------------------------------------
export const HAND_TONES = ['tone1', 'tone2', 'tone3', 'tone4', 'tone5'];
let arms = null;
// Fetches the arm once for both sides. tone: 'tone1' (lightest) .. 'tone5', or 'neutral': thin blue-grey gloves
export function loadArms(base, tone) {
  const dir = `${base}${lite ? 'lite/' : ''}hands/`, skin = HAND_TONES.includes(tone) ? tone : null, pic = (n, o) => texture(`${dir}skin_${n}.jpg`, { wrap: false, ...o });
  return (arms = Promise.all([getJSON(`${base}hands/hands.json`), getBytes(`${base}hands/hands.bin`), pic('n'), pic('r'), skin && pic(skin, { srgb: true })]).then(([J, bin, n, r, map]) => ({ J, bin: new Uint8Array(bin), n, r, map })));
}
function shape(d, bin, flip) {
  const n = d.vertices, dec = ([at, len], size, T) => { const o = new Uint8Array(n * size); MeshoptDecoder.decodeVertexBuffer(o, n, size, bin.subarray(at, at + len)); return new T(o.buffer); }, P = dec(d.P, 8, Uint16Array), N = dec(d.N, 8, Int16Array), U = dec(d.U, 4, Uint16Array), S = new THREE.InterleavedBuffer(dec(d.S, 8, Uint8Array), 8), pos = new Float32Array(3 * n), uv = new Float32Array(2 * n), m = flip ? -1 : 1;
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) pos[3 * i + k] = (d.lo[k] + P[4 * i + k] / 65535 * (d.hi[k] - d.lo[k])) * (k ? 1 : m); if (flip) N[4 * i] = -N[4 * i]; for (let k = 0; k < 2; k++) uv[2 * i + k] = d.ul[k] + U[2 * i + k] / 65535 * (d.uh[k] - d.ul[k]); }
  const list = ([at, len], count) => { const I = new Uint8Array(Math.ceil(count * 2 / 4) * 4); MeshoptDecoder.decodeIndexBuffer(I.subarray(0, count * 2), count, 2, bin.subarray(at, at + len)); const x = new Uint16Array(I.buffer, 0, count); if (flip) for (let i = 0; i < count; i += 3) { const t = x[i]; x[i] = x[i + 1]; x[i + 1] = t; } return new THREE.BufferAttribute(x, 1); };
  const make = (F, count) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', make.p ||= new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', make.n ||= new THREE.BufferAttribute(N, 4, true)); g.setAttribute('uv', make.u ||= new THREE.BufferAttribute(uv, 2)); g.setAttribute('skinIndex', make.j ||= new THREE.InterleavedBufferAttribute(S, 4, 0)); g.setAttribute('skinWeight', make.w ||= new THREE.InterleavedBufferAttribute(S, 4, 4, true)); g.setIndex(list(F, count * 3)); return g; };
  return [make(d.F, d.triangles), make(d.C, d.coarse)];
}
export class HandRig {
  constructor(scene, side, { tone, pictures } = {}) { Object.assign(this, { scene, side, ready: false, meshes: [] }); this.fallback = new SkeletonRig(scene, side, new THREE.MeshStandardMaterial({ color: 0xc48d68, roughness: 0.5 })); this.loading = this.make(tone, pictures); }
  async make(tone, pictures) {
    try {
      await Promise.all([MeshoptDecoder.ready, pictures.for(['shirt'])]); const { J, bin, n, r, map } = await arms; this.arm = new ArmRig(this.side, J);
      const skin = arms.skin ||= dress(new THREE.MeshStandardMaterial({ map, normalMap: n, roughnessMap: r, aoMap: r, aoMapIntensity: map ? 0.7 : 0.35, roughness: 1, ...(map ? {} : { color: new THREE.Color(0.33, 0.41, 0.47), normalScale: new THREE.Vector2(0.45, 0.45) }) }), {}, map ? { SKIN: '' } : {}, map ? 'skin' : 'glove');
      const cloth = arms.cloth ||= surface('shirt', pictures); cloth.side = THREE.DoubleSide;
      for (const [part, material] of [['skin', skin], ['sleeve', cloth]]) {
        const [fine, coarse] = shape(J.parts[part], bin, this.side === 'R'), add = (g, layers) => { const m = new THREE.SkinnedMesh(g, material); m.bindMode = THREE.DetachedBindMode; m.bind(this.arm.bones, new THREE.Matrix4()); m.frustumCulled = false; m.visible = false; m.name = `${part}_${this.side}`; m.layers.mask = 0; layers.forEach(l => m.layers.enable(l)); m.raycast = () => {}; Object.assign(m.userData, { noAOI: true, isHand: this.side }); this.scene.add(m); this.meshes.push(m); };
        add(fine, [0, MOVES]); add(coarse, [SHADOW]);
      }
      this.ready = true;
    } catch (e) { console.warn('drawn hands unavailable, using skeleton hands', e); }
  }
  set visible(v) { for (const m of this.meshes) m.visible = v && this.ready; this.fallback.visible = v && !this.ready; }
  // shoulder: where the arm comes from (world), or null; yaw: the way the body faces
  update(hand, shoulder, yaw = 0, dt) {
    this.visible = hand.tracked; if (!hand.tracked) return; if (!this.ready) { this.fallback.update(hand); return; }
    this.arm.pose(hand.posed ? (this.grasps ||= new Grasps(this.side)).update(hand, shoulder, dt) : hand.joints, shoulder, yaw);
  }
}

// Fallback / debug: joints + bones as instanced primitives.
class SkeletonRig {
  constructor(scene, side, mat) {
    this.joints = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), mat, 21);
    this.bones = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 10, 1, true), mat, BONES.length);
    for (const m of [this.joints, this.bones]) { m.castShadow = true; m.frustumCulled = false; m.userData.noAOI = true; m.userData.isHand = side; m.layers.enable(SHADOW); m.visible = false; scene.add(m); }
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._up = new THREE.Vector3(0, 1, 0);
  }
  set visible(v) { this.joints.visible = this.bones.visible = v; }
  update(hand) {
    const J = hand.joints, m = this._m;
    const radius = i => (i === 0 ? 0.013 : [4, 8, 12, 16, 20].includes(i) ? 0.0075 : [1, 5, 9, 13, 17].includes(i) ? 0.0105 : 0.009);
    for (let i = 0; i < 21; i++) { const r = radius(i); m.compose(J[i], this._q.identity(), this._s.set(r, r, r)); this.joints.setMatrixAt(i, m); }
    BONES.forEach(([a, b], k) => {
      const pa = J[a], pb = J[b], len = pa.distanceTo(pb), r = Math.min(radius(a), radius(b)) * 0.92;
      this._q.setFromUnitVectors(this._up, _a.subVectors(pb, pa).normalize());
      m.compose(_b.addVectors(pa, pb).multiplyScalar(0.5), this._q, this._s.set(r, len, r)); this.bones.setMatrixAt(k, m);
    });
    this.joints.instanceMatrix.needsUpdate = this.bones.instanceMatrix.needsUpdate = true;
  }
}
