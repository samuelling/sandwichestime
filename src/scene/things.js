// The shapes of the sandwich things (tools/blender/build_props.py), with their materials. props.js puts them together and makes them work.
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { unpack } from './house.js';
import { surface, spread, getJSON, getBytes, PANES } from './surfaces.js';

export class Things {
  static async load(pictures, base) {
    const t = new Things(), [J, bin] = await Promise.all([getJSON(base + 'things.json'), getBytes(base + 'things.bin'), MeshoptDecoder.ready]); t.pictures = pictures; t.mats = new Map(); t.parts = new Map(); const u8 = new Uint8Array(bin);
    await Promise.all([pictures.for(new Set([...J.draws.map(d => d.material), 'pb', 'jelly'])), pictures.want('spread_n')]);
    for (const d of J.draws) { const g = unpack(d, u8); (t.parts.get(d.part) || t.parts.set(d.part, []).get(d.part)).push([d.material, g]); } return t;
  }
  material(name) { if (!this.mats.has(name)) this.mats.set(name, surface(name, this.pictures)); return this.mats.get(name); }
  geometry(part, material) { const L = this.parts.get(part); if (!L) throw new Error('no part ' + part); return material ? L.find(([m]) => m === material)[1] : L[0][1]; }
  // One mesh per material, in a group if there are several.
  part(name, { shadow = true, aoi = true } = {}) {
    const L = this.parts.get(name); if (!L) throw new Error('no part ' + name);
    const M = L.map(([m, g]) => { const o = new THREE.Mesh(g, this.material(m)); o.name = `${name}/${m}`; o.castShadow = shadow; o.userData.noShadow = !shadow; if (!aoi) o.userData.noAOI = true; if (o.material.transparent) o.renderOrder = 1; if (g.userData.coarse && !PANES[m]) o.raycast = coarsely; return o; });
    if (M.length === 1) return M[0]; const G = new THREE.Group(); G.name = name; G.add(...M); return G;
  }
  spread(kind, cover) { return spread(kind, this.pictures, cover); }
}
// Pointing at something need not test its finest triangles.
function coarsely(ray, hits) { const g = this.geometry; this.geometry = g.userData.coarse; THREE.Mesh.prototype.raycast.call(this, ray, hits); this.geometry = g; }
