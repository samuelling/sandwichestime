// One camera frame in, the state of both hands (and the face) out. Runs in a worker (visionworker.js) so that slow
// frames of the networks never hold up the picture, or in the page where a worker cannot run them.
//
//   MediaPipe hands   finds hands and says left or right. Every frame until both hands are followed well, then every fourth.
//   RTMPose (hand)    21 image points per hand, in a crop where the hand is about to be. Needs WebGPU to be fast enough;
//                     without it MediaPipe's own landmarks are used, every frame.
//   HandTracker       one jointed hand fitted to those points over time (handfit.js), and the grasp read from them (grasp.js)
//   MediaPipe face    head pose and irises, on the frames the hand finder skips
//
// Everything is vendored: no network after the page has loaded, and no picture ever leaves this computer.
import { HandTracker, decode, toTensor, LINKS, NET } from './handtrack.js';
import { readGrasp } from './grasp.js';

const V = p => new URL('../../vendor/' + p, import.meta.url).href, now = () => performance.now();
const mid = a => [...a].sort((x, y) => x - y)[a.length >> 1];

// What the landmark network answers to a fixed pattern, at a dozen places in each of its two outputs. A graphics processor
// that cannot run it properly returns zeros or nonsense without any error, so it is asked this first.
const KNOWN = [[[523, -0.139], [2047, 0.132], [2559, 0.154], [4095, 0.149], [4615, -0.177], [5134, -0.165], [5651, -0.132], [6663, -0.162], [7182, -0.151], [9727, 0.153], [10239, 0.179], [10751, 0.145]], [[0, 0.21], [512, 0.159], [1024, 0.134], [4095, 0.199], [4607, 0.2], [6143, 0.191], [6655, 0.181], [8191, 0.213], [8703, 0.254], [9727, 0.171], [10239, 0.233], [10751, 0.217]]];
const wrongBy = async run => { const x = new Float32Array(3 * NET * NET).map((_, i) => 1.2 * Math.sin(i / 50)), out = await run(x); return KNOWN.flatMap((K, o) => K.map(([j, v]) => Math.abs(out[o][j] - v))).reduce((a, b) => a + b, 0) / 24; };

// fetch with progress (the landmark network is 28 MB)
async function grab(url, onProgress) {
  const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} for ${url}`); const total = +r.headers.get('content-length') || 0; if (!r.body?.getReader) return new Uint8Array(await r.arrayBuffer());
  const rd = r.body.getReader(), parts = []; let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onProgress?.(n, Math.max(total, n)); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}

export class Pipeline {
  // points: 'auto' (RTMPose when this machine can run it fast enough), 'gpu', 'wasm' (however slow; for tests) or 'off'
  async init({ hands = true, face = false, faceEvery = 2, points = 'auto', budget = 14, mirrored = false, delegates = ['GPU', 'CPU'], onNote = () => {} } = {}) {
    Object.assign(this, { faceEvery, mirrored, n: 0, sinceHands: 99, stats: { find: 0, points: 0, face: 0, total: 0 }, points: 'mediapipe', why: '' });
    onNote('Loading the hand finder…'); const mp = await import(V('mediapipe/vision_bundle.mjs')), files = await mp.FilesetResolver.forVisionTasks(V('mediapipe/wasm'));
    const make = async (Cls, model, o, use = delegates) => { let err; for (const delegate of use) { try { const m = await Cls.createFromOptions(files, { baseOptions: { modelAssetPath: V('mediapipe/' + model), delegate }, runningMode: 'VIDEO', ...o }); this.delegate = delegate; return m; } catch (e) { err = e; console.warn(`MediaPipe ${delegate} failed`, e); } } throw err || new Error('could not start MediaPipe'); };
    if (hands) {
      const opts = { numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 }, file = 'models/hand_landmarker.task', blank = new OffscreenCanvas(640, 360); blank.getContext('2d').fillRect(0, 0, 640, 360);
      const time = m => { const T = []; for (let i = 1; i < 6; i++) { const t = now(); m.detectForVideo(blank, i); T.push(now() - t); } return mid(T.slice(2)); };
      this.finder = await make(mp.HandLandmarker, file, opts); const ms = time(this.finder);
      // where the "graphics processor" is software (a virtual machine, a blocked driver), the plain processor is several times faster
      if (this.delegate === 'GPU' && ms > 40 && delegates.includes('CPU')) { const other = await make(mp.HandLandmarker, file, opts, ['CPU']); if (time(other) < ms) { this.finder.close(); this.finder = other; delegates = ['CPU']; } else { other.close(); this.delegate = 'GPU'; } }
    }
    if (face) { onNote('Loading the face tracker…'); this.face = await make(mp.FaceLandmarker, 'models/face_landmarker.task', { numFaces: 1, outputFacialTransformationMatrixes: true }); }
    if (hands && points !== 'off') { try { await this.initPoints(points, budget, onNote); } catch (e) { this.why = String(e.message || e).slice(0, 200); console.warn('landmark network not used:', e); this.net = null; } }
    return { delegate: this.delegate, points: this.points, ms: this.netMs ?? null, why: this.why };
  }
  async initPoints(points, budget, onNote) {
    const gpu = points !== 'wasm' && !!self.navigator?.gpu && !!(await self.navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null));
    if (!gpu && points !== 'wasm') { this.why = 'this browser has no WebGPU'; return; }      // on the processor alone it takes 5 to 10 times too long
    onNote('Loading the finger tracker…'); const data = await grab(V('rtmpose/rtmpose_m_hand_fp16.tflite'), (a, b) => onNote(`Loading the finger tracker… ${Math.round(a / 1e6)} of ${Math.round(b / 1e6)} MB`));
    const L = await import(V('litert/litert.js')); this.L = L; self.Module = { locateFile: f => V('litert/wasm/' + f) };      // in a worker the runtime would look for its .wasm next to the worker script
    await L.loadLiteRt(V('litert/wasm/')); onNote('Starting the finger tracker…');
    this.cv = new OffscreenCanvas(2 * NET, NET); this.g = this.cv.getContext('2d', { willReadFrequently: false }); this.mk = new OffscreenCanvas(NET, NET); this.mg = this.mk.getContext('2d'); this.X = [0, 1].map(() => new Float32Array(3 * NET * NET));
    this.net = await L.loadAndCompile(data, { accelerator: gpu ? 'webgpu' : 'wasm' }); this.selfTest = await wrongBy(x => this.run(x)); if (!(this.selfTest < 0.06)) { this.why = 'this graphics processor gives wrong answers'; this.net = null; return; }
    const T = []; for (let i = 0; i < (gpu ? 8 : 2); i++) { const t = now(); await this.run(this.X[0]); T.push(now() - t); if (points === 'auto' && i && T[i] > 10 * budget) break; }      // the first runs compile shaders; no need to go on where it is hopeless
    this.netMs = +mid(T.length > 4 ? T.slice(3) : T.slice(1)).toFixed(1); if (points === 'auto' && this.netMs > budget) { this.why = `the finger tracker needs ${Math.round(this.netMs)} ms per hand here`; this.net = null; return; }
    this.points = gpu ? 'rtmpose (WebGPU)' : 'rtmpose (wasm)';
  }
  async run(x) { const L = this.L, t = new L.Tensor(x, [1, 3, NET, NET]), out = await this.net.run(t), A = []; for (const o of out) { A.push(await o.data()); o.delete(); } t.delete?.(); return A; }

  size(w, h) { if (!this.tr) this.tr = new HandTracker({ w, h, mirrored: this.mirrored }); else if (this.tr.w !== w || this.tr.h !== h) this.tr.size(w, h); }
  // the crops, side by side on one canvas, the other hand painted out where it intrudes
  crop(img, crops) {
    const g = this.g; g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, 2 * NET, NET); g.imageSmoothingQuality = 'medium';
    crops.forEach((c, i) => { g.save(); g.beginPath(); g.rect(i * NET, 0, NET, NET); g.clip(); g.drawImage(img, c.cx - c.size / 2, c.cy - c.size / 2, c.size, c.size, i * NET, 0, NET, NET); g.restore();
      if (c.hide) { const m = this.mg, s = NET / c.size, line = (P, r) => { m.lineWidth = 2 * r * s; m.beginPath(); for (const [a, b] of LINKS) { m.moveTo((P[2 * a] - c.cx) * s + NET / 2, (P[2 * a + 1] - c.cy) * s + NET / 2); m.lineTo((P[2 * b] - c.cx) * s + NET / 2, (P[2 * b + 1] - c.cy) * s + NET / 2); } m.stroke(); };
        m.globalCompositeOperation = 'source-over'; m.clearRect(0, 0, NET, NET); m.lineCap = m.lineJoin = 'round'; m.strokeStyle = 'rgb(124,116,104)'; line(c.hide.px, c.hide.r); m.globalCompositeOperation = 'destination-out'; line(c.hide.own, c.hide.ro); g.drawImage(this.mk, i * NET, 0); } });
    return crops.map((_, i) => toTensor(g.getImageData(i * NET, 0, NET, NET).data, 4, this.X[i]));
  }

  // img: ImageBitmap or video; w, h: its size; t: when it was taken (s, the page's clock). Returns what the page needs.
  async frame(img, w, h, t) {
    const t0 = now(), st = this.stats, ease = (k, v) => (st[k] += 0.15 * (v - st[k])); this.n++; let faceOut; const tms = Math.max((this.tms || 0) + 1, t * 1000); this.tms = tms;
    if (this.finder) {
      this.size(w, h); const tr = this.tr, crops = tr.plan(t); let nets = null;
      if (this.net) { const a = now(); nets = []; if (crops.length) { const X = this.crop(img, crops);
          try { for (let i = 0; i < crops.length; i++) { const [x, y] = await this.run(X[i]); nets.push({ slot: crops[i].slot, ...decode(x, y, crops[i]) }); } this.dead = nets.every(n => n.c.every(c => c === 0)) ? (this.dead || 0) + 1 : 0; } catch (e) { nets = null; this.dead = (this.dead || 0) + 1; this.err = String(e?.message || e); }
          if (this.dead > 8) { this.net = null; nets = null; this.points = 'mediapipe'; this.why = 'the graphics processor stopped answering'; console.warn('landmark network dropped:', this.err || 'only zeros'); }      // carry on with MediaPipe's own points
          ease('points', now() - a); } }
      let dets = null; if (tr.asks(nets) || ++this.sinceHands >= 4) { this.sinceHands = 0; const a = now(); dets = this.dets(this.finder.detectForVideo(img, tms)); ease('find', now() - a); }
      tr.update(t, nets, dets); this.busy = !!dets;
    }
    if (this.face && (this.n % this.faceEvery === 0 || !this.finder) && !(this.net && this.busy && this.sinceHands === 0 && this.n % (2 * this.faceEvery) !== 0)) { const a = now(); faceOut = this.readFace(this.face.detectForVideo(img, tms)); ease('face', now() - a); }
    ease('total', now() - t0); return { ...snapshot(this.tr, t), face: faceOut, stats: { ...st }, points: this.points, why: this.why };
  }
  dets(r) { return (r?.landmarks || []).map((lm, k) => { const c = (r.handednesses || r.handedness)?.[k]?.[0]; return { label: c?.categoryName || 'Right', score: c?.score ?? 0.8, lm: lm.map(p => [p.x, p.y, p.z]), wl: r.worldLandmarks[k].map(p => [p.x, p.y, p.z]) }; }); }
  readFace(r) { const m = r?.facialTransformationMatrixes?.[0]?.data, L = r?.faceLandmarks?.[0]; return { matrix: m ? Array.from(m) : null, marks: L ? Float32Array.from(L.flatMap(p => [p.x, p.y, p.z])) : null }; }
}

// what the page needs to know about both hands at time t, and how to carry them on from there
export function snapshot(tr, t) {
  if (!tr) return { t, hands: [null, null], log: [] };
  const hands = tr.s.map(S => { if (!S.alive) return null; const F = S.fit, [kv, kw] = F.trusts(); return { side: S.i, mir: S.mir, conf: S.conf, seen: S.seen, p: F.p.flat(), T: [...F.T], R: [...F.R], v: [...F.v], w: [...F.w], a: [...F.a], kv, kw, img: Float32Array.from(S.px, (v, i) => v / (i & 1 ? tr.h : tr.w)), grasp: S.xy ? readGrasp(S.xy, F.X) : null, inside: S.inside ?? 1 }; });
  return { t, w: tr.w, h: tr.h, f: tr.f, hands, order: tr.order, log: tr.log.splice(0) };
}
