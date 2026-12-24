// Seeded layouts: where task objects and distractors go. The full placement is
// written to the log, so analysis never has to regenerate it.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Entity } from '../core/world.js';
import { rng } from '../util/util.js';
import { K } from './house.js';
import { lite } from './surfaces.js';
import { makeBreadBag, makeJar, makeKnife, makePlate, makeTowel, makeBell, makeCutlery } from './props.js';

// geometry always comes from assets/; the light set has its own textures
const manager = new THREE.LoadingManager();
manager.setURLModifier(url => (lite && /\.(jpe?g|png)$/i.test(url) ? url.replace('assets/models/', 'assets/lite/models/') : url));
const gltf = new GLTFLoader(manager); gltf.setMeshoptDecoder(MeshoptDecoder);   // geometry is meshopt-compressed (tools/compress_models.sh)
export const modelManager = manager;
const cache = new Map();
export async function loadModel(manifest, id) {
  if (!cache.has(id)) cache.set(id, gltf.loadAsync('assets/' + manifest.models[id].file).then(g => g.scene));
  return cache.get(id);
}

// Distractor catalogue: model id (+ optional sub-node), where it naturally lives.
const D = [
  // food, kitchenware: counter
  { m: 'food_apple_01', zone: 'counter' }, { m: 'bananas', zone: 'counter', node: 'bananas_bunch' }, { m: 'lemon', zone: 'counter' },
  { m: 'yellow_onion', zone: 'counter' }, { m: 'food_avocado_01', zone: 'counter' }, { m: 'croissant', zone: 'counter' },
  { m: 'hamburger_buns', zone: 'counter', node: 'hamburger_buns_01' }, { m: 'food_kiwi_01', zone: 'counter' },
  { m: 'food_lime_01', zone: 'counter' }, { m: 'food_pomegranate_01', zone: 'counter' }, { m: 'sweet_potato', zone: 'counter' },
  { m: 'food_pears_asian_01', zone: 'counter', node: 'food_pears_asian_01_a' }, { m: 'food_ginger_01', zone: 'counter', fit: 0.11 }, { m: 'carrot_cake', zone: 'counterBack' },
  { m: 'carved_wooden_plate', zone: 'counter' },   // a second plate-like object: a lure for "plate"
  { m: 'wooden_cutting_board', zone: 'counter' }, { m: 'wooden_spoon', zone: 'counter' }, { m: 'jug_01', zone: 'counter' },
  { m: 'wicker_basket_01', zone: 'counter' },
  // appliance-adjacent
  { m: 'vintage_electric_kettle', zone: 'cooktop', scale: 0.85 }, { m: 'pot_enamel_01', zone: 'cooktop' }, { m: 'brass_pan_01', zone: 'counterBack' },
  { m: 'multi_cleaner_bottle', zone: 'sinkRight' },
  // shelves
  { m: 'ceramic_vase_01', zone: 'shelf1' }, { m: 'potted_plant_04', zone: 'shelf1' }, { m: 'wooden_bowl_01', zone: 'shelf0' },
  { m: 'tea_set_01', node: 'tea_set_01_teapot_01', zone: 'shelf0' }, { m: 'tea_set_01', node: 'tea_set_01_cup_small_01', zone: 'shelf0' },
  { m: 'tea_set_01', node: 'tea_set_01_sugar_cup_01', zone: 'shelf0' },
  { m: 'wine_bottles_01', node: 'wine_bottles_01_bordeaux', zone: 'shelf1' }, { m: 'wine_bottles_01', node: 'wine_bottles_01_alsace', zone: 'shelf1' },
  { m: 'wooden_bowl_02', zone: 'shelf1' }, { m: 'russian_food_cans_01', node: 'russian_food_cans_01_can_cond', zone: 'shelf0' }, { m: 'russian_food_cans_01', node: 'russian_food_cans_01_salt_box', zone: 'shelf1' },
  { m: 'food_lychee_01', zone: 'fridge2', tag: 'fridge' }, { m: 'food_pears_asian_01', node: 'food_pears_asian_01_b', zone: 'fridge1', tag: 'fridge' },
  // fridge contents
  { m: 'wine_bottles_01', node: 'wine_bottles_01_champagne', zone: 'fridge0', tag: 'fridge' }, { m: 'lemon', zone: 'fridge1', tag: 'fridge' },
  { m: 'food_lime_01', zone: 'fridge2', tag: 'fridge' }, { m: 'food_kiwi_01', zone: 'fridge2', tag: 'fridge' },
];
// Fruit was scanned standing on end. Left alone it lies down; these are the sides it comes to lie on (from each scan's shape and middle).
const DOWN = { lemon: [0.97, 0.07, -0.23], food_avocado_01: [0.98, 0.14, -0.12], food_kiwi_01: [0.80, 0.05, 0.60], food_lime_01: [-0.67, -0.02, -0.74], food_lychee_01: [0.77, -0.16, 0.62], sweet_potato: [0.49, -0.13, 0.86], food_ginger_01: [0.14, -0.03, 0.99] };
const SPARSE = new Set(['food_apple_01', 'bananas', 'croissant', 'hamburger_buns', 'wooden_cutting_board', 'jug_01', 'vintage_electric_kettle', 'multi_cleaner_bottle', 'ceramic_vase_01', 'potted_plant_04']);

function regions(kitchen) {
  const Y = K.counterY, cb = K.counterBack;
  const R = {
    counter: { x0: -1.08, x1: 0.70, z0: cb + 0.07, z1: -0.07, y: Y },
    work: { x0: -0.72, x1: 0.68, z0: cb + 0.07, z1: -0.07, y: Y },      // task objects stay where the standing view (also a phone's) shows them
    counterBack: { x0: -1.1, x1: 0.7, z0: cb + 0.03, z1: cb + 0.3, y: Y },
    cooktop: { x0: K.cooktop.x0 + 0.12, x1: K.cooktop.x1 - 0.12, z0: -0.48, z1: -0.16, y: Y + 0.006 },
    sinkRight: { x0: K.sink.x1 + 0.08, x1: K.xMax - 0.06, z0: cb + 0.08, z1: -0.1, y: Y },
    shelf0: { x0: K.shelfX[0] + 0.05, x1: K.shelfX[1] - 0.05, z0: cb + 0.05, z1: cb + K.shelfDepth - 0.05, y: K.shelves[0] },
    shelf1: { x0: K.shelfX[0] + 0.05, x1: K.shelfX[1] - 0.05, z0: cb + 0.05, z1: cb + K.shelfDepth - 0.05, y: K.shelves[1] },
  };
  const f = kitchen.fridge;
  f.shelves.forEach((y, i) => { R[`fridge${i}`] = { ...f.interior, y }; });
  R.cupboard = { ...kitchen.cupboard.interior };
  R.drawer = { x0: K.drawer.x0 + 0.05, x1: K.drawer.x1 - 0.05, z0: -0.45, z1: -0.08, y: kitchen.drawer.interiorY, parent: 'drawer' };
  return R;
}

function footprintCircles(fp, x, z, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return fp.map(([dx, dz, r]) => [x + c * dx + s * dz, z - s * dx + c * dz, r]);
}

function pack(r, region, fp, taken, { tries = 300, yaw = null, margin = 0.012, clearFront = false } = {}) {
  let best = null;
  for (let k = 0; k < tries; k++) {
    const ya = yaw ?? r() * Math.PI * 2;
    const maxR = Math.max(...fp.map(f => Math.hypot(f[0], f[1]) + f[2]));
    const x = r.range(region.x0 + maxR * 0.6, region.x1 - maxR * 0.6), z = r.range(region.z0 + maxR * 0.6, region.z1 - maxR * 0.6);
    const circ = footprintCircles(fp, x, z, ya);
    const inside = circ.every(([cx, cz, cr]) => cx - cr * 0.7 > region.x0 && cx + cr * 0.7 < region.x1 && cz - cr * 0.7 > region.z0 && cz + cr * 0.7 < region.z1);
    if (!inside) continue;
    const ok = circ.every(([cx, cz, cr]) => taken.every(([tx, tz, tr]) => Math.hypot(cx - tx, cz - tz) > cr + tr + margin));
    // flat things (the knife) must not sit directly behind something already placed, where the viewer cannot see them
    if (ok && clearFront && taken.some(([tx, tz, tr]) => tz > z && tz - z < 0.32 && Math.abs(tx - x) < tr + 0.07)) continue;
    if (ok) { best = { x, z, yaw: ya, circ }; break; }
  }
  if (best) { taken.push(...best.circ); if (clearFront) taken.push([best.x, best.z + 0.1, 0.06], [best.x, best.z + 0.2, 0.06]); }   // and nothing gets placed in front of it later
  return best;
}

// Auto-footprint for a scanned model from its bounding box.
function bboxFootprint(obj) {
  const b = new THREE.Box3().setFromObject(obj), sx = b.max.x - b.min.x, sz = b.max.z - b.min.z;
  const cx = (b.max.x + b.min.x) / 2, cz = (b.max.z + b.min.z) / 2;
  if (Math.max(sx, sz) / Math.min(sx, sz) < 1.6) return [[cx, cz, Math.max(sx, sz) / 2]];
  const n = Math.min(4, Math.ceil(Math.max(sx, sz) / Math.min(sx, sz))), along = sx > sz;
  const len = Math.max(sx, sz), r = Math.min(sx, sz) / 2;
  return Array.from({ length: n }, (_, i) => { const t = -len / 2 + r + (len - 2 * r) * (i / Math.max(1, n - 1)); return along ? [cx + t, cz, r] : [cx, cz + t, r]; });
}

// Lay a scan on its side, its long axis along x; and the footprint it has then.
function layDown(obj, down) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...down).normalize(), new THREE.Vector3(0, -1, 0)), long = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  obj.position.set(0, 0, 0); obj.quaternion.premultiply(q).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(long.z, long.x))); obj.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(obj, true); obj.position.set(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);      // (true: from the points themselves; the turned box of the upright fruit is larger, and the fruit would float)
}
function lyingFootprint(obj) { const s = new THREE.Box3().setFromObject(obj, true).getSize(new THREE.Vector3()), t = Math.max(0, (s.x - s.z) / 2); return [[-t, 0, s.z / 2], [0, 0, s.z / 2], [t, 0, s.z / 2]]; }

export async function buildLayout(world, kitchen, M, manifest, cfg) {
  const r = rng(cfg.seed * 7919 + (cfg.layout === 'stored' ? 101 : 0));
  const R = regions(kitchen);
  // regions on the same physical surface share one collision list
  const surf = {}, taken = {};
  for (const k in R) { const key = `${R[k].y.toFixed(3)}|${R[k].parent || ''}|${k.startsWith('fridge') ? k : ''}`; taken[k] = surf[key] || (surf[key] = []); }
  const placements = [], at = new Map();      // (at: what stands where)
  const scene = world.scene;
  const place = (ent, regionName, p) => {
    const reg = R[regionName];
    if (!world.entities.has(ent.id)) world.add(ent, scene); else scene.add(ent.root);
    ent.root.position.set(p.x, reg.y + ent.restOffset, p.z);
    ent.root.rotation.set(0, p.yaw, 0);
    ent.restingOn = reg.parent === 'drawer' ? 'drawer' : regionName === 'work' ? 'counter' : regionName.replace(/\d$/, '');
    if (reg.parent === 'drawer') kitchen.drawer.root.attach(ent.root);
    placements.push({ id: ent.id, kind: ent.kind, role: ent.role, region: regionName, pos: ent.root.getWorldPosition(new THREE.Vector3()).toArray().map(v => +v.toFixed(4)), yaw: +p.yaw.toFixed(4) });
    at.set(ent, { x: p.x, z: p.z, yaw: p.yaw, reg, on: taken[regionName], note: placements[placements.length - 1] });
  };
  const fixed = (ent, region, x, z, yaw = 0) => { const fp = ent.footprint || [[0, 0, 0.05]]; taken[region].push(...footprintCircles(fp, x, z, yaw)); place(ent, region, { x, z, yaw }); };
  const packed = (ent, region, opts) => {
    const p = pack(r, R[region], ent.footprint || [[0, 0, 0.05]], taken[region], opts);
    if (!p) { console.warn('could not place', ent.id, 'in', region); return false; }
    place(ent, region, p); return true;
  };

  // ---- task objects ----
  const plate = makePlate(M), bag = makeBreadBag(M, world), pb = makeJar(M, world, 'pb'), jelly = makeJar(M, world, 'jelly');
  const knife = makeKnife(M), towel = makeTowel(M), bell = makeBell(M);
  world.addSupport(plate.supportMesh, plate); world.addSupport(towel.supportMesh, towel);
  // slices are supports too (for sandwich closing)
  for (const s of bag.state.slices) world.addSupport(s.supportMesh, s);

  fixed(bell, 'counter', 0.6, -0.12, -0.3);
  if (cfg.layout === 'stored') {
    const C = R.cupboard; fixed(plate, 'cupboard', (C.x0 + C.x1) / 2, (C.z0 + C.z1) / 2);
    fixed(jelly, 'fridge1', -2.38, -0.3, 0.4);
    fixed(knife, 'drawer', -0.05, -0.2, 0.05);
  } else {
    fixed(plate, 'counter', 0.0, -0.25);
  }
  const yaw0 = () => (r() - 0.5) * 0.6;
  packed(bag, 'work', { yaw: yaw0() + (r() < 0.5 ? 0 : Math.PI) });
  packed(pb, 'work');
  if (cfg.layout !== 'stored') { packed(jelly, 'work'); packed(knife, 'work', { yaw: yaw0(), clearFront: true }); }
  packed(towel, 'work', { yaw: yaw0() });

  // drawer cutlery distractors (always)
  const cut = [['fork', 'fork'], ['spoon', 'spoon'], ['chef', 'chef_knife']];
  cut.forEach(([kind, id], i) => { const e = makeCutlery(M, kind, id); fixed(e, 'drawer', -0.2 + i * 0.1 + (cfg.layout === 'stored' ? 0.12 : 0), -0.22, 0.04); });

  // ---- distractors ----
  if (cfg.distractors !== 'none') {
    const pool = D.filter(d => cfg.distractors === 'full' || SPARSE.has(d.m) || d.tag === 'fridge');
    // big things first (random positions, deterministic order by size then shuffle within ties)
    const order = r.shuffle(pool);
    const counts = {};
    await Promise.all([...new Set(order.map(d => d.m))].map(id => loadModel(manifest, id)));   // fetch everything in parallel; placement below stays in seeded order
    for (const d of order) {
      let src = (await loadModel(manifest, d.m));
      if (d.node) src = src.getObjectByName(d.node);
      if (!src) continue;
      const obj = src.clone(true);
      // re-centre the clone on its own footprint (sub-nodes carry offsets)
      obj.position.set(0, 0, 0); obj.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(obj);
      const wrap = new THREE.Group(); wrap.add(obj);
      obj.position.set(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
      obj.traverse(o => { if (o.isMesh) { o.material.envMapIntensity = 1.0; if (d.m === 'lemon') { o.material.roughnessMap = null; o.material.roughness = 0.42; } } });      // (the lemon's scan calls it as smooth as a mirror)
      counts[d.m] = (counts[d.m] || 0) + 1;
      const id = d.node ? d.node : (counts[d.m] > 1 ? `${d.m}_${counts[d.m]}` : d.m);
      if (d.scale) wrap.scale.setScalar(d.scale);
      if (d.fit) { const sz = b.getSize(new THREE.Vector3()); wrap.scale.setScalar(d.fit / Math.max(sz.x, sz.y, sz.z)); }
      const ent = new Entity(id, wrap, { kind: d.m, role: 'distractor', aoi: id, footprint: bboxFootprint(wrap) });
      ent.restOffset = 0;
      if (DOWN[d.m]) { layDown(obj, DOWN[d.m]); ent.lies = lyingFootprint(wrap); }
      if (!packed(ent, d.zone) && !packed(ent, 'counterBack') && !packed(ent, 'counter')) { placements.push({ id, kind: d.m, role: 'distractor', region: 'unplaced' }); }
    }
  }
  // What lies is longer than the place that was found for it (that is for the fruit as scanned, so that a seed still puts everything
  // where it always did). So it turns, or moves by a centimetre or two, to where it has room.
  for (let round = 0; round < 2; round++) for (const [e, s] of at) {
    if (!e.lies) continue; const near = [], g = s.reg; for (const [o, t] of at) if (o !== e && t.on === s.on) near.push(...footprintCircles(o.lies || o.footprint || [[0, 0, 0.05]], t.x, t.z, t.yaw));
    let best = null;
    for (const d of [0, 0.01, 0.02]) for (let a = 0; a < (d ? 8 : 1); a++) for (let k = 0; k < 16; k++) {
      const x = s.x + d * Math.cos(a * Math.PI / 4), z = s.z + d * Math.sin(a * Math.PI / 4), yaw = s.yaw + k * Math.PI / 16; let room = 0.01;
      for (const [cx, cz, cr] of footprintCircles(e.lies, x, z, yaw)) { room = Math.min(room, cx - 0.7 * cr - g.x0, g.x1 - cx - 0.7 * cr, cz - 0.7 * cr - g.z0, g.z1 - cz - 0.7 * cr); for (const [tx, tz, tr] of near) room = Math.min(room, Math.hypot(cx - tx, cz - tz) - cr - tr); }
      const score = room - 0.2 * d - 1e-5 * k; if (!best || score > best.score) best = { x, z, yaw, score };
    }
    s.x = best.x; s.z = best.z; s.yaw = best.yaw; e.root.position.x = s.x; e.root.position.z = s.z; e.root.rotation.set(0, s.yaw, 0); e.footprint = e.lies;
    s.note.pos = e.root.getWorldPosition(new THREE.Vector3()).toArray().map(v => +v.toFixed(4)); s.note.yaw = +s.yaw.toFixed(4); s.note.room = +best.score.toFixed(4);
  }

  // the clock hangs there already (house.js); for the log it is one of the things that only look on
  const clock = new THREE.Group(); clock.position.set(0.08, 2.22, K.counterBack + 0.002); scene.add(clock); clock.updateMatrixWorld(); for (const p of kitchen.house.picks) if (p.name.startsWith('wall_clock')) clock.attach(p);
  world.add(new Entity('wall_clock', clock, { kind: 'wall_clock', role: 'distractor', grabbable: false, settle: 'none', castShadow: false }), scene);
  placements.push({ id: 'wall_clock', kind: 'wall_clock', role: 'distractor', region: 'wall', pos: clock.position.toArray(), yaw: 0 });

  // record homes
  for (const e of world.entities.values()) { if (e.root.parent) { e.home = e.root.getWorldPosition(new THREE.Vector3()); } }
  return { placements, task: { plate, bag, pb, jelly, knife, towel, bell }, regions: R };
}
