// The light of the kitchen. It was worked out once with a path tracer (tools/blender/bake_house.py), so there are no lamps in the
// scene graph. Everything drawn with three.js's standard or physical material gets its light here instead:
//
//   what stands still   from two lightmaps (LIT_MAP) or per vertex (LIT_VERTEX)
//   what moves          from a grid of points in the air that know the bounced light from six directions, and where each lamp is
//   mirror images       from two panoramas of the room, bent so that they fit its walls
//   the sun             directly, because its patches of light have edges
//   the worktop         is darker close to what stands on it (hGround, from View's look at those things from above)
//
// Light that has bounced is kept apart from the light of the three broad lamps (the sky in the window over the sink, the sky in
// the side window, the strip under the shelf), because hands and jars can stand in the way of those: View (view.js) works out
// per picture how much of each lamp a point sees past the things that move, and hands it over in `hSeen`.
import * as THREE from 'three';

const tex = () => ({ value: null }), BLACK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); BLACK.needsUpdate = true;
const WHITE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); WHITE.needsUpdate = true;

// one set of uniforms for all materials
export const LIGHT = {
  hVolA: tex(), hVolB: tex(), hVolLo: { value: new THREE.Vector3() }, hVolHi: { value: new THREE.Vector3(1, 1, 1) }, hVolN: { value: new THREE.Vector3(1, 1, 1) }, hVolBend: { value: new THREE.Vector2(0.9, 2) },
  hEnvRoom: tex(), hEnvAt: { value: [new THREE.Vector3(), new THREE.Vector3()] }, hBoxLo: { value: new THREE.Vector3(-2.72, 0, -0.62) }, hBoxHi: { value: new THREE.Vector3(1.72, 2.6, 3.0) },
  hLamp: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] }, hLampAt: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] }, hSunDir: { value: new THREE.Vector3(0, 1, 0) },
  hWell: { value: [new THREE.Vector3(9, 9, 9), new THREE.Vector3(9, 9, 9)] },      // the sink
  hSunStill: tex(), hSunMoves: tex(), hSunAt: { value: new THREE.Matrix4() }, hSunAtMoves: { value: new THREE.Matrix4() }, hSunStep: { value: new THREE.Vector2(1 / 2048, 1 / 1024) },
  hSeen: { value: WHITE }, hNear: { value: BLACK }, hScreen: { value: new THREE.Vector4(1, 1, 0, 0) },      // half the picture's size; is there an `hSeen` for this picture?
  hLampSee: { value: [new THREE.Matrix4(), new THREE.Matrix4()] }, hLampLine: { value: new THREE.Vector4() }, hLampWide: { value: new THREE.Vector3() },      // how the lamps' own pictures of what moves were taken
  hUnder: { value: WHITE }, hOver: { value: new THREE.Vector4(-0.1, -0.24, 1.35, 0.42) },                  // what reaches the worktop between the things on it: the picture; its middle and half its size (x, z)
  hWall: { value: new THREE.Vector4(0, 0, 1, 0) },                                                          // the same for the wall behind (x, y), in the upper half of that picture
  hBelow: { value: BLACK }, hBelowOn: { value: 0 },                                                        // what the worktop mirrors (moving things only)
  hCurve: tex(), hCurveIn: { value: new THREE.Vector3(32, -10, 6.5) }, hExposure: { value: 1 },
};
export const withLight = shader => { Object.assign(shader.uniforms, LIGHT); };
THREE.Material.prototype.onBeforeCompile = withLight;      // (also the key by which three.js tells programs apart)

const C = THREE.ShaderChunk;

// ---- the film curve ----
export const CURVE = `
  uniform highp sampler3D hCurve; uniform vec3 hCurveIn; uniform float hExposure;
  vec3 hFilm( vec3 c ) { vec3 t = ( log2( max( c * hExposure, 0.0 ) + exp2( hCurveIn.y ) ) - hCurveIn.y ) / ( hCurveIn.z - hCurveIn.y ); c = texture( hCurve, ( clamp( t, 0.0, 1.0 ) * ( hCurveIn.x - 1.0 ) + 0.5 ) / hCurveIn.x ).rgb; return mix( pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), c / 12.92, vec3( lessThanEqual( c, vec3( 0.04045 ) ) ) ); }`;
C.tonemapping_pars_fragment = C.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', `${CURVE}\nvec3 CustomToneMapping( vec3 color ) { return hFilm( color ); }`);

// ---- vertex side: where to look in the lightmap, or the light itself ----
// (centroid: at the edge of a sliver of a triangle, the middle of a pixel can lie far outside it, where these numbers would be nonsense)
for (const k of ['normal_pars_vertex', 'normal_pars_fragment']) C[k] = C[k].replace('varying vec3 vNormal;', 'centroid varying vec3 vNormal;');
C.uv_pars_vertex += `
#ifdef LIT_MAP
  attribute vec2 lightUv; centroid varying vec2 vLightUv;
#endif
#ifdef LIT_VERTEX
  attribute vec3 litRest; attribute vec4 litDirect; centroid varying vec3 vLitRest; centroid varying vec4 vLitDirect;      // (w: can the sun get there?)
#endif
#ifdef SURFACE
  varying vec2 vM;
#endif
#ifdef TILES
  attribute vec2 tint; varying vec2 vTint;
#endif`;
C.uv_vertex += `
#ifdef LIT_MAP
  vLightUv = lightUv;
#endif
#ifdef LIT_VERTEX
  vLitRest = litRest * litRest * LIT_VERTEX; vLitDirect = vec4( litDirect.xyz * litDirect.xyz * LIT_VERTEX, litDirect.w );
#endif
#ifdef SURFACE
  vM = uv;
#endif
#ifdef TILES
  vTint = tint;
#endif`;

// ---- fragment side ----
C.envmap_physical_pars_fragment = C.envmap_physical_pars_fragment.replace('#ifdef USE_ENVMAP', '#define HOUSE\n#ifdef USE_ENVMAP') + `
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  #define H_BROAD vec3( 0.34, 0.34, 0.2 )
  uniform highp sampler3D hVolA, hVolB; uniform vec3 hVolLo, hVolHi, hVolN; uniform vec2 hVolBend; uniform samplerCube hEnvRoom; uniform vec3 hEnvAt[ 2 ], hBoxLo, hBoxHi, hLamp[ 4 ], hLampAt[ 3 ], hSunDir, hWell[ 2 ];
  uniform highp sampler2DShadow hSunStill, hSunMoves; uniform mat4 hSunAt, hSunAtMoves; uniform vec2 hSunStep; uniform sampler2D hSeen; uniform highp sampler2D hNear; uniform vec4 hScreen; uniform mat4 hLampSee[ 2 ]; uniform vec4 hLampLine; uniform vec3 hLampWide; uniform sampler2D hBelow, hUnder; uniform vec4 hOver, hWall; uniform float hBelowOn;
  #ifdef LIT_MAP
    uniform sampler2D hRestMap, hDirectMap; uniform vec4 hDirectScale; centroid varying vec2 vLightUv;
  #endif
  #ifdef LIT_VERTEX
    centroid varying vec3 vLitRest; centroid varying vec4 vLitDirect;
  #endif
  vec3 hWorld( vec3 v ) { return ( v - viewMatrix[ 3 ].xyz ) * mat3( viewMatrix ); }
  // what reaches the worktop at xz past the things on it, of each lamp and (w) of the light from all around; and the wall at xy
  vec4 hSheet( vec2 q, float part ) {
    vec2 size = vec2( textureSize( hUnder, 0 ) ), g = 0.5 / size, uv = q * 0.5 + 0.5, a = smoothstep( 1.0, 0.94, abs( q ) ); uv.y = 0.5 * ( clamp( uv.y, 2.0 / size.y, 1.0 - 2.0 / size.y ) + part );
    return mix( vec4( 1.0 ), 0.25 * ( texture2D( hUnder, uv + g ) + texture2D( hUnder, uv - g ) + texture2D( hUnder, uv + vec2( g.x, - g.y ) ) + texture2D( hUnder, uv - vec2( g.x, - g.y ) ) ), a.x * a.y );
  }
  vec4 hGround( vec2 xz ) { return hSheet( ( xz - hOver.xy ) / hOver.zw, 0.0 ); }
  // light in the air at p, falling on a surface that faces n. rest: what has bounced, from the six sides. direct: the three lamps. Of
  // those the grid knows the direction and the strength, and they are broad, so they set behind the edge of a surface little by little.
  void hAir( vec3 p, vec3 n, out vec3 rest, out vec4 direct ) {
    vec3 at = p + n * 0.02, q = ( at - hVolLo ) / ( hVolHi - hVolLo ) * ( hVolN - 1.0 ), w = n * n; float up = ( at.y - hVolBend.x ) / ( hVolHi.y - hVolBend.x );      // (the layers lie closer together near the worktop)
    q.y = up > 0.0 ? hVolBend.y + sqrt( up ) * ( hVolN.y - 1.0 - hVolBend.y ) : hVolBend.y * ( at.y - hVolLo.y ) / ( hVolBend.x - hVolLo.y ); q = clamp( q, vec3( 0.0 ), hVolN - 1.0 ) + 0.5; vec2 uv = q.xy / hVolN.xy; float d = 6.0 * hVolN.z, e = 3.0 * hVolN.z;
    float x = ( n.x < 0.0 ? 1.0 : 0.0 ), y = ( n.y < 0.0 ? 3.0 : 2.0 ), z = ( n.z < 0.0 ? 5.0 : 4.0 );
    if ( n.y < 0.0 && p.y > hWell[ 1 ].y - 0.02 ) w.y *= mix( hGround( p.xz ).w, 1.0, smoothstep( 0.0, 0.12, p.y - hWell[ 1 ].y ) );      // from below comes what the worktop gives back, and that lies in the thing's own shadow
    rest = w.x * texture( hVolA, vec3( uv, ( x * hVolN.z + q.z ) / d ) ).rgb + w.y * texture( hVolA, vec3( uv, ( y * hVolN.z + q.z ) / d ) ).rgb + w.z * texture( hVolA, vec3( uv, ( z * hVolN.z + q.z ) / d ) ).rgb;
    vec3 X = texture( hVolB, vec3( uv, q.z / e ) ).rgb, Y = texture( hVolB, vec3( uv, ( hVolN.z + q.z ) / e ) ).rgb, Z = texture( hVolB, vec3( uv, ( 2.0 * hVolN.z + q.z ) / e ) ).rgb;
    vec3 m = sqrt( X * X + Y * Y + Z * Z ) + 1e-5, c = ( n.x * X + n.y * Y + n.z * Z ) / m, b = clamp( c + H_BROAD, 0.0, 2.0 ); direct = vec4( m * mix( b * b / ( 4.0 * H_BROAD ), c, step( H_BROAD, c ) ), 1.0 );
  }
  // the panoramas, as seen from p rather than from where they were taken
  // (what is mirrored below something that stands on the worktop is the worktop, and there it is darker)
  // How blurred a mirror image is depends on how far away the mirrored thing is, and the panoramas were taken from another distance (Lagarde
  // & de Rousiers 2014). rough < 0: all the light from that side.
  float hBlur( float rough, float here, float there ) { return rough < 0.0 ? ENVMAP_MAX_LOD : roughnessToMip( mix( rough * min( here / there, 1.0 ), rough, rough ) ); }
  vec3 hAround( vec3 p, vec3 d, float rough ) {
    p = clamp( p, hBoxLo + 0.01, hBoxHi - 0.01 ); d += vec3( equal( d, vec3( 0.0 ) ) ) * 1e-5; float w = max( smoothstep( 0.3, 1.1, p.z ), smoothstep( 0.90, 0.86, p.y ) * smoothstep( -0.03, 0.0, p.z ) ), dim = 1.0;
    vec3 t = max( ( hBoxLo - p ) / d, ( hBoxHi - p ) / d ); float s = min( min( t.x, t.y ), t.z ), top = ( hWell[ 1 ].y - p.y ) / d.y;
    if ( d.y < 0.0 && p.y > hWell[ 1 ].y + 0.0004 && top < s ) { vec2 h = p.xz + d.xz * top; if ( h.y < 0.02 ) { s = top; dim = mix( 0.12, 1.0, hGround( h ).w ); } }
    vec3 q = p + d * s, a = q - hEnvAt[ 0 ], b = q - hEnvAt[ 1 ]; return dim * mix( textureLod( envMap, envMapRotation * a, hBlur( rough, s, length( a ) ) ).rgb, textureLod( hEnvRoom, envMapRotation * b, hBlur( rough, s, length( b ) ) ).rgb, w );
  }
  vec3 hMirror( vec3 viewDir, vec3 normal, float rough, vec3 p ) { vec3 r = normalize( mix( reflect( - viewDir, normal ), normal, pow4( rough ) ) ); return hAround( p, transformDirectionByInverseViewMatrix( r, viewMatrix ), rough ) * envMapIntensity; }
  // down in the sink most of what is mirrored is the sink: how much of it lies beyond the rim, in direction d?
  float hOut( vec3 p, vec3 d, float rough ) {
    if ( p.y > hWell[ 1 ].y - 0.012 || p.x < hWell[ 0 ].x - 0.01 || p.x > hWell[ 1 ].x + 0.01 || p.z < hWell[ 0 ].z - 0.01 || p.z > hWell[ 1 ].z + 0.01 ) return 1.0;
    vec2 e = d.xz + vec2( equal( d.xz, vec2( 0.0 ) ) ) * 1e-5, t = max( ( hWell[ 0 ].xz - p.xz ) / e, ( hWell[ 1 ].xz - p.xz ) / e ); float s = 0.015 + 0.2 * rough; return smoothstep( hWell[ 1 ].y - s, hWell[ 1 ].y + s, p.y + d.y * max( min( t.x, t.y ), 0.0 ) );
  }
  // is p in the sun? (soft, because the sun is not a point)
  float hSun( highp sampler2DShadow map, mat4 at, vec3 p, float spread, float outside ) {
    vec3 q = ( at * vec4( p, 1.0 ) ).xyz; if ( q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0 || q.z > 1.0 ) return outside; float s = 0.0, a = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    for ( int i = 0; i < 16; i ++ ) { if ( i == 8 && ( s < 0.001 || s > 7.999 ) ) return s * 0.125; float f = float( 15 - i ), r = sqrt( ( f + 0.5 ) / 16.0 ), t = f * 2.3999632 + a; s += texture( map, vec3( q.xy + vec2( cos( t ), sin( t ) ) * r * spread, q.z ) ); } return s / 16.0;      // (most places are all in or all out of the sun: the outer eight tell)
  }
  // The same without that half-size picture (phones, headsets): looked up here, with fewer samples. hSeen then holds, side by side, how
  // far things that move are from each lamp.
  float hTile( vec2 uv, float k ) { return texture2D( hSeen, vec2( ( clamp( uv.x, 0.004, 0.996 ) + k ) / 3.0, uv.y ) ).r; }
  vec2 hDisc( float i, float n, float a ) { float r = sqrt( ( i + 0.5 ) / n ), t = i * 2.3999632 + a; return vec2( cos( t ), sin( t ) ) * r; }
  float hWindow( mat4 see, vec3 P, float wide, float a, float k ) {
    vec4 q = see * vec4( P, 1.0 ); if ( q.w < 0.12 ) return 1.0; vec2 uv = q.xy / q.w; if ( any( lessThan( uv, vec2( 0.0 ) ) ) || any( greaterThan( uv, vec2( 1.0 ) ) ) ) return 1.0; float far = q.w - 0.006, reach = min( wide * ( 1.0 / max( q.w - 0.4, 0.2 ) - 1.0 / q.w ), 0.14 ), sum = 0.0, n = 0.0;
    for ( int i = 0; i < 6; i ++ ) { float z = hTile( uv + hDisc( float( i ), 6.0, a ) * reach, k ); if ( z < far ) { sum += z; n += 1.0; } } if ( n == 0.0 ) return 1.0;
    float r = max( wide * ( 1.0 / max( sum / n, 0.15 ) - 1.0 / q.w ), 0.004 ), hid = 0.0; for ( int i = 0; i < 8; i ++ ) hid += step( hTile( uv + hDisc( float( i ), 8.0, a + 1.0 ) * r, k ), far ); return 1.0 - hid / 8.0;
  }
  float hStrip( vec3 P, float a ) {
    vec2 q = vec2( hLampLine.y - P.y, P.z - hLampLine.z ); float d = length( q ), v = ( atan( q.y, q.x ) - 0.42 ) * 0.5 + 0.5, far = d - 0.006, x0 = ( P.x - hLampLine.x ) / hLampLine.w; if ( q.x < 0.02 || v > 1.0 || v < 0.0 ) return 1.0; float sum = 0.0, n = 0.0;
    for ( int i = 0; i < 6; i ++ ) { float l = ( fract( ( float( i ) + a * 0.159 ) / 6.0 ) * 2.0 - 1.0 ) * hLampWide.z, z = hTile( vec2( mix( x0, l, 0.4 * fract( float( i ) * 0.618 + 0.13 ) ) * 0.5 + 0.5, v ), 2.0 ); if ( z < far ) { sum += z; n += 1.0; } } if ( n == 0.0 ) return 1.0;
    float s = clamp( 1.0 - sum / n / d, 0.006, 0.8 ), hid = 0.0; for ( int i = 0; i < 8; i ++ ) { float l = ( fract( ( float( i ) + a * 0.159 ) / 8.0 ) * 2.0 - 1.0 ) * hLampWide.z; hid += step( hTile( vec2( mix( x0, l, s ) * 0.5 + 0.5, v + ( fract( float( i ) * 0.37 + 0.2 ) - 0.5 ) * 0.012 ), 2.0 ), far ); } return 1.0 - hid / 8.0;
  }
  vec4 hPastHere( vec3 P ) {
    if ( P.y < 0.3 || P.y > 1.75 || P.z > 1.2 || abs( P.x ) > 2.0 ) return vec4( 1.0 ); float a = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    vec3 s = vec3( hWindow( hLampSee[ 0 ], P, hLampWide.x, a, 0.0 ), hWindow( hLampSee[ 1 ], P, hLampWide.y, a, 1.0 ), hStrip( P, a ) ); return vec4( s, 1.0 );
  }
  // How much of the sky (window over the sink, side window), the shelf's lamp and all the rest is seen past things that move: from
  // the half-size picture, taking those of the four nearest values that lie at the same depth. (The wall behind the worktop has its own.)
  vec4 hPast( float z, vec3 P, vec3 G ) {
    if ( abs( hScreen.z ) < 0.5 ) return vec4( 1.0 );
    if ( G.z > 0.9 && P.z < - 0.592 ) { vec2 q = ( P.xy - hWall.xy ) / hWall.zw; if ( max( abs( q.x ), abs( q.y ) ) < 0.93 ) return hSheet( q, 1.0 ); }
    if ( hScreen.z < - 0.5 ) return hPastHere( P + G * 0.004 ); vec2 p = gl_FragCoord.xy * 0.5 - 0.5, f = fract( p ); ivec2 b = ivec2( floor( p ) ), top = ivec2( hScreen.xy ) - 1; vec4 s = vec4( 0.0 ); float all = 0.0;
    for ( int i = 0; i < 4; i ++ ) { ivec2 o = ivec2( i & 1, i >> 1 ), c = clamp( b + o, ivec2( 0 ), top ); vec2 m = mix( 1.0 - f, f, vec2( o ) ); float w = ( m.x * m.y + 0.02 ) * max( 1e-3, 1.0 - abs( texelFetch( hNear, c, 0 ).r - z ) / ( 0.015 * z ) ); s += w * texelFetch( hSeen, c, 0 ); all += w; }
    return s / all;
  }
  // a surface's fine relief under a broad lamp at \`at\`: n is its bent normal, g the flat one
  float hRelief( vec3 p, vec3 n, vec3 g, vec3 at ) { vec3 l = normalize( at - p ); return clamp( ( dot( n, l ) + 0.2 ) / max( dot( g, l ) + 0.2, 0.12 ), 0.4, 1.7 ); }
#endif`;

C.lights_fragment_maps = `
#if defined( RE_IndirectDiffuse ) && defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  vec3 hP = hWorld( geometryPosition ), hN = transformNormalByInverseViewMatrix( geometryNormal, viewMatrix ), hG = transformNormalByInverseViewMatrix( nonPerturbedNormal, viewMatrix ), hRest; vec4 hDirect, hV = hPast( - geometryPosition.z, hP, hG );
  float hNL = dot( hN, hSunDir ), hSlant = sqrt( max( 0.0, 1.0 - pow2( dot( hG, hSunDir ) ) ) ), hInSun = 0.0;      // (hSlant: a surface that the sun only grazes must look for its shadow farther away from itself)
  #if defined( LIT_MAP )
    hRest = texture2D( hRestMap, vLightUv ).rgb; hDirect = texture2D( hDirectMap, vLightUv ); hDirect *= hDirect * hDirectScale;
    #ifdef SURFACE
      hDirect.xyz *= vec3( hRelief( hP, hN, hG, hLampAt[ 0 ] ), hRelief( hP, hN, hG, hLampAt[ 1 ] ), hRelief( hP, hN, hG, hLampAt[ 2 ] ) );
    #endif
    hInSun = min( hDirect.w / max( dot( hG, hSunDir ), 0.08 ), 1.0 );
  #elif defined( LIT_VERTEX )
    hRest = vLitRest; hDirect = vec4( vLitDirect.xyz, 1.0 ); if ( hNL > 0.0 && vLitDirect.w > 0.01 ) hInSun = hSun( hSunStill, hSunAt, hP + hG * ( 0.004 + 0.024 * hSlant ), 10.0 * hSunStep.x, 0.0 ) * min( vLitDirect.w * 4.0, 1.0 );
  #else
    hAir( hP, hN, hRest, hDirect ); if ( hNL > 0.0 ) hInSun = hSun( hSunStill, hSunAt, hP + hG * 0.004, 10.0 * hSunStep.x, 0.0 );
  #endif
  #if defined( LIT_MAP ) || defined( LIT_VERTEX )
    if ( hInSun > 0.004 && hScreen.w > 0.5 ) hInSun *= hSun( hSunMoves, hSunAtMoves, hP + hG * 0.0005, 2.4 * hSunStep.y, 1.0 );
  #else
    if ( hInSun > 0.004 && hScreen.w > 0.5 ) hInSun *= hSun( hSunMoves, hSunAtMoves, hP + hG * ( 0.001 + 0.0045 * hSlant ), 2.4 * hSunStep.y, 1.0 );
  #endif
  #ifdef POLISHED
    if ( hG.y > 0.9 && hScreen.w > 0.5 ) { vec2 q = abs( hP.xz - hOver.xy ) / hOver.zw; if ( max( q.x, q.y ) < 0.93 ) hV = hGround( hP.xz ); }
  #endif
  // What hides the lamps hides some of the rest, too, which comes from the lit wall and the ceiling. And what stands in the way gives
  // back a little light itself (Jimenez et al. 2016, with the brightness of the things, not of what they stand on).
  hV.w *= mix( 1.0, ( hV.x + hV.y + hV.z ) / 3.0, 0.4 ); float hA = max( hV.w, ( ( hV.w * 0.28 - 0.8 ) * hV.w + 1.52 ) * hV.w );
  vec3 hHere = hRest * hA + hLamp[ 0 ] * ( hDirect.x * hV.x ) + hLamp[ 1 ] * ( hDirect.y * hV.y ) + hLamp[ 2 ] * ( hDirect.z * hV.z );
  #ifdef SKIN
    // light goes a few millimetres into the skin and comes out red: the shadow side is lit a little from the bright side
    { vec3 r2; vec4 d2; hAir( hP, - hN, r2, d2 ); vec3 back = r2 * hA + hLamp[ 0 ] * d2.x + hLamp[ 1 ] * d2.y + hLamp[ 2 ] * d2.z; hHere = mix( hHere, 0.5 * ( hHere + back ), vec3( 0.34, 0.16, 0.10 ) ); }
  #endif
  if ( hInSun > 0.004 ) { IncidentLight hS; hS.color = hLamp[ 3 ] * PI * hInSun; hS.direction = normalize( mat3( viewMatrix ) * hSunDir ); hS.visible = true; RE_Direct( hS, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); }
  // Rough surfaces mirror the room in general. In a dark corner there is less of it, and the panorama does not know: compare the
  // light that falls here with what the panorama would give. (Metal, too.)
  float hNV = saturate( dot( geometryNormal, geometryViewDir ) ), hDim = min( dot( hHere, vec3( 0.2126, 0.7152, 0.0722 ) ) / max( dot( hAround( hP, hN, -1.0 ), vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-3 ), 1.3 );
  float hSO = saturate( pow( hNV + hV.w, exp2( - 16.0 * material.roughness - 1.0 ) ) - 1.0 + hV.w );
  vec3 hShine = hMirror( geometryViewDir, geometryNormal, material.roughness, hP );
  #ifdef POLISHED
    // the worktop also mirrors what moves above it, blurred by its roughness
    if ( hBelowOn > 0.5 && hP.y > 0.9 && hG.y > 0.9 ) { vec2 at = vec2( 1.0 - gl_FragCoord.x / ( 2.0 * hScreen.x ), gl_FragCoord.y / ( 2.0 * hScreen.y ) ); vec4 m = textureLod( hBelow, at, 1.0 ) * 0.4 + textureLod( hBelow, at, 2.5 ) * 0.35 + textureLod( hBelow, at, 4.0 ) * 0.25; hShine = hShine * ( 1.0 - m.a ) + m.rgb; }
  #endif
  hShine *= mix( 1.0, hDim, max( smoothstep( 0.12, 0.55, material.roughness ), metalnessFactor ) );
  hShine = mix( hHere * 0.4, hShine, hOut( hP, transformDirectionByInverseViewMatrix( normalize( mix( reflect( - geometryViewDir, geometryNormal ), geometryNormal, pow4( material.roughness ) ) ), viewMatrix ), material.roughness ) );
  radiance += hShine * hSO;
  #ifdef USE_CLEARCOAT
    clearcoatRadiance += hMirror( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness, hP ) * hSO;
  #endif
  iblIrradiance += PI * hHere;      // (three.js lights the matt part with this, too)
#endif`;

// ---- surfaces of the house (house.js): textures laid out in metres ----
// SURFACE: vM is the place on the surface (m). hMap/hRough/hBump: a picture, how many metres it covers, how strong.
C.map_pars_fragment += `
#ifdef SURFACE
  varying vec2 vM; uniform vec4 hTone; uniform vec3 hRoughness; uniform vec4 hSizes; uniform float hBumpiness;
  #ifdef S_MAP
    uniform sampler2D hMap;
  #endif
  #ifdef S_ROUGH
    uniform sampler2D hRough;
  #endif
  #ifdef S_BUMP
    uniform sampler2D hBump;
  #endif
  #ifdef TILES
    varying vec2 vTint;
  #endif
  #ifdef FILM
    float hInk, hHaze;
  #endif
  #ifdef SPREAD
    uniform sampler2D hCover, hBump; uniform vec3 hBody; float hThick;
  #endif
#endif`;
C.map_fragment += `
#ifdef SURFACE
  #if defined( FILM )
    vec4 hArt = texture2D( hMap, vM ); if ( vM.x < 0.0 || vM.x > 1.0 ) hArt.a = 0.0; hInk = hArt.a; hHaze = FILM + 0.30 * pow( 1.0 - abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) ), 2.5 ); diffuseColor.rgb = hArt.rgb * hInk + 0.9 * hHaze * ( 1.0 - hInk );
  #elif defined( SPREAD )
    // how thick: what was painted (softened), less where the knife's streaks run
    { vec2 e = vec2( 0.0065, 0.0 ); float c = 0.25 * ( texture2D( hCover, vM + e.xy ).a + texture2D( hCover, vM - e.xy ).a + texture2D( hCover, vM + e.yx ).a + texture2D( hCover, vM - e.yx ).a ), n = texture2D( hBump, vM * vec2( 1.0, 0.45 ) / hSizes.z ).x - 0.5, k = texture2D( hBump, vM.yx * 2.3 + 0.37 ).y - 0.5;
      float body = c + hBody.y * ( n * 1.7 + k * 0.9 ); hThick = smoothstep( 0.22, 1.0, body ); diffuseColor.a = smoothstep( 0.30, 0.42, body ) * mix( hBody.z, 1.0, hThick ); if ( diffuseColor.a < 0.01 ) discard; diffuseColor.rgb *= mix( 0.86, 1.06, hThick ); hThick = hBody.x * ( hThick + 0.30 * n + 0.18 * k ); }
  #elif defined( S_TWO )
    diffuseColor.rgb = mix( diffuse, hTone.rgb, texture2D( hMap, vM / hSizes.x ).g );
  #elif defined( S_MAP )
    diffuseColor.rgb = mix( texture2D( hMap, vM / hSizes.x ).rgb, hTone.rgb, hTone.a );
  #endif
  #ifdef TILES
    diffuseColor.rgb = mix( mix( vec3( 0.80, 0.785, 0.745 ), vec3( 0.885, 0.875, 0.845 ), vTint.x ), vec3( 0.86, 0.835, 0.775 ), 0.35 * vTint.y );
  #endif
#endif`;
C.roughnessmap_fragment += `
#ifdef SURFACE
  roughnessFactor = hRoughness.x;
  #ifdef S_ROUGH
    roughnessFactor += hRoughness.y * ( texture2D( hRough, vM / hSizes.y ).g - hRoughness.z );
  #endif
  #ifdef TILES
    roughnessFactor += 0.05 * vTint.y;
  #endif
#endif`;
C.normal_fragment_maps += `
#ifdef SPREAD
  { vec3 sx = dFdx( - vViewPosition ), sy = dFdy( - vViewPosition ), r1 = cross( sy, normal ), r2 = cross( normal, sx ); float d = dot( sx, r1 ) * faceDirection; vec3 g = sign( d ) * ( dFdx( hThick ) * r1 + dFdy( hThick ) * r2 ); normal = normalize( abs( d ) * normal - g ); }
#endif
#if defined( SURFACE ) && defined( S_BUMP )
  { vec3 q0 = dFdx( - vViewPosition ), q1 = dFdy( - vViewPosition ); vec2 s0 = dFdx( vM ), s1 = dFdy( vM ); vec3 N = normal, a = cross( q1, N ), b = cross( N, q0 ), T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y; float d = max( dot( T, T ), dot( B, B ) ), k = d == 0.0 ? 0.0 : inversesqrt( d );
    vec3 h = texture2D( hBump, vM / hSizes.z ).xyz * 2.0 - 1.0; h.xy *= hBumpiness; normal = normalize( T * k * h.x + B * k * h.y + N * h.z ); }
#endif`;
