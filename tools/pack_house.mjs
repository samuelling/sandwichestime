#!/usr/bin/env node
// Packs the house's geometry (tools/blender/export_house.py) for the page: far-off scans thinned, numbers rounded, meshopt-compressed.
//
//   npm i meshoptimizer && node tools/pack_house.mjs RAW assets/house [house]      // RAW.bin, RAW.json -> house.bin, house.json
//
// Per draw: position (16 bits per axis over the draw's box), normal (16 bits), uv (16 bits over its range), and lightmap uv, or the
// light itself for things lit per vertex (square roots, 8 bits; and whether the sun can get there), or the two numbers that make each tile a little different. Things that
// move (light: air) also get a second, coarser list of triangles for the shadow maps.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(path.join(process.cwd(), 'x.js')), { MeshoptEncoder: E, MeshoptSimplifier: S } = await import(process.env.MESHOPT || require.resolve('meshoptimizer')); await E.ready; await S.ready;
const [raw, out, base = 'house'] = process.argv.slice(2), J = JSON.parse(fs.readFileSync(raw + '.json')), B = fs.readFileSync(raw + '.bin'), sect = ([o, n], T) => new T(B.buffer.slice(B.byteOffset + o, B.byteOffset + o + n));
// how far to thin what is only ever seen from across the room: share of triangles, largest error (m)
const THIN = [[/^floor_plant/, 0.22, 0.004], [/^hall_plant/, 0.12, 0.008], [/^sill_plant/, 0.6, 0.001], [/^books/, 0.12, 0.003], [/^basket/, 0.18, 0.006], [/^broom/, 0.35, 0.003], [/^stool/, 0.5, 0.002], [/^chair_/, 0.7, 0.0008], [/^fruit/, 0.35, 0.0008], [/^(jug|vase)/, 0.5, 0.0008], [/^(photo|picture_)/, 0.5, 0.0008], [/^wall_clock/, 0.6, 0.0005], [/^radiator|^dresser_ware/, 0.8, 0.0004]];
const LIGHT = 4.0, parts = []; let at = 0; const add = u8 => { const r = [at, u8.length]; parts.push(u8); at += u8.length; const pad = (4 - at % 4) % 4; if (pad) { parts.push(new Uint8Array(pad)); at += pad; } return r; };
const GRID = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]]; for (const d of J.draws) if (d.light !== 'air') { const X = sect(d.X, Float32Array); for (let i = 0; i < d.vertices; i++) for (let k = 0; k < 3; k++) { GRID[0][k] = Math.min(GRID[0][k], X[12 * i + k]); GRID[1][k] = Math.max(GRID[1][k], X[12 * i + k]); } }      // one grid for the whole house: pieces that meet stay together
const stats = [0, 0, 0], C = 12, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), draws = [];
for (const d of J.draws) {
  const X = sect(d.X, Float32Array), F = new Uint32Array(sect(d.F, Int32Array)), rest = d.rest && sect(d.rest, Float32Array), direct = d.direct && sect(d.direct, Float32Array), sunny = d.sunny && sect(d.sunny, Float32Array), idx = [], order = [], map = new Int32Array(d.vertices).fill(-1), ranges = []; stats[0] += F.length / 3;
  const pos = new Float32Array(d.vertices * 3); for (let i = 0; i < d.vertices; i++) for (let k = 0; k < 3; k++) pos[3 * i + k] = X[C * i + k];
  // what must survive thinning, besides the shape: the direction it faces and how bright it is
  const lum = rest && new Float32Array(5 * d.vertices); if (lum) for (let i = 0; i < d.vertices; i++) { for (let k = 0; k < 3; k++) lum[5 * i + k] = X[C * i + 3 + k]; lum[5 * i + 3] = rest[3 * i + 1]; lum[5 * i + 4] = Math.min(3, direct[3 * i] + direct[3 * i + 1] + direct[3 * i + 2]); }
  for (const [name, start, count] of d.ranges) {
    let I = F.slice(3 * start, 3 * (start + count)); const thin = THIN.find(([re]) => re.test(name)), flags = ['ErrorAbsolute', ...(/^(photo|picture_)/.test(name) ? ['LockBorder'] : [])];
    if (thin && count > 400) I = lum ? S.simplifyWithAttributes(I, pos, 3, lum, 5, [0.5, 0.5, 0.5, 0.6, 0.6], null, Math.floor(count * thin[1]) * 3, thin[2], flags)[0] : S.simplify(I, pos, 3, Math.floor(count * thin[1]) * 3, thin[2], flags)[0];
    if (!I.length) continue;
    // give the range its own small vertex list, in the order the graphics processor likes
    const own = new Map(), J2 = new Uint32Array(I.length); I.forEach((v, i) => { if (!own.has(v)) own.set(v, own.size); J2[i] = own.get(v); }); const [remap] = E.reorderMesh(J2, true, true), back = new Uint32Array(own.size); for (const [v, i] of own) if (remap[i] !== 0xffffffff) back[remap[i]] = v;
    const base = order.length; for (const v of back) order.push(v); ranges.push([name, idx.length / 3, J2.length / 3]); for (const i of J2) idx.push(base + i);
  }
  const n = order.length; if (!n) continue; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], ul = [1e9, 1e9], uh = [-1e9, -1e9]; for (const v of order) { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], X[C * v + k]); hi[k] = Math.max(hi[k], X[C * v + k]); } for (let k = 0; k < 2; k++) { ul[k] = Math.min(ul[k], X[C * v + 6 + k]); uh[k] = Math.max(uh[k], X[C * v + 6 + k]); } }
  if (d.light !== 'air') { lo.splice(0, 3, ...GRID[0]); hi.splice(0, 3, ...GRID[1]); }
  const q = (x, a, b, m) => Math.round(clamp((x - a) / Math.max(b - a, 1e-9), 0, 1) * m), P = new Uint16Array(4 * n), N = new Int16Array(4 * n), U = new Uint16Array(2 * n), L = new Uint16Array(2 * n), T = new Uint8Array(4 * n), V = new Uint8Array(8 * n);
  order.forEach((v, i) => {
    const o = C * v; for (let k = 0; k < 3; k++) { P[4 * i + k] = q(X[o + k], lo[k], hi[k], 65535); N[4 * i + k] = Math.round(clamp(X[o + 3 + k], -1, 1) * 32767); } for (let k = 0; k < 2; k++) { U[2 * i + k] = q(X[o + 6 + k], ul[k], uh[k], 65535); L[2 * i + k] = Math.round(clamp(X[o + 8 + k], 0, 1) * 65535); T[4 * i + k] = Math.round(clamp(X[o + 10 + k], 0, 1) * 255); }
    if (rest) { for (let k = 0; k < 3; k++) V[8 * i + k] = Math.round(Math.sqrt(clamp(rest[3 * v + k] / LIGHT, 0, 1)) * 255); for (let k = 0; k < 3; k++) V[8 * i + 3 + k] = Math.round(Math.sqrt(clamp(direct[3 * v + k] / LIGHT, 0, 1)) * 255); V[8 * i + 6] = sunny[v] ? 255 : 0; }
  });
  const enc = (a, size) => add(E.encodeVertexBuffer(new Uint8Array(a.buffer), n, size)), wide = n > 65535, I = wide ? new Uint32Array(idx) : new Uint16Array(idx), o = { material: d.material, region: d.region, moves: d.moves || undefined, light: d.light, vertices: n, triangles: idx.length / 3, wide: wide || undefined, lo, hi, ul, uh, ranges, P: enc(P, 8), N: enc(N, 8), U: enc(U, 4), F: add(E.encodeIndexBuffer(new Uint8Array(I.buffer), I.length, wide ? 4 : 2)) };
  if (d.light === 'wall' || d.light === 'room') o.L = enc(L, 4); if (d.light === 'vertex') o.V = enc(V, 8); if (d.material === 'glaze') o.T = enc(T, 4);
  if (d.light === 'air') { o.part = d.part; const p2 = new Float32Array(3 * n); order.forEach((v, i) => { for (let k = 0; k < 3; k++) p2[3 * i + k] = pos[3 * v + k]; }); const c = S.simplify(new Uint32Array(idx), p2, 3, Math.floor(idx.length / 3 * 0.12) * 3, 0.0007, ['ErrorAbsolute', 'Prune'])[0]; if (c.length && c.length < idx.length) { const q = wide ? c : new Uint16Array(c); o.C = add(E.encodeIndexBuffer(new Uint8Array(q.buffer, q.byteOffset, q.byteLength), q.length, wide ? 4 : 2)); o.coarse = c.length / 3; } }
  draws.push(o); stats[1] += o.triangles; stats[2] += n;
}
const have = new Set(draws.flatMap(d => d.ranges.map(r => r[0]))), round = (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? +v.toPrecision(7) : v);
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, base + '.bin'), Buffer.concat(parts.map(p => Buffer.from(p.buffer, p.byteOffset, p.length)))); fs.writeFileSync(path.join(out, base + '.json'), JSON.stringify({ light: LIGHT, draws, objects: Object.fromEntries(Object.entries(J.objects).filter(([k]) => have.has(k))), lamps: J.lamps, sun: J.sun }, round));
console.log(`${draws.length} draws, ${Math.round(stats[0])} -> ${Math.round(stats[1])} triangles, ${stats[2]} vertices, ${(at / 1e6).toFixed(2)} MB`);
