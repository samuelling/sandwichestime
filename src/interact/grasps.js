// How the drawn hand takes hold of things when no real hand is tracked (mouse, touch, scripted play). The input only says where the
// grip is and whether it is closed; this gives the hand that is seen a shape and a place that fit the thing: a slice is taken by its
// edge with the thumb on top, a lid from above with the fingers round its rim, a jar from the side, a handle between thumb and
// fingers along its length. It begins on the way there and is only a matter of looks: what is held, and the log, do not depend on it.
import * as THREE from 'three';
import { shapeOf, landmarksOf } from './rig.js';

const V = () => new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), PAD = 0.0065;      // PAD: from the middle of a fingertip to its skin
const _n = V(), _e = V(), _c = V(), _a = V(), _b = V(), _d = V(), _g = V(), _s = V(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _box = new THREE.Box3();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// how far apart the tips of thumb and finger f are between two shapes, and the other way round: how far to go for a given width
const table = (a, b, tip) => { const T = []; for (let i = 0; i <= 24; i++) { const L = landmarksOf(shapeOf(a, b, i / 24)); T.push(L[4].distanceTo(L[tip])); } return w => { let i = 0; while (i < 23 && T[i + 1] < w) i++; return Math.min(1, Math.max(0, (i + (w - T[i]) / (T[i + 1] - T[i] || 1)) / 24)); }; };
const pinchFor = table('pinch', 'open', 8), spanFor = table('pinch', 'span', 12);

export class Grasps {
  constructor(side) {
    this.m = side === 'R' ? -1 : 1; this.side = side; this.L = Array.from({ length: 21 }, V); this.own = Array.from({ length: 21 }, V); this.S = shapeOf('open'); this.dp = V(); this.dq = new THREE.Quaternion(); this.sizes = new WeakMap();
    this.to = { S: shapeOf('open'), q: new THREE.Quaternion(), local: V(), at: V() }; this.turn = 0; this.was = null; this.gone = 0;
  }
  // the hand's landmarks to draw. shoulder: where the arm comes from
  update(hand, shoulder, dt = 1 / 60) {
    const ent = hand.holding || hand.hover, base = shapeOf('open', 'pinch', hand.closure, this.base ||= []); let w = 0;
    // the input's own hand: wrist and frame
    const wrist = hand.joints[0];
    if (ent && !ent.constraint && this.fit(ent, hand, shoulder)) w = hand.holding ? 1 : 0.85 * smooth(0.15, 0.05, hand.grip.distanceTo(this.to.at));
    // where the drawn one should be, as a difference from that, so that it never lags behind
    const T = this.to, k = 1 - Math.exp(-dt * (hand.holding ? 16 : 11)); _q.copy(hand.quat).invert();
    if (w > 0) { _d.copy(T.at).sub(_a.copy(T.local).applyQuaternion(T.q)).sub(wrist).applyQuaternion(_q).multiplyScalar(w); if (_d.length() > 0.16) _d.setLength(0.16); _q2.copy(_q).multiply(T.q); if (_q2.w < 0) _q2.set(-_q2.x, -_q2.y, -_q2.z, -_q2.w); _q2.slerp(_q.identity(), 1 - w); } else { _d.set(0, 0, 0); _q2.identity(); }
    this.dp.lerp(_d, k); this.dq.slerp(_q2, k); for (let i = 0; i < 25; i++) this.S[i] += (base[i] + (w > 0 ? w * (T.S[i] - base[i]) : 0) - this.S[i]) * k;
    _q.copy(hand.quat).multiply(this.dq); _c.copy(this.dp).applyQuaternion(hand.quat).add(wrist); landmarksOf(this.S, this.L, this.m); for (const p of this.L) p.applyQuaternion(_q).add(_c); return this.L;
  }
  // The frame that turns the line from finger to thumb into g and the way the hand reaches into a (both world, at right angles)
  align(S, tip, g, a) {
    const L = landmarksOf(S, this.own, this.m), T = this.to; T.S = S; T.local.copy(L[4]).add(L[tip]).multiplyScalar(0.5); _g.copy(L[4]).sub(L[tip]).normalize(); _s.copy(T.local).addScaledVector(_g, -T.local.dot(_g)).normalize();
    _m.makeBasis(_g, _s, _b.crossVectors(_g, _s)); _m2.makeBasis(g, a, _b.crossVectors(g, a)); T.q.setFromRotationMatrix(_m2.multiply(_m.transpose())); return true;
  }
  // from above, palm down, the fingers toward `forward` (horizontal); centre: what thumb and middle finger close around
  above(S, forward, centre) {
    const L = landmarksOf(S, this.own, this.m), T = this.to; T.S = S; T.local.copy(L[4]).add(L[12]).multiplyScalar(0.5); _a.copy(forward).setY(0).normalize(); _m2.makeBasis(_b.crossVectors(_a, UP), _a, UP); T.q.setFromRotationMatrix(_m2); T.at.copy(centre); return true;
  }
  size(ent) {      // of a thing in its own frame (m): [least, greatest corner], as it stands
    let b = this.sizes.get(ent); if (!b) { ent.root.updateWorldMatrix(true, true); b = new THREE.Box3(); _m.copy(ent.root.matrixWorld).invert(); ent.root.traverse(o => { if (!o.isMesh || !o.geometry || o.userData.noAOI) return; if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); b.union(_box.copy(o.geometry.boundingBox).applyMatrix4(_m2.multiplyMatrices(_m, o.matrixWorld))); }); this.sizes.set(ent, b); } return b;
  }
  // A hold that suits the thing -> this.to (shape, frame, the point in the hand and the point in the world that meet). False: just the plain pinch.
  fit(ent, hand, shoulder) {
    const T = this.to, M = ent.root.matrixWorld, kind = ent.kind, H = hand.hold, forward = _d.set(0, 1, 0).applyQuaternion(hand.quat).setY(0).normalize().clone(); _c.setFromMatrixPosition(M);
    if (kind === 'slice' || kind === 'plate') {      // flat: by the edge that is nearest to the arm, or by the top one if it stands
      const flat = kind === 'slice' ? [0.0595, 0.057, 0.0135] : [0.13, 0.13, 0.012]; _n.setFromMatrixColumn(M, 1).normalize(); if (_n.y < 0) _n.negate(); const stands = _n.y < 0.6; if (stands) { if (_n.x * this.m > 0) _n.negate(); _e.copy(UP); } else _e.copy(shoulder || hand.joints[0]).sub(_c).addScaledVector(_a.set(-this.m, 0, 0), 0.25).normalize();
      _e.addScaledVector(_n, -_e.dot(_n)).normalize(); const x = _e.dot(_a.setFromMatrixColumn(M, 0).normalize()), z = _e.dot(_a.setFromMatrixColumn(M, 2).normalize()), r = kind === 'plate' ? flat[0] : (Math.abs(x / flat[0]) ** 5 + Math.abs(z / flat[1]) ** 5) ** -0.2;
      T.at.copy(_c).addScaledVector(_e, r - 0.016).addScaledVector(_n, kind === 'plate' ? 0.014 : 0); return this.align(shapeOf('pinch', 'open', pinchFor(flat[2] + 2 * PAD)), 8, _n.clone(), _e.clone().negate());
    }
    if (kind.endsWith('_lid')) {
      const r = kind === 'pb_lid' ? 0.047 : 0.0425; _c.y += (ent.geom?.h ?? 0.015) * 0.45; let yaw = 0;
      if (hand.holding && H?.mode === 'twist') { const a = ent.root.rotation.y; if (this.was !== H) { this.was = H; this.turn = a; } yaw = a - this.turn; const reach = 0.7; yaw = ((yaw + reach) % (2 * reach) + 2 * reach) % (2 * reach) - reach; }      // turns as far as a wrist does, slips back, turns again
      return this.above(shapeOf('pinch', 'span', spanFor(2 * r + 2 * PAD)), forward.applyAxisAngle(UP, yaw), _c);
    }
    if (kind.endsWith('_jar')) {      // from the side: thumb and fingers round the glass, below the shoulder of the jar
      const S = shapeOf('wrap'), G = ent.geom; _n.setFromMatrixColumn(M, 1).normalize(); T.S = S; T.local.set(0, 0.070, -(0.019 + (G?.R ?? 0.045))); T.at.copy(_c).addScaledVector(_n, (G?.H ?? 0.11) * 0.52); _a.copy(forward).addScaledVector(_n, -forward.dot(_n)).normalize();
      _s.copy(_n).multiplyScalar(this.m); _m2.makeBasis(_s, _a, _b.crossVectors(_s, _a)); T.q.setFromRotationMatrix(_m2); T.local.x *= this.m; return true;
    }
    if (kind === 'bread_clip' || kind === 'bell') return false;
    const b = this.size(ent), d = _s.copy(b.max).sub(b.min), axes = [d.x, d.y, d.z], long = axes.indexOf(Math.max(...axes)), rest = axes.filter((_, i) => i !== long), wide = Math.max(...rest);
    if (kind === 'knife' || (axes[long] > 0.11 && wide < 0.05 && axes[long] > 3 * wide)) {      // a bar: between thumb and fingers, the hand along it as far as the arm allows
      const at = kind === 'knife' ? _e.copy(ent.geom.grip) : _e.copy(b.min).add(b.max).multiplyScalar(0.5), u = _a.setFromMatrixColumn(M, long).normalize().clone(); at.applyMatrix4(M); if (kind !== 'knife') at.addScaledVector(u, THREE.MathUtils.clamp(_g.copy(hand.grip).sub(at).dot(u), -axes[long] * 0.4, axes[long] * 0.4)); if (Math.abs(u.y) > 0.8) return false;
      const across = _n.crossVectors(u, UP).normalize().clone(), S = shapeOf('pinch', 'open', pinchFor((kind === 'knife' ? 0.016 : Math.min(...rest)) + 2 * PAD)); let best = null;
      for (const s of [1, -1]) { const g = across.clone().multiplyScalar(s), a = u.clone().multiplyScalar(THREE.MathUtils.clamp(forward.dot(u), -0.75, 0.75)); a.y = -Math.sqrt(1 - Math.min(0.6, a.lengthSq())); a.normalize(); this.align(S, 8, g, a); const off = T.q.angleTo(hand.quat); if (!best || off < best.off) best = { off, q: T.q.clone() }; }
      T.q.copy(best.q); T.at.copy(at); return true;
    }
    const w = Math.min(d.x, d.z), top = Math.max(b.max.y, 0); if (kind === 'towel' || w > 0.118 || w < 0.02 || Math.abs(_a.setFromMatrixColumn(M, 1).normalize().y) < 0.7) return false;
    // anything else that fits a hand: from above, thumb and fingers across its narrower side
    _e.copy(b.min).add(b.max).multiplyScalar(0.5); _e.y = Math.max(top - Math.min(0.04, 0.55 * d.y), b.min.y + 0.012); _e.applyMatrix4(M); const S = shapeOf('pinch', 'span', spanFor(w + 2 * PAD));
    if (Math.max(d.x, d.z) > 1.25 * w) {      // turn the hand so that it spans the narrow side
      const L = landmarksOf(S, this.own, this.m), g = Math.atan2(L[4].x - L[12].x, L[4].y - L[12].y), n = _a.setFromMatrixColumn(M, d.x < d.z ? 0 : 2).setY(0).normalize(), want = Math.atan2(-n.x, -n.z), have = Math.atan2(-forward.x, -forward.z) - g; let t = (want - have) % Math.PI; if (t > Math.PI / 2) t -= Math.PI; if (t < -Math.PI / 2) t += Math.PI; forward.applyAxisAngle(UP, t);
    }
    return this.above(S, forward, _e.clone());
  }
}
