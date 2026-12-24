// Draws the kitchen. The picture is the one three.js would make, but much of the work it would do for it is left out. The
// graphics processor is shared: with the webcam on, the networks that follow the hands wait while the kitchen is being drawn.
// (On a MacBook Pro the furnished room took 28 ms of graphics time per picture, and the hand tracker fell from 50 answers a
// second to 5.)
//
//   Shadows   everything that casts a shadow is copied once into a few batches, which each lamp draws with one call instead
//             of some 300; what can move is compared with its last pose before each picture
//   Glass     three.js draws the whole room a second time to have something to see through glass; here glass looks at a copy
//             of the picture, taken when everything else has been drawn
//   lamps     a lamp that does not reach a point (outside its cone, behind the surface, in shadow) is not worked out there
//   View      corners are darkened (ambient occlusion) at half size, from the depths the picture itself has left behind; and
//             the picture gets as many pixels as can be drawn in a fixed share of the time (tune, watch)
import * as THREE from 'three';

export const SHADOW = 5;      // the layer only the lamps' shadow cameras look at; whatever moves by itself (the hands) is on it too

// ---- lamps: patched into three.js's own lighting code before anything is compiled ----
{
  const C = THREE.ShaderChunk, behind = '\n\t\tif ( max( dot( geometryNormal, directLight.direction ), dot( geometryClearcoatNormal, directLight.direction ) ) <= 0.0 ) { directLight.visible = false; directLight.color = vec3( 0.0 ); }';
  C.lights_fragment_begin = C.lights_fragment_begin.replace(/get(Point|Spot|Directional)LightInfo\( [^;]*;/g, m => m + behind).replace(/\t\tRE_Direct\( directLight,/g, '\t\tif ( directLight.color.r + directLight.color.g + directLight.color.b > 0.0 ) RE_Direct( directLight,');
}

// ---- shadows ----
const FACES = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };      // which faces of a thing three.js draws into a shadow map
const solid = m => !m.alphaMap && !(m.map && m.alphaTest > 0) && !m.alphaToCoverage && !m.displacementMap;
const shown = o => { if (![o.material].flat().some(m => m.visible)) return false; for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };

export class Shadows {
  constructor(renderer, scene, world) {
    Object.assign(this, { renderer, scene, moving: [], batches: [], alone: [], had: true, first: true });
    const roots = new Set([...world.entities.values()].filter(e => e.grabbable || e.constraint).map(e => e.root)), moves = o => { for (let p = o; p; p = p.parent) if (roots.has(p)) return true; return false; };
    scene.updateMatrixWorld(true); const sets = new Map(); this.lamps = []; const casters = [];
    scene.traverse(o => { if (o.isLight && o.castShadow) this.lamps.push(o); else if (o.isMesh && o.castShadow && o.layers.mask === 1) casters.push(o); });
    for (const o of casters) {
      const M = [o.material].flat(); if (o.isSkinnedMesh || o.isInstancedMesh || o.customDepthMaterial || !M.every(solid)) { o.layers.enable(SHADOW); this.alone.push(o); continue; }      // leaves cut out of a picture: drawn as before
      const m = moves(o); if (!m && !shown(o)) continue;
      const F = M.map(m => m.shadowSide ?? FACES[m.side]); let side = F.every(f => f === F[0]) ? F[0] : THREE.DoubleSide; if (o.matrixWorld.determinant() < 0) side = FACES[side];
      sets.has(side) || sets.set(side, []); sets.get(side).push({ mesh: o, moves: m });
    }
    for (const [side, list] of sets) {
      const geo = new Map(); let nv = 0, ni = 0; for (const { mesh: { geometry: g } } of list) if (!geo.has(g)) { geo.set(g, -1); nv += g.attributes.position.count; ni += (g.index || g.attributes.position).count; }
      const B = new THREE.BatchedMesh(list.length, nv, ni, new THREE.MeshBasicMaterial({ shadowSide: side })); for (const g of geo.keys()) geo.set(g, B.addGeometry(bare(g)));
      for (const it of list) { it.batch = B; it.id = B.addInstance(geo.get(it.mesh.geometry)); B.setMatrixAt(it.id, it.mesh.matrixWorld); if (it.moves) { it.last = Float64Array.from(it.mesh.matrixWorld.elements); it.shown = shown(it.mesh); B.setVisibleAt(it.id, it.shown); this.moving.push(it); } }
      Object.assign(B, { castShadow: true, frustumCulled: false, sortObjects: false, matrixAutoUpdate: false, name: 'shadows' }); B.userData.noAOI = B.userData.shadowOnly = true; B.layers.set(SHADOW); scene.add(B); this.batches.push(B);
    }
    this.live = this.lamps.filter(l => l.shadow.autoUpdate); for (const l of this.lamps) { l.shadow.camera.layers.set(SHADOW); l.shadow.autoUpdate = false; l.shadow.needsUpdate = true; }      // the others (`bake` in room.js) are drawn once and kept
  }
  // Before each picture. hands: is a hand in view?
  update(hands) {
    this.scene.updateMatrixWorld(); let moved = this.first || hands || this.had; this.first = false; this.had = hands;
    for (const it of this.moving) {
      const v = shown(it.mesh), e = it.mesh.matrixWorld.elements, q = it.last; let same = v === it.shown; if (v && same) for (let i = 0; i < 16; i++) if (e[i] !== q[i]) { same = false; break; } if (same) continue;
      moved = true; it.shown = v; it.batch.setVisibleAt(it.id, v); if (v) { q.set(e); it.batch.setMatrixAt(it.id, it.mesh.matrixWorld); }
    }
    if (moved) for (const l of this.live) l.shadow.needsUpdate = true;
  }
  // back to three.js's own way
  release() { for (const l of this.live) l.shadow.autoUpdate = true; for (const l of this.lamps) { l.shadow.camera.layers.set(0); l.shadow.needsUpdate = true; } for (const o of this.alone) o.layers.disable(SHADOW); for (const B of this.batches) { this.scene.remove(B); B.dispose(); } }
}
// only the shape, as plain numbers (scans come with packed ones)
function bare(g) {
  const p = g.attributes.position, n = p.count, P = new Float32Array(3 * n), I = new Uint32Array((g.index || p).count); for (let i = 0; i < n; i++) { P[3 * i] = p.getX(i); P[3 * i + 1] = p.getY(i); P[3 * i + 2] = p.getZ(i); } for (let i = 0; i < I.length; i++) I[i] = g.index ? g.index.getX(i) : i;
  const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.BufferAttribute(P, 3)); b.setIndex(new THREE.BufferAttribute(I, 1)); b.computeBoundingBox(); b.computeBoundingSphere(); return b;
}

// ---- glass ----
// Every see-through material keeps three.js's own refraction code but is told to look at our copy of the picture. Glass does
// not see other glass (nor did it before). Film with two sides (the bread bag) is drawn as two things, the far side first.
class Glass {
  constructor(renderer, scene) {
    Object.assign(this, { r: renderer, map: { value: null }, size: { value: new THREE.Vector2(1, 1) }, mats: new Map(), from: null, order: [], pairs: [], far: new Map() }); const all = [];
    scene.traverse(o => { if (o.isMesh && [o.material].flat().some(m => m.transmission > 0)) all.push(o); });
    for (const o of all) {
      if (o.material.side === THREE.DoubleSide && o.material.depthWrite === false) { const m = o.material, back = new THREE.Mesh(o.geometry, this.far.get(m) || this.far.set(m, Object.assign(m.clone(), { side: THREE.BackSide })).get(m)); back.userData.noAOI = true; back.receiveShadow = o.receiveShadow; back.renderOrder = -2; o.add(back); this.pairs.push([o, back]); this.adopt(back.material); this.adopt(m, { side: THREE.FrontSide, opacity: 0.6 * m.opacity, depthWrite: true }); }      // (its depth is what lets its folds be darkened)
      else for (const m of [o.material].flat()) if (m.transmission > 0) this.adopt(m);
      if (o.renderOrder === 0) { o.renderOrder = -1; this.order.push(o); }      // before everything else that is drawn on top
    }
  }
  adopt(m, more = {}) {
    if (this.mats.has(m)) return; const own = { transmission: { value: m.transmission }, thickness: { value: m.thickness }, attenuationDistance: { value: m.attenuationDistance }, attenuationColor: { value: m.attenuationColor }, transmissionSamplerMap: this.map, transmissionSamplerSize: this.size };
    const now = { ...more, transmission: 0, transparent: true, forceSinglePass: true, defines: { ...m.defines, USE_TRANSMISSION: '' }, onBeforeCompile: s => { Object.assign(s.uniforms, own); }, onBeforeRender: () => { if (this.from) this.look(); } }; this.mats.set(m, Object.fromEntries(Object.keys(now).map(k => [k, m[k]]))); Object.assign(m, now, { needsUpdate: true });
  }
  resize(w, h) { this.copy?.dispose(); this.copy = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); this.r.initRenderTarget(this.copy); this.map.value = this.copy.texture; this.size.value.set(w, h); }
  // before the scene is drawn into rt
  ready(rt) { this.from = rt; for (const [o, back] of this.pairs) if (back.geometry !== o.geometry) back.geometry = o.geometry; }
  look() {
    const { r, copy } = this, gl = r.getContext(), S = r.state, a = r.properties.get(this.from), into = a.__webglMultisampledFramebuffer || a.__webglFramebuffer; this.from = null;
    S.bindFramebuffer(gl.READ_FRAMEBUFFER, into); S.bindFramebuffer(gl.DRAW_FRAMEBUFFER, r.properties.get(copy).__webglFramebuffer); gl.blitFramebuffer(0, 0, copy.width, copy.height, 0, 0, copy.width, copy.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    S.bindFramebuffer(gl.READ_FRAMEBUFFER, null); S.bindFramebuffer(gl.DRAW_FRAMEBUFFER, into); S.bindTexture(gl.TEXTURE_2D, r.properties.get(copy.texture).__webglTexture); gl.generateMipmap(gl.TEXTURE_2D); S.unbindTexture();
  }
  release() { for (const [m, was] of this.mats) Object.assign(m, was, { needsUpdate: true }); for (const [o, back] of this.pairs) o.remove(back); for (const o of this.order) o.renderOrder = 0; this.copy?.dispose(); }
}

// ---- the picture ----
const VERT = 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }';
const DEPTH = `uniform highp sampler2D tDepth; uniform vec2 uFull, uHalf; uniform vec4 uCam;      // uCam: 1 / projection x, 1 / projection y, near, far
  float away( float d ) { return uCam.z * uCam.w / ( uCam.w - d * ( uCam.w - uCam.z ) ); }
  float away( ivec2 p ) { return away( texelFetch( tDepth, clamp( p, ivec2( 0 ), ivec2( uFull ) - 1 ), 0 ).r ); }
  vec3 place( vec2 px, float z ) { return vec3( ( px / uFull * 2.0 - 1.0 ) * uCam.xy * z, - z ); }`;
// How much of the light from all around reaches a point past what stands within RADIUS of it (Jimenez et al. 2016), for every
// second pixel in x and y: two slices through the point, four steps to either side. Turned a little from pixel to pixel in a
// 4 x 4 pattern, which SMOOTH averages out again without crossing edges.
const AROUND = `${DEPTH}
  #define RADIUS 0.12
  void main() {
    ivec2 c = ivec2( gl_FragCoord.xy ) * 2; float z = away( c ); if ( z > 0.98 * uCam.w ) { gl_FragColor = vec4( 1.0, z, 0.0, 1.0 ); return; }
    vec2 pc = vec2( c ) + 0.5; vec3 P = place( pc, z ), V = normalize( - P ); float l = away( c - ivec2( 1, 0 ) ), r = away( c + ivec2( 1, 0 ) ), b = away( c - ivec2( 0, 1 ) ), t = away( c + ivec2( 0, 1 ) );
    vec3 dx = abs( l - z ) < abs( r - z ) ? P - place( pc - vec2( 1.0, 0.0 ), l ) : place( pc + vec2( 1.0, 0.0 ), r ) - P, dy = abs( b - z ) < abs( t - z ) ? P - place( pc - vec2( 0.0, 1.0 ), b ) : place( pc + vec2( 0.0, 1.0 ), t ) - P, N = normalize( cross( dx, dy ) );
    float reach = min( RADIUS / ( z * uCam.y * 2.0 ) * uFull.y, 0.3 * uFull.y ), seen = 0.0; if ( reach < 3.0 ) { gl_FragColor = vec4( 1.0, z, 0.0, 1.0 ); return; }
    ivec2 k = ivec2( gl_FragCoord.xy ) & 3; float turn = float( ( ( ( k.x + k.y ) & 3 ) << 2 ) + ( k.x & 3 ) ) / 16.0, shift = float( ( k.y - k.x ) & 3 ) * 0.25 + 0.125;
    for ( int s = 0; s < 2; s ++ ) {
      float a = ( float( s ) + turn ) * 1.5707963; vec2 w = vec2( cos( a ), sin( a ) ); vec3 D = vec3( w, 0.0 ), O = D - dot( D, V ) * V, A = normalize( cross( O, V ) ), Q = N - A * dot( N, A );
      float len = max( length( Q ), 1e-4 ), cn = clamp( dot( Q, V ) / len, 0.0, 1.0 ), n = sign( dot( O, Q ) ) * acos( cn ), low0 = cos( n + 1.5707963 ), low1 = cos( n - 1.5707963 ), h0 = low0, h1 = low1;
      for ( int i = 0; i < 4; i ++ ) {
        float f = ( float( i ) + shift ) / 4.0; vec2 o = w * max( f * f * reach, float( i ) + 1.5 ); ivec2 p0 = ivec2( pc + o ), p1 = ivec2( pc - o );
        vec3 e0 = place( vec2( p0 ) + 0.5, away( p0 ) ) - P, e1 = place( vec2( p1 ) + 0.5, away( p1 ) ) - P; float d0 = length( e0 ), d1 = length( e1 );
        h0 = max( h0, mix( low0, dot( e0, V ) / d0, clamp( 2.0 - 2.0 * d0 / RADIUS, 0.0, 1.0 ) ) ); h1 = max( h1, mix( low1, dot( e1, V ) / d1, clamp( 2.0 - 2.0 * d1 / RADIUS, 0.0, 1.0 ) ) );
      }
      float H0 = - acos( clamp( h1, -1.0, 1.0 ) ), H1 = acos( clamp( h0, -1.0, 1.0 ) ), sn = sin( n ); seen += len * ( 2.0 * cn + 2.0 * ( H0 + H1 ) * sn - cos( 2.0 * H0 - n ) - cos( 2.0 * H1 - n ) ) * 0.25;
    }
    gl_FragColor = vec4( clamp( seen * 0.5, 0.0, 1.0 ), z, 0.0, 1.0 );
  }`;
const SMOOTH = `uniform sampler2D tAO; uniform vec2 uHalf;
  void main() {
    ivec2 c = ivec2( gl_FragCoord.xy ), top = ivec2( uHalf ) - 1; float z = texelFetch( tAO, c, 0 ).g, sum = 0.0, all = 0.0;
    for ( int y = -2; y < 2; y ++ ) for ( int x = -2; x < 2; x ++ ) { vec2 a = texelFetch( tAO, clamp( c + ivec2( x, y ), ivec2( 0 ), top ), 0 ).rg; float w = max( 1e-4, 1.0 - abs( a.g - z ) / ( 0.02 * z ) ); sum += w * a.r; all += w; }
    gl_FragColor = vec4( sum / all, z, 0.0, 1.0 );
  }`;
// Corners darkened (taking the nearest of the half-size values that lie at the same depth), then three.js's tone curve
const FINISH = `uniform sampler2D tColor;
  #ifdef CORNERS
  ${DEPTH}
  uniform sampler2D tAO; uniform float uCorners;
  float corners() {
    ivec2 px = ivec2( gl_FragCoord.xy ), top = ivec2( uHalf ) - 1; float z = away( px ), sum = 0.0, all = 0.0; vec2 p = vec2( px ) * 0.5 + 0.5; ivec2 b = ivec2( p ); vec2 f = p - vec2( b );
    for ( int i = 0; i < 4; i ++ ) { ivec2 o = ivec2( i & 1, i >> 1 ); vec2 a = texelFetch( tAO, clamp( b + o, ivec2( 0 ), top ), 0 ).rg, m = mix( 1.0 - f, f, vec2( o ) ); float w = ( m.x * m.y + 0.01 ) * max( 1e-3, 1.0 - abs( a.g - z ) / ( 0.02 * z ) ); sum += w * a.r; all += w; }
    return mix( 1.0, sum / all, uCorners );
  }
  #endif
  void main() {
    gl_FragColor = vec4( texelFetch( tColor, ivec2( gl_FragCoord.xy ), 0 ).rgb, 1.0 );
    #ifdef CORNERS
    gl_FragColor.rgb *= corners();
    #endif
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb += ( fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5 ) / 255.0;      // no steps in the plain walls
  }`;
const SMALL = 'uniform sampler2D tColor; uniform vec2 uTo; void main() { vec3 s = vec3( 0.0 ); for ( int y = 0; y < 5; y ++ ) for ( int x = 0; x < 5; x ++ ) s += min( texture2D( tColor, ( floor( gl_FragCoord.xy ) + ( vec2( x, y ) + 0.5 ) / 5.0 ) / uTo ).rgb, 1.0 ); gl_FragColor = vec4( s / 25.0, 1.0 ); }';
const FRAME = 1000 / 60, least = top => (top > 1.5 ? 1.1 : Math.min(top, 0.85)), part = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(p * a.length)];      // FRAME: one refresh (ms); least: fewest screen pixels per CSS pixel

export class View {
  // corners: ambient occlusion; top: most screen pixels per CSS pixel
  constructor(renderer, scene, camera, { corners = true, top = 1 } = {}) {
    Object.assign(this, { r: renderer, scene, camera, corners, top, ratio: renderer.getPixelRatio(), ms: null, T: [], ticks: [], every: 1 }); const gl = renderer.getContext();
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.asked = []; this.idle = []; this.n = 0;
    const u = this.u = { tColor: { value: null }, tDepth: { value: null }, tAO: { value: null }, uFull: { value: new THREE.Vector2() }, uHalf: { value: new THREE.Vector2() }, uCam: { value: new THREE.Vector4() }, uCorners: { value: 0.85 }, uTo: { value: new THREE.Vector2() } };
    const mat = (fragmentShader, o = {}) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, ...o });
    this.m = { around: mat(AROUND), smooth: mat(SMOOTH), finish: mat(FINISH, { toneMapped: true, defines: corners ? { CORNERS: '' } : {} }), small: mat(SMALL) };
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); this.quad = new THREE.Mesh(g, this.m.finish); this.quad.frustumCulled = false; this.eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.glass = new Glass(renderer, scene); this.size();
  }
  // after a change of the window or of `ratio`
  size(ratio = this.ratio) {
    const { r, u } = this; this.ratio = ratio; this.drawn = false; r.setPixelRatio(ratio); r.setSize(innerWidth, innerHeight); const w = r.domElement.width, h = r.domElement.height, W = Math.ceil(w / 2), H = Math.ceil(h / 2);
    this.rt?.depthTexture.dispose(); this.rt?.dispose(); this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, minFilter: THREE.LinearFilter }); this.rt.depthTexture = new THREE.DepthTexture(w, h); this.rt.resolveDepthBuffer = this.corners; this.rt.storeMultisampledDepthBuffer = false; this.glass.resize(w, h);
    this.ao?.forEach(t => t.dispose()); this.ao = this.corners ? [0, 1].map(() => new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })) : null;
    u.uFull.value.set(w, h); u.uHalf.value.set(W, H); u.tColor.value = this.rt.texture; u.tDepth.value = this.rt.depthTexture;
  }
  pass(m, to) { this.quad.material = m; this.r.setRenderTarget(to); this.r.render(this.quad, this.eye); }
  render(timed = this.n % 4 === 0) {
    const { r, scene, camera, u, ao, m } = this; this.n++; if (timed) this.ask();
    r.setRenderTarget(this.rt); this.glass.ready(this.rt); r.render(scene, camera); this.glass.from = null;
    if (this.corners) { const P = camera.projectionMatrix.elements; u.uCam.value.set(1 / P[0], 1 / P[5], camera.near, camera.far); this.pass(m.around, ao[0]); u.tAO.value = ao[0].texture; this.pass(m.smooth, ao[1]); u.tAO.value = ao[1].texture; }
    this.pass(m.finish, null); this.drawn = true; if (timed) this.asked_();
  }
  // the picture just drawn, small (for the saliency map): averaged, before the tone curve, as it always was for this
  small(to) { this.u.uTo.value.set(to.width, to.height); const was = this.r.getRenderTarget(); this.pass(this.m.small, to); this.r.setRenderTarget(was); }
  // Does it draw at all? A driver that cannot draw into the half-float picture does not say so but leaves it black.
  works() { if (!this.drawn) this.render(false); const t = new THREE.WebGLRenderTarget(32, 18), px = new Uint8Array(32 * 18 * 4); this.small(t); this.r.readRenderTargetPixels(t, 0, 0, 32, 18, px); t.dispose(); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return s / (32 * 18 * 3) > 4; }

  // ---- how long it takes ----
  ask() { if (!this.ext || this.asked.length > 8) return; const gl = this.r.getContext(); this.q = this.idle.pop() || gl.createQuery(); gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.q); }
  asked_() {
    if (this.q) { this.r.getContext().endQuery(this.ext.TIME_ELAPSED_EXT); this.asked.push(this.q); this.q = null; } if (this.ext || this.waiting) return;
    const gl = this.r.getContext(), f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), t = performance.now(); gl.flush(); this.waiting = true;      // Safari and Firefox do not tell: the time until all that was asked for is done
    const see = () => { const d = performance.now() - t, st = gl.clientWaitSync(f, 0, 0); if (st === gl.TIMEOUT_EXPIRED && d < 200) { setTimeout(see, 1); return; } gl.deleteSync(f); this.waiting = false; this.T.push(d); }; setTimeout(see, 1);
  }
  read() { const gl = this.r.getContext(), out = []; while (this.asked.length && gl.getQueryParameter(this.asked[0], gl.QUERY_RESULT_AVAILABLE)) { const q = this.asked.shift(); if (!gl.getParameter(this.ext.GPU_DISJOINT_EXT)) out.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); this.idle.push(q); } return out; }
  // ms of graphics time for one picture, one of the quicker of n. Where the browser does not tell: the time until a pixel can be
  // read back, less most of what the script itself took
  async time(n) {
    const gl = this.r.getContext(), px = new Uint8Array(4), T = [], rest = () => new Promise(ok => setTimeout(ok, 0)); this.read();
    for (let i = 0; i < n; i++) { const t = performance.now(); this.render(!!this.ext); const own = performance.now() - t; if (this.ext) gl.flush(); else { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); T.push(performance.now() - t - 0.7 * own); } await rest(); if (this.ext) T.push(...this.read()); }
    for (let k = 0; this.ext && this.asked.length && k < 200; k++) { await new Promise(ok => setTimeout(ok, 4)); T.push(...this.read()); }
    const s = T.slice(2).sort((a, b) => a - b); return s.length ? s[s.length >> 2] : null;
  }
  // A graphics processor that has had little to do runs at a fraction of its speed and takes some tenths of a second to get
  // going. This keeps it busy for so long, without letting it fall behind.
  async wake(ms = 400) {
    const gl = this.r.getContext(), end = performance.now() + ms, sent = [], over = f => { const st = gl.clientWaitSync(f, 0, 0); return st !== gl.TIMEOUT_EXPIRED; };
    while (performance.now() < end) { this.render(false); for (let k = 0; k < 4; k++) { if (this.ao) { this.pass(this.m.around, this.ao[0]); this.pass(this.m.smooth, this.ao[1]); } else this.pass(this.m.finish, null); } sent.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)); gl.flush(); while (sent.length > 1 && performance.now() < end + 1000) { await new Promise(ok => setTimeout(ok, 0)); if (over(sent[0])) gl.deleteSync(sent.shift()); } }
    sent.forEach(f => gl.deleteSync(f));
  }
  // `top` pixels per CSS pixel if they can be drawn in `budget` ms, or else as many as can with some room to spare, unless fewer
  // hardly save any time. Behind the loading screen, once the graphics processor is awake.
  async tune(budget) {
    this.budget = budget; const low = least(this.top), tries = []; let p = this.top; this.size(p); this.render(false); this.r.getContext().finish(); const t = performance.now(); this.render(false); const px = new Uint8Array(4); this.r.getContext().readPixels(0, 0, 1, 1, this.r.getContext().RGBA, this.r.getContext().UNSIGNED_BYTE, px); const once = performance.now() - t;
    if (once > 600) { this.size(low); return { pixelRatio: +low.toFixed(2), software: true, once: Math.round(once) }; }      // no graphics processor at all
    await this.wake();
    for (let k = 0; k < 5; k++) { const ms = await this.time(k ? 9 : 12); if (ms === null) break; this.ms = ms; tries.push([+p.toFixed(2), +ms.toFixed(1)]); const b = tries.at(-2); if (b && ms > b[1] * (0.5 + 0.5 * (p / b[0]) ** 2)) { this.size(p = b[0]); this.ms = b[1]; break; } if (ms <= budget || p <= low) break; p = Math.max(low, p * Math.min(0.95, Math.sqrt(0.65 * budget / ms))); this.size(p); }
    if (this.share && this.ms) this.every = this.takes(this.ms); this.pace_ = { wait: this.every > 1 ? 30 : 6 };
    return { pixelRatio: +p.toFixed(2), refreshes: this.every, gpu_ms: this.ms && +this.ms.toFixed(1), tries };
  }
  // how many refreshes of 1/60 s a picture of so many ms may take up, if it is to have `share` of the time
  takes(ms) { return Math.min(3, Math.max(1, Math.ceil(ms / this.share / FRAME - 0.1))); }
  // While it runs, once a second. If a picture takes long, even in the quicker ones, and other things have to wait, it gets fewer
  // pixels after four such seconds, and gets them back when there has been room to spare for a while.
  watch(now) {
    if (this.ext) this.T.push(...this.read()); if (now - (this.t0 ??= now) < 1000) return null; this.t0 = now; const T = this.T.splice(0), K = this.ticks.splice(0); if (T.length < 4 || !this.budget) return null;
    const ms = this.ms = part(T, 0.5), quick = part(T, 0.25), x = quick / this.budget, tick = K.length > 8 ? part(K, 0.5) : 0, trouble = Math.max((this.hands?.() || 0) / 30, tick / 22), low = least(this.top), was = [this.ratio, this.every], C = this.count ||= [0, 0, 5];
    C[0] = x > 1.4 && (trouble > 1 || !tick) ? C[0] + 1 : 0; C[1] = x < 0.6 && this.ratio < this.top ? C[1] + 1 : 0;
    if (C[0] > 3 && this.ratio > low) { this.size(Math.max(low, this.ratio * 0.88)); C[0] = 0; C[2] = Math.min(80, 2 * C[2]); } else if (C[1] > C[2]) { this.size(Math.min(this.top, this.ratio / 0.88)); C[1] = 0; }
    if (this.share) this.pace(quick, trouble);
    return was[0] !== this.ratio || was[1] !== this.every ? { pixelRatio: +this.ratio.toFixed(2), refreshes: this.every, gpu_ms: +ms.toFixed(1), hands_ms: +(this.hands?.() || 0).toFixed(1) } : null;
  }
  // With webcam hands: a picture at every refresh, or at every second or third to leave room for the networks that follow the
  // hands. How long a picture takes says little about that, because a graphics processor with little to do slows down until its
  // work just fits. So it goes by results (`trouble`, above 1): the hands' answers take too long, or refreshes come late. Then there are
  // fewer pictures, unless that turns out not to help. More pictures are tried again after a while, which doubles each time it fails.
  pace(quick, trouble) {
    const P = this.pace_ ||= { wait: 6 }, longer = () => { P.wait = Math.min(240, 2 * P.wait); }, set = (e, up = false) => { this.every = e; Object.assign(P, { n: 0, bad: 0, good: 0, least: Infinity, up }); };
    if (P.n === undefined) Object.assign(P, { n: 0, bad: 0, good: 0, least: Infinity, up: false, before: 0, off: 0, ban: 30 }); P.n++; if (P.off > 0) P.off--; if (P.n < 2) return;      // the first second after a change does not count
    P.least = Math.min(P.least, quick); P.bad = trouble > 1.1 ? P.bad + 1 : 0; P.good = trouble < 0.9 ? P.good + 1 : 0; if (P.up && P.n > 12) { P.up = false; P.wait = 6; }
    if (P.before) { if (P.n < 4) return; const helped = trouble < Math.max(1, 0.85 * P.before); P.before = 0; if (!helped) { P.off = P.ban; P.ban = Math.min(240, 2 * P.ban); set(this.every - 1); return; } P.ban = 30; }
    const need = this.takes(P.least); if (P.n > 3 && need > this.every) { longer(); set(need); }      // even the quickest pictures take too much of the time
    else if (P.bad > 2 && this.every < 3 && !P.off && P.least > 0.1 * this.every * FRAME) { if (P.up) longer(); set(this.every + 1); P.before = trouble; }
    else if (this.every > 1 && P.good > P.wait) set(this.every - 1, true);
  }
  // Is it time for a picture?
  due(now) { const d = now - (this.seen ?? now); this.seen = now; if (d > 0 && d < 250) this.ticks.push(d); if (now - (this.at ?? -1e9) < this.every * FRAME - 5) return false; this.at = now; return true; }
  release() { this.glass.release(); this.rt.dispose(); this.ao?.forEach(t => t.dispose()); }
}
