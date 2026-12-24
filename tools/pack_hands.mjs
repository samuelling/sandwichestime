#!/usr/bin/env node
// Packs the drawn arm (tools/hands/export_hands.py) for the page: numbers rounded, meshopt-compressed, with a coarser list of triangles for shadows.
//   node tools/pack_hands.mjs RAW assets/hands      (needs meshoptimizer: run it where that is installed)
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(path.join(process.cwd(), 'x.js')), { MeshoptEncoder: E, MeshoptSimplifier: S } = await import(require.resolve('meshoptimizer')); await E.ready; await S.ready;
const [raw, out] = process.argv.slice(2), J = JSON.parse(fs.readFileSync(raw + '.json')), B = fs.readFileSync(raw + '.bin'), parts = [], file = { J: J.J, names: J.names, elbow: J.elbow, shoulder: J.shoulder, parts: {} }; let at = 0;
const add = u8 => { const r = [at, u8.length]; parts.push(u8); at += u8.length; const pad = (4 - at % 4) % 4; if (pad) { parts.push(new Uint8Array(pad)); at += pad; } return r; }, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
for (const [name, d] of Object.entries(J.parts)) {
  const get = (k, T) => new T(B.buffer.slice(B.byteOffset + d[k][0], B.byteOffset + d[k][0] + d[k][1])), P = get('P', Float32Array), N = get('N', Float32Array), U = get('UV', Float32Array), jt = get('joints', Uint8Array), w = get('weights', Float32Array), F = get('F', Uint32Array);
  const [remap, n] = E.reorderMesh(F, true, true), back = new Uint32Array(n); remap.forEach((to, from) => { if (to !== 0xffffffff) back[to] = from; }); const lo = [9, 9, 9], hi = [-9, -9, -9], ul = [9e9, 9e9], uh = [-9e9, -9e9];
  for (const v of back) { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[3 * v + k]); hi[k] = Math.max(hi[k], P[3 * v + k]); } for (let k = 0; k < 2; k++) { ul[k] = Math.min(ul[k], U[2 * v + k]); uh[k] = Math.max(uh[k], U[2 * v + k]); } }
  const p = new Uint16Array(4 * n), q = new Int16Array(4 * n), u = new Uint16Array(2 * n), s = new Uint8Array(8 * n), near = new Float32Array(3 * n), r = (x, a, b) => Math.round(clamp((x - a) / (b - a), 0, 1) * 65535);
  back.forEach((v, i) => {
    for (let k = 0; k < 3; k++) { p[4 * i + k] = r(P[3 * v + k], lo[k], hi[k]); q[4 * i + k] = Math.round(clamp(N[3 * v + k], -1, 1) * 32767); near[3 * i + k] = P[3 * v + k]; } for (let k = 0; k < 2; k++) u[2 * i + k] = r(U[2 * v + k], ul[k], uh[k]);
    const W = [0, 1, 2, 3].map(k => Math.round(w[4 * v + k] * 255)); W[0] += 255 - W.reduce((a, b) => a + b); for (let k = 0; k < 4; k++) { s[8 * i + k] = W[k] ? jt[4 * v + k] : 0; s[8 * i + 4 + k] = W[k]; }
  });
  const enc = (a, size) => add(E.encodeVertexBuffer(new Uint8Array(a.buffer), n, size)), idx = I => { const a = new Uint16Array(I); return add(E.encodeIndexBuffer(new Uint8Array(a.buffer), a.length, 2)); }, C = S.simplify(F, near, 3, Math.floor(F.length / 3 * 0.28) * 3, 0.0006, ['ErrorAbsolute'])[0];
  file.parts[name] = { vertices: n, triangles: F.length / 3, coarse: C.length / 3, lo, hi, ul, uh, P: enc(p, 8), N: enc(q, 8), U: enc(u, 4), S: enc(s, 8), F: idx(F), C: idx(C) }; console.log(name, n, 'points', F.length / 3, 'triangles, for shadows', C.length / 3);
}
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'hands.bin'), Buffer.concat(parts.map(p => Buffer.from(p.buffer, p.byteOffset, p.length)))); fs.writeFileSync(path.join(out, 'hands.json'), JSON.stringify(file, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? +v.toPrecision(7) : v))); console.log((at / 1e3).toFixed(0), 'kB');
