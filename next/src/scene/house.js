// The kitchen itself: everything that stands still, and the drawer and doors. Modelled in Blender (tools/blender/build_house.py),
// lit there once (light.js), and loaded from assets/house. What the page adds: materials, targets for gaze, places to put things.
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Entity } from '../core/world.js';
import { LIGHT } from './light.js';
import { Pictures, SURFACES, GLOW, PANES, surface, dress, texture, highRange, getJSON, getBytes, lite } from './surfaces.js';

export const K = {
  counterY: 0.91, counterFront: 0.0, counterBack: -0.62, xMin: -1.9, xMax: 1.7,
  sink: { x0: 0.80, x1: 1.36, z0: -0.50, z1: -0.11 },
  windows: { back: [0.72, 1.46, 1.15, 2.05], side: [1.25, 2.25, 0.95, 2.15], wall: 1.72 },      // x or z from, to; y from, to; where the right wall is
  cooktop: { x0: -1.78, x1: -1.18 },
  drawer: { x0: -0.3, x1: 0.3 },
  shelves: [1.50, 1.86], shelfX: [-0.44, 0.60], shelfDepth: 0.27,
  cupboard: { x0: -1.06, x1: -0.52, y0: 1.45, y1: 2.15, depth: 0.34 },
  fridge: { x0: -2.66, x1: -1.94, h: 1.9, front: 0.08 },
  window: { x0: 0.72, x1: 1.46, y0: 1.15, y1: 2.05 },
  roomZ1: 3.0, roomX0: -2.72, roomX1: 1.72, ceiling: 2.6,
};
// where the working parts turn or slide (everything in the file is where it is when they are shut)
const JOINTS = { drawer: [0, 0, -0.02], cupboard_door: [K.cupboard.x0, 0, K.counterBack + K.cupboard.depth - 0.02], fridge_door: [K.fridge.x0, 0, K.fridge.front] };

export class House {
  constructor() { this.group = new THREE.Group(); this.group.name = 'house'; this.draws = []; this.picks = []; this.materials = new Map(); }

  // plain: without the furnishing (blinds, table, dresser, plants ...), and with the light worked out for the room as it is then
  static async load(renderer, base, { plain = false } = {}) {
    const h = new House(), hold = {}, bare = base + 'plain/', small = lite ? base.replace('assets/', 'assets/lite/') : base, lit = k => (plain && k !== 'wall' && k !== 'counter' ? bare : small); h.base = base; h.renderer = renderer; h.plain = plain;
    const [J, T, bin, probes, curve, P] = await Promise.all([getJSON(base + 'house.json'), getJSON(base + 'textures.json'), getBytes(base + 'house.bin'), getBytes((plain ? bare : base) + 'probes.bin'), getBytes(base + 'curve.bin'), plain && getJSON(bare + 'textures.json'), MeshoptDecoder.ready]); if (P) T.light.room = P.light.room; Object.assign(h, { J, T, bin: new Uint8Array(bin) });
    const pics = h.pictures = new Pictures(small), jobs = [pics.for(new Set(J.draws.map(d => d.material)))]; for (const m of Object.values(T.scans)) { if (m.map) jobs.push(pics.want(m.map, { srgb: true })); for (const k of ['normal', 'arm', 'rough']) if (m[k]) jobs.push(pics.want(m[k])); }
    const light = {}; for (const k of ['wall', 'room']) jobs.push(highRange(`${lit(k)}light_${k}.exr`).then(t => { (light[k] ||= {}).rest = t; }), Promise.all([texture(`${lit(k)}direct_${k}.jpg`, { wrap: false, mips: false }), texture(`${lit(k)}sun_${k}.jpg`, { wrap: false, mips: false })]).then(([a, b]) => { (light[k] ||= {}).direct = merge(renderer, a, b); }));
    for (const k of ['counter', 'room']) jobs.push(highRange(`${lit(k)}env_${k}.exr`).then(t => { t.mapping = THREE.EquirectangularReflectionMapping; hold['env_' + k] = t; })); jobs.push(texture(small + 'garden.jpg', { wrap: false }).then(t => { t.anisotropy = 1; hold.garden = t; }));
    await Promise.all(jobs); h.tex = hold; h.light = light; h.air(probes); h.curve(curve); h.surroundings(); h.build(); return h;
  }

  // ---- light ----
  air(buffer) {
    const { probes: P } = this.T, [nx, ny, nz] = P.n, n = nx * ny * nz * 6 * 4, half = new Uint16Array(buffer), vol = (data, sides) => { const t = new THREE.Data3DTexture(data, nx, ny, nz * sides); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t; };
    // the three lamps: of the light from opposite sides only the difference counts, which tells where a lamp is and how strong
    const cells = nx * ny * nz, F = THREE.DataUtils.fromHalfFloat, H = THREE.DataUtils.toHalfFloat, to = new Uint16Array(cells * 12), side = (f, i, k) => F(k ? half[n + (f * cells + i) * 4 + k - 1] : half[(f * cells + i) * 4 + 3]);
    for (let a = 0; a < 3; a++) for (let i = 0; i < cells; i++) for (let k = 0; k < 3; k++) to[(a * cells + i) * 4 + k] = H(side(2 * a, i, k) - side(2 * a + 1, i, k));
    LIGHT.hVolA.value = vol(half.subarray(0, n), 6); LIGHT.hVolB.value = vol(to, 3); LIGHT.hVolLo.value.fromArray(P.lo); LIGHT.hVolHi.value.fromArray(P.hi); LIGHT.hVolN.value.fromArray(P.n); LIGHT.hVolBend.value.fromArray(P.bend);
    const { lamps: L, sun: S } = this.J, c = k => new THREE.Vector3().fromArray(L[k].color); LIGHT.hLamp.value = [c('sky_back'), c('sky_side'), c('strip'), new THREE.Vector3().fromArray(S.color).multiplyScalar(S.energy / Math.PI)]; LIGHT.hLampAt.value = ['sky_back', 'sky_side', 'strip'].map(k => new THREE.Vector3().fromArray(L[k].at)); LIGHT.hSunDir.value.fromArray(S.dir).normalize(); LIGHT.hWell.value[0].set(K.sink.x0, 0.69, K.sink.z0); LIGHT.hWell.value[1].set(K.sink.x1, K.counterY, K.sink.z1);
  }
  curve(buffer) { const { n, lo, hi } = this.T.curve, t = new THREE.Data3DTexture(halves(new Uint16Array(buffer)), n, n, n); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; LIGHT.hCurve.value = t; LIGHT.hCurveIn.value.set(n, lo, hi); }
  surroundings() {
    const P = new THREE.PMREMGenerator(this.renderer), { env_counter: a, env_room: b } = this.tex; this.env = P.fromEquirectangular(a).texture; LIGHT.hEnvRoom.value = P.fromEquirectangular(b).texture; LIGHT.hEnvAt.value[0].fromArray(this.T.env.counter.at); LIGHT.hEnvAt.value[1].fromArray(this.T.env.room.at); a.dispose(); b.dispose(); P.dispose();
  }

  // ---- materials ----
  material(name, light) {
    const key = `${name}|${light}`; if (this.materials.has(key)) return this.materials.get(key); const d = {}, own = {}; let m;
    if (light === 'wall' || light === 'room') { d.LIT_MAP = ''; const L = this.light[light]; Object.assign(own, { hRestMap: { value: L.rest }, hDirectMap: { value: L.direct }, hDirectScale: { value: new THREE.Vector4(...this.T.light[light].direct, 1) } }); } else if (light === 'vertex') d.LIT_VERTEX = this.J.light.toFixed(1);
    if (SURFACES[name] || GLOW[name] || PANES[name]) m = surface(name, this.pictures, own, d);
    else {      // a scan: its own pictures
      const s = this.T.scans[name], t = this.pictures.have; if (!s) throw new Error('no material ' + name); m = dress(new THREE.MeshStandardMaterial({ map: t[s.map] || null, normalMap: t[s.normal] || null, roughnessMap: t[s.arm || s.rough] || null, metalnessMap: s.arm ? t[s.arm] : null, metalness: s.metal ?? (s.arm ? 1 : 0), roughness: s.rough || s.arm ? 1 : 0.85, side: /leaves|bristles|wicker/.test(name) ? THREE.DoubleSide : THREE.FrontSide }), own, d, 'scan'); m.name = name;
    }
    this.materials.set(key, m); return m;
  }

  // ---- shapes ----
  build() {
    this.parts = {}; for (const [k, p] of Object.entries(JOINTS)) { const g = new THREE.Group(); g.name = k; g.position.fromArray(p); this.parts[k] = g; }
    for (const d of this.J.draws) {
      const keep = this.plain ? d.ranges.filter(([n]) => !this.J.objects[n].furnishing) : d.ranges; if (!keep.length) continue;
      const g = unpack(d, this.bin, d.moves ? JOINTS[d.moves] : [0, 0, 0]); if (keep.length < d.ranges.length) { let at = 0; const I = g.index.array, some = keep.map(([, a, n]) => I.slice(3 * a, 3 * (a + n))), all = new I.constructor(some.reduce((n, x) => n + x.length, 0)); d.ranges = keep.map(([name, , n], i) => { all.set(some[i], 3 * at); at += n; return [name, at - n, n]; }); g.setIndex(new THREE.BufferAttribute(all, 1)); }
      const m = new THREE.Mesh(g, this.material(d.material, d.light)); m.name = `${d.material}.${d.region}`; Object.assign(m.userData, { noAOI: true, house: d, drawOnly: true }); m.matrixAutoUpdate = !!d.moves; if (m.material.transparent) m.renderOrder = 2; (d.moves ? this.parts[d.moves] : this.group).add(m); this.draws.push(m);
    }
    for (const g of Object.values(this.parts)) this.group.add(g); this.group.add(this.garden()); this.bin = null;
  }
  garden() {      // what the windows show, infinitely far away
    const { az, el, top } = this.T.garden, m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, toneMapped: true, uniforms: { tGarden: { value: this.tex.garden }, uAz: { value: new THREE.Vector2(...az) }, uEl: { value: new THREE.Vector2(...el) }, uTop: { value: top }, uBack: { value: new THREE.Vector4(...K.windows.back) }, uSide: { value: new THREE.Vector4(...K.windows.side) }, uWalls: { value: new THREE.Vector2(K.counterBack, K.windows.wall) }, ...LIGHT },
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * vec4( mat3( modelViewMatrix ) * position, 1.0 ); gl_Position = vec4( p.xy, p.w * 0.999999, p.w ); }',
      fragmentShader: `uniform sampler2D tGarden; uniform vec2 uAz, uEl, uWalls; uniform float uTop; uniform vec4 uBack, uSide; varying vec3 vDir;
        // is there a window in direction d? (Elsewhere it would only shine through hairline cracks between walls.)
        bool open( vec3 d ) { vec3 p = cameraPosition; vec2 b = ( p + d * ( uWalls.x - p.z ) / d.z ).xy, s = ( p + d * ( uWalls.y - p.x ) / d.x ).zy; return ( d.z < 0.0 && all( greaterThan( b, uBack.xz - 0.2 ) ) && all( lessThan( b, uBack.yw + 0.2 ) ) ) || ( d.x > 0.0 && all( greaterThan( s, uSide.xz - 0.2 ) ) && all( lessThan( s, uSide.yw + 0.2 ) ) ); }
        void main() { vec3 d = normalize( vDir ); if ( ! open( d ) ) { gl_FragColor = vec4( 0.42, 0.39, 0.33, 1.0 ); } else { vec2 a = degrees( vec2( atan( d.x, - d.z ), asin( d.y ) ) ), uv = vec2( ( a.x - uAz.x ) / ( uAz.y - uAz.x ), ( a.y - uEl.x ) / ( uEl.y - uEl.x ) ); vec3 c = texture2D( tGarden, clamp( uv, 0.001, 0.999 ) ).rgb; gl_FragColor = vec4( c * c * uTop, 1.0 ); }
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }` });
    const s = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), m); s.frustumCulled = false; s.renderOrder = 1; s.name = 'garden'; Object.assign(s.userData, { noAOI: true, drawOnly: true }); return s;
  }
  // what stands where in the room, for the log
  placements() {
    const by = new Map(); for (const p of this.picks) { const o = p.userData.object; if (o.model || o.furnishing) { p.updateWorldMatrix(true, false); (by.get(p.name) || by.set(p.name, { o, b: new THREE.Box3() }).get(p.name)).b.union(p.geometry.boundingBox.clone().applyMatrix4(p.matrixWorld)); } }
    return [...by].map(([id, { o, b }]) => ({ id, kind: o.model || 'room', role: 'room', region: o.region, aoi: o.aoi, pos: b.getCenter(new THREE.Vector3()).toArray().map(v => +v.toFixed(3)), size: b.getSize(new THREE.Vector3()).toArray().map(v => +v.toFixed(3)) }));
  }
  // Unseen copies of the objects, sharing the drawn geometry: what gaze hits, and what things can stand on.
  targets(world) {
    const by = new Map(), unseen = new THREE.MeshBasicMaterial({ visible: false }); unseen.name = 'target';
    for (const m of this.draws) for (const [name, start, count] of m.userData.house.ranges) { const o = this.J.objects[name]; (by.get(name) || by.set(name, { o, meshes: [] }).get(name)).meshes.push([m, start, count]); }
    for (const [name, { o, meshes }] of by) for (const [m, start, count] of meshes) {
      const s = m.geometry, g = new THREE.BufferGeometry(); g.setAttribute('position', s.attributes.position); g.setIndex(s.index); g.setDrawRange(3 * start, 3 * count); const b = new THREE.Box3().makeEmpty(), v = new THREE.Vector3(); for (let i = 3 * start; i < 3 * (start + count); i++) b.expandByPoint(v.fromBufferAttribute(s.attributes.position, s.index.getX(i))); g.boundingBox = b; g.boundingSphere = b.getBoundingSphere(new THREE.Sphere());
      const p = new THREE.Mesh(g, unseen); p.name = name; p.matrixAutoUpdate = m.matrixAutoUpdate; Object.assign(p.userData, { target: true, object: o, model: o.model }); m.parent.add(p); this.picks.push(p); if (!o.moves && name !== 'wall_clock' && !name.startsWith('wall_clock')) { world.addFixture(p, o.aoi, { support: !!o.support }); p.userData.fixture = o.aoi; }
    }
    return this.picks;
  }
}
// One draw of house.bin or things.bin (tools/pack_house.mjs) -> geometry. off: where its own origin is.
export function unpack(d, bin, off = [0, 0, 0]) {
  const n = d.vertices, dec = ([at, len], size, T) => { const out = new Uint8Array(n * size); MeshoptDecoder.decodeVertexBuffer(out, n, size, bin.subarray(at, at + len)); return new T(out.buffer); }, P = dec(d.P, 8, Uint16Array), U = dec(d.U, 4, Uint16Array), pos = new Float32Array(3 * n), uv = new Float32Array(2 * n), g = new THREE.BufferGeometry();
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) pos[3 * i + k] = d.lo[k] + P[4 * i + k] / 65535 * (d.hi[k] - d.lo[k]) - off[k]; for (let k = 0; k < 2; k++) uv[2 * i + k] = d.ul[k] + U[2 * i + k] / 65535 * (d.uh[k] - d.ul[k]); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(dec(d.N, 8, Int16Array), 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (d.L) g.setAttribute('lightUv', new THREE.BufferAttribute(dec(d.L, 4, Uint16Array), 2, true)); if (d.T) g.setAttribute('tint', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(dec(d.T, 4, Uint8Array), 4), 2, 0, true));
  if (d.V) { const b = new THREE.InterleavedBuffer(dec(d.V, 8, Uint8Array), 8); g.setAttribute('litRest', new THREE.InterleavedBufferAttribute(b, 3, 0, true)); g.setAttribute('litDirect', new THREE.InterleavedBufferAttribute(b, 4, 3, true)); }
  const list = ([at, len], count) => { const size = d.wide ? 4 : 2, I = new Uint8Array(Math.ceil(count * size / 4) * 4); MeshoptDecoder.decodeIndexBuffer(I.subarray(0, count * size), count, size, bin.subarray(at, at + len)); return new THREE.BufferAttribute(d.wide ? new Uint32Array(I.buffer, 0, count) : new Uint16Array(I.buffer, 0, count), 1); };
  g.setIndex(list(d.F, d.triangles * 3)); g.computeBoundingSphere(); g.computeBoundingBox();
  if (d.C) { const c = new THREE.BufferGeometry(); c.setAttribute('position', g.attributes.position); c.setAttribute('normal', g.attributes.normal); c.setIndex(list(d.C, d.coarse * 3)); c.boundingBox = g.boundingBox; c.boundingSphere = g.boundingSphere; g.userData.coarse = c; }      // the same shape with few triangles, for shadows and for finding what is pointed at
  return g;
}
// 0..65535 -> 0..1 as half floats (16-bit whole numbers cannot be filtered)
function halves(u16) { const out = new Uint16Array(u16.length), f = THREE.DataUtils.toHalfFloat; for (let i = 0; i < u16.length; i++) out[i] = f(u16[i] / 65535); return out; }
// three lamps in one picture and the sun in another -> one texture with four numbers
function merge(renderer, a, b) {
  const w = a.image.width, h = a.image.height, rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }), m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms: { a: { value: a }, b: { value: b } }, vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }', fragmentShader: 'uniform sampler2D a, b; void main() { ivec2 p = ivec2( gl_FragCoord.xy ); gl_FragColor = vec4( texelFetch( a, p, 0 ).rgb, texelFetch( b, p, 0 ).r ); }' });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); const q = new THREE.Mesh(g, m); q.frustumCulled = false; const was = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.render(q, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)); renderer.setRenderTarget(was); g.dispose(); m.dispose(); a.dispose(); b.dispose(); return rt.texture;
}

// ---- the drawer and the doors ----
class Drawer {
  constructor(entity, group, closedZ, travel) { Object.assign(this, { entity, group, closedZ, travel, value: 0 }); }
  set(v) { this.value = THREE.MathUtils.clamp(v, 0, 1); this.group.position.z = this.closedZ + this.value * this.travel; }
}
class Door {
  constructor(entity, pivot, sign, maxAngle) { Object.assign(this, { entity, pivot, sign, maxAngle, value: 0 }); }
  set(v) { this.value = THREE.MathUtils.clamp(v, 0, 1); this.pivot.rotation.y = this.sign * this.value * this.maxAngle; }
}

export function buildHouse(world, house) {
  world.scene.add(house.group); house.targets(world); const { drawer: dg, cupboard_door: cg, fridge_door: fg } = house.parts, room = house.group;
  const drawer = new Entity('drawer', dg, { kind: 'drawer', role: 'fixture', aoi: 'drawer', settle: 'none' }); world.add(drawer, room); { const d = new Drawer(drawer, dg, dg.position.z, 0.42); drawer.constraint = { type: 'prismatic', axis: new THREE.Vector3(0, 0, 1), length: 0.42, joint: d }; drawer.state.open = 0; world.articulated.push(d); drawer.interiorY = 0.742; for (const p of dg.children) if (p.userData.target && p.name.startsWith('drawer_bottom')) { world.addSupport(p, drawer); p.userData.supportOwner = drawer; } }
  const U = K.cupboard, zc = K.counterBack + U.depth, cupboard = new Entity('cupboard_door', cg, { kind: 'door', role: 'fixture', aoi: 'cupboard', settle: 'none' }); world.add(cupboard, room); { const d = new Door(cupboard, cg, -1, THREE.MathUtils.degToRad(105)); cupboard.constraint = { type: 'hinge', pivot: cg.position.clone(), radius: U.x1 - U.x0 - 0.04, sign: -1, maxAngle: d.maxAngle, joint: d }; world.articulated.push(d); cupboard.interior = { y: U.y0 + 0.018, x0: U.x0 + 0.03, x1: U.x1 - 0.03, z0: K.counterBack + 0.04, z1: zc - 0.06 }; }
  const F = K.fridge, fridge = new Entity('fridge_door', fg, { kind: 'door', role: 'fixture', aoi: 'fridge', settle: 'none' }); world.add(fridge, room); { const d = new Door(fridge, fg, -1, THREE.MathUtils.degToRad(110)); fridge.constraint = { type: 'hinge', pivot: fg.position.clone(), radius: F.x1 - F.x0 - 0.05, sign: -1, maxAngle: d.maxAngle, joint: d }; world.articulated.push(d); fridge.shelves = [0.558, 0.908, 1.228]; fridge.interior = { x0: F.x0 + 0.08, x1: F.x1 - 0.08, z0: K.counterBack + 0.08, z1: F.front - 0.1 }; }
  return { room, drawer, cupboard, fridge, house };
}
