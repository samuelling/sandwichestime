// One camera frame in, the state of both hands (and the face) out. Runs in a worker (visionworker.js) so that slow
// frames of the networks never hold up the picture, or in the page where a worker cannot run them.
//
//   RTMPose (hand)    21 image points per hand, in a crop where the hand is about to be, on every frame. Needs WebGPU to be
//                     fast enough; without it MediaPipe's own landmarks are used.
//   HandTracker       one jointed hand fitted to those points over time (handfit.js), and the grasp read from them (grasp.js)
//   MediaPipe hands   finds hands and says left or right: until both hands are followed well, and then every fourth frame
//   MediaPipe face    head pose and irises, in turn with it
//
// MediaPipe takes two or three times as long as RTMPose, so next to it it runs in a worker of its own (serve), and on the
// processor if that is quick enough, which leaves the graphics processor to RTMPose and the kitchen. The tracker does not wait
// for it: its answer is used on the next frame, for the moment its picture was taken.
//
// Everything is vendored: no network after the page has loaded, and no picture ever leaves this computer.
import { HandTracker, decode, toTensor, LINKS, NET } from './handtrack.js';
import { Direct } from './direct.js';
import { readGrasp } from './grasp.js';

const V = p => new URL('../../vendor/' + p, import.meta.url).href, now = () => performance.now();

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

// A rendered person with the face and both hands in view. The networks prepare their graphics programs the first time they
// see each of these, which can take two seconds; this is how that happens before anyone is waiting. Also what they are timed on.
const warmUp = async () => { try { return await createImageBitmap(await (await fetch(new URL('../../assets/warmup.jpg', import.meta.url))).blob()); } catch { const c = new OffscreenCanvas(640, 360); c.getContext('2d').fillRect(0, 0, 640, 360); return c.transferToImageBitmap(); } };
const HANDS = [{ slot: 0, cx: 135, cy: 252, size: 190 }, { slot: 1, cx: 505, cy: 252, size: 190 }];      // where they are in it
// Some browsers' graphics drivers never answer instead of failing: after `ms` that counts as a failure
const within = (work, ms, what) => { let t; return Promise.race([work, new Promise((_, no) => { t = setTimeout(() => no(new Error(`${what} did not answer within ${ms / 1000} s`)), ms); })]).finally(() => clearTimeout(t)); };
const quick = T => [...T].sort((a, b) => a - b)[T.length >> 2];      // the quicker runs: a graphics processor that was idle, or busy elsewhere for a moment, is slower at first

// MediaPipe's hand finder and face tracker. Each is loaded twice where there is a graphics processor, once for it and once for
// the plain processor. `aside` says which is used: next to the landmark network the plain one, unless it is too slow; on its
// own, when the tracker waits for its answers, the quicker one.
const PATIENT = 45;      // ms that finding both hands may take on the processor, in a worker of its own that nobody waits for
class Looker {
  async init({ hands = true, face = false, delegates = ['GPU', 'CPU'], onNote = () => {} }) {
    onNote('Loading the hand finder…'); const mp = await import(V('mediapipe/vision_bundle.mjs')), files = await mp.FilesetResolver.forVisionTasks(V('mediapipe/wasm')), warm = await warmUp(), blank = new OffscreenCanvas(640, 360); blank.getContext('2d').fillRect(0, 0, 640, 360); this.tms = 20; this.kinds = {};
    const make = (Cls, model, o, delegate) => Cls.createFromOptions(files, { baseOptions: { modelAssetPath: V('mediapipe/' + model), delegate }, runningMode: 'VIDEO', ...o }), time = m => { const T = []; for (let i = 1; i < 8; i++) { const t = now(); m.detectForVideo(warm, i); T.push(now() - t); } m.detectForVideo(blank, 9); return +quick(T.slice(1)).toFixed(1); };
    const opts = { numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 }; let err;
    for (const d of delegates) { const K = {}; try { if (hands) { K.hands = await make(mp.HandLandmarker, 'models/hand_landmarker.task', opts, d); K.find = time(K.hands); } if (face) { onNote('Loading the face tracker…'); K.face = await make(mp.FaceLandmarker, 'models/face_landmarker.task', { numFaces: 1, outputFacialTransformationMatrixes: true }, d); K.look = time(K.face); } this.kinds[d] = K; } catch (e) { err = e; console.warn(`MediaPipe ${d} failed`, e); } }
    warm.close(); if (!Object.keys(this.kinds).length) throw err || new Error('could not start MediaPipe'); return this.choose(false);
  }
  choose(aside) {
    const { GPU: g, CPU: c } = this.kinds, ms = K => K.find ?? K.look; this.delegate = !g ? 'CPU' : !c ? 'GPU' : aside ? (ms(c) < Math.max(PATIENT, 1.2 * ms(g)) ? 'CPU' : 'GPU') : ms(g) > 1.3 * ms(c) ? 'CPU' : 'GPU';
    const K = this.kinds[this.delegate]; Object.assign(this, { hands: K.hands, face: K.face, delegate: this.delegate }); return { delegate: this.delegate, ms: Object.fromEntries(Object.entries(this.kinds).map(([d, K]) => [d, { find: K.find, face: K.look }])) };
  }
  // what: { hands, face }; t: when the picture was taken (s) -> { t, dets, face, ms }
  async look(img, t, what) {
    const tms = this.tms = Math.max((this.tms || 0) + 1, t * 1000), out = { t, ms: {} }; let a = now();
    if (what.hands && this.hands) { out.dets = this.dets(this.hands.detectForVideo(img, tms)); out.ms.find = now() - a; a = now(); }
    if (what.face && this.face) { out.face = this.readFace(this.face.detectForVideo(img, tms)); out.ms.face = now() - a; }
    return out;
  }
  dets(r) { return (r?.landmarks || []).map((lm, k) => { const c = (r.handednesses || r.handedness)?.[k]?.[0]; return { label: c?.categoryName || 'Right', score: c?.score ?? 0.8, lm: lm.map(p => [p.x, p.y, p.z]), wl: r.worldLandmarks[k].map(p => [p.x, p.y, p.z]) }; }); }
  readFace(r) { const m = r?.facialTransformationMatrixes?.[0]?.data, L = r?.faceLandmarks?.[0]; return { matrix: m ? Array.from(m) : null, marks: L ? Float32Array.from(L.flatMap(p => [p.x, p.y, p.z])) : null }; }
}
// The same in another worker, at the end of a MessagePort: serve() there, Remote here
export async function serve(port, opts) {
  const L = new Looker(); try { port.postMessage({ ready: await L.init({ ...opts, onNote: note => port.postMessage({ note }) }) }); } catch (e) { port.postMessage({ failed: String(e?.message || e) }); return; }
  port.onmessage = async ({ data: { id, img, t, what, aside } }) => { if (aside !== undefined) { port.postMessage({ id, r: L.choose(aside) }); return; } let r; try { r = await L.look(img, t, what); } catch (e) { r = { t, error: String(e?.message || e) }; } finally { img.close?.(); } port.postMessage({ id, r }); };
}
class Remote {
  constructor(port) { this.port = port; this.apart = true; this.open = new Map(); this.id = 0; }
  get busy() { return this.open.size > 0; }
  init({ face, onNote = () => {} }) { this.face = face; return new Promise((ok, no) => { this.fail = e => no(new Error(e)); this.port.onmessage = ({ data: d }) => { if (d.note) onNote(d.note); else if (d.ready) ok(d.ready); else if (d.failed) no(new Error(d.failed)); else { this.open.get(d.id)?.(d.r); this.open.delete(d.id); } }; }); }
  // the picture goes with the question; no answer within 6 s counts as an error, so that a stuck worker cannot stop the tracker
  ask(m, pass = [], t = 0) { const id = ++this.id; return new Promise(done => { const late = setTimeout(() => { this.open.delete(id); done({ t, error: 'no answer from the MediaPipe worker' }); }, 6000); this.open.set(id, r => { clearTimeout(late); done(r); }); this.port.postMessage({ id, ...m }, pass); }); }
  look(img, t, what) { return this.ask({ img, t, what }, [img], t); }
  choose(aside) { return this.ask({ aside }); }
}

export class Pipeline {
  // points: 'auto' (RTMPose when this machine can run it fast enough), 'gpu', 'wasm' (however slow; for tests) or 'off'.
  // port(): gives a MessagePort to a worker that serves MediaPipe, or nothing where MediaPipe has to run here
  async init({ hands = true, face = false, faceEvery = 2, points = 'auto', mirrored = false, delegates, onNote = () => {}, port = null } = {}) {
    Object.assign(this, { hands, faceEvery, mirrored, n: 0, since: 99, sinceFace: 99, late: null, last: { find: 0, face: 0 }, freeAt: 0, stats: { find: 0, points: 0, face: 0, total: 0 }, points: 'mediapipe', why: '', patience: points === 'auto' ? 3000 : 600000 });
    const opts = { hands, face, delegates, onNote }; let ready;
    if (port && hands && points !== 'off') { this.looker = new Remote(port()); ready = within(this.looker.init(opts), 120000, 'the MediaPipe worker').catch(e => { console.warn('MediaPipe worker not used:', e); return null; }); }      // loads while the landmark network does
    else { this.looker = new Looker(); ready = await this.looker.init(opts); }
    if (hands && points !== 'off') { try { await this.initPoints(points, onNote); } catch (e) { this.why = String(e.message || e).slice(0, 200); console.warn('landmark network not used:', e); this.net = null; } }
    ready = await ready; if (!ready) { this.looker = new Looker(); ready = await this.looker.init(opts); }
    if (this.net && points === 'auto') { try { await within(this.compare(), 20000, 'the finger tracker'); } catch (e) { this.why = String(e.message || e).slice(0, 200); this.net = this.direct = null; this.points = 'mediapipe'; } } if (this.net && this.looker.apart) ready = await this.looker.choose(true);
    this.warm?.close(); this.warm = null; this.delegate = ready.delegate; this.onGpu = ready.delegate === 'GPU'; return { delegate: this.delegate, points: this.points, ms: this.netMs ?? null, finderMs: this.finderMs ?? null, finder: ready.ms, direct: !!this.direct, why: this.why, apart: !!this.looker.apart };
  }
  async initPoints(points, onNote) {
    const gpu = points !== 'wasm' && !!self.navigator?.gpu && !!(await within(self.navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), 8000, 'the graphics processor').catch(() => null));
    if (!gpu && points !== 'wasm') { this.why = 'this browser has no WebGPU'; return; }      // on the processor alone it takes 5 to 10 times too long
    onNote('Loading the finger tracker…'); const data = await grab(V('rtmpose/rtmpose_m_hand_fp16.tflite'), (a, b) => onNote(`Loading the finger tracker… ${Math.round(a / 1e6)} of ${Math.round(b / 1e6)} MB`));
    // tried on a copy, so that a start given up on cannot come back later
    const trial = Object.assign(Object.create(Pipeline.prototype), this), work = trial.startPoints(points, gpu, data, onNote); await (points === 'auto' ? within(work, 40000, 'the finger tracker') : work); Object.assign(this, trial);
  }
  async startPoints(points, gpu, data, onNote) {
    const L = await import(V('litert/litert.js')); this.L = L; self.Module = { locateFile: f => V('litert/wasm/' + f) };      // in a worker the runtime would look for its .wasm next to the worker script
    await L.loadLiteRt(V('litert/wasm/')); onNote('Starting the finger tracker…');
    this.cv = new OffscreenCanvas(2 * NET, NET); this.g = this.cv.getContext('2d', { willReadFrequently: false }); this.mk = new OffscreenCanvas(NET, NET); this.mg = this.mk.getContext('2d'); this.X = [0, 1].map(() => new Float32Array(3 * NET * NET));
    this.net = await L.loadAndCompile(data, { accelerator: gpu ? 'webgpu' : 'wasm' }); this.selfTest = await wrongBy(x => this.run(x)); if (!(this.selfTest < 0.06)) { this.why = 'this graphics processor gives wrong answers'; this.net = null; return; }
    if (gpu) await this.shortcut();
    // how long does it take for both hands?
    const T = [], t0 = now(); while (T.length < (gpu ? 8 : 1) || (gpu && T.length < 40 && now() - t0 < 300)) { T.push(await this.both()); if (points === 'auto' && T.at(-1) > 400) break; }
    this.netMs = +quick(T).toFixed(1); if (points === 'auto' && this.netMs > 400) { this.why = `the finger tracker needs ${Math.round(this.netMs)} ms for both hands here`; this.net = null; return; }
    this.points = gpu ? 'rtmpose (WebGPU)' : 'rtmpose (wasm)';
  }
  async both() { const t = now(); if (this.direct) await this.direct.run(this.warm, this.warm.width, this.warm.height, HANDS); else await Promise.all(this.X.map(x => this.run(x))); return now() - t; }
  // The short way through the graphics processor (direct.js), if it gives the same answers as the long one on the warm-up picture
  async shortcut() {
    const p = this.warm = await warmUp();
    try { const D = new Direct(this.L, this.net), a = await D.run(p, p.width, p.height, HANDS), X = this.crop(p, HANDS), off = []; for (let i = 0; i < 2; i++) { const A = decode(...a[i], HANDS[i]), B = decode(...await this.run(X[i]), HANDS[i]); for (let j = 0; j < 21; j++) if (B.c[j] > 0.3) off.push(A.c[j] > 0.15 ? Math.hypot(A.x[j] - B.x[j], A.y[j] - B.y[j]) / HANDS[i].size : 1); }
      this.off = off.length > 25 ? off.sort((a, b) => a - b)[off.length >> 1] : 1; if (this.off < 0.02) this.direct = D; else console.warn('landmark network: the long way round,', this.off); }
    catch (e) { console.warn('landmark network: the long way round,', e); }
  }
  // Is it worth it here? The two trackers are timed in turn, so that a graphics processor that is busy elsewhere just now slows
  // both alike. The finer one is used unless it is too slow to follow a hand and clearly slower than MediaPipe on its own.
  async compare() {
    const warm = this.warm || await warmUp(), N = [], M = []; for (let i = 0; i < 6; i++) { N.push(await this.both()); const r = await this.looker.look(await createImageBitmap(warm), 0.03 + i / 1000, { hands: true }); if (r.ms?.find) M.push(r.ms.find); }
    const n = quick(N), m = M.length ? quick(M) : 1e9; this.netMs = +n.toFixed(1); this.finderMs = +m.toFixed(1); if (n > 45 && n > 1.5 * m) { this.why = `the finger tracker needs ${Math.round(n)} ms for both hands here, MediaPipe alone ${Math.round(m)}`; this.net = null; this.points = 'mediapipe'; }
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

  // The landmark network on every crop, all at once; null if it could not answer. The picture has been read when this returns its promise.
  async look(img, w, h, crops) {
    try {
      const got = await within(this.direct ? this.direct.run(img, w, h, crops) : Promise.all(this.crop(img, crops).map(x => this.run(x))), this.patience, 'the graphics processor').catch(e => { if (/within/.test(e.message)) this.dead = (this.dead || 0) + 3; throw e; }), nets = crops.map((c, i) => ({ slot: c.slot, ...decode(...got[i], c) }));
      this.dead = nets.length && nets.every(n => n.c.every(c => c === 0)) ? (this.dead || 0) + 1 : 0; if (!this.dead) return nets;
    } catch (e) { this.dead = (this.dead || 0) + 1; this.err = String(e?.message || e); }
    if (this.dead > 8) { this.net = this.direct = null; this.points = 'mediapipe'; this.why = 'the graphics processor stopped answering'; console.warn('landmark network dropped:', this.err || 'only zeros'); this.looker.choose(false); }      // carry on with MediaPipe's own points
    return null;
  }

  // Whose turn is it at MediaPipe? The hands' whenever they need finding (and every fourth frame anyway), but the head must not
  // wait for good while one hand is out of view; both in one go where there is time for it.
  turn(need, face, press) { const hands = need || this.since >= 4, both = this.last.find + this.last.face < 24; if (!hands || !face) return hands || face ? { hands, face } : null; return both ? { hands, face } : this.sinceFace > this.since + (press ? 7 : 2) ? { hands: false, face } : { hands, face: false }; }

  // img: ImageBitmap or video; w, h: its size; t: when it was taken (s, the page's clock). Returns what the page needs.
  async frame(img, w, h, t) {
    const t0 = now(), st = this.stats, ease = (k, v) => { if (v !== undefined) st[k] += 0.15 * (v - st[k]); }, L = this.looker; this.n++; this.since++; this.sinceFace++;
    const wantFace = () => !!L.face && (this.sinceFace >= this.faceEvery || !this.hands), took = r => { if (!r) return; if (r.error) throw new Error(r.error); ease('find', r.ms?.find); ease('face', r.ms?.face); };
    let got = null;
    if (!this.hands) { got = await L.look(img, t, { face: true }); took(got); }
    else {
      this.size(w, h); const tr = this.tr, crops = tr.plan(t); let nets = null;
      if (!this.net) { const face = wantFace(); if (face) this.sinceFace = 0; got = await L.look(img, t, { hands: true, face }); took(got); }
      else {
        const a = now(), work = this.look(img, w, h, crops); let sent = false;
        // MediaPipe in its own worker is asked when it is free, and never waited for; its answers gather in `late`. On the
        // graphics processor it rests between two answers for as long as the last one took, unless the hands need it badly.
        const ask = nets => {
          const press = tr.pressing(t); if (sent || !L.apart || L.busy || (now() < this.freeAt && crops.length && !press)) return; const what = this.turn(tr.asks(nets), wantFace(), press), t1 = now(); if (!what) return; sent = true; if (what.hands) this.since = 0; if (what.face) this.sinceFace = 0;
          L.look(img, t, what).then(r => { try { took(r); Object.assign(this.last, r.ms); this.freeAt = this.onGpu ? now() + Math.min(400, now() - t1) : 0; this.late = { ...this.late, ...(r.dets ? { dets: r.dets, t: r.t } : {}), ...(r.face ? { face: r.face } : {}) }; } catch (e) { console.warn('MediaPipe:', e.message); } });
        };
        ask([]); nets = await work; ease('points', now() - a);
        if (L.apart) { ask(nets); got = this.late; this.late = null; }
        else { const need = tr.asks(nets) || this.since >= 4, face = !need && wantFace(); if (need) this.since = 0; if (face) this.sinceFace = 0; if (need || face) { got = await L.look(img, t, { hands: need, face }); took(got); } }
      }
      tr.update(t, nets, got?.dets ?? null, got?.dets ? got.t : t);
    }
    ease('total', now() - t0); return { ...snapshot(this.tr, t), face: got?.face, stats: { ...st }, points: this.points, why: this.why };
  }
}

// what the page needs to know about both hands at time t, and how to carry them on from there
export function snapshot(tr, t) {
  if (!tr) return { t, hands: [null, null], log: [] };
  const hands = tr.s.map(S => { if (!S.alive) return null; const F = S.fit, [kv, kw] = F.trusts(); return { side: S.i, mir: S.mir, conf: S.conf, seen: S.seen, p: F.p.flat(), T: [...F.T], R: [...F.R], v: [...F.v], w: [...F.w], a: [...F.a], kv, kw, img: Float32Array.from(S.px, (v, i) => v / (i & 1 ? tr.h : tr.w)), grasp: S.xy ? readGrasp(S.xy, F.X) : null, inside: S.inside ?? 1 }; });
  return { t, w: tr.w, h: tr.h, f: tr.f, hands, order: tr.order, log: tr.log.splice(0) };
}
