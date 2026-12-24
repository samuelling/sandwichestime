// What things are made of. The numbers are the same as in tools/blender/house_mats.py and build_props.py, so that the page and the
// path-traced pictures it is compared with agree. The light comes from light.js.
import * as THREE from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { withLight } from './light.js';

// Which set of files: the full one, or a light one for phones and slow lines (assets/lite mirrors the paths under assets).
export let lite = false; export const setDetail = d => { lite = d === 'lite'; };

// ---- pictures ----
const manager = new THREE.LoadingManager(); export const houseManager = manager;
export const track = async (url, work) => { manager.itemStart(url); try { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return await work(r); } finally { manager.itemEnd(url); } };
export const getJSON = u => track(u, r => r.json()), getBytes = u => track(u, r => r.arrayBuffer());
let anisotropy = 8; export const setSurfaceAnisotropy = n => { anisotropy = Math.min(8, n); };
// Decoded away from the main thread where the browser can.
const picture = url => track(url, async r => { const blob = await r.blob(); try { return await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); } catch { const im = new Image(); im.src = URL.createObjectURL(blob); await im.decode(); im.dataset.flip = '1'; return im; } });
export async function texture(url, { srgb = false, wrap = true, mips = true } = {}) {
  const im = await picture(url), t = new THREE.Texture(im); t.flipY = !!im.dataset; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.anisotropy = mips ? anisotropy : 1; t.generateMipmaps = mips; if (!mips) t.minFilter = THREE.LinearFilter; t.needsUpdate = true; t.name = url; return t;
}
export async function highRange(url) { const e = new EXRLoader().parse(await getBytes(url)), t = new THREE.DataTexture(e.data, e.width, e.height, e.format, e.type); t.colorSpace = THREE.NoColorSpace; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; return t; }
export class Pictures {
  constructor(base) { this.base = base; this.jobs = new Map(); this.have = {}; }
  want(name, o) { if (!this.jobs.has(name)) this.jobs.set(name, texture(`${this.base}tex/${name}${name === 'label_bag' ? '.webp' : '.jpg'}`, o).then(t => (this.have[name] = t))); return this.jobs.get(name); }
  // the pictures that some surfaces need
  for(names) { const jobs = []; for (const n of names) { const s = SURFACES[n]; if (!s) continue; if (s.map) jobs.push(this.want(s.map[0], { srgb: !s.two, wrap: s.art !== true })); if (s.rough[3]) jobs.push(this.want(s.rough[3])); if (s.bump) jobs.push(this.want(s.bump[0])); } return Promise.all(jobs); }
}

// ---- surfaces ----
// map, rough, bump: [picture, metres it covers, ...]; tone: colour mixed in, and how much; two: the picture mixes `color` and this one;
// rough: [value] or [value, how much the picture changes it, the picture's middle, picture, metres]; bump: [..., strength]
const smear = m => ['smear', m];
export const SURFACES = {
  stone: { map: ['stone', 2.4], rough: [0.10, 0.10, 0, ...smear(1.7)], more: { POLISHED: '' } }, sealant: { color: [0.80, 0.79, 0.76], rough: [0.35] },
  glaze: { color: [0.84, 0.83, 0.79], rough: [0.055], bump: ['glaze_n', 0.5, 0.125], ior: 1.54, more: { TILES: '' } }, grout: { color: [0.50, 0.485, 0.45], two: [0.62, 0.605, 0.57], map: ['grain', 0.35], rough: [0.92], bump: ['grain_n', 0.12, 0.8] },
  paint_sage: { color: [0.170, 0.215, 0.150], rough: [0.36, 0.16, 0.5, 'paint_rough', 0.45], bump: ['paint_n', 0.45, 0.2] }, paint_white: { color: [0.80, 0.78, 0.725], rough: [0.38, 0.16, 0.5, 'paint_rough', 0.45], bump: ['paint_n', 0.45, 0.18] },
  plaster: { color: [0.79, 0.752, 0.675], rough: [0.86], bump: ['plaster_n', 1.5, 0.35] }, ceiling: { color: [0.83, 0.815, 0.775], rough: [0.86], bump: ['plaster_n', 1.5, 0.35] },
  carcass: { color: [0.70, 0.665, 0.60], rough: [0.6] }, plinth: { color: [0.018, 0.018, 0.018], rough: [0.55] }, slot_dark: { color: [0.012, 0.012, 0.012], rough: [0.6] }, gasket: { color: [0.60, 0.60, 0.59], rough: [0.7] },
  oak: { map: ['oak', 1.83], tone: [0.60, 0.44, 0.275, 0.38], rough: [0.30, 0.25, 0, 'oak_rough', 1.83], bump: ['oak_n', 1.83, 0.8] }, birch: { map: ['oak', 1.83], tone: [0.80, 0.66, 0.46, 0.55], rough: [0.30, 0.25, 0, 'oak_rough', 1.83], bump: ['oak_n', 1.83, 0.8] },
  parquet: { map: ['parquet', 3.4 * 0.62], tone: [0.42, 0.28, 0.165, 0.15], rough: [0.22, 0.33, 0, 'parquet_rough', 3.4 * 0.62], bump: ['parquet_n', 3.4 * 0.62, 1.0] },
  brass: { color: [0.72, 0.505, 0.235], metal: 1, rough: [0.20, 0.10, 0, ...smear(0.35)] }, steel: { color: [0.62, 0.62, 0.61], metal: 1, rough: [0.06, 0.06, 0, ...smear(0.35)] }, steel_satin: { color: [0.60, 0.595, 0.58], metal: 1, rough: [0.21, 0.10, 0, ...smear(0.35)] },
  steel_brushed: { color: [0.56, 0.56, 0.555], metal: 1, rough: [0.20, 0.25, 0, 'brushed_rough', 0.6], bump: ['brushed_n', 0.6, 0.5] }, chrome: { color: [0.66, 0.66, 0.65], metal: 1, rough: [0.05, 0.05, 0, ...smear(0.35)] }, iron_black: { color: [0.03, 0.03, 0.03], metal: 1, rough: [0.45, 0.10, 0, ...smear(0.35)] },
  hob_glass: { color: [0.0045, 0.0045, 0.005], two: [0.62, 0.62, 0.62], map: ['hob', 1], rough: [0.045], ior: 1.52 }, fridge: { color: [0.735, 0.715, 0.66], rough: [0.24, 0.16, 0.5, 'paint_rough', 0.25], bump: ['paint_n', 0.25, 0.12] }, fridge_inner: { color: [0.80, 0.80, 0.79], rough: [0.4] },
  plastic_white: { color: [0.80, 0.79, 0.765], rough: [0.5] }, enamel_white: { color: [0.80, 0.78, 0.735], rough: [0.22] }, stoneware_cream: { color: [0.70, 0.645, 0.53], rough: [0.26] }, stoneware_blue: { color: [0.052, 0.098, 0.165], rough: [0.26] }, cork: { color: [0.36, 0.22, 0.12], rough: [0.9] },
  linen_blind: { color: [0.68, 0.62, 0.49], rough: [0.92], bump: ['linen_n', 0.27, 0.8] }, linen_runner: { color: [0.42, 0.345, 0.22], rough: [0.92], bump: ['linen_n', 0.27, 0.8] }, linen_apron: { color: [0.17, 0.225, 0.30], rough: [0.92], bump: ['linen_n', 0.27, 0.8] }, towel_stripe: { color: [0.76, 0.735, 0.67], rough: [0.92], bump: ['linen_n', 0.27, 0.8] },
  shirt: { map: ['shirt', 0.12], rough: [0.88], bump: ['linen_n', 0.16, 0.5] },
  // the sandwich things
  bread: { map: ['bread', 1], rough: [0.92], bump: ['bread_n', 1, 1.0] }, crust: { map: ['crust', 1], rough: [0.58], bump: ['crust_n', 1, 1.0] }, label_pb: { map: ['label_pb', 1], rough: [0.32] }, label_jelly: { map: ['label_jelly', 1], rough: [0.32] },
  pb: { color: [0.44, 0.215, 0.066], rough: [0.30], bump: ['spread_n', 0.12, 0.8] }, jelly: { color: [0.052, 0.006, 0.036], rough: [0.07], bump: ['spread_n', 0.10, 1.0] },
  lid_red: { color: [0.42, 0.018, 0.014], rough: [0.30] }, clip_blue: { color: [0.05, 0.19, 0.46], rough: [0.33] }, bell_black: { color: [0.012, 0.012, 0.013], rough: [0.22] }, rubber: { color: [0.02, 0.02, 0.02], rough: [0.8] }, liner: { color: [0.80, 0.78, 0.72], rough: [0.5] }, lid_gold: { color: [0.70, 0.47, 0.17], metal: 1, rough: [0.20, 0.12, 0, ...smear(0.35)] },
  walnut: { map: ['oak', 0.6], tone: [0.045, 0.018, 0.009, 0.82], rough: [0.34], bump: ['oak_n', 0.6, 0.6] }, plate_glaze: { map: ['plate', 1], rough: [0.10, 0.10, 0, 'grain', 0.4], bump: ['glaze_n', 0.25, 0.10] }, bisque: { color: [0.46, 0.33, 0.22], rough: [0.85] }, gingham: { map: ['gingham', 0.284], tone: [0.42, 0.43, 0.41, 0.12], rough: [0.95], bump: ['gingham_n', 0.284, 0.55] },
  film: { map: ['label_bag', 1], art: true, rough: [0.06], film: 0.035 },
};
export const GLOW = { lamp_strip: [1.0, 0.80, 0.55, 9], lamp_down: [1.0, 0.86, 0.68, 6], glass_opal: [1.0, 0.82, 0.58, 3] }, PANES = { glass: [0.97, 0.985, 0.975], glass_shelf: [0.90, 0.95, 0.93], plastic_clear: [0.86, 0.89, 0.90], picture_glass: [1, 1, 1], glass_smoked: [0.52, 0.46, 0.40], jar_clear: [0.97, 0.985, 0.975] };

// See-through sheets (glass, film) are not refracted: they mirror, dim a little and carry what is printed on them. What is behind them is
// drawn first and shows through: PANE is the share of light a sheet keeps, FILM the milkiness of the bag, whose print is in the texture.
THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment.replace('gl_FragColor =', `
#if defined( PANE ) || defined( FILM )
  { float f = saturate( 0.04 + 0.96 * pow( 1.0 - abs( dot( normal, normalize( vViewPosition ) ) ), 5.0 ) );
  #ifdef FILM
    diffuseColor.a = 1.0 - ( 1.0 - hInk ) * ( 1.0 - hHaze ) * ( 1.0 - 0.7 * f );
  #else
    diffuseColor.a = f + ( 1.0 - f ) * PANE;
  #endif
  }
#endif
gl_FragColor =`);
const clear = { transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.DoubleSide };

// A material with more uniforms and defines of its own on top of the light's.
export function dress(m, own, defines, key = 'surface') { m.defines = { ...m.defines, ...defines }; m.onBeforeCompile = s => { withLight(s); Object.assign(s.uniforms, own); }; m.customProgramCacheKey = () => key; m.userData.own = own; return m; }
export function surface(name, pictures, own = {}, defines = {}) {
  if (GLOW[name]) { const [r, g, b, p] = GLOW[name], m = new THREE.MeshBasicMaterial({ color: new THREE.Color(r * p, g * p, b * p) }); m.name = name; return m; }
  if (PANES[name]) { const [r, g, b] = PANES[name], m = dress(new THREE.MeshStandardMaterial({ color: 0, roughness: 0.02, metalness: 0, ...clear }), own, { ...defines, PANE: (1 - (r + g + b) / 3).toFixed(4) }); m.name = name; return m; }
  const s = SURFACES[name], t = pictures.have, d = { SURFACE: '', ...s.more, ...defines }; if (!s) throw new Error('no surface ' + name);
  Object.assign(own, { hTone: { value: new THREE.Vector4(...(s.two ? [...s.two, 0] : s.tone || [0, 0, 0, 0])) }, hRoughness: { value: new THREE.Vector3(s.rough[0], s.rough[1] || 0, s.rough[2] || 0) }, hSizes: { value: new THREE.Vector4(s.map?.[1] || 1, s.rough[4] || 1, s.bump?.[1] || 1, 0) }, hBumpiness: { value: s.bump?.[2] || 0 } });
  if (s.map) { d.S_MAP = ''; if (s.two) d.S_TWO = ''; own.hMap = { value: t[s.map[0]] }; } if (s.rough[3]) { d.S_ROUGH = ''; own.hRough = { value: t[s.rough[3]] }; } if (s.bump) { d.S_BUMP = ''; own.hBump = { value: t[s.bump[0]] }; } if (s.film) d.FILM = s.film.toFixed(4);
  const m = s.ior ? new THREE.MeshPhysicalMaterial({ ior: s.ior }) : new THREE.MeshStandardMaterial(); m.metalness = s.metal || 0; m.roughness = s.rough[0]; if (s.color) m.color.setRGB(...s.color); if (s.film) Object.assign(m, clear); if (/^(linen|towel)_/.test(name)) m.side = THREE.DoubleSide;      // cloth is a single sheet
  m.name = name; return dress(m, own, d);
}
// Peanut butter or jelly on a slice. `cover` is what has been painted so far (its alpha); the shader gives it a body: thick where much
// was put, streaky where the knife has dragged it thin.
export function spread(kind, pictures, cover) {
  const s = SURFACES[kind], pb = kind === 'pb', m = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: s.rough[0] }); m.color.setRGB(...s.color); m.name = 'spread_' + kind;
  return dress(m, { hTone: { value: new THREE.Vector4() }, hRoughness: { value: new THREE.Vector3(s.rough[0], 0, 0) }, hSizes: { value: new THREE.Vector4(1, 1, 0.45, 0) }, hBumpiness: { value: 0 }, hCover: { value: cover }, hBump: { value: pictures.have.spread_n }, hBody: { value: new THREE.Vector3(pb ? 0.0016 : 0.0011, pb ? 0.42 : 0.30, pb ? 0.90 : 0.55) } }, { SURFACE: '', SPREAD: '' }, 'spread');
}
