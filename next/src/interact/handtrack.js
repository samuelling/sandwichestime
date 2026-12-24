// Two hands followed through a video: which hand is which, where to look next, and one fitted hand (handfit.js) each.
//
// Per frame:  plan(t)            moves both fitted hands ahead to the frame's time and says where to crop
//             decode(...)        turns the landmark network's output for a crop into image points with confidences
//             update(t, ...)     fits the hands to those points; MediaPipe's detections start new hands, settle left
//                                and right, and serve as the measurement where the landmark network cannot run
// Looking where the hand is about to be, rather than where it was, is what keeps a fast reach from being lost.
// No dependencies: used by the vision worker in the page and by the tests in node.
import { HandFit, rayRotation } from './handfit.js';

export const NET = 256;                         // the landmark network's crop, px
export const MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];
// Where RTMPose puts its landmarks relative to MediaPipe's, in each joint's own axes (thumb side, along the bone, out of
// the back), mm. Solved from both networks' output on the same real hands seen by eight cameras (DexYCB, four people).
const RT_OFF = Float64Array.from([-1.1, 2.7, -1.2, -3.9, 2.1, 2.5, 0.5, 1.9, -0.9, 0.8, 2.5, -1.4, 1.4, 5.2, -1.2, 2.4, 7.1, -0.1, 2.7, -0.3, 1.8, 1.8, 1.1, 0.9, 1.4, 4.3, 1.1, -2.0, 9.7, -2.2, -0.1, 1.0, 1.1, -0.8, 2.6, -0.4, -1.0, 5.3, 0.1, -3.9, 8.0, -4.6, -1.9, 2.7, -0.8, -2.4, 2.1, -2.0, -3.4, 6.0, -1.7, -6.2, 4.9, -6.7, -3.8, 3.6, -3.1, -4.8, 2.1, -3.9, -5.2, 4.4, -3.9].map(x => x / 1000));
const PALM = [0, 5, 9, 13, 17], clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const TRACK_DEFAULTS = {
  hfov: 63,             // horizontal field of view assumed for the camera (deg). It only scales distance, which calibration measures anyway
  crop: 1.5, minCrop: 0.17,            // crop size: times the hand's extent in the picture, and at least this many metres at the hand
  sigRT: 0.0060, sigMP: 0.0095,        // landmark noise at the hand (m)
  confMin: 0.30, lostAfter: 0.45,      // mean confidence below which a crop does not show the hand; s without a good look before a hand is given up
  stall: 1.5, sure: 0.45,              // after a pause without frames of up to this long (s) a hand is looked for where it was, and taken if the crop shows one this clearly
  fit: { dirScale: 4 },
};

// SimCC output -> points: the peak of each axis' distribution, refined by its centre of mass, and the peak height as confidence
export function decode(sx, sy, crop, k0 = 0, bins = 512) {
  const x = new Float64Array(21), y = new Float64Array(21), c = new Float64Array(21), s = crop.size / NET;
  const peak = (a, o) => { let m = -Infinity, i = 0; for (let j = 0; j < bins; j++) if (a[o + j] > m) { m = a[o + j]; i = j; } let n = 0, d = 0; for (let j = Math.max(0, i - 3); j <= Math.min(bins - 1, i + 3); j++) { const w = Math.max(0, a[o + j] - 0.35 * m); n += w * j; d += w; } return [(d > 0 ? n / d : i) / (bins / NET), m]; };
  for (let j = 0; j < 21; j++) { const [u, a] = peak(sx, k0 + j * bins), [v, b] = peak(sy, k0 + j * bins); x[j] = crop.cx + (u - NET / 2) * s; y[j] = crop.cy + (v - NET / 2) * s; c[j] = clamp(Math.min(a, b), 0, 1); }
  return { x, y, c };
}
// 8-bit RGB(A) crop pixels -> the network's input (planar, normalized)
export function toTensor(px, stride, out, o = 0) { const n = NET * NET; for (let c = 0; c < 3; c++) { const m = MEAN[c], s = 1 / STD[c], q = o + c * n; for (let i = 0; i < n; i++) out[q + i] = (px[stride * i + c] - m) * s; } return out; }

export const LINKS = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [0, 9], [9, 10], [10, 11], [11, 12], [0, 13], [13, 14], [14, 15], [15, 16], [0, 17], [17, 18], [18, 19], [19, 20], [5, 9], [9, 13], [13, 17], [1, 5]];
// paint the other hand grey in crop pixels (8-bit, `stride` bytes per pixel); the page does the same with a canvas
export function hideOther(px, stride, crop) {
  const H = crop.hide; if (!H) return px; const s = crop.size / NET, seg = (P, r) => LINKS.map(([a, b]) => { const f = j => [(P[2 * j] - crop.cx) / s + NET / 2, (P[2 * j + 1] - crop.cy) / s + NET / 2]; const [x0, y0] = f(a), [x1, y1] = f(b); return [x0, y0, x1 - x0, y1 - y0, 1 / Math.max(1e-6, (x1 - x0) ** 2 + (y1 - y0) ** 2), (r / s) ** 2]; });
  const O = seg(H.px, H.r), S = seg(H.own, H.ro), near = (L, x, y) => { let m = 1e9; for (const [a, b, dx, dy, il, r2] of L) { const t = clamp(((x - a) * dx + (y - b) * dy) * il, 0, 1), d = ((x - a - t * dx) ** 2 + (y - b - t * dy) ** 2) / r2; if (d < m) m = d; } return m; };
  for (let y = 0; y < NET; y++) for (let x = 0; x < NET; x++) if (near(O, x, y) < 1 && near(S, x, y) > 1) { const o = stride * (y * NET + x); px[o] = 124; px[o + 1] = 116; px[o + 2] = 104; }
  return px;
}

export class HandTracker {
  constructor({ w, h, f = 0, mirrored = false, ...opts } = {}) {
    this.o = { ...TRACK_DEFAULTS, ...opts }; this.mirrored = mirrored; this.size(w, h, f);
    this.s = [0, 1].map(i => ({ i, mir: (i ? -1 : 1) * (mirrored ? -1 : 1), fit: new HandFit(this.o.fit), alive: false, t: 0, seen: -9, born: -9, conf: 0, bad: 0, side: 0, crop: null, px: new Float64Array(42), cost: 0, trail: [], du: 0, dv: 0, gone: -9 }));
    this.log = []; this.votes = this.order = 0; this.saw = [null, null];
  }
  size(w, h, f = 0) { this.w = w; this.h = h; this.f = f || w / 2 / Math.tan(this.o.hfov * Math.PI / 360); }
  project(S) { const X = S.fit.X, m = S.mir; for (let j = 0; j < 21; j++) { const z = Math.max(0.05, X[j][2]); S.px[2 * j] = m * X[j][0] / z * this.f + this.w / 2; S.px[2 * j + 1] = X[j][1] / z * this.f + this.h / 2; } return S.px; }
  norm(S, x, y) { const n = new Float64Array(42); for (let j = 0; j < 21; j++) { n[2 * j] = S.mir * (x[j] - this.w / 2) / this.f; n[2 * j + 1] = (y[j] - this.h / 2) / this.f; } return n; }

  // move both hands to time t and say where to look
  plan(t) {
    const crops = [];
    for (const S of this.s) {
      // no frames for a while (a stalled camera or computer): look once more where the hand was, in a wider crop; after a long pause start afresh
      const away = t - S.t; S.again = S.alive && away > this.o.lostAfter; if (S.again && (away > this.o.stall || S.conf < this.o.sure)) this.drop(S, 'gap', t);
      if (!S.alive) { S.crop = null; continue; }
      if (S.doubt && t - S.back > 2) { S.doubt = false; S.side = 0; }      // nobody to confirm it: carry on
      const dt = Math.max(0, t - S.t); if (dt > 0) S.fit.predict(dt); S.t = t; S.fit.shape(false); S.fit.place(); const p = this.project(S);
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let j = 0; j < 21; j++) { x0 = Math.min(x0, p[2 * j]); x1 = Math.max(x1, p[2 * j]); y0 = Math.min(y0, p[2 * j + 1]); y1 = Math.max(y1, p[2 * j + 1]); }
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, size = Math.max(this.o.crop * Math.max(x1 - x0, y1 - y0), this.o.minCrop * this.f / S.fit.T[2]) * (S.again ? 1.4 : 1);
      S.inside = clamp((Math.min(x1, this.w) - Math.max(x0, 0)) / Math.max(1, x1 - x0), 0, 1) * clamp((Math.min(y1, this.h) - Math.max(y0, 0)) / Math.max(1, y1 - y0), 0, 1);
      S.crop = { slot: S.i, cx, cy, size }; crops.push(S.crop);
    }
    // hands close together: the other hand is painted out of each crop (except where this hand's own bones run)
    if (crops.length === 2 && !this.s.some(S => S.again)) { const [a, b] = crops, A = this.s[a.slot], B = this.s[b.slot]; if (Math.abs(a.cx - b.cx) < (a.size + b.size) / 2 * 0.9 && Math.abs(a.cy - b.cy) < (a.size + b.size) / 2 * 0.9) for (const [c, S, O] of [[a, A, B], [b, B, A]]) if (O.conf > 0.35) c.hide = { px: Float64Array.from(O.px), r: 0.0125 * this.f / O.fit.T[2], own: Float64Array.from(S.px), ro: 0.015 * this.f / S.fit.T[2] }; }
    return crops;
  }

  // nets: [{ slot, x, y, c }] from decode(), for the crops of plan(); dets: MediaPipe's hands (or null if it has nothing new):
  // [{ label: 'Left' | 'Right' (the true hand in an unmirrored picture), score, lm: [[x, y, z] normalized], wl: [[x, y, z]] }]
  // tDet: when the picture MediaPipe looked at was taken. It may be a frame or two back: its hands are then compared with
  // where ours were at that time, and moved on by as much as ours have moved since.
  update(t, nets, dets, tDet = t) {
    const D = (dets || []).map(d => this.read(d)), used = new Set();
    // how fast is each detected hand moving, from where the detector last saw the hand of that name (px/s)? A hand that starts again starts with that
    if (D.length === 2 && D[0].side === D[1].side) this.saw = [null, null]; else for (const d of D) { const p = this.saw[d.side], dt = p ? tDet - p.t : 0; if (dt > 0.01 && dt < 0.2 && Math.hypot(d.u - p.u, d.v - p.v) / dt < 5 * this.f) d.vel = [(d.u - p.u) / dt, (d.v - p.v) / dt]; this.saw[d.side] = { t: tDet, u: d.u, v: d.v }; }
    // which detection belongs to which hand we already follow
    for (const S of this.s) S.det = null;
    const live = this.s.filter(S => S.alive), cost = (S, d) => Math.hypot(d.u - S.qu, d.v - S.qv) / Math.max(20, S.qs) + (d.side === S.i ? 0 : 0.25);
    for (const S of live) { this.locate(S); const w = D.length ? this.was(S, tDet, t) : null; [S.qu, S.qv, S.qs] = w ? w.slice(1) : [S.pu, S.pv, S.ps]; S.du = S.pu - S.qu; S.dv = S.pv - S.qv; }
    if (live.length === 2 && D.length >= 2) { let best = null, bc = 1e9; D.forEach((a, i) => D.forEach((b, j) => { if (i === j) return; const c = Math.min(1.6, cost(live[0], a)) + Math.min(1.6, cost(live[1], b)); if (c < bc) { bc = c; best = [i, j]; } })); best.forEach((k, n) => { if (cost(live[n], D[k]) < 1.6) { live[n].det = D[k]; used.add(k); } }); }
    else for (const d of D) { const S = live.filter(q => !q.det).sort((a, b) => cost(a, d) - cost(b, d))[0]; if (S && cost(S, d) < 1.6) { S.det = d; used.add(D.indexOf(d)); } }

    for (const S of live) {
      let net = nets?.find(n => n.slot === S.i); const d = S.det, sure = !!d && d.side === S.i && d.score > 0.6, Z = S.fit.T[2], obs = []; let conf = 0;
      if (net && live.length === 2) {      // hands close together: did the network answer about the other hand? The fit may have been drawn along with it, so where the detector sees this hand counts too
        const O = live[0] === S ? live[1] : live[0], u = PALM.reduce((a, j) => a + net.x[j], 0) / 5, v = PALM.reduce((a, j) => a + net.y[j], 0) / 5, own = Math.max(Math.hypot(u - S.pu, v - S.pv), sure ? Math.hypot(u - d.u - S.du, v - d.v - S.dv) : 0) / S.ps, oth = Math.hypot(u - O.pu, v - O.pv) / O.ps;
        S.stolen = oth < 0.6 && own > Math.max(0.2, oth * 1.15); if (S.stolen) net = null;
      } else S.stolen = false;
      if (net) { for (let j = 0; j < 21; j++) conf += net.c[j] / 21; S.netConf = conf; }
      const inFrame = (x, y) => (x > -2 && x < this.w + 2 && y > -2 && y < this.h + 2);
      S.xy = null;
      if (S.again && !this.resume(S, net, conf, t)) { if (d) used.delete(D.indexOf(d)); continue; }
      if (net && conf >= this.o.confMin) obs.push({ x: S.xy = this.norm(S, net.x, net.y), off: RT_OFF, sig: Float64Array.from(net.c, (c, j) => (c < 0.08 || !inFrame(net.x[j], net.y[j]) ? 0 : this.o.sigRT / Z * Math.sqrt(0.6 / clamp(c, 0.1, 0.9)))) });
      else if (d && (!nets || sure)) {      // no landmark network, or it has nothing to say about this hand: the detector's own points
        if (nets && Math.hypot(d.u - S.qu, d.v - S.qv) > 0.45 * S.qs) { this.start(S, d, tDet, t); this.note(t, S.i, 'moved'); continue; }      // the fit has lost its hand (usually to the other one, crossing it) and the detector sees it elsewhere
        conf = d.score; obs.push({ x: S.xy = this.norm(S, d.x.map(x => x + S.du), d.y.map(y => y + S.dv)), sig: new Float64Array(21).fill(this.o.sigMP / Z) });
      }
      if (obs.length) {
        S.cost = S.fit.update(obs, d ? this.guess(S, d) : null); S.conf += 0.4 * (conf - S.conf);
        if (!S.fit.alive || !(S.fit.T[2] > 0.1 && S.fit.T[2] < 3)) { this.drop(S, 'fit failed'); continue; }
        const ok = S.cost < 5; S.bad = ok ? 0 : S.bad + 1; if (ok) { S.seen = t; }
        if (d && !(S.doubt && tDet < S.back)) { S.side = S.doubt && d.side === S.i ? 0.3 : clamp(S.side + (d.side === S.i ? 1 : -1) * 0.12, -1, 1); if (d.side === S.i) S.doubt = false; }
        // the fit has settled into something the picture contradicts: start again from the detector
        if (S.bad >= 6) { if (d) { this.start(S, d, tDet, t); this.note(t, S.i, 'restarted'); } else this.drop(S, 'lost'); }
      } else { S.conf += 0.25 * (0 - S.conf); S.bad++; }
      if (S.alive && t - S.seen > this.o.lostAfter) this.drop(S, 'lost');
      if (S.alive) { this.project(S); }
    }
    // on which side of the picture does this camera see the right hand? 1: right, -1: left, 0: not known yet. Learned over a second or so, so that crossed arms do not turn it round
    { const [L, R] = this.s; if (L.alive && R.alive && L.side > 0.6 && R.side > 0.6 && Math.abs(R.pu - L.pu) > R.ps) { this.votes = clamp((this.votes || 0) + Math.sign(R.pu - L.pu), -90, 90); this.order = Math.abs(this.votes) > 10 ? Math.sign(this.votes) : this.order; } }
    // two trackers on one hand (the other hand is hidden behind it): keep the one the detector names, now or else over the last while
    const [A, B] = this.s; if (A.alive && B.alive) { const q = S => PALM.reduce((a, j) => [a[0] + S.px[2 * j] / 5, a[1] + S.px[2 * j + 1] / 5], [0, 0]), a = q(A), b = q(B), near = Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.035 * this.f / Math.min(A.fit.T[2], B.fit.T[2]); this.same = near ? (this.same || 0) + 1 : 0; if (this.same > 4) { const d = D.find(d => d.score > 0.6 && Math.hypot(d.u + (A.du || 0) - a[0], d.v + (A.dv || 0) - a[1]) < 0.06 * this.f / A.fit.T[2]), w = d ? 0.5 - d.side : (A.side - B.side) || (B.born - A.born); this.drop(w < 0 ? A : B, 'duplicate'); this.same = 0; } }
    // new hands
    for (let k = 0; k < D.length; k++) { if (used.has(k)) continue; const d = D[k], free = this.s.filter(S => !S.alive); if (!free.length) break;
      if (this.s.some(S => { if (!S.alive) return false; const w = this.was(S, tDet, t) || (this.locate(S), [0, S.pu, S.pv, S.ps]); return Math.hypot(d.u - w[1], d.v - w[2]) < 0.67 * w[3]; })) continue;      // that hand is already followed
      const S = free.length === 1 ? free[0] : free[this.whichHand(d, D.filter((_, j) => j !== k && !used.has(j)))]; this.start(S, d, tDet, t); used.add(k); }
    // identity: a hand that the detector keeps calling the other one, while the other slot is free or says the same, changes sides
    if (dets) for (const S of this.s) if (S.alive && S.side <= -0.95) { const O = this.s[1 - S.i]; if (!O.alive) { const d = S.det; if (d) { this.drop(S, 'other hand'); this.start(O, d, tDet, t); } } else if (O.side <= -0.5) this.swap(tDet, t); else S.side = -0.5; }
    for (const S of this.s) if (S.alive) { this.locate(S); this.leave(S, t); }
    return this.s;
  }

  read(d) {
    const x = new Float64Array(21), y = new Float64Array(21); for (let j = 0; j < 21; j++) { x[j] = d.lm[j][0] * this.w; y[j] = d.lm[j][1] * this.h; }
    const u = PALM.reduce((a, j) => a + x[j], 0) / 5, v = PALM.reduce((a, j) => a + y[j], 0) / 5, lab = d.label === 'Right' ? 1 : 0;
    // which way round is the palm in the picture? For a hand held back-up (as over a counter) this tells left from right.
    const turn = (x[5] - x[0]) * (y[17] - y[0]) - (y[5] - y[0]) * (x[17] - x[0]);
    const side = this.mirrored ? 1 - lab : lab; return { x, y, u, v, side, score: d.score ?? 0.8, wl: d.wl, turn: Math.sign(turn) * (this.mirrored ? -1 : 1) };
  }
  // Left or right for a newly found hand. The detector's label comes first (it is right about 95% of the time from the
  // front and from above), then which way round the palm is. Where the hand is in the picture says something only once we
  // know on which side this camera sees the right hand (left from the front, right from above): learned as we go.
  whichHand(d, others) {
    const say = d.side ? 1 : -1; let r = say * (0.6 + 0.8 * clamp(d.score - 0.5, 0, 0.5)) + (d.turn > 0 ? 0.35 : -0.35);
    if (others.length) { const o = others[0]; r += o.side !== d.side ? 0.5 * say : 0.9 * Math.sign(d.u - o.u) * (this.order || (this.mirrored ? 1 : -1)); }      // one of each: believe both. The same name twice: the order decides
    else if (this.order) r += 0.9 * clamp((d.u / this.w - 0.5) * this.order, -0.35, 0.35);
    return r > 0 ? 1 : 0;
  }
  // the network's 3D guess, turned into camera axes and mirrored for this hand
  guess(S, d) { const cx = (d.u - this.w / 2) / this.f * S.mir, cy = (d.v - this.h / 2) / this.f, R = rayRotation(cx, cy), W = new Float64Array(63); for (let j = 0; j < 21; j++) { const a = [S.mir * d.wl[j][0], d.wl[j][1], d.wl[j][2]]; for (let i = 0; i < 3; i++) W[3 * j + i] = R[3 * i] * a[0] + R[3 * i + 1] * a[1] + R[3 * i + 2] * a[2]; } return W; }
  // Is the detector needed on this frame? Yes until both hands are followed well, while they touch or cross in the picture,
  // and whenever the landmark network (nets: its answers for this frame) could not make out a hand
  asks(nets) { const [A, B] = this.s; return !nets || !A.alive || !B.alive || A.conf <= 0.4 || B.conf <= 0.4 || !!(A.crop?.hide || B.crop?.hide) || A.stolen || B.stolen || A.doubt || B.doubt || nets.some(n => n.c.reduce((a, c) => a + c, 0) / 21 < this.o.confMin + 0.05); }
  // ... and is it pressing? The hands touch or cross just now, or one was lost within the last second. (One that is out of view for longer can wait its turn.)
  pressing(t) { return this.s.some(S => !!S.crop?.hide || (S.alive && (S.stolen || S.doubt)) || (!S.alive && t - S.gone < 1)); }
  // the palm in the picture (middle, size) as fitted now; and a short record of it, to compare a late answer with
  locate(S) { S.pu = PALM.reduce((a, j) => a + S.px[2 * j], 0) / 5; S.pv = PALM.reduce((a, j) => a + S.px[2 * j + 1], 0) / 5; S.ps = 0.09 * this.f / S.fit.T[2]; }
  leave(S, t) { S.trail.push([t, S.pu, S.pv, S.ps]); if (S.trail.length > 24) S.trail.shift(); }
  was(S, at, t) { if (t - at < 0.004) return null; let b = null; for (const h of S.trail) if (!b || Math.abs(h[0] - at) < Math.abs(b[0] - at)) b = h; return b && Math.abs(b[0] - at) < 0.03 ? b : null; }
  // a hand starts where the detector saw it (at time t), and is moved on to now
  start(S, d, t, now = t) {
    const ok = S.fit.init(this.norm(S, d.x, d.y), this.guess(S, d), new Float64Array(21).fill(this.o.sigMP / 0.5)); S.alive = ok; if (!ok) return;
    Object.assign(S, { t: now, seen: now, born: now, conf: d.score, bad: 0, side: d.side === S.i ? 0.3 : -0.3, doubt: false, again: false, det: d, trail: [], du: 0, dv: 0 }); this.project(S); this.locate(S); this.leave(S, t); this.note(now, S.i, 'found');
    if (d.vel) { const k = S.fit.T[2] / this.f; S.fit.v = [S.mir * d.vel[0] * k, d.vel[1] * k, 0]; }
    if (now > t) { S.fit.predict(now - t); S.fit.shape(false); S.fit.place(); this.project(S); this.locate(S); }
  }
  // The first look after a pause: is the hand still about where it was? Then its fit starts again from what the network sees
  // there, turned as it was before. The hands may have changed places meanwhile, so the detector has to confirm which one it is.
  resume(S, net, conf, t) {
    const sig = net && conf >= this.o.sure && Float64Array.from(net.c, c => (c < 0.08 ? 0 : this.o.sigRT / S.fit.T[2] * Math.sqrt(0.6 / clamp(c, 0.1, 0.9))));
    if (!sig || !S.fit.init(this.norm(S, net.x, net.y), Float64Array.from(S.fit.X.flat()), sig) || !(S.fit.cost < 8)) { this.drop(S, 'gap', t); return false; }
    Object.assign(S, { seen: t, back: t, bad: 0, side: -0.75, doubt: true, trail: [], du: 0, dv: 0 }); this.note(t, S.i, 'again'); return true;
  }
  drop(S, why, t = S.t) { if (S.alive) { this.note(t, S.i, why); S.gone = t; } S.alive = S.doubt = false; S.fit.alive = false; S.crop = null; }
  swap(t, now = t) { const [a, b] = this.s, da = a.det, db = b.det; if (!da || !db) return; this.start(a, db, t, now); this.start(b, da, t, now); this.note(now, -1, 'swapped'); }
  note(t, i, what) { this.log.push([+t.toFixed(3), i, what]); if (this.log.length > 200) this.log.shift(); }
}
