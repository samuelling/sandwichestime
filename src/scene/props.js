// The things a sandwich is made with, put together from modelled parts (things.js) so that each part can be used: lids that unscrew, slices
// with faces that can be painted, a knife that carries a measurable load of peanut butter or jelly.
import * as THREE from 'three';
import { Entity } from '../core/world.js';

// ---------------- bread ----------------
export const SLICE = { w: 0.112, h: 0.118, t: 0.013 };

function sliceShape(scale = 1) {
  // sandwich-loaf profile in XY, centred; crown at +y. Later rotated so +y -> -z. (tools/blender/slice_shape.py has the same curve)
  const w = SLICE.w / 2, h = SLICE.h / 2, s = new THREE.Shape();
  const P = (x, y) => [x * scale, y * scale];
  s.moveTo(...P(-w + 0.01, -h));
  s.lineTo(...P(w - 0.01, -h));
  s.quadraticCurveTo(...P(w, -h), ...P(w, -h + 0.01));
  s.lineTo(...P(w + 0.002, h - 0.045));
  s.bezierCurveTo(...P(w + 0.012, h - 0.02), ...P(w * 0.55, h + 0.004), ...P(0.012, h - 0.008));
  s.quadraticCurveTo(...P(0, h - 0.013), ...P(-0.012, h - 0.008));
  s.bezierCurveTo(...P(-w * 0.55, h + 0.004), ...P(-w - 0.012, h - 0.02), ...P(-w - 0.002, h - 0.045));
  s.lineTo(...P(-w, -h + 0.01));
  s.quadraticCurveTo(...P(-w, -h), ...P(-w + 0.01, -h));
  return s;
}
// XY shape -> XZ plane (crown toward -z), helper for flat geometries
const toXZ = g => { g.rotateX(-Math.PI / 2); return g; };

function planarUV(g) {
  g.computeBoundingBox(); const b = g.boundingBox, p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - b.min.x) / (b.max.x - b.min.x), (p.getZ(i) - b.min.z) / (b.max.z - b.min.z));
  uv.needsUpdate = true; return g;
}

let _spread = null;
const spreadGeometry = () => (_spread ||= planarUV(toXZ(new THREE.ShapeGeometry(sliceShape(0.945), 18))));
export function spreadBox() { const g = spreadGeometry(); g.computeBoundingBox(); const b = g.boundingBox; return { x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z }; }

// Paint layer for one face + one substance. Coverage is measured on the
// slice's own mask, so "how well did they spread" is a number, not a guess.
export class SpreadLayer {
  constructor(things, faceSign, substance) {
    this.size = 128; this.substance = substance; this.faceSign = faceSign;
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = this.size;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.tex = new THREE.CanvasTexture(this.canvas);
    const m = things.spread(substance, this.tex); m.polygonOffset = true; m.polygonOffsetFactor = -2 - (substance === 'jelly' ? 1 : 0);
    this.mesh = new THREE.Mesh(spreadGeometry(), m); this.mesh.renderOrder = substance === 'jelly' ? 1 : 0;
    if (faceSign < 0) { this.mesh.rotation.x = Math.PI; this.mesh.scale.z = -1; }
    this.mesh.position.y = faceSign * (SLICE.t / 2 + 0.0003 + (substance === 'jelly' ? 0.0004 : 0));
    this.mesh.visible = false; this.mesh.castShadow = false; this.mesh.userData.noAOI = this.mesh.userData.noShadow = true;
    this.amount = 0; this.coverage = 0;
    if (!SpreadLayer.mask) SpreadLayer.buildMask(this.size);
  }
  static buildMask(n) {
    const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d');
    const pts = sliceShape(0.92).getPoints(48), xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    g.beginPath(); pts.forEach((p, i) => { const X = (p.x - x0) / (x1 - x0) * n, Y = (p.y - y0) / (y1 - y0) * n; i ? g.lineTo(X, Y) : g.moveTo(X, Y); });
    g.fill(); const d = g.getImageData(0, 0, n, n).data; const m = new Uint8Array(n * n); let cnt = 0;
    for (let i = 0; i < n * n; i++) { m[i] = d[i * 4 + 3] > 128 ? 1 : 0; cnt += m[i]; }
    SpreadLayer.mask = m; SpreadLayer.maskCount = cnt;
  }
  // u,v in [0,1] over the spread bbox; r in uv units; a = alpha (0..1)
  dab(u, v, r, a) {
    const n = this.size, g = this.ctx;
    const x = u * n, y = (1 - v) * n, R = r * n;
    const grad = g.createRadialGradient(x, y, 0, x, y, R);
    grad.addColorStop(0, `rgba(255,255,255,${a})`); grad.addColorStop(0.7, `rgba(255,255,255,${a * 0.8})`); grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.fill();
    this.tex.needsUpdate = true; this.mesh.visible = true; this.amount += a * r * r; this._dirty = true;
  }
  measure() {
    if (!this._dirty) return this.coverage;
    const d = this.ctx.getImageData(0, 0, this.size, this.size).data, m = SpreadLayer.mask; let c = 0;
    for (let i = 0; i < m.length; i++) if (m[i] && d[i * 4 + 3] > 90) c++;
    this._dirty = false; return (this.coverage = c / SpreadLayer.maskCount);
  }
}

export function makeSlice(T, id, index, isHeel) {
  const root = new THREE.Group(); root.name = id; const body = T.part(isHeel ? 'slice:heel' : `slice:${(index * 3 + 1) % 4}`); root.add(body); if (isHeel) body.rotation.z = Math.PI;      // (the heel is modelled with its crust below)
  const ent = new Entity(id, root, { kind: 'slice', role: 'task', aoi: id, settle: 'flat2', restOffset: SLICE.t / 2, footprint: [[0, 0, 0.06]] });
  ent.state = { index, heel: isHeel, inBag: true }; ent.supportMesh = body;
  ent.layers = {};
  for (const face of [1, -1]) for (const sub of ['pb', 'jelly']) {
    const L = new SpreadLayer(T, face, sub);
    root.add(L.mesh); ent.layers[`${sub}${face > 0 ? 'A' : 'B'}`] = L;
  }
  return ent;
}

const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion();
export function makeBreadBag(T, world, nSlices = 12) {
  const L = nSlices * SLICE.t + 0.004, H = SLICE.h + 0.008, neck = L / 2 + 0.052;      // neck: where the clip holds the film together
  const root = new THREE.Group(); root.name = 'bread_bag';
  const closed = T.part('bread_bag:closed', { shadow: false }), open = T.part('bread_bag:open', { shadow: false }); open.visible = false; root.add(closed, open); for (const m of [closed, open]) m.renderOrder = 2;
  const bag = new Entity('bread_bag', root, { kind: 'bread_bag', role: 'task', aoi: 'bread_bag', footprint: [[-0.06, 0, 0.08], [0.06, 0, 0.08]] });
  bag.state = { open: false, slices: [] };
  bag.parts = { closed, open, L, H };
  // standing-slice basis: local y -> +x, local -z -> +y
  const basis = _m4.makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0));
  _q.setFromRotationMatrix(basis);
  for (let i = 0; i < nSlices; i++) {
    const heel = i === 0 || i === nSlices - 1;
    const s = makeSlice(T, `slice_${String(i + 1).padStart(2, '0')}`, i, heel);
    s.root.quaternion.copy(_q);
    // heel: crust side faces outward
    if (i === 0) s.root.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI));
    s.root.position.set(-L / 2 + SLICE.t * (i + 0.5) + 0.002, SLICE.h / 2 + 0.004, 0);
    root.add(s.root); world.entities.set(s.id, s);
    s.state.bag = bag;
    bag.state.slices.push(s);
  }
  // clip (the closure)
  const clipRoot = new THREE.Group(); clipRoot.add(T.part('bread_clip:clip'));
  const clip = new Entity('bread_clip', clipRoot, { kind: 'bread_clip', role: 'task', aoi: 'bread_clip', footprint: [[0, 0, 0.02]] });
  clip.state = { onBag: bag };
  clip.attachPose = { pos: new THREE.Vector3(neck, H * 0.5 - 0.0095, 0), quat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2) };
  clipRoot.position.copy(clip.attachPose.pos); clipRoot.quaternion.copy(clip.attachPose.quat);
  root.add(clipRoot); world.entities.set(clip.id, clip);
  bag.clip = clip;
  bag.setOpen = (o) => { bag.state.open = o; closed.visible = !o; open.visible = o; };
  return bag;
}

// ---------------- jars ----------------
let _blob = null;      // a dab of the other substance in a jar
function blob() { if (_blob) return _blob; const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); for (const [x, y, r] of [[30, 32, 17], [42, 26, 9], [22, 42, 8]]) { const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(0.6, 'rgba(255,255,255,.8)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); } return (_blob = new THREE.CanvasTexture(c)); }

export function makeJar(T, world, kind) {
  const pb = kind === 'pb';
  const R = pb ? 0.046 : 0.041, H = pb ? 0.112 : 0.118, wall = 0.0025;
  const root = new THREE.Group(); root.name = `${kind}_jar`;
  const shell = T.part(`${kind}_jar:glass`), label = T.part(`${kind}_jar:label`); label.rotation.y = Math.PI / 2; root.add(shell, label);
  // what is in it: the side reaches as high as it is full, the stirred top lies on it
  const fill = pb ? 0.088 : 0.092, side = T.part(`${kind}_jar:side`), top = T.part(`${kind}_jar:top`); side.position.y = wall + 0.0008; root.add(side, top);
  const jar = new Entity(`${kind}_jar`, root, { kind: `${kind}_jar`, role: 'task', aoi: `${kind}_jar`, footprint: [[0, 0, R + 0.005]] });
  jar.state = { open: false, amount: 1.0, fill, contamination: { pb: 0, jelly: 0 } };
  jar.geom = { R, H, wall, mouthR: R - 0.006 - wall, rimY: H };
  jar.parts = { side, top };
  jar.setAmount = (a) => { jar.state.amount = a; const f = wall + (fill - wall) * (0.25 + 0.75 * a); side.scale.y = f - side.position.y; top.position.y = f; jar.state.surfaceY = f; };
  jar.setAmount(1);
  // contamination smear (other substance visible on the surface)
  const smear = new THREE.Mesh(planarUV(toXZ(new THREE.CircleGeometry(R * 0.62, 32))), T.spread(pb ? 'jelly' : 'pb', blob()));
  smear.visible = false; smear.castShadow = false; smear.userData.noAOI = smear.userData.noShadow = true; root.add(smear); jar.parts.smear = smear;
  // lid
  const lidRoot = new THREE.Group(), lidH = pb ? 0.022 : 0.016; lidRoot.add(T.part(`${kind}_lid:lid`));
  const lid = new Entity(`${kind}_lid`, lidRoot, { kind: `${kind}_lid`, role: 'task', aoi: `${kind}_lid`, settle: 'upright', footprint: [[0, 0, R + 0.004]] });
  lid.state = { onJar: jar, turns: 0, tight: true };
  lid.geom = { h: lidH };
  lid.seatY = H - 0.012;
  lidRoot.position.y = lid.seatY; root.add(lidRoot);
  world.entities.set(lid.id, lid);
  jar.lid = lid;
  return jar;
}

// ---------------- knife ----------------
export function makeKnife(T, id = 'knife') {
  const root = new THREE.Group(); root.name = id; root.add(T.part('knife:knife'));
  const glob = T.part('knife:glob', { shadow: false, aoi: false }); glob.scale.set(1.6, 0.35, 0.8); glob.position.set(0.085, 0.0104, 0); glob.visible = false; root.add(glob);
  const ent = new Entity(id, root, { kind: 'knife', role: 'task', aoi: id, footprint: [[0.03, 0, 0.03], [-0.06, 0, 0.03]] });
  ent.state = { load: 0, substance: null, residue: { pb: 0, jelly: 0 } };
  ent.geom = { bladeSamples: [0.015, 0.04, 0.065, 0.088, 0.108].map(x => new THREE.Vector3(x, 0.009, 0)), tip: new THREE.Vector3(0.108, 0.009, 0), grip: new THREE.Vector3(-0.06, 0.009, 0) };
  ent.parts = { glob };
  ent.updateGlob = () => {
    const s = ent.state, any = s.load > 0.02;
    glob.visible = any || s.residue.pb > 0.05 || s.residue.jelly > 0.05;
    const sub = s.load > 0.02 ? s.substance : (s.residue.pb > s.residue.jelly ? 'pb' : 'jelly');
    glob.material = T.material(sub === 'jelly' ? 'jelly' : 'pb');
    const k = any ? 0.5 + s.load : 0.35 + 0.3 * Math.max(s.residue.pb, s.residue.jelly);
    glob.scale.set(1.6 * k, 0.35 * Math.max(0.4, k), 0.8 * Math.min(1, k));
  };
  return ent;
}

// distractor cutlery for the drawer / counter
export function makeCutlery(T, kind, id) { const root = new THREE.Group(); root.add(T.part({ fork: 'fork:fork', spoon: 'spoon:spoon', chef: 'chef_knife:chef' }[kind])); return new Entity(id, root, { kind, role: 'distractor', aoi: id, footprint: [[0, 0, 0.05]] }); }

// ---------------- plate, towel, bell ----------------
export function makePlate(T, id = 'plate') {
  const root = new THREE.Group(), plate = T.part('plate:plate'); root.name = id; root.add(plate);
  const ent = new Entity(id, root, { kind: 'plate', role: 'task', aoi: id, footprint: [[0, 0, 0.145]] });
  ent.supportMesh = plate; return ent;
}
export function makeTowel(T, id = 'towel') {
  const root = new THREE.Group(), mesh = T.part('towel:towel'); root.add(mesh);
  const ent = new Entity(id, root, { kind: 'towel', role: 'task', aoi: id, footprint: [[0, 0, 0.12]] });
  ent.supportMesh = mesh; return ent;
}
export function makeBell(T, id = 'bell') {
  const root = new THREE.Group(), plunger = T.part('bell:plunger'); root.add(T.part('bell:body'), plunger); plunger.position.y = BELL.up;
  const ent = new Entity(id, root, { kind: 'bell', role: 'task', aoi: id, footprint: [[0, 0, 0.055]] });
  ent.parts = { plunger }; ent.press = () => { plunger.position.y = BELL.down; setTimeout(() => { plunger.position.y = BELL.up; }, 120); }; return ent;
}
const BELL = { up: 0.0562, down: 0.0518 };

// Synthesised service-bell "ding" (inharmonic partials, exponential decay).
let _ac = null;
export function ding() {
  try {
    _ac = _ac || new (window.AudioContext || window.webkitAudioContext)();
    const t = _ac.currentTime, out = _ac.createGain(); out.gain.value = 0.25; out.connect(_ac.destination);
    for (const [f, a, d] of [[2093, 1, 1.6], [2093 * 2.76, 0.45, 0.9], [2093 * 5.4, 0.2, 0.4], [2093 * 1.51, 0.25, 1.2]]) {
      const o = _ac.createOscillator(), g = _ac.createGain(); o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d); o.connect(g).connect(out); o.start(t); o.stop(t + d);
    }
  } catch (e) { /* audio is optional */ }
}
