// The camera and everything that looks at its picture. Frames go to a worker (visionworker.js -> pipeline.js), always the
// newest one, stamped with the moment it was taken; answers come back as `track` (both hands) and `faceResult`.
// If the worker cannot run the networks, the same pipeline runs in the page. Bundles, WebAssembly and models are
// vendored, so a lab machine can run offline, and no picture leaves the computer.
import { HandTracker } from './handtrack.js';
import { Pipeline, snapshot } from './pipeline.js';

const CAM_KEY = 'sandwichestime.camera', now = () => performance.now();
const EXPOSURE = 0.012, UNSTAMPED = 0.045;      // s: from the middle of the exposure to the browser's own capture stamp; and, where there is no stamp, to the frame's arrival

export class Vision {
  constructor(video) { Object.assign(this, { video, track: null, faceResult: null, frameT: 0, ready: false, info: null, delegate: null, stats: null, deviceId: null, label: '', busy: false, errors: 0, lag: null, beat: 1 / 30, _face: null }); }
  // test double: no camera; MediaPipe-style results injected with window.__fakeHands(result) / window.__fakeFace(result)
  static fake() { const v = new Vision({ videoWidth: 1280, videoHeight: 720, readyState: 0 }); v.isFake = true; v.info = { points: 'mediapipe' }; return v; }
  injectHands(r, t = now() / 1000) { const h = r?.handednesses || []; this.tr ||= new HandTracker({ w: 1280, h: 720 }); this.tr.plan(t); this.tr.update(t, null, (r?.landmarks || []).map((lm, k) => ({ label: h[k]?.[0]?.categoryName || 'Right', score: h[k]?.[0]?.score ?? 0.95, lm: lm.map(p => [p.x, p.y, p.z]), wl: r.worldLandmarks[k].map(p => [p.x, p.y, p.z]) }))); this.take({ ...snapshot(this.tr, t) }); }

  // ---- cameras ----
  static async cameras() { try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput').map(d => ({ id: d.deviceId, label: d.label || 'camera' })); } catch { return []; } }
  static saved() { try { return JSON.parse(localStorage.getItem(CAM_KEY) || 'null'); } catch { return null; } }
  async open(deviceId = null) {
    const size = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } }; let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { ...size, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) }, audio: false }); }
    catch (e) { if (!deviceId || e.name === 'NotAllowedError') throw e; stream = await navigator.mediaDevices.getUserMedia({ video: size, audio: false }); }      // the remembered camera is not plugged in
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = stream; const tr = stream.getVideoTracks()[0], s = tr.getSettings(); this.deviceId = s.deviceId; this.label = tr.label;
    // a camera that pans and zooms by itself to keep the face centred moves the hands' picture under the tracker
    this.framing = false; try { const c = tr.getCapabilities?.(); if (c?.faceFraming && s.faceFraming) { await tr.applyConstraints({ faceFraming: false }); this.framing = !!tr.getSettings().faceFraming; } } catch { /* cannot be switched off from here */ }
    this.video.srcObject = stream; await this.video.play(); this.last = null; return this.settings = s;
  }
  // the camera asked for by name, else the one last chosen on this computer, else the browser's choice. The browser may ask the person now
  async ask(camera = null) { const list = camera ? await Vision.cameras() : [], byName = camera && list.find(d => d.id === camera || d.label.toLowerCase().includes(camera.toLowerCase())); return this.open(byName?.id ?? Vision.saved()?.id ?? null); }
  // switch to another camera (null: the browser's choice) and remember it on this computer
  async use(deviceId) { const s = await this.open(deviceId); try { localStorage.setItem(CAM_KEY, JSON.stringify({ id: this.deviceId, label: this.label })); } catch { /* storage unavailable */ } this.onCamera?.(this); return s; }

  // ---- start ----
  async start({ hands = false, face = false, faceEvery = 2, marks = false, camera = null, points = 'auto', worker = true, mirrored = false, onNote = () => {} } = {}) {
    this.marks = marks; const s = this.stream ? this.settings : await this.ask(camera), opts = { hands, face, faceEvery, points, mirrored };
    this.info = null; if (worker && typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function') { try { this.info = { ...(await this.startWorker(opts, onNote)), where: 'worker' }; } catch (e) { console.warn('vision worker not used:', e); this.worker?.terminate(); this.helper?.terminate(); this.worker = this.helper = null; } }
    if (!this.info) { this.P = new Pipeline(); this.info = { ...(await this.P.init({ ...opts, onNote })), where: 'page' }; }
    this.delegate = this.info.delegate; this.ready = true; this.listen();
    return { width: s.width, height: s.height, frameRate: s.frameRate, label: this.label, delegate: this.delegate, points: this.info.points, points_ms: this.info.ms, points_why: this.info.why || null, points_direct: this.info.direct, finder_ms: this.info.finder, where: this.info.where };
  }
  // done with it: the camera goes off (its light too) and the networks are let go
  stop() { this.ready = false; this.next = null; this.stream?.getTracks().forEach(t => t.stop()); this.stream = this.video.srcObject = null; this.worker?.terminate(); this.helper?.terminate(); this.worker = this.helper = null; }
  startWorker(opts, onNote) {
    return new Promise((ok, no) => {
      const make = () => new Worker(new URL('./visionworker.js', import.meta.url)), W = this.worker = make(); W.onerror = e => no(new Error(e.message || 'worker failed'));
      const help = m => { const H = this.helper = make(); H.onerror = e => W.postMessage({ type: 'nohelper', error: e.message || 'helper failed' }); H.postMessage({ type: 'serve', port: m.port, opts: m.opts }, [m.port]); };      // MediaPipe in a worker of its own, next to the tracker's
      W.onmessage = ({ data: m }) => { if (m.type === 'note') onNote(m.text); else if (m.type === 'helper') help(m); else if (m.type === 'ready') ok(m.info); else if (m.type === 'failed') no(new Error(m.error));
        else { this.busy = false; if (m.type === 'result') { this.errors = 0; this.take(m.r); } else if (++this.errors < 4) console.warn('vision worker:', m.error); this.pump(); } };
      W.postMessage({ type: 'init', opts, helper: true });
    });
  }

  // ---- frames ----
  // `shown`: when the picture now on screen was taken
  listen() {
    const v = this.video; if (!v.requestVideoFrameCallback) return;
    const on = (t, m) => { this.heard = now(); const cap = m.captureTime ? m.captureTime / 1000 - EXPOSURE : t / 1000 - UNSTAMPED; this.offer(this.shown = Math.max(cap, t / 1000 - 0.25)); v.requestVideoFrameCallback(on); }; v.requestVideoFrameCallback(on);
  }
  // once per screen refresh: picks up new frames where the browser does not announce them
  poll() { if (!this.ready || this.video.readyState < 2 || now() - (this.heard ?? -1e9) < 400) return; const c = this.video.currentTime; if (c !== this._c) { this._c = c; this.offer(this.shown = now() / 1000 - UNSTAMPED); } }
  offer(t) { const d = t - (this.told ?? t); this.told = t; if (d > 0 && d < 0.2) this.beat += 0.1 * (d - this.beat); this.next = t; this.pump(); }
  // From a camera at 30 frames a second or less, every frame, however unevenly they arrive. At 60: every frame if the networks
  // need no more than half of the time, or else every other one, to leave the graphics processor some room. (s)
  gap() { return this.beat > 0.025 ? 0.002 : Math.max(0, Math.min(1 / 30, 2 * (this.stats?.total || 0) / 1000) - 0.005); }
  async pump() {      // the newest frame, whenever the pipeline is free
    if (this.busy || this.paused || this.next == null || this.video.readyState < 2) return; const t = this.next, v = this.video, w = v.videoWidth, h = v.videoHeight; this.next = null; if (!w || (this.last !== null && t - this.last <= this.gap())) return; this.last = t; this.busy = true;
    try {
      if (this.worker) { const img = await createImageBitmap(v); this.worker.postMessage({ type: 'frame', img, w, h, t }, [img]); return; }
      this.take(await this.P.frame(v, w, h, t));
    } catch (e) { if (++this.errors < 4) console.warn('camera frame:', e); }
    this.busy = false; if (this.next !== null) setTimeout(() => this.pump(), 0);
  }
  take(r) {
    if (r.points && this.info && r.points !== this.info.points) Object.assign(this.info, { points: r.points, why: r.why });      // the finger network was dropped on the way
    this.track = r; if (r.log?.length) { (this.log ||= []).push(...r.log); if (this.log.length > 600) this.log.splice(0, 300); } this.frameT = now() / 1000; this.stats = r.stats ?? this.stats; const age = this.frameT - r.t; this.lag = this.lag === null ? age : this.lag + 0.1 * (age - this.lag);
    if (r.face) { const f = r.face, L = f.marks; this.faceResult = { facialTransformationMatrixes: f.matrix ? [{ data: f.matrix }] : [], faceLandmarks: L ? [this.marks ? Array.from({ length: L.length / 3 }, (_, i) => ({ x: L[3 * i], y: L[3 * i + 1], z: L[3 * i + 2] })) : []] : [] }; }
  }
}
