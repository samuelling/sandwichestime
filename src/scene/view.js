// Draws the kitchen. The still parts bring their light with them (light.js), so what is left to do for each picture is the light
// that things which move take away, mirror or let through:
//
//   Movers    everything that can move, copied once into one batch, which the passes below draw with one call instead of 100
//   before    how far away things are, at half size, and from each lamp's place what stands in its way
//   past      how much of each broad lamp and of the light from all around every point sees past the things that move: soft
//             shadows (Fernando 2005) and ambient occlusion (Jimenez et al. 2016), at half size, smoothed
//   below     what the polished worktop mirrors
//   Glass     three.js draws the whole room a second time to have something to see through glass; here glass looks at a copy
//             of the picture, taken when everything else has been drawn
//   View      all of that, the glow around lamps and the film curve; and the picture gets as many pixels as can be drawn in a
//             fixed share of the time (tune, watch). The graphics processor is shared: with the webcam on, the networks that
//             follow the hands wait while the kitchen is being drawn.
import * as THREE from 'three';
import { LIGHT, withLight, CURVE } from './light.js';

export const SHADOW = 5;      // the layer of what moves, as the passes before the picture see it: the batch, and the hands
export const MOVES = 7; const STILL = 6;   // the things that move themselves, for the worktop's mirror image; and the still parts, for the distances
const shown = o => { if (![o.material].flat().some(m => m.visible)) return false; for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
const clear = m => m.transparent || m.transmission > 0 || m.userData.film;      // see-through: casts no shadow, hides nothing

// ---- what moves ----
export class Movers {
  constructor(renderer, scene, world) {
    Object.assign(this, { renderer, scene, moving: [], alone: [], had: true, first: true });
    const roots = new Map([...world.entities.values()].filter(e => e.grabbable || e.constraint).map(e => [e.root, e])), owner = o => { for (let p = o; p; p = p.parent) if (roots.has(p)) return roots.get(p); return null; };
    scene.updateMatrixWorld(true); const list = [];
    scene.traverse(o => {
      if (!o.isMesh || o.userData.target || o.userData.drawOnly || o.userData.noShadow) { if (o.userData.drawOnly && o.userData.house && !clear(o.material)) o.layers.enable(STILL); return; }
      const e = owner(o); if (!e || o.layers.mask !== 1 || !o.castShadow) return; o.layers.enable(MOVES); const M = [o.material].flat(); if (M.every(clear)) return;
      if (o.isSkinnedMesh || o.isInstancedMesh) { o.layers.enable(SHADOW); this.alone.push(o); return; } list.push(o);
    });
    const geo = new Map(); let nv = 0, ni = 0; for (const { geometry: g } of list) if (!geo.has(g)) { const b = bare(g.userData.coarse || g); geo.set(g, b); nv += b.attributes.position.count; ni += b.index.count; }
    const B = this.batch = new THREE.BatchedMesh(Math.max(1, list.length), Math.max(3, nv), Math.max(3, ni), new THREE.MeshBasicMaterial()); for (const [g, b] of geo) geo.set(g, B.addGeometry(b));
    for (const mesh of list) { const id = B.addInstance(geo.get(mesh.geometry)), it = { mesh, id, last: Float64Array.from(mesh.matrixWorld.elements), shown: shown(mesh) }; B.setMatrixAt(id, mesh.matrixWorld); B.setVisibleAt(id, it.shown); this.moving.push(it); }
    Object.assign(B, { frustumCulled: false, sortObjects: false, perObjectFrustumCulled: false, matrixAutoUpdate: false, name: 'movers' }); B.userData.noAOI = B.userData.drawOnly = true; B.layers.set(SHADOW); scene.add(B);
  }
  // Before each picture. hands: is a hand in view? -> has anything moved?
  update(hands) {
    this.scene.updateMatrixWorld(); let moved = this.first || hands || this.had; this.first = false; this.had = hands;
    for (const it of this.moving) {
      const v = shown(it.mesh), e = it.mesh.matrixWorld.elements, q = it.last; let same = v === it.shown; if (v && same) for (let i = 0; i < 16; i++) if (e[i] !== q[i]) { same = false; break; } if (same) continue;
      moved = true; it.shown = v; this.batch.setVisibleAt(it.id, v); if (v) { q.set(e); this.batch.setMatrixAt(it.id, it.mesh.matrixWorld); }
    }
    return this.moved = moved;
  }
  release() { this.scene.remove(this.batch); this.batch.dispose(); for (const o of this.alone) o.layers.disable(SHADOW); }
}
// only the shape, as plain numbers (scans come with packed ones), without the points no triangle uses
function bare(g) {
  const p = g.attributes.position, q = g.attributes.normal, ix = g.index, count = (ix || p).count, I = new Uint32Array(count), at = new Int32Array(p.count).fill(-1), P = [], N = []; let n = 0;
  for (let k = 0; k < count; k++) { const i = ix ? ix.getX(k) : k; if (at[i] < 0) { at[i] = n++; P.push(p.getX(i), p.getY(i), p.getZ(i)); if (q) N.push(q.getX(i), q.getY(i), q.getZ(i)); else N.push(0, 1, 0); } I[k] = at[i]; }
  const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); b.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); b.setIndex(new THREE.BufferAttribute(I, 1)); b.computeBoundingBox(); b.computeBoundingSphere(); return b;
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
    const now = { ...more, transmission: 0, transparent: true, forceSinglePass: true, defines: { ...m.defines, USE_TRANSMISSION: '' }, onBeforeCompile: s => { withLight(s); Object.assign(s.uniforms, own); }, onBeforeRender: () => { if (this.from) this.look(); } }; this.mats.set(m, Object.fromEntries(Object.keys(now).map(k => [k, m[k]]))); Object.assign(m, now, { needsUpdate: true });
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
// any mesh, of the batch or skinned: P is the place in the world, N the normal
const SHAPE = (body, pars = '') => `${pars}
  #include <common>
  #include <batching_pars_vertex>
  #include <skinning_pars_vertex>
  void main() {
    #include <batching_vertex>
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    vec4 P = vec4( transformed, 1.0 ); vec3 N = objectNormal;
    #ifdef USE_BATCHING
      P = batchingMatrix * P; N = mat3( batchingMatrix ) * N;
    #endif
    #ifdef USE_INSTANCING
      P = instanceMatrix * P; N = mat3( instanceMatrix ) * N;
    #endif
    P = modelMatrix * P; N = mat3( modelMatrix ) * N; ${body}
  }`;
const NEAR_V = SHAPE('vec4 v = viewMatrix * P; vZ = - v.z; vN = mat3( viewMatrix ) * N; gl_Position = projectionMatrix * v;', 'varying float vZ; varying vec3 vN;');
const NEAR_F = 'varying float vZ; varying vec3 vN; uniform float uMoves; void main() { vec3 n = normalize( vN ); if ( ! gl_FrontFacing ) n = - n; gl_FragColor = vec4( vZ, uMoves, n.xy ); }';
// from a lamp's place: how far away things are (m). uKind 0: a window, seen from its middle; 1: the strip under the shelf, a line:
// across the picture runs the line itself, upwards the angle around it
const LAMP_V = SHAPE(`if ( uKind < 0.5 ) { gl_Position = uSee * P; vZ = gl_Position.w; vUp = 1.0; }
    else { vec2 q = vec2( uLine.y - P.y, P.z - uLine.z ); vZ = length( q ); vUp = q.x; gl_Position = vec4( ( P.x - uLine.x ) / uLine.w, atan( q.y, max( q.x, 0.005 ) ) - 0.42, vZ - 1.0, 1.0 ); }`, 'varying float vZ, vUp; uniform float uKind; uniform mat4 uSee; uniform vec4 uLine;');
const LAMP_F = 'varying float vZ, vUp; void main() { if ( vUp < 0.01 ) discard; gl_FragColor = vec4( vZ, 0.0, 0.0, 1.0 ); }';
// Past the moving things to a lamp, from P: first some look for what is in the way and how near it is, then the others see how much of the
// lamp it hides (percentage-closer soft shadows, Fernando 2005). LOOK and TAKE: how many. TILES: the lamps' pictures lie side by side in one.
const PASTLAMPS = `uniform highp sampler2D tSky, tSide, tStrip; uniform mat4 uSkyAt, uSideAt; uniform vec4 uLine; uniform vec3 uWide;      // uWide: half the size of a lamp, times how much its map magnifies
  float far_( int k, vec2 uv ) {
    #ifdef TILES
      return texture2D( tSky, vec2( ( clamp( uv.x, 0.004, 0.996 ) + float( k ) ) / 3.0, uv.y ) ).r;
    #else
      return k == 0 ? texture2D( tSky, uv ).r : ( k == 1 ? texture2D( tSide, uv ).r : texture2D( tStrip, uv ).r );
    #endif
  }
  vec2 disc( float i, float n, float a ) { float r = sqrt( ( i + 0.5 ) / n ), t = i * 2.3999632 + a; return vec2( cos( t ), sin( t ) ) * r; }
  float window( int k, mat4 see, vec3 P, float wide, float a, float bias ) {
    vec4 q = see * vec4( P, 1.0 ); if ( q.w < 0.12 ) return 1.0; vec2 uv = q.xy / q.w; if ( any( lessThan( uv, vec2( 0.0 ) ) ) || any( greaterThan( uv, vec2( 1.0 ) ) ) ) return 1.0;
    float far = q.w - bias, reach = min( wide * ( 1.0 / max( q.w - 0.5, 0.2 ) - 1.0 / q.w ), 0.16 ), sum = 0.0, n = 0.0, N = float( LOOK ), M = float( TAKE );
    for ( int i = 0; i < LOOK; i ++ ) { float f = sqrt( ( float( i ) + 0.5 ) / N ), z = far_( k, uv + disc( float( i ), N, a ) * reach * f * f * f ); if ( z < far ) { sum += z; n += 1.0; } } if ( n == 0.0 ) return 1.0;
    float r = max( wide * ( 1.0 / max( sum / n, 0.15 ) - 1.0 / q.w ), 0.0025 ), hid = 0.0; for ( int i = 0; i < TAKE; i ++ ) hid += step( far_( k, uv + disc( float( i ), M, a + 1.0 ) * r ), far ); return 1.0 - hid / M;
  }
  float strip( vec3 P, float a, float bias ) {
    vec2 q = vec2( uLine.y - P.y, P.z - uLine.z ); float d = length( q ), v = ( atan( q.y, q.x ) - 0.42 ) * 0.5 + 0.5, far = d - bias, N = float( LOOK ), M = float( TAKE ); if ( q.x < 0.02 || v > 1.0 || v < 0.0 ) return 1.0;
    float sum = 0.0, n = 0.0, x0 = ( P.x - uLine.x ) / uLine.w; for ( int i = 0; i < LOOK; i ++ ) { float l = ( fract( ( float( i ) + a * 0.159 ) / N ) * 2.0 - 1.0 ) * uWide.z, s = 0.45 * fract( float( i ) * 0.618 + 0.13 ); float z = far_( 2, vec2( mix( x0, l, s ) * 0.5 + 0.5, v + ( fract( float( i ) * 0.37 ) - 0.5 ) * 0.012 ) ); if ( z < far ) { sum += z; n += 1.0; } } if ( n == 0.0 ) return 1.0;
    float s = clamp( 1.0 - sum / n / d, 0.004, 0.8 ), hid = 0.0; for ( int i = 0; i < TAKE; i ++ ) { float l = ( fract( ( float( i ) + a * 0.159 ) / M ) * 2.0 - 1.0 ) * uWide.z; hid += step( far_( 2, vec2( mix( x0, l, s ) * 0.5 + 0.5, v + ( fract( float( i ) * 0.37 + 0.2 ) - 0.5 ) * 0.010 ) ), far ); } return 1.0 - hid / M;
  }`;
// From above: between which heights over the worktop (up to the first shelf) there is something. (Drawn with the larger of two values kept: 0.5 m less the
// lowest height, and the highest.) From that, how much of the light from all around still reaches the worktop at each place: for a dozen
// directions, which part of the way from the horizon up to the zenith is taken. A point next to a pear is under it, too, which no
// look from where the eyes are would tell. The three lamps are looked for from there, as well, so that a thin thing has a sharp
// shadow however few pixels the picture has. The upper half of the picture does the same for the wall behind (lamps only).
const OVER_V = SHAPE('vH = P.y - uTop; gl_Position = vec4( ( P.xz - hOver.xy ) / hOver.zw, 0.0, 1.0 );', 'varying float vH; uniform float uTop; uniform vec4 hOver;');
const OVER_F = 'varying float vH; void main() { if ( vH < - 0.01 || vH > 0.4 ) discard; float h = max( vH, 0.0 ); gl_FragColor = vec4( 0.5 - h, h, 0.0, 1.0 ); }';
const UNDER = `uniform highp sampler2D tOver; uniform vec4 hOver, hWall; uniform float uTop;
  ${PASTLAMPS}
  void main() {
    ivec2 c = ivec2( gl_FragCoord.xy ), top = textureSize( tOver, 0 ) - 1;
    if ( c.y > top.y ) { vec2 q = ( gl_FragCoord.xy - vec2( 0.0, top.y + 1 ) ) / vec2( top + 1 ) * 2.0 - 1.0; vec3 P = vec3( hWall.xy + q * hWall.zw, - 0.606 ); float a = float( ( c.x & 1 ) + 2 * ( c.y & 1 ) ) * 1.5707963; gl_FragColor = vec4( window( 0, uSkyAt, P, uWide.x, a, 0.002 ), window( 1, uSideAt, P, uWide.y, a, 0.002 ), strip( P, a, 0.002 ), 1.0 ); return; }
    vec2 step_ = vec2( top + 1 ) / ( 2.0 * hOver.zw ); float turn = ( float( c.x & 1 ) + 2.0 * float( c.y & 1 ) + 0.5 ) / 4.0, dark = 0.0; vec4 here = texelFetch( tOver, c, 0 );
    for ( int i = 0; i < AROUND; i ++ ) {
      float a = ( float( i ) + turn ) * 6.2831853 / float( AROUND ), lo = 1.0, hi = 0.0, gap = 0.0, p0 = 1.0, q0 = 1.0, r0 = 0.0012; vec2 w = vec2( cos( a ), sin( a ) ) * step_; vec4 was = here;
      for ( int j = 0; j < OUT; j ++ ) {      // (each step 1.7 times as far as the last)
        float r = 0.002 * exp2( ( float( j ) + turn ) * 0.766 ), m = r0 * r; vec4 t = texelFetch( tOver, clamp( ivec2( gl_FragCoord.xy + w * r ), ivec2( 0 ), top ), 0 ); float b = 1.0, e = 0.0; r0 = r;
        if ( t.r > 0.0 ) {
          float l = 0.5 - t.r, h = t.g, p = l * l / ( l * l + r * r ), q = mix( h * h / ( h * h + r * r ), p, smoothstep( 0.07, 0.17, r ) ); b = p; e = q;      // seen from here it hides what lies between these two
          if ( was.r > 0.0 && l < was.g + 0.03 && h > 0.47 - was.r ) { b = min( b, p0 ); e = max( e, q0 ); } else e = max( e, h * h / ( h * h + m ) );      // the same thing as one step nearer, and all between; or it begins half way
          p0 = p; q0 = q;
        } else if ( was.r > 0.0 ) { float l = 0.5 - was.r; b = l * l / ( l * l + m ); e = max( b, q0 ); }      // it ended half way
        was = t; if ( e <= b ) continue; if ( hi > 0.0 ) gap += max( 0.0, max( b - hi, lo - e ) ); lo = min( lo, b ); hi = max( hi, e );
      }
      dark += max( hi - lo - gap, 0.0 );
    }
    vec2 xz = hOver.xy + ( gl_FragCoord.xy / vec2( top + 1 ) * 2.0 - 1.0 ) * hOver.zw; vec3 P = vec3( xz.x, uTop + 0.0005, xz.y ); float a = turn * 6.2831853;
    gl_FragColor = vec4( window( 0, uSkyAt, P, uWide.x, a, 0.001 ), window( 1, uSideAt, P, uWide.y, a, 0.001 ), strip( P, a, 0.001 ), 1.0 - dark / float( AROUND ) );
  }`;
const SUN_V = SHAPE('gl_Position = uSee * P;', 'uniform mat4 uSee;'), SUN_F = 'void main() { gl_FragColor = vec4( 1.0 ); }';

// How much of the light reaches a point past what moves, for every second pixel in x and y. Red, green, blue: the sky in the
// window over the sink, the sky in the side window, the strip under the shelf; alpha: the light from all around, within RADIUS.
// Which samples are taken changes from pixel to pixel in a 4 x 4 pattern, which SMOOTH averages out without crossing edges.
const PAST = `uniform highp sampler2D tNear; uniform vec2 uHalf; uniform vec3 uCam; uniform mat4 uView; uniform vec4 hOver, hWall;      // uCam: 1 / projection x, y, far
  #define RADIUS 0.12
  vec4 near( ivec2 p ) { return texelFetch( tNear, clamp( p, ivec2( 0 ), ivec2( uHalf ) - 1 ), 0 ); }
  vec3 place( vec2 px, float z ) { return vec3( ( px / uHalf * 2.0 - 1.0 ) * uCam.xy * z, - z ); }
  ${PASTLAMPS}
  void main() {
    ivec2 c = ivec2( gl_FragCoord.xy ); vec4 h = near( c ); float z = h.r, me = h.g; if ( z <= 0.0 || z > 6.0 ) { gl_FragColor = vec4( 1.0 ); return; }
    vec2 pc = vec2( c ) + 0.5; vec3 P = place( pc, z ), V = normalize( - P ), N = vec3( h.ba, sqrt( max( 0.0, 1.0 - dot( h.ba, h.ba ) ) ) ), W = ( P - uView[ 3 ].xyz ) * mat3( uView ), G = N * mat3( uView );
    // (the worktop and the wall behind it have shadows of their own: UNDER)
    if ( me < 0.5 && ( G.y > 0.9 && abs( W.y - 0.91 ) < 0.004 && all( lessThan( abs( W.xz - hOver.xy ), 0.93 * hOver.zw ) ) || G.z > 0.9 && W.z < - 0.592 && all( lessThan( abs( W.xy - hWall.xy ), 0.93 * hWall.zw ) ) ) ) { gl_FragColor = vec4( 1.0 ); return; }
    ivec2 k = c & 3; float turn = float( ( ( ( k.x + k.y ) & 3 ) << 2 ) + ( k.x & 3 ) ) / 16.0, shift = float( ( k.y - k.x ) & 3 ) * 0.25 + 0.125, seen = 0.0, reach = min( RADIUS / ( z * uCam.y * 2.0 ) * uHalf.y, 0.3 * uHalf.y );
    // around: two slices through the point, five steps to either side. What stands still has hidden each other already in the light that was worked out beforehand.
    if ( reach < 2.0 ) seen = 2.0; else for ( int s = 0; s < 2; s ++ ) {
      float a = ( float( s ) + turn ) * 1.5707963; vec2 w = vec2( cos( a ), sin( a ) ); vec3 D = vec3( w, 0.0 ), O = D - dot( D, V ) * V, A = normalize( cross( O, V ) ), Q = N - A * dot( N, A );
      float len = max( length( Q ), 1e-4 ), cn = clamp( dot( Q, V ) / len, 0.0, 1.0 ), n = sign( dot( O, Q ) ) * acos( cn ), low0 = cos( n + 1.5707963 ), low1 = cos( n - 1.5707963 ), h0 = low0, h1 = low1;
      for ( int i = 0; i < 5; i ++ ) {
        float f = ( float( i ) + shift ) / 5.0; vec2 o = w * max( f * f * reach, float( i ) + 1.0 ); ivec2 p0 = ivec2( pc + o ), p1 = ivec2( pc - o ); vec4 n0 = near( p0 ), n1 = near( p1 );
        vec3 e0 = place( vec2( p0 ) + 0.5, n0.r ) - P, e1 = place( vec2( p1 ) + 0.5, n1.r ) - P; float d0 = length( e0 ), d1 = length( e1 ), w0 = max( n0.g, me ), w1 = max( n1.g, me );
        h0 = max( h0, mix( low0, dot( e0, V ) / d0, w0 * clamp( 2.0 - 2.0 * d0 / RADIUS, 0.0, 1.0 ) ) ); h1 = max( h1, mix( low1, dot( e1, V ) / d1, w1 * clamp( 2.0 - 2.0 * d1 / RADIUS, 0.0, 1.0 ) ) );
      }
      float H0 = - acos( clamp( h1, -1.0, 1.0 ) ), H1 = acos( clamp( h0, -1.0, 1.0 ) ), sn = sin( n ); seen += len * ( 2.0 * cn + 2.0 * ( H0 + H1 ) * sn - cos( 2.0 * H0 - n ) - cos( 2.0 * H1 - n ) ) * 0.25;
    }
    W += G * mix( 0.0006, 0.004, me ); float a = turn * 6.2831853, bias = mix( 0.0012, 0.007, me );
    gl_FragColor = vec4( window( 0, uSkyAt, W, uWide.x, a, bias ), window( 1, uSideAt, W, uWide.y, a, bias ), strip( W, a, bias ), clamp( seen * 0.5, 0.0, 1.0 ) );
  }`;
const SMOOTH = `uniform sampler2D tPast; uniform highp sampler2D tNear; uniform vec2 uHalf;
  void main() {
    ivec2 c = ivec2( gl_FragCoord.xy ), top = ivec2( uHalf ) - 1; vec4 h = texelFetch( tNear, c, 0 ), sum = vec4( 0.0 ); float all = 0.0;
    for ( int y = -2; y < 2; y ++ ) for ( int x = -2; x < 2; x ++ ) { ivec2 p = clamp( c + ivec2( x, y ), ivec2( 0 ), top ); vec4 g = texelFetch( tNear, p, 0 ); float w = max( 1e-4, 1.0 - abs( g.r - h.r ) / ( 0.02 * h.r ) ) * ( g.g == h.g ? 1.0 : 0.02 ); sum += w * texelFetch( tPast, p, 0 ); all += w; }
    gl_FragColor = sum / all;
  }`;
// The finished picture: a little glow around what is very bright, the film curve, and a last bit of grain so that plain walls show no steps
const FINISH = `uniform sampler2D tColor, tGlow; uniform vec2 uFull; uniform float uGlow; ${CURVE}
  vec3 shown( vec3 c ) { c = hFilm( c ); return mix( pow( c, vec3( 0.41666 ) ) * 1.055 - 0.055, c * 12.92, vec3( lessThanEqual( c, vec3( 0.0031308 ) ) ) ); }
  vec3 light( vec2 uv ) { return texture2D( tColor, uv ).rgb; }
  float bright( vec3 c ) { float l = dot( c, vec3( 0.30, 0.59, 0.11 ) ); return sqrt( l / ( l + 0.5 ) ); }      // about how bright it will look
  void main() {
    vec2 uv = gl_FragCoord.xy / uFull, px = 1.0 / uFull; vec3 c = texelFetch( tColor, ivec2( gl_FragCoord.xy ), 0 ).rgb, more = vec3( 0.0 );
    #ifdef GLOW
      more = texture2D( tGlow, uv ).rgb * uGlow;
    #endif
    // Where something very bright meets something darker, the averages of the four samples per pixel come out near white, and the edge shows
    // steps. Those are smoothed along the edge (after Lottes' FXAA).
    float m = bright( c ), a = bright( light( uv + px * vec2( -1, 1 ) ) ), b = bright( light( uv + px ) ), d = bright( light( uv - px ) ), e = bright( light( uv + px * vec2( 1, -1 ) ) ), lo = min( m, min( min( a, b ), min( d, e ) ) ), hi = max( m, max( max( a, b ), max( d, e ) ) );
    if ( hi - lo > max( 0.06, 0.16 * hi ) ) {
      vec2 g = vec2( d + e - a - b, a + d - b - e ); g = clamp( g / ( min( abs( g.x ), abs( g.y ) ) + max( ( a + b + d + e ) * 0.03, 0.008 ) ), -8.0, 8.0 ) * px;
      vec3 near = 0.5 * ( shown( light( uv - g / 6.0 ) + more ) + shown( light( uv + g / 6.0 ) + more ) ), far = 0.5 * near + 0.25 * ( shown( light( uv - g * 0.5 ) + more ) + shown( light( uv + g * 0.5 ) + more ) );
      float l = bright( 0.5 * ( light( uv - g * 0.5 ) + light( uv + g * 0.5 ) ) ); c = l < lo || l > hi ? near : far;
    } else c = shown( c + more );
    gl_FragColor = vec4( c + ( fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5 ) / 255.0, 1.0 );
  }`;
const DOWN = 'uniform sampler2D tFrom; uniform vec2 uStep; void main() { vec2 uv = gl_FragCoord.xy * uStep * 2.0; vec3 s = vec3( 0.0 ); for ( int y = 0; y < 2; y ++ ) for ( int x = 0; x < 2; x ++ ) s += min( texture2D( tFrom, uv + ( vec2( x, y ) * 2.0 - 1.0 ) * uStep ).rgb, vec3( 30.0 ) ); gl_FragColor = vec4( s * 0.25, 1.0 ); }';
const UP = 'uniform sampler2D tFrom, tBase; uniform vec2 uStep; void main() { vec2 uv = gl_FragCoord.xy * uStep * 0.5; vec3 s = texture2D( tFrom, uv ).rgb * 4.0; for ( int i = 0; i < 4; i ++ ) { vec2 o = vec2( i & 1, i >> 1 ) * 2.0 - 1.0; s += texture2D( tFrom, uv + o * uStep ).rgb * 2.0 + texture2D( tFrom, uv + vec2( o.x + o.y, o.x - o.y ) * uStep ).rgb; } gl_FragColor = vec4( mix( texelFetch( tBase, ivec2( gl_FragCoord.xy ), 0 ).rgb, s / 16.0, 0.62 ), 1.0 ); }';
const SMALL = 'uniform sampler2D tColor; uniform vec2 uTo; void main() { vec3 s = vec3( 0.0 ); for ( int y = 0; y < 5; y ++ ) for ( int x = 0; x < 5; x ++ ) s += min( texture2D( tColor, ( floor( gl_FragCoord.xy ) + ( vec2( x, y ) + 0.5 ) / 5.0 ) / uTo ).rgb, 1.0 ); gl_FragColor = vec4( s / 25.0, 1.0 ); }';
const FRAME = 1000 / 60, least = top => (top > 1.5 ? 1.1 : Math.min(top, 0.85)), part = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(p * a.length)];      // FRAME: one refresh (ms); least: fewest screen pixels per CSS pixel

// The lamps' own pictures of what moves (how far it is from each), and the sun's. n: pixels per lamp. together: side by side in one
// picture, looked up directly while the kitchen is drawn (light.js, hPastHere), for phones, headsets and the plain way.
export class Lamps {
  constructor(renderer, scene, { n = 768, together = false } = {}) {
    Object.assign(this, { r: renderer, scene, together, dummy: new THREE.OrthographicCamera(-50, 50, 50, -50, -50, 50) });      // (dummy: the shapes' own shader projects them; this one only has to see everything, or it would be left out)
    const v = x => ({ value: x }), toUV = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1), [sky, side, strip] = LIGHT.hLampAt.value;
    const map = (w, h) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }), all = together ? map(3 * n, n) : null, place = k => (together ? { rt: all, tile: [k * n, 0, n, n] } : { rt: map(n, n) });
    const shape = uniforms => new THREE.ShaderMaterial({ vertexShader: LAMP_V, fragmentShader: LAMP_F, uniforms, side: THREE.DoubleSide, toneMapped: false }), line = new THREE.Vector4(strip.x, strip.y, strip.z, 1.35);
    const window_ = (k, at, to, fov, wide) => { const c = new THREE.PerspectiveCamera(fov, 1, 0.12, 5); c.position.copy(at); c.lookAt(...to); c.updateMatrixWorld(); const see = new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); return { ...place(k), m: shape({ uKind: v(0), uSee: v(see), uLine: v(new THREE.Vector4()) }), at: new THREE.Matrix4().multiplyMatrices(toUV, see), wide: wide * c.projectionMatrix.elements[5] * 0.5 }; };
    this.lamps = [window_(0, sky, [0.0, 0.93, -0.12], 96, 0.36), window_(1, side, [0.05, 0.98, -0.25], 50, 0.40), { ...place(2), m: shape({ uKind: v(1), uSee: v(new THREE.Matrix4()), uLine: v(line) }) }]; this.line = line; this.wide = new THREE.Vector3(this.lamps[0].wide, this.lamps[1].wide, 0.465 / 1.35);
    LIGHT.hLampSee.value = [this.lamps[0].at, this.lamps[1].at]; LIGHT.hLampLine.value.copy(line); LIGHT.hLampWide.value.copy(this.wide); this.sunMaps(together ? 1024 : 2048);
    // the look from above, and what follows from it
    const w = together ? 432 : 704, h = together ? 134 : 220, [A, B, C] = this.lamps, u = { uTop: v(0.91), hOver: LIGHT.hOver, hWall: LIGHT.hWall, tOver: v(null), tSky: v(A.rt.texture), tSide: v(B.rt.texture), tStrip: v(C.rt.texture), uSkyAt: v(A.at), uSideAt: v(B.at), uLine: v(line), uWide: v(this.wide) }, pic = (format, filter, parts) => new THREE.WebGLRenderTarget(w, h * parts, { type: format === THREE.RGFormat ? THREE.HalfFloatType : THREE.UnsignedByteType, format, minFilter: filter, magFilter: filter, depthBuffer: false });
    this.over = { rt: pic(THREE.RGFormat, THREE.NearestFilter, 1), m: new THREE.ShaderMaterial({ vertexShader: OVER_V, fragmentShader: OVER_F, uniforms: u, side: THREE.DoubleSide, toneMapped: false, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }) }; this.over.rt.bare = true;
    this.under = pic(THREE.RGBAFormat, THREE.LinearFilter, 2); LIGHT.hWall.value.set(-0.1, 1.23, 1.35, 0.32); u.tOver.value = this.over.rt.texture; LIGHT.hUnder.value = this.under.texture;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); this.sheet = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: u, defines: together ? { AROUND: 7, OUT: 8, LOOK: 8, TAKE: 10, TILES: '' } : { AROUND: 10, OUT: 8, LOOK: 10, TAKE: 11 }, vertexShader: VERT, fragmentShader: UNDER, depthTest: false, depthWrite: false, toneMapped: false })); this.sheet.frustumCulled = false; this.flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  // before a picture, when something has moved
  light() { const { r } = this, xr = r.xr.enabled, was = r.getRenderTarget(); r.xr.enabled = false; for (const L of this.lamps) this.shapes(L, SHADOW); this.shapes(this.sunMoves, SHADOW); this.shapes(this.over, SHADOW); r.setRenderTarget(this.under); r.render(this.sheet, this.flat); r.xr.enabled = xr; r.setRenderTarget(was); }
  // from now on what is drawn looks the shadows up directly
  on() { LIGHT.hSeen.value = this.lamps[0].rt.texture; LIGHT.hScreen.value.z = -1; LIGHT.hScreen.value.w = 1; }
  off() { LIGHT.hScreen.value.z = LIGHT.hScreen.value.w = 0; }
  // The sun: a map of the still parts, drawn once, and a smaller one of what moves, both looked up in light.js
  sunMaps(n) {
    const toUV = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1), make = (n, at, half, to, layer) => {
      const c = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 9); c.position.copy(LIGHT.hSunDir.value).multiplyScalar(5).add(at); c.lookAt(at); c.updateMatrixWorld(); const see = new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); to.value.multiplyMatrices(toUV, see);
      const rt = new THREE.WebGLRenderTarget(n, n, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); rt.depthTexture = new THREE.DepthTexture(n, n, THREE.UnsignedIntType); rt.depthTexture.compareFunction = THREE.LessEqualCompare; rt.depthTexture.minFilter = rt.depthTexture.magFilter = THREE.LinearFilter; return { rt, layer, m: new THREE.ShaderMaterial({ vertexShader: SUN_V, fragmentShader: SUN_F, uniforms: { uSee: { value: see } }, side: THREE.DoubleSide, colorWrite: false, toneMapped: false }) };
    };
    this.sunStill = make(2048, new THREE.Vector3(-0.4, 0.9, 1.0), 2.75, LIGHT.hSunAt, STILL); this.sunMoves = make(n, new THREE.Vector3(0.1, 0.95, -0.15), 1.15, LIGHT.hSunAtMoves, SHADOW); LIGHT.hSunStep.value.set(1 / 2048, 1 / n);
    const was = this.r.getRenderTarget(); this.shapes(this.sunStill, STILL); this.r.setRenderTarget(was); LIGHT.hSunStill.value = this.sunStill.rt.depthTexture; LIGHT.hSunMoves.value = this.sunMoves.rt.depthTexture;
  }
  // everything on a layer, drawn with one material (its vertex shader does the projecting)
  shapes({ rt, m, tile }, layer, wipe = true, cam = this.dummy) {
    if (tile) { rt.viewport.set(...tile); rt.scissor.set(...tile); rt.scissorTest = true; }
    const { r, scene } = this, bg = scene.background, auto = scene.matrixWorldAutoUpdate, was = r.autoClear, c = r.getClearColor(this.c_ ||= new THREE.Color()).getHex(), al = r.getClearAlpha(); scene.background = null; scene.overrideMaterial = m; scene.matrixWorldAutoUpdate = false; cam.layers.set(layer); r.autoClear = false; r.setRenderTarget(rt); if (wipe) { r.setClearColor(0xffffff, 1); this.wipe(rt); } r.render(scene, cam); r.setClearColor(c, al); r.autoClear = was; scene.overrideMaterial = null; scene.background = bg; scene.matrixWorldAutoUpdate = auto;
  }
  wipe(rt) { const gl = this.r.getContext(); if (rt.texture.type === THREE.HalfFloatType) { this.r.state.buffers.color.setMask(true); this.r.state.buffers.depth.setMask(true); gl.clearBufferfv(gl.COLOR, 0, rt === this.nearRT || rt.bare ? [0, 0, 0, 0] : [100, 100, 100, 1]); if (!rt.bare) gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 1, 0); } else this.r.clear(true, true, false); }
  dispose() { this.lamps.forEach(l => l.rt.dispose()); [this.sunStill.rt, this.sunMoves.rt, this.over.rt, this.under].forEach(t => t.dispose()); }
}

export class View extends Lamps {
  // rich: soft shadows of what moves, ambient occlusion, the worktop's mirror image, glow; top: most screen pixels per CSS pixel
  constructor(renderer, scene, camera, movers, { rich = true, top = 1 } = {}) {
    super(renderer, scene, { n: rich ? 768 : 512, together: !rich });
    Object.assign(this, { r: renderer, scene, camera, movers, rich, top, ratio: renderer.getPixelRatio(), ms: null, T: [], ticks: [], every: 1 }); const gl = renderer.getContext();
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.asked = []; this.idle = []; this.n = 0; const v = x => ({ value: x }), half = THREE.HalfFloatType;
    const u = this.u = { tColor: v(null), tGlow: v(null), tNear: v(null), tPast: v(null), tFrom: v(null), tBase: v(null), tSky: v(null), tSide: v(null), tStrip: v(null), uFull: v(new THREE.Vector2()), uHalf: v(new THREE.Vector2()), uCam: v(new THREE.Vector3()), uView: v(new THREE.Matrix4()), uSkyAt: v(new THREE.Matrix4()), uSideAt: v(new THREE.Matrix4()), uLine: v(new THREE.Vector4()), uWide: v(new THREE.Vector3()), hOver: LIGHT.hOver, hWall: LIGHT.hWall, uGlow: v(0.045), uTo: v(new THREE.Vector2()), uStep: v(new THREE.Vector2()), hCurve: LIGHT.hCurve, hCurveIn: LIGHT.hCurveIn, hExposure: LIGHT.hExposure };
    const mat = (fragmentShader, o = {}) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, ...o });
    this.m = { past: mat(PAST, { defines: { LOOK: 10, TAKE: 12 } }), smooth: mat(SMOOTH), finish: mat(FINISH, { defines: rich ? { GLOW: '' } : {} }), small: mat(SMALL), down: mat(DOWN), up: mat(UP) };
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); this.quad = new THREE.Mesh(g, this.m.finish); this.quad.frustumCulled = false; this.eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const [a, b, c] = this.lamps; Object.assign(u.tSky, { value: a.rt.texture }); u.tSide.value = b.rt.texture; u.tStrip.value = c.rt.texture; u.uSkyAt.value.copy(a.at); u.uSideAt.value.copy(b.at); u.uLine.value.copy(this.line); u.uWide.value.copy(this.wide);
    this.near = new THREE.ShaderMaterial({ vertexShader: NEAR_V, fragmentShader: NEAR_F, uniforms: { uMoves: v(0) }, side: THREE.DoubleSide, toneMapped: false }); this.cam = camera.clone(); this.belowCam = new THREE.PerspectiveCamera(); this.belowCam.matrixAutoUpdate = false; this.belowCam.matrixWorldAutoUpdate = false;
    this.glass = new Glass(renderer, scene); this.size();
  }
  // after a change of the window or of `ratio`
  size(ratio = this.ratio) {
    const { r, u } = this; this.ratio = ratio; this.drawn = false; r.setPixelRatio(ratio); r.setSize(innerWidth, innerHeight); const w = r.domElement.width, h = r.domElement.height, W = Math.ceil(w / 2), H = Math.ceil(h / 2), half = THREE.HalfFloatType, plain = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.rt?.dispose(); this.rt = new THREE.WebGLRenderTarget(w, h, { type: half, samples: 4, minFilter: THREE.LinearFilter }); this.glass.resize(w, h); [this.nearRT, this.pastA, this.pastB, this.belowRT, ...(this.glow || [])].forEach(t => t?.dispose()); u.uFull.value.set(w, h); u.uHalf.value.set(W, H); u.tColor.value = this.rt.texture; LIGHT.hScreen.value.set(W, H, 0, 0); if (!this.rich) return;
    const near = { type: half, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }; this.nearRT = new THREE.WebGLRenderTarget(W, H, near); [this.pastA, this.pastB] = [0, 1].map(() => new THREE.WebGLRenderTarget(W, H, { ...near, type: THREE.UnsignedByteType, depthBuffer: false }));
    this.belowRT = new THREE.WebGLRenderTarget(W, H, { type: half, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }); u.tNear.value = this.nearRT.texture; LIGHT.hNear.value = this.nearRT.texture; LIGHT.hSeen.value = this.pastB.texture; LIGHT.hBelow.value = this.belowRT.texture;
    this.glow = []; for (let k = 0, x = W, y = H; k < 6 && y > 8; k++, x = Math.ceil(x / 2), y = Math.ceil(y / 2)) this.glow.push(new THREE.WebGLRenderTarget(x, y, { type: half, ...plain })); this.glowUp = this.glow.slice(0, -1).map(t => new THREE.WebGLRenderTarget(t.width, t.height, { type: half, ...plain })); u.tGlow.value = this.glowUp[0].texture;
  }
  pass(m, to) { this.quad.material = m; this.r.setRenderTarget(to); this.r.render(this.quad, this.eye); }
  // everything that has to be known before the picture itself can be drawn
  before() {
    const { camera, cam, u, m, near } = this, P = camera.projectionMatrix.elements; if (this.movers.moved) this.light();
    cam.projectionMatrix.copy(camera.projectionMatrix); cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse); cam.matrixWorld.copy(camera.matrixWorld); cam.matrixWorldInverse.copy(camera.matrixWorldInverse); cam.matrixAutoUpdate = cam.matrixWorldAutoUpdate = false;
    near.uniforms.uMoves.value = 0; near.uniformsNeedUpdate = true; this.shapes({ rt: this.nearRT, m: near }, STILL, true, cam); near.uniforms.uMoves.value = 1; near.uniformsNeedUpdate = true; this.shapes({ rt: this.nearRT, m: near }, SHADOW, false, cam);
    u.uCam.value.set(1 / P[0], 1 / P[5], camera.far); u.uView.value.copy(camera.matrixWorldInverse); this.pass(m.past, this.pastA); u.tPast.value = this.pastA.texture; this.pass(m.smooth, this.pastB); this.below();
  }
  // The worktop's mirror image of what moves: seen from as far below it, turned left to right so that front stays front
  below() {
    const { r, scene, camera, belowCam: b } = this, y = 0.91, V = new THREE.Matrix4().copy(camera.matrixWorldInverse).multiply(new THREE.Matrix4().set(1, 0, 0, 0, 0, -1, 0, 2 * y, 0, 0, 1, 0, 0, 0, 0, 1)); V.premultiply(new THREE.Matrix4().makeScale(-1, 1, 1)); b.matrixWorldInverse.copy(V); b.matrixWorld.copy(V).invert(); b.projectionMatrix.copy(camera.projectionMatrix);
    // what is below the worktop is cut off by the near plane
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y - 0.0005).applyMatrix4(V), p = b.projectionMatrix.elements, c = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant), q = new THREE.Vector4((Math.sign(c.x) + p[8]) / p[0], (Math.sign(c.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]); c.multiplyScalar(2 / c.dot(q)); p[2] = c.x; p[6] = c.y; p[10] = c.z + 1; p[14] = c.w; b.projectionMatrixInverse.copy(b.projectionMatrix).invert(); b.layers.set(MOVES);
    const bg = scene.background, auto = scene.matrixWorldAutoUpdate, al = r.getClearAlpha(), cc = r.getClearColor(this.c_ ||= new THREE.Color()).getHex(); scene.background = null; scene.matrixWorldAutoUpdate = false; LIGHT.hBelowOn.value = 0; LIGHT.hScreen.value.z = 0; LIGHT.hScreen.value.w = 1; r.setClearColor(0, 0); r.setRenderTarget(this.belowRT); r.clear(); r.render(scene, b); r.setClearColor(cc, al); scene.background = bg; scene.matrixWorldAutoUpdate = auto;
  }
  render(timed = this.n % 4 === 0) {
    const { r, scene, camera, u, m } = this; this.n++; if (timed) this.ask(); const S = LIGHT.hScreen.value;
    if (this.rich) { camera.updateMatrixWorld(); this.before(); S.z = S.w = 1; LIGHT.hBelowOn.value = 1; } else { if (this.movers.moved) this.light(); this.on(); }
    r.setRenderTarget(this.rt); this.glass.ready(this.rt); r.render(scene, camera); this.glass.from = null; S.z = S.w = 0; LIGHT.hBelowOn.value = 0;
    if (this.rich) { const G = this.glow, U = this.glowUp; let from = this.rt; for (const t of G) { u.tFrom.value = from.texture; u.uStep.value.set(0.5 / t.width, 0.5 / t.height); this.pass(m.down, t); from = t; } from = G.at(-1); for (let k = U.length - 1; k >= 0; k--) { u.tFrom.value = from.texture; u.tBase.value = G[k].texture; u.uStep.value.set(1 / from.width, 1 / from.height); u.uTo.value.set(U[k].width, U[k].height); this.pass(m.up, U[k]); from = U[k]; } }
    this.pass(m.finish, null); this.drawn = true; if (timed) this.asked_();
  }
  // the picture just drawn, small (for the saliency map): averaged, before the film curve, as it always was for this
  small(to) { this.u.uTo.value.set(to.width, to.height); const was = this.r.getRenderTarget(); this.pass(this.m.small, to); this.r.setRenderTarget(was); }
  // Every shader, asked for at once: browsers translate several at a time, as long as nobody waits for one of them. Otherwise the first
  // picture would take as long as all of them one after the other. say(ready, all): how far it is
  async prepare(say = () => {}) {
    const { r, scene, camera, m } = this, gl = r.getContext(), some = k => { let o = null; scene.traverse(q => { if (!o && k(q)) o = q; }); return o; }, was = r.getRenderTarget();
    const as = (o, mat) => { const own = o.material; o.material = mat; try { r.compile(o, camera, scene); } finally { o.material = own; } }, kinds = [this.movers.batch, some(o => o.isSkinnedMesh), some(o => o.isMesh && o.userData.house), some(o => o.isInstancedMesh)].filter(Boolean);
    r.setRenderTarget(this.rt); r.compile(scene, camera); for (const mat of [this.near, this.lamps[0].m, this.sunMoves.m, this.over.m]) for (const o of kinds) as(o, mat); as(this.sheet, this.sheet.material); for (const k in m) if (k !== 'finish') as(this.quad, m[k]);
    r.setRenderTarget(null); as(this.quad, m.finish); r.setRenderTarget(was);
    const ext = gl.getExtension('KHR_parallel_shader_compile'), all = r.info.programs.slice(); if (!ext) return;
    for (let k = 0; k < 2000; k++) { const n = all.filter(p => gl.getProgramParameter(p.program, ext.COMPLETION_STATUS_KHR)).length; say(n, all.length); if (n === all.length) return; await new Promise(ok => setTimeout(ok, 30)); }
  }
  // Once round the room behind the loading screen. The first look in a new direction can take the driver half a second (pictures to
  // move over, pipelines to build), and that should not happen when a participant turns the head.
  async around() {
    const { camera: c } = this, was = [c.position.clone(), c.quaternion.clone(), c.fov], turn = new THREE.Euler(); c.position.set(0, 1.5, 0.8); c.fov = 100; c.updateProjectionMatrix();
    for (const yaw of [Math.PI / 2, Math.PI, -Math.PI / 2, 0]) { c.quaternion.setFromEuler(turn.set(-0.15, yaw, 0, 'YXZ')); c.updateMatrixWorld(true); this.render(false); this.r.getContext().flush(); await new Promise(ok => setTimeout(ok, 0)); }
    c.position.copy(was[0]); c.quaternion.copy(was[1]); c.fov = was[2]; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
  }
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
    while (performance.now() < end) { this.render(false); for (let k = 0; k < 4; k++) { if (this.rich) { this.pass(this.m.past, this.pastA); this.pass(this.m.smooth, this.pastB); } else this.pass(this.m.finish, null); } sent.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)); gl.flush(); while (sent.length > 1 && performance.now() < end + 1000) { await new Promise(ok => setTimeout(ok, 0)); if (over(sent[0])) gl.deleteSync(sent.shift()); } }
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
  release() { this.glass.release(); [this.rt, this.nearRT, this.pastA, this.pastB, this.belowRT, ...(this.glow || []), ...(this.glowUp || [])].forEach(t => t?.dispose()); this.dispose(); }
}
