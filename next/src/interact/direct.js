// The landmark network without the detours. By way of the processor, a camera picture makes three trips to the graphics
// processor and back: to cut the crops out of it, and to fetch each of the network's two answers; and every trip waits for
// whatever else is being drawn just then. Here the graphics processor itself cuts the crops (and paints the other hand out),
// straight into the network's input, and the answers for both hands come back together: one trip.
import { LINKS, MEAN, NET, STD } from './handtrack.js';

const CUT = /* wgsl */`
struct Crop { at: vec4f, size: vec4f, bones: array<vec4f, ${2 * LINKS.length}> }      // at: corner in the picture (px), picture px per crop px, is there a hand to hide; size: of the picture, then the square of how thick the other hand and this one are (crop px)
@group(0) @binding(0) var pic: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> c: Crop;
@group(0) @binding(3) var<storage, read_write> out: array<f32>;
fn near(first: u32, p: vec2f) -> f32 {      // squared distance to a hand's bones
  var m = 1e9; for (var i = first; i < first + ${LINKS.length}u; i++) { let b = c.bones[i]; let d = b.zw - b.xy; let e = p - b.xy - clamp(dot(p - b.xy, d) / max(dot(d, d), 1e-6), 0.0, 1.0) * d; m = min(m, dot(e, e)); } return m;
}
fn look(q: vec2f) -> vec3f { if (any(q < vec2f(0.0)) || any(q > c.size.xy)) { return vec3f(0.0); } return textureSampleLevel(pic, smp, q / c.size.xy, 0.0).rgb; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let p = vec2f(g.xy) + 0.5; var s = vec3f(0.0);
  for (var k = 0u; k < 4u; k++) { s += look(c.at.xy + (p + 0.5 * vec2f(f32(k & 1u), f32(k >> 1u)) - 0.25) * c.at.z); }
  s *= 63.75; if (c.at.w > 0.0) { if (near(0u, p) < c.size.z && near(${LINKS.length}u, p) > c.size.w) { s = vec3f(124.0, 116.0, 104.0); } }
  let x = (s - vec3f(${MEAN.join(', ')})) / vec3f(${STD.join(', ')}); let i = g.y * ${NET}u + g.x; out[i] = x.r; out[i + ${NET * NET}u] = x.g; out[i + ${2 * NET * NET}u] = x.b;
}`;

export class Direct {
  constructor(L, net) {
    const d = this.d = L.getWebGpuDevice(), U = GPUBufferUsage; this.net = net; this.pipe = d.createComputePipeline({ layout: 'auto', compute: { module: d.createShaderModule({ code: CUT }), entryPoint: 'main' } }); this.smp = d.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.hand = [0, 1].map(() => { const into = d.createBuffer({ size: 12 * NET * NET, usage: U.STORAGE | U.COPY_SRC | U.COPY_DST }), par = d.createBuffer({ size: 32 + 32 * LINKS.length, usage: U.UNIFORM | U.COPY_DST }); return { into, par, val: new Float32Array(8 + 8 * LINKS.length), t: new L.Tensor(into, [1, 3, NET, NET], 'float32') }; }); this.back = [];
  }
  size(w, h) {
    this.pic?.destroy(); this.w = w; this.h = h; const T = GPUTextureUsage; this.pic = this.d.createTexture({ size: [w, h], format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT });
    for (const H of this.hand) H.bind = this.d.createBindGroup({ layout: this.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: this.pic.createView() }, { binding: 1, resource: this.smp }, { binding: 2, resource: { buffer: H.par } }, { binding: 3, resource: { buffer: H.into } }] });
  }
  // img: the picture, w x h; crops: at most two (handtrack.js: plan). Returns the network's two answers for each. The picture
  // has been read when this returns its promise, and may be passed on.
  async run(img, w, h, crops) {
    const d = this.d, n = crops.length; if (!n) return []; if (w !== this.w || h !== this.h) this.size(w, h);
    d.queue.copyExternalImageToTexture({ source: img }, { texture: this.pic }, [w, h]); const enc = d.createCommandEncoder(), pass = enc.beginComputePass(); pass.setPipeline(this.pipe);
    crops.forEach((c, k) => { const H = this.hand[k], v = H.val, s = NET / c.size, x0 = c.cx - c.size / 2, y0 = c.cy - c.size / 2, o = c.hide; v.set([x0, y0, 1 / s, o ? 1 : 0, w, h, o ? (o.r * s) ** 2 : 0, o ? (o.ro * s) ** 2 : 0]);
      if (o) [o.px, o.own].forEach((P, i) => LINKS.forEach(([a, b], j) => v.set([(P[2 * a] - x0) * s, (P[2 * a + 1] - y0) * s, (P[2 * b] - x0) * s, (P[2 * b + 1] - y0) * s], 8 + 4 * (i * LINKS.length + j))));
      d.queue.writeBuffer(H.par, 0, v); pass.setBindGroup(0, H.bind); pass.dispatchWorkgroups(NET / 8, NET / 8); });
    pass.end(); d.queue.submit([enc.finish()]);
    const outs = (await Promise.all(crops.map((_, k) => this.net.run(this.hand[k].t)))).flat(), bufs = outs.map(o => o.toGpuBuffer()), len = 4 * outs[0].shape.reduce((a, b) => a * b, 1), all = len * outs.length;
    const B = this.back.find(b => b.size >= all) || d.createBuffer({ size: 4 * len, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); this.back = this.back.filter(b => b !== B);
    const e2 = d.createCommandEncoder(); bufs.forEach((b, k) => e2.copyBufferToBuffer(b, 0, B, k * len, len)); d.queue.submit([e2.finish()]); outs.forEach(o => o.delete());
    await B.mapAsync(GPUMapMode.READ, 0, all); const f = new Float32Array(B.getMappedRange(0, all).slice(0)); B.unmap(); this.back.push(B); return crops.map((_, k) => [0, 1].map(i => f.subarray((2 * k + i) * len / 4, (2 * k + i + 1) * len / 4)));
  }
}
