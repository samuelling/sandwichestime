// Webcam hand tracking -> two hands in the kitchen.
//
// The tracker (vision.js, a worker) says where both hands are in the camera's space, in metres, a little in the past;
// present.js carries them to now. This file turns that into kitchen hands.
//
// The 'counter' mapping (the default) keeps the counter where it is: palms down, fingers toward the screen, hovering as
// if over a counter in front of you.
//   left / right            -> left / right
//   forward (toward screen) -> farther along the counter
//   up / down               -> up / down; lowering a held object puts it down or presses
// Which way these directions run in the camera's picture is measured in calibration (counterframe.js), so the camera
// can sit on the screen, hang overhead or stand to one side.
//
// The older 'upright' mapping stands the counter up in front of the webcam (palms to the screen, up in the picture is
// farther away):
//   hand position in the image  -> a ray from the scene camera; the hand goes to whatever that ray lands on
//   hand distance to the webcam -> height while holding something: push toward the screen to lower or press
//
// In both, a pinch (thumb to index) or a grab (the whole hand closing) takes hold, opening the hand lets go, turning the
// hand turns what it holds or unscrews a lid, and turning it over flips a slice.
import * as THREE from 'three';
import { OneEuro, clamp } from '../util/util.js';
import { K } from '../scene/kitchen.js';
import { Follower, GRIP, STEER, onPicture } from './present.js';
import { Grasp, GRASP_ZERO } from './grasp.js';
import { FRONT_CAMERA, GAIN, apply, times, turned, handAxes, hoverFrame, wipeFrame, extents, gains, levelling } from './counterframe.js';

const HOLD_LOST = 0.6, HOLD_LOST_HELD = 1.5;      // s a hand may vanish before it is treated as gone: empty, and holding something
const CARRY = 0.07, LIFT_MAX = 0.4, PRESS_OFF = 0.02, SETTLE = 0.35, GRIP_SETTLE = 0.3, CONFIRM = 0.25;
// Standard settings, used until (or instead of) a calibration. `box` (upright) is the part of the camera image that maps
// onto the full screen; liftGain (upright) converts a change in log image size into height; grasp: per hand, the
// zero points of the grasp reader (grasp.js); cutoff (upright) is the smoothing of the pointer at rest (Hz).
export const WEBCAM_DEFAULTS = { box: { u0: 0.12, u1: 0.88, v0: 0.14, v1: 0.9 }, grasp: [structuredClone(GRASP_ZERO), structuredClone(GRASP_ZERO)], liftGain: [0.47, 0.47], cutoff: 1.8 };
const CAL_KEY = 'sandwichestime.webcamCal.v2', EYE = [1, 0, 0, 0, 1, 0, 0, 0, 1];
// counter mapping: where the calibrated poses land in the kitchen (metres; z is negative away from the body)
const C_ZNEAR = K.counterFront - 0.1, C_ZFAR = K.counterBack + 0.12, C_DEPTH = C_ZNEAR - C_ZFAR, C_YREST = K.counterY + 0.12, C_HALFW = 0.62;
// M: camera axes -> kitchen axes; c0: the camera-space point that sits at counter height by the near edge, in front of the
// body; g: kitchen metres per real metre (sideways, up, forward); lev: per hand, the turn that makes the resting hand level
export const COUNTER_DEFAULTS = { M: [...FRONT_CAMERA], c0: [0, 0.2, 0.55], g: [...GAIN.def], lev: [[...EYE], [...EYE]] };
const PRESS_AT = 0.6;           // upright: an object touches down at this fraction of the participant's comfortable push
const MIN_BOX = { w: 0.3, h: 0.25 }, PALM_LEN = 0.083;

const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? (b.length % 2 ? b[b.length >> 1] : (b[b.length / 2 - 1] + b[b.length / 2]) / 2) : null; };
const pct = (a, q) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.max(0, Math.round(q * (b.length - 1))))] : null; };
const med3 = a => [0, 1, 2].map(i => median(a.map(p => p[i]))), nums = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
// noise of a slowly drifting signal: robust spread of the frame-to-frame differences
const jitterOf = a => { if (a.length < 8) return null; const d = a.slice(1).map((x, i) => x - a[i]), m = median(d); return 1.4826 * median(d.map(x => Math.abs(x - m))) / Math.SQRT2; };
const validGrasp = g => Array.isArray(g) && g.length === 2 && g.every(h => h && nums(h.pinch, 2) && nums(h.grab, 2) && h.pinch[1] > 0 && h.grab[1] > 0);
const validCounter = c => !!c && nums(c.M, 9) && nums(c.c0, 3) && nums(c.g, 3) && c.g.every(x => x > 0.3 && x < 8) && Array.isArray(c.lev) && c.lev.length === 2 && c.lev.every(l => nums(l, 9));
const validCal = (c, mapping) => !!c && c.v === 2 && c.mapping === mapping && validGrasp(c.grasp) && (mapping === 'counter' ? validCounter(c.counter)
  : c.box && [c.box.u0, c.box.u1, c.box.v0, c.box.v1].every(Number.isFinite) && c.box.u1 - c.box.u0 >= MIN_BOX.w * 0.85 && c.box.v1 - c.box.v0 >= MIN_BOX.h * 0.85 && nums(c.liftGain, 2) && Number.isFinite(c.cutoff));
const mirrorTurn = R => R.map((x, k) => ([0, 4, 5, 7, 8].includes(k) ? x : -x));      // the same turn for the other hand (left and right swapped)
// where one hand's reader should call it closed: between this person's own open and closed hand, nearer the closed one
const zeroOf = (open, closed, std) => (open === null || closed === null || closed - open < 1.5 ? null : [clamp(0.4 * open + 0.6 * closed, std[0] - 2.5, std[0] + 2), 1]);

export class WebcamHands {
  constructor(vision, hands, body, bus, reacher, { mirrored = false, participant = '', mapping = 'counter' } = {}) {
    Object.assign(this, { vision, hands, body, bus, reacher, mirrored, participant, mapping: mapping === 'upright' ? 'upright' : 'counter' });
    this.st = hands.map((h, i) => { const at = new THREE.Vector3(body.x + (i ? 0.22 : -0.22), this.mapping === 'counter' ? C_YREST : 1.02, this.mapping === 'counter' ? C_ZNEAR : 0.18); return {
      F: new Follower(), G: new Grasp(), J: null, r: null, w: 0, fu: new OneEuro(1.8, 14), fv: new OneEuro(1.8, 14), fk: new OneEuro(1.2, 5),
      T: at.clone(), P: at.clone(), D: at.clone(), snap: new THREE.Vector3(), ndc: new THREE.Vector2(i ? 0.3 : -0.3, -0.3), lost: Infinity, lnk: 0, lnkRef: 0, lnk0: null, lift: CARRY, img: null, u: 0.5, v: 0.5, edge: 0, seen: false, pressed: false, holdT: 0, cg: 0, wait: 0, inside: 1 }; });
    for (const h of hands) h.twistGain = 2.5;      // ~180° of real rotation opens a lid instead of ~450°
    this.rate = 0; this._n = 0; this._R = null; this.space = false; this.frames = 0;
    this.calibrating = false; this.calView = null; this.onRecalibrate = null; this.lens = null;
    this.applyCal(this.defaultCal());
    addEventListener('keydown', e => { if (e.target?.tagName === 'INPUT' || e.target?.tagName === 'SELECT') return;
      if (e.code === 'Space') { this.space = true; e.preventDefault(); } if (e.code === 'KeyF') for (const h of hands) if (h.holding) h.flip = !h.flip;   // keyboard fallback for turning the hand over
      if (e.code === 'KeyK') this.onRecalibrate?.();
      if (this.calibrating) return;
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') body.step(-0.35, bus); if (e.code === 'ArrowRight' || e.code === 'KeyD') body.step(0.35, bus); });
    addEventListener('keyup', e => { if (e.code === 'Space') this.space = false; });
  }

  // ---- calibration storage: one saved calibration per participant ID on this browser ----
  get calKey() { return `${CAL_KEY}:${this.mapping === 'counter' ? 'counter:' : ''}${this.participant || '_'}`; }
  defaultCal() { return { ...structuredClone(WEBCAM_DEFAULTS), v: 2, mapping: this.mapping, source: 'default', ...(this.mapping === 'counter' ? { counter: structuredClone(COUNTER_DEFAULTS) } : {}) }; }
  applyCal(cal) { this.cal = cal; this.st.forEach((S, i) => { S.G.cal = structuredClone(cal.grasp[i]); S.fu.minCutoff = S.fv.minCutoff = cal.cutoff; }); if (cal.counter) this.rotL = [0, 1].map(i => times(cal.counter.lev[i], cal.counter.M)); }
  savedCal() { try { const c = JSON.parse(localStorage.getItem(this.calKey) || 'null'); return validCal(c, this.mapping) ? c : null; } catch { return null; } }
  saveCal(cal) { try { localStorage.setItem(this.calKey, JSON.stringify(cal)); return true; } catch { return false; } }
  forgetCal() { try { localStorage.removeItem(this.calKey); } catch { /* storage unavailable */ } }

  // counter mapping: a point in the camera's space -> a point in the kitchen
  counterPoint(A, S, out) {
    const C = this.cal.counter, d = apply(C.M, [A[0] - C.c0[0], A[1] - C.c0[1], A[2] - C.c0[2]]); S.cg = d[0] * C.g[0] / C_HALFW;
    return out.set(this.body.x + clamp(S.cg, -1.5, 1.5) * C_HALFW, clamp(C_YREST + d[1] * C.g[1], 0.25, 2.3), clamp(C_ZNEAR + d[2] * C.g[2], C_ZNEAR - 1.3 * C_DEPTH, C_ZNEAR + 0.7 * C_DEPTH));
  }

  // ---- one hand, now ----
  sense(S, i, H, R, t, dt, fresh) {
    if (S.lost > 0.3) { S.F.reset(); S.fu.x = S.fv.x = S.fk.x = null; S.back = true; }      // a hand that comes back starts clean
    const J = S.J = S.F.step(H, R.t, t, S.w), z = Math.max(0.05, (J[2] + J[17] + J[53]) / 3), at = (j, k) => (J[j] / Math.max(0.05, J[j + 2])) * R.f / R[k ? 'h' : 'w'];
    S.lost = 0; S.H = H; S.img = H.img; S.inside = H.inside; S.A = [J[STEER], J[STEER + 1], J[STEER + 2]]; S.z = z; S.conf = H.conf;
    // picture coordinates as the participant sees them in a mirror, and log picture size (upright mapping, calibration)
    const cx = 0.5 + (J[0] + J[15] + J[51]) / 3 / z * R.f / R.w, cy = 0.5 + (J[1] + J[16] + J[52]) / 3 / z * R.f / R.h; S.ru = this.mirrored ? cx : 1 - cx; S.rv = cy; S.rlnk = Math.log(R.f / R.h / z);
    S.u = S.fu.filter(S.ru, t); S.v = S.fv.filter(S.rv, t); S.lnk = S.fk.filter(S.rlnk, t);
    if (fresh) { if (H.grasp) S.r = H.grasp; S.G.step(H.grasp, R.t); }
    // thumb and index are drawn together on screen when the hand is read as pinching (the camera often cannot see them touch)
    const p = S.G.closed && S.G.kind === 'pinch' ? 1 : 0; S.w += (p - S.w) * (1 - Math.exp(-dt * 20)); if (S.w < 0.002) S.w = 0;
  }

  update(dt, t) {
    const R = this.vision.track, fresh = !!R && R !== this._R; this._R = R;
    if (fresh) { this._n++; this.frames++; }
    if (this._w0 === undefined) this._w0 = t;
    if (t - this._w0 > 1) { this.rate = this._n / (t - this._w0); this._n = 0; this._w0 = t; }   // tracker answers per wall-clock second
    const C = this.cal, B = C.box, CM = this.mapping === 'counter';
    this.hands.forEach((h, i) => {
      const S = this.st[i], H = R && t - R.t < 0.7 ? R.hands[i] : null;
      S.seen = !!H;
      if (!H) {
        S.lost += dt;
        if (S.lost > (h.holding ? HOLD_LOST_HELD : HOLD_LOST)) { h.tracked = false; h.pinch = false; S.G.reset(); S.w = 0; }
        else if (h.tracked) h.track(dt);     // hold the last pose through a dropout
        return;
      }
      this.sense(S, i, H, R, t, dt, fresh);
      if (this.calibrating) { h.tracked = false; h.pinch = false; S.lnkRef = S.lnk; S.pressed = false; S.edge = 0; S.G.closed = false; S.w = 0; return; }   // hands are parked while the poses are measured
      const closed = S.G.closed, free = h.holding && h.hold?.mode === 'free';
      if (!h.pinch && closed) h.gesture = S.G.kind; h.pinch = closed;      // which one took hold is logged with the grasp
      const held0 = S.holdT; S.holdT = h.holding ? S.holdT + dt : 0;
      if (held0 < GRIP_SETTLE && S.holdT >= GRIP_SETTLE) {      // the grip has settled: record what the hand is actually doing
        h.gesture = S.G.kp >= 0 ? 'pinch' : 'grab'; if (S.G.closed) S.G.kind = h.gesture;
        this.bus.emit('grip', { hand: h.side, obj: h.holding.id, how: h.gesture, curl: S.r ? +S.r.curl.toFixed(3) : null, pinch_gap: S.r ? +(Math.min(S.r.gapI, S.r.gapM) / PALM_LEN).toFixed(3) : null });
      }
      // while a pinch or a release is being made sure of, the hand holds still, so that closing the fingers does not carry it off the target
      const unsure = closed ? S.G.L < 0 : S.G.L > -1; S.wait = unsure ? S.wait + dt : 0; const hold = unsure && S.wait < CONFIRM && h.tracked && !S.back;
      if (CM) {
        if (!hold) { const x = S.P.x, y = S.P.y, z = S.P.z; this.counterPoint(S.A, S, S.P); if (S.held || S.back) S.snap.x += x - S.P.x, S.snap.y += y - S.P.y, S.snap.z += z - S.P.z; } S.held = hold;
        if (S.back && !h.tracked) { S.snap.set(0, 0, 0); S.D.copy(S.P); }
        const base = this.reacher.aimPoint(h, S.P, S.T, 0.02);
        if (free && base !== null) {
          const raw = clamp(S.P.y - base, 0, LIFT_MAX);
          S.pressed = S.pressed ? raw < PRESS_OFF : raw < 0.006;      /* lowered onto something: stays down until lifted clear by 2 cm */
          S.lift = this.space || S.pressed ? 0 : raw; S.T.y = base + S.lift;
        } else { S.lift = CARRY; S.pressed = false; }
        h.press = free && S.lift === 0;
        // The hand itself is not smoothed again: only the pull of what is under it (dipping onto an object, resting on the counter)
        // eases in and out. Where something holds the hand (a lid, a drawer, a surface pressed on), it goes to that directly.
        const own = 1 - Math.exp(-dt * 14), to = 1 - Math.exp(-dt * 25), fixed = h.holding && !free;
        if (fixed) { S.D.lerp(S.T, to); S.snap.copy(S.D).sub(S.P); }
        else { const y = S.D.y; S.snap.x += (S.T.x - S.P.x - S.snap.x) * own; S.snap.y += (S.T.y - S.P.y - S.snap.y) * own; S.snap.z += (S.T.z - S.P.z - S.snap.z) * own; S.D.copy(S.P).add(S.snap); if (h.press) { S.D.y = y + (S.T.y - y) * to; S.snap.y = S.D.y - S.P.y; } }
      } else {
        // pointer: the calibrated part of the image maps onto the screen
        if (!hold) S.ndc.set(clamp((S.u - B.u0) / (B.u1 - B.u0), 0, 1) * 2 - 1, 1 - 2 * clamp((S.v - B.v0) / (B.v1 - B.v0), 0, 1));
        // height: free-held objects carry at CARRY; toward the camera lowers, away lifts. The reference distance keeps
        // adapting for a moment after the grasp, so that taking hold does not itself move the object.
        if (free && S.holdT > SETTLE) {
          const raw = clamp(CARRY - C.liftGain[i] * (S.lnk - S.lnkRef), 0, LIFT_MAX);
          S.pressed = S.pressed ? raw < PRESS_OFF : raw < 0.006;      /* once down, it stays down until lifted clear by 2 cm */
          S.lift = S.pressed ? 0 : raw;
        } else { S.lnkRef += (S.lnk - S.lnkRef) * (1 - Math.exp(-dt * (free ? 12 : 6))); S.lift = CARRY; S.pressed = false; }
        if (free && this.space) S.lift = 0;
        h.press = free && S.lift === 0;
        this.reacher.aim(h, S.ndc, S.T, S.lift, 0.02); S.D.lerp(S.T, 1 - Math.exp(-dt * 18));
      }
      S.back = false;
      // the hand's shape, about the point where thumb and index meet, turned into the kitchen
      const J = S.J, gx = J[GRIP], gy = J[GRIP + 1], gz = J[GRIP + 2], sx = this.mirrored ? 1 : -1, Q = CM ? this.rotL[i] : null;
      const pts = this._pts || (this._pts = Array.from({ length: 21 }, () => new THREE.Vector3()));
      for (let j = 0; j < 21; j++) { const x = J[3 * j] - gx, y = J[3 * j + 1] - gy, z = J[3 * j + 2] - gz; if (Q) pts[j].set(Q[0] * x + Q[1] * y + Q[2] * z, Q[3] * x + Q[4] * y + Q[5] * z, Q[6] * x + Q[7] * y + Q[8] * z); else pts[j].set(sx * x, z, y); pts[j].add(S.D); }      // upright: the picture's plane lies down on the counter
      h.fromJoints(pts); h.grip.copy(S.D);
      h.updateRoll(); h.tracked = true; h.track(dt);
      // walking: hold a hand at the side edge of the view (or, over the counter, well past its end) to step that way
      const side = CM ? (Math.abs(S.cg) > 1.15 || ((S.u < 0.05 || S.u > 0.95) && Math.abs(S.cg) > 0.85) ? Math.sign(S.cg) : 0) : (Math.abs(S.ndc.x) >= 0.999 ? Math.sign(S.ndc.x) : 0);
      const atEdge = side && !h.pinch && !h.holding ? side : 0;
      S.edge = atEdge ? S.edge + dt : 0;
      if (S.edge > 1.0) { S.edge = 0; this.body.step(0.35 * atEdge, this.bus); }
    });
    if (fresh && CM && !this.seated && !this.calibrating && C.source === 'default') this.settle(t);
  }
  // Nobody calibrated (skipped, or calib=off): the counter goes under the hands the first time they hover quietly, so
  // that it is at least in front of the participant and level with them. Standard reach and grasp settings stay.
  settle(t) {
    const H = this._hov || (this._hov = [[], []]), SIDE = 'LR'; if (this.hands.some(h => h.holding)) return;
    const still = this.st.map((S, i) => { const b = H[i]; if (!S.seen || !S.J) { b.length = 0; return null; } b.push({ t, A: S.A, ...handAxes(S.J, SIDE[i]) }); while (t - b[0].t > 0.8) b.shift(); return t - b[0].t > 0.6 && b.length >= 6 && [0, 1, 2].every(k => { const x = b.map(p => p.A[k]); return Math.max(...x) - Math.min(...x) < (k === 2 ? 0.05 : 0.03); }) ? { A: med3(b.map(p => p.A)), f: med3(b.map(p => p.f)), b: med3(b.map(p => p.b)) } : null; });
    if (!still.some(Boolean) || !still.every((h, i) => h || this.st[i].lost > 2)) return;
    const F = this.hoverOf(still), up = F.M.slice(3, 6); if (up[2] > 0.35) return;      // palms toward the camera: not hovering over anything
    const cal = structuredClone(this.cal); this.seat(cal.counter, F, still); this.applyCal(cal); this.seated = true; this._hov = null; for (const S of this.st) S.back = true;
    this.bus.emit('counter_seated', { M: cal.counter.M.map(x => +x.toFixed(4)), c0: cal.counter.c0.map(x => +x.toFixed(4)), hands: still.map(Boolean) });
  }
  // The picture is shown mirrored, as people expect of themselves, unless the camera already has the right hand on the right
  // (hung overhead, looking down the way the participant does)
  get mirrorView() { return this.mapping !== 'counter' || this.vision.track?.order !== 1; }
  // for the on-screen preview
  status() {
    const R = this.vision.track, when = this.vision.shown, mirror = this.mirrorView;
    return this.st.map((S, i) => ({ mirror, side: this.hands[i].side, seen: S.seen, tracked: this.hands[i].tracked, img: S.seen && S.H && R?.hands[i] === S.H ? onPicture(S.H, R, when) : S.img, pinch: this.hands[i].pinch, gesture: this.hands[i].pinch ? this.hands[i].gesture : null, curl: S.r?.curl ?? null, gap: S.r ? Math.min(S.r.gapI, S.r.gapM) : null, close: S.G.amount, conf: S.conf ?? 0, lift: S.lift, holding: !!this.hands[i].holding, z: S.z ?? null, dist: S.lnk0 === null ? 0 : S.lnk - S.lnk0, u: S.u, v: S.v }));
  }
  // ---- guided calibration ------------------------------------------------
  // Short poses, each shown by cartoon hands first and accepted by itself once it has been held.
  //   counter:  hover (which way is up and sideways; what "open" looks like) -> wipe the counter (what is level, how far
  //             this person reaches) -> pinch -> grab (this person's own closed hand)
  //   upright:  open -> pinch -> grab -> push (height) -> reach (the box that maps onto the screen)
  // Anything that cannot be measured keeps its standard value. While it runs the hands are parked
  // (untracked, unpinched), so nothing in the kitchen can be grabbed or dropped by the poses.
  // `mode`: 'full', or 'quick' (a saved calibration exists: hover once, so that a moved chair or screen does not matter).
  // `speed` shortens the holds (testing). `ui` is a view: ui.show(view, actions) / ui.hide().
  async calibrate(ui, { mode = 'full', speed = 1 } = {}) {
    if (this.calibrating) return null;
    this.calibrating = true; this.demosShown = [];
    const st = this.st, T = s => s / speed, saved = this.savedCal(), CM = this.mapping === 'counter', STEPS = CM ? ['open', 'wipe', 'pinch', 'grab'] : ['open', 'pinch', 'grab', 'push', 'range'], NSTEP = STEPS.length, D_ = id => (CM ? 'c_' + id : id);
    let quick = mode === 'quick' && !!saved;
    this.bus.emit('calibration_start', { what: 'webcam_hands', mode: quick ? 'quick' : 'full' });
    const two = () => [null, null], res = { hover: two(), openP: two(), openG: two(), gapOpen: two(), curlOpen: two(), pinch: two(), gapPinch: two(), grab: two(), curlGrab: two(), lnk0: two(), lnkPinch: two(), push: two(), jitter: two(), box: null, frame: null, wipe: null }, steps = {};
    const view = this.calView = { step: 0, n: quick ? 1 : NSTEP, id: '', title: '', hint: '', warn: '', prog: [0, 0], need: [true, true], box: null, trail: [], plan: null, done: false, quick, skip: false, redo: false, meter: null, phase: 'do', demoId: '', demoT0: 0, demoLen: 1, skipDemo: false, speed };
    let skipAll = false;
    ui?.show(view, { skip: () => (view.skip = true), skipAll: () => (skipAll = true), redo: () => { view.redo = true; view.skip = true; }, skipDemo: () => (view.skipDemo = true) });
    const frame = () => new Promise(r => requestAnimationFrame(r)), ms = () => performance.now();
    const pause = async s => { const t0 = ms(); while (ms() - t0 < s * 1000 && !skipAll) await frame(); };
    const gapOf = S => (S.r ? Math.min(S.r.gapI, S.r.gapM) : 0.07), curlOf = S => S.r?.curl ?? 1.15;
    // per-hand motion (rates on tracker answers, lightly smoothed) and time out of sight
    const mo = st.map(() => ({ u: null, v: 0, lnk: 0, t: 0, sp: 0, dl: 0, gap: 0.07, dg: 0, cu: 1.15, dc: 0, unseen: 0 }));
    let lastFrames = this.frames, lastT = ms();
    const tick = () => {
      const now = ms(), dt = Math.min(0.1, (now - lastT) / 1000), fresh = this.frames !== lastFrames; lastT = now; lastFrames = this.frames;
      st.forEach((S, i) => {
        const m = mo[i];
        if (!S.seen) { m.unseen += dt; m.u = null; return; }
        m.unseen = 0;
        if (!fresh) return;
        const g0 = m.gap, c0 = m.cu;
        if (m.u !== null) { const d = Math.max(1e-3, (now - m.t) / 1000), a = 0.5; m.gap += 0.5 * (gapOf(S) - m.gap); m.cu += 0.5 * (curlOf(S) - m.cu);
          m.sp += a * (Math.hypot(S.u - m.u, S.v - m.v) / d - m.sp); m.dl += a * ((S.lnk - m.lnk) / d - m.dl); m.dg += a * ((m.gap - g0) / d - m.dg); m.dc += a * ((m.cu - c0) / d - m.dc);
        } else { m.gap = gapOf(S); m.cu = curlOf(S); m.sp = 1; m.dl = m.dg = m.dc = 0; }
        Object.assign(m, { u: S.u, v: S.v, lnk: S.lnk, t: now });
      });
      return { dt, fresh };
    };
    // Before each pose, cartoon hands act it out (`secs` long, or until the participant clicks), then "Your turn".
    // Nothing is measured until then; afterwards the demo keeps looping small in a corner of the picture.
    const demo = async (id, secs) => {
      if (skipAll || !secs) { view.phase = 'do'; return; }
      Object.assign(view, { phase: 'demo', demoId: id, demoT0: ms(), demoLen: T(secs), skipDemo: false }); this.demosShown.push(view.id);
      while (ms() - view.demoT0 < T(secs) * 1000 && !skipAll && !view.skip && !view.skipDemo) { await frame(); tick(); }
      view.phase = 'go'; view.goT0 = ms();
      while (ms() - view.goT0 < T(0.7) * 1000 && !skipAll && !view.skip) { await frame(); tick(); }
      view.phase = 'do';
    };
    // One pose: `ok(i, S, m)` says whether hand i is doing it; samples are taken while it is. Done when every hand
    // that is needed has held for `hold` s. A hand that never shows up is dropped once the other has finished.
    // Forgiving: losing the pose for a moment only pauses the ring (after 0.4 s it drains, slowly, rather than
    // resetting); once one hand is done the other gets 6 s more before the step finishes without it (it then borrows
    // the other hand's values); a step that times out half done keeps what it measured; a tip appears when stuck.
    const runStep = async ({ id, title, hint, hold, timeout, ok, sample, warn, meter, tip = '', show = id, showFor = 0 }) => {
      Object.assign(view, { step: view.step + 1, id, title, hint, warn: '', prog: [0, 0], skip: false, done: false, meter: null, plan: null });
      await demo(show, showFor);
      const t0 = ms(), held = [0, 0], bad = [0, 0], buf = [[], []]; let oneDone = null;
      for (;;) {
        await frame();
        const { dt, fresh } = tick();
        if (skipAll || view.skip) return (steps[id] = 'skipped', null);
        if (ms() - t0 > timeout * 1000) {      // out of time: keep any hand that got at least half way
          const part = buf.map((b, i) => (view.need[i] && b.length >= 3 && held[i] >= 0.5 * T(hold) ? b : null));
          if (part.some(Boolean)) { steps[id] = 'partial'; view.need = part.map(Boolean); return part; }
          return (steps[id] = 'timeout', null);
        }
        st.forEach((S, i) => {
          if (!view.need[i]) return;
          if (S.seen && S.J && ok(i, S, mo[i])) { held[i] += dt; bad[i] = 0; if (fresh) { buf[i].push(sample(i, S)); if (buf[i].length > 90) buf[i].shift(); } }
          else if (held[i] < T(hold) && (bad[i] += dt) > 0.4) held[i] = Math.max(0, held[i] - 0.5 * dt);
          view.prog[i] = clamp(held[i] / T(hold), 0, 1);
        });
        const doneI = [0, 1].map(i => view.need[i] && held[i] >= T(hold) && buf[i].length >= 3);
        if (oneDone === null && doneI.some(Boolean) && !doneI.every((d, i) => d || !view.need[i])) oneDone = ms();
        for (const i of [0, 1]) if (view.need[i] && !doneI[i] && doneI[1 - i] && (mo[i].unseen > 2.5 || ms() - oneDone > T(6) * 1000)) { view.need[i] = false; view.prog[i] = 0; }
        const stuck = (ms() - t0) / 1000 > T(8) && view.prog.every((p, i) => !view.need[i] || p < 0.3);
        view.warn = !st[0].seen && !st[1].seen && Math.min(mo[0].unseen, mo[1].unseen) > 1.2 ? (CM ? 'I can’t see your hands. Check the light, and hold them over the counter where the camera can see them (tilt the screen back if they are below the picture).' : 'I can’t see your hands. Check the light and hold them up inside the picture.') : (warn?.() || (stuck && tip) || '');
        if (meter) view.meter = meter();
        if ([0, 1].every(i => !view.need[i] || (held[i] >= T(hold) && buf[i].length >= 3)) && view.need.some(Boolean)) break;
      }
      steps[id] = 'ok'; view.done = true; view.prog = view.need.map(n => (n ? 1 : 0));
      await pause(T(0.45));
      return buf.map((b, i) => (view.need[i] ? b : null));
    };
    const framing = () => {
      if (this.vision.framing) return 'This camera moves by itself to keep you centred, which moves your hands under it. Turn off Center Stage (or auto-framing) for it.';
      for (const S of st) if (S.seen) {
        if (S.z < 0.26) return 'A little too close: move back so your whole hand fits easily.';
        if (S.z > 1.5) return 'A little too far: move closer to the camera.';
        if (S.inside < 0.8) return CM && S.v > 0.85 ? 'Your hands are near the bottom of the picture: tilt the screen back a little, or hold them a bit higher.' : 'Bring your hands toward the middle of the picture.';
      }
      return st[0].seen !== st[1].seen ? 'Show both hands (or keep one up: it will carry on with one).' : '';
    };
    const SIDE = ['L', 'R'], openOk = (i, S, m) => m.sp < 0.3 && S.z > 0.2 && S.z < 2;      /* no test on the pose itself: whatever this person's relaxed hand looks like IS "open" */
    const openStep = (id, title, hint, timeout, showFor) => runStep({ id, title, hint, hold: 0.9, timeout, show: D_('open'), showFor, tip: 'Hold your hands still for a moment, with all of each hand in the picture.', ok: openOk, sample: (i, S) => ({ A: S.A, ...handAxes(S.J, SIDE[i]), r: S.r, u: S.ru, v: S.rv, lnk: S.rlnk }), warn: framing });
    const takeOpen = b => { b.forEach((a, i) => { if (!a) return; const rs = a.map(x => x.r).filter(Boolean); res.hover[i] = { A: med3(a.map(x => x.A)), f: med3(a.map(x => x.f)), b: med3(a.map(x => x.b)) }; res.lnk0[i] = median(a.map(x => x.lnk));
      if (rs.length) { res.openP[i] = median(rs.map(r => r.pinch)); res.openG[i] = median(rs.map(r => r.grab)); res.gapOpen[i] = median(rs.map(r => Math.min(r.gapI, r.gapM))); res.curlOpen[i] = median(rs.map(r => r.curl)); }
      const ju = jitterOf(a.map(x => x.u)), jv = jitterOf(a.map(x => x.v)); res.jitter[i] = ju === null ? null : Math.hypot(ju, jv) / Math.SQRT2; }); res.frame = this.hoverOf(res.hover); };

    let cal = null;
    if (quick) {
      const b = await openStep('check', 'Welcome back', CM ? 'Hold your hands palm-down over the counter for a moment. Your saved calibration will be used, lined up with where you sit now.' : 'Hold your hands up, palms to the screen, for a moment. Your saved calibration will be used.', 20, 1.6);
      if (b) {
        takeOpen(b);
        const off = [0, 1].some(i => res.curlOpen[i] !== null && saved.measured?.curlOpen?.[i] && Math.abs(res.curlOpen[i] / saved.measured.curlOpen[i] - 1) > 0.4);
        if (off) { view.redo = true; view.note = 'Your hands look different from last time, so let’s measure again.'; }
      }
      if (view.redo && !skipAll) { quick = false; Object.assign(view, { step: 0, n: NSTEP, quick: false, redo: false, need: [true, true] }); delete steps.check; }
      else { cal = { ...structuredClone(saved), source: 'saved' }; if (CM && res.frame) this.seat(cal.counter, res.frame, res.hover, cal.counter.fix); }
    }
    if (!quick) {
      const b1 = await openStep('open', CM ? 'Hands over the counter' : 'Open hands', CM ? 'Sit about an arm’s length from the screen. Hold both hands palm-down in front of you, fingers pointing at the screen, as if hovering just above a kitchen counter. Relax them and keep them still.' : 'Sit about an arm’s length from the camera. Hold both hands up where you would comfortably work: palms toward the screen, fingers up, relaxed. Keep them still.', 45, 2.6);
      if (b1) takeOpen(b1);
      if (CM && !skipAll) res.wipe = await (async () => {
        Object.assign(view, { step: view.step + 1, id: 'wipe', title: 'Wipe the counter', hint: 'Palms down, move both hands in big, slow circles, as if wiping the counter in front of you: out to the sides, forward toward the screen, and back. Go as far as is comfortable and stay at counter height. It finishes when the wiped area stops growing.', warn: '', prog: [0, 0], skip: false, done: false, meter: null, box: null, plan: { trail: [], ext: null } });
        await demo('c_wipe', 5.2);
        const F = res.frame ?? this.hoverOf(st.map((S, i) => (S.seen && S.J ? { A: S.A, ...handAxes(S.J, SIDE[i]) } : null))) ?? { M: this.cal.counter.M, c0: this.cal.counter.c0 }; res.frame ??= F;
        const tr = [[], []]; let t0 = null, grew = ms(), ref = null, e = null, W = { M: F.M, ok: false }, n = 0; const enough = () => !!e && (e.left + e.right) / 2 > 0.11 && e.far > 0.06;
        for (;;) {
          await frame(); const { fresh } = tick();
          if (skipAll) return (steps.wipe = 'skipped', null);
          if (view.skip) { if (enough()) break; return (steps.wipe = 'skipped', null); }     /* the button reads Done here: it accepts what has been wiped */
          if (fresh) {
            st.forEach((S, i) => { if (!S.seen || !S.A || !view.need[i]) return; if (t0 === null) t0 = ms(); tr[i].push([...S.A]); const d = apply(W.M, S.A.map((x, k) => x - F.c0[k])); view.plan.trail.push(i, d[0], -d[2]); if (view.plan.trail.length > 2400) view.plan.trail.splice(0, 3); n++; });
            if (n >= 16 && n % 6 < 2) { W = wipeFrame(F.M, tr); e = view.plan.ext = extents(W.M, F.c0, tr) ?? e; if (!ref || ['left', 'right', 'near', 'far'].some(k => e[k] > ref[k] + 0.012)) { grew = ms(); ref = { ...e }; } }
          }
          const el = t0 === null ? 0 : (ms() - t0) / 1000; view.prog = view.need.map(q => (q ? clamp(Math.min(el / T(5), enough() ? 1 : 0.6), 0, 1) : 0));
          view.warn = !st[0].seen && !st[1].seen && Math.min(mo[0].unseen, mo[1].unseen) > 1.2 ? 'I can’t see your hands: keep them inside the picture.' : el > T(6) && e && !enough() ? (e.far <= 0.06 ? 'Slide forward too, toward the screen, and back.' : 'Wider: out to the sides as well.') : '';
          if (el > T(5) && enough() && ms() - grew > T(2) * 1000) break;
          if (el > 22 || (t0 === null && ms() - grew > 25000)) break;
        }
        if (n < 16) return (steps.wipe = 'timeout', null); steps.wipe = enough() ? 'ok' : 'partial'; view.done = true; await pause(T(0.45)); W = wipeFrame(F.M, tr);
        return { M: W.M, ok: W.ok, turned: W.turned, ext: extents(W.M, F.c0, tr), n };
      })();
      // pinch, then a whole-hand grab: what each looks like for this person, seen by this camera
      const or = (k, d) => i => res[k][i] ?? res[k][1 - i] ?? d, oP = or('openP', -6), oG = or('openG', -7), oGap = or('gapOpen', 0.07), oCu = or('curlOpen', 1.15);
      const b2 = skipAll ? null : await runStep({ id: 'pinch', title: 'Pinch', hint: CM ? 'Keep your palms down and touch the tip of your thumb to the tip of your index finger on each hand. This is how you will pick things up. Hold it.' : 'Keep your palms toward the screen and touch the tip of your thumb to the tip of your index finger on each hand. This is how you will pick things up. Hold it.', hold: 0.6, timeout: 25, tip: 'Bring the tip of your thumb right up to the tip of your index finger.', show: D_('pinch'), showFor: 2.9,
        ok: (i, S, m) => !!S.r && (S.r.pinch > oP(i) + 2 || gapOf(S) < 0.62 * oGap(i)) && Math.abs(m.dg) < 0.25, sample: (i, S) => ({ p: S.r.pinch, gap: gapOf(S), lnk: S.rlnk }), warn: framing,
        meter: () => st.map((S, i) => ({ value: clamp(Math.max(1 - gapOf(S) / oGap(i), S.r ? (S.r.pinch - oP(i)) / 5 : 0), 0, 1), mark: 0.38 })) });
      b2?.forEach((a, i) => { if (!a) return; res.pinch[i] = median(a.map(x => x.p)); res.gapPinch[i] = median(a.map(x => x.gap)); res.lnkPinch[i] = median(a.map(x => x.lnk)); });
      const bg = skipAll ? null : await runStep({ id: 'grab', title: 'Grab', hint: CM ? 'Open your hands, then close each one into a loose fist, the way you would grab a jar. You can pick things up this way too. Hold it.' : 'Open your hands, then close each one into a loose fist, palms still toward the screen, the way you would grab a jar. You can pick things up this way too. Hold it.', hold: 0.6, timeout: 25, tip: 'Curl all your fingers in, as if around a jar.', show: D_('grab'), showFor: 2.9,
        ok: (i, S, m) => !!S.r && (S.r.grab > oG(i) + 2.5 || curlOf(S) < 0.8 * oCu(i)) && Math.abs(m.dc) < 1.5, sample: (i, S) => ({ g: S.r.grab, cu: S.r.curl }), warn: framing,
        meter: () => st.map((S, i) => ({ value: clamp(Math.max(1 - curlOf(S) / oCu(i), S.r ? (S.r.grab - oG(i)) / 12 : 0), 0, 1), mark: 0.2 })) });
      bg?.forEach((a, i) => { if (!a) return; res.grab[i] = median(a.map(x => x.g)); res.curlGrab[i] = median(a.map(x => x.cu)); });
      if (!CM) {
        // push (while still pinching, as when pressing something down)
        const base = st.map((S, i) => res.lnkPinch[i] ?? res.lnk0[i] ?? S.lnk);
        const b3 = skipAll ? null : await runStep({ id: 'push', title: 'Push', hint: 'Pinch again and move your hands toward the screen, as far as is comfortable. This is how you will press things down. Hold it there.', hold: 0.6, timeout: 25, tip: 'Move your pinched hands a little closer to the screen, and pause there.', showFor: 3.1,
          ok: (i, S, m) => S.lnk - base[i] > 0.05 && Math.abs(m.dl) < 0.25, sample: (i, S) => S.rlnk,
          meter: () => st.map((S, i) => ({ value: clamp((S.lnk - base[i]) / 0.4, 0, 1), mark: 0.05 / 0.4 })) });
        b3?.forEach((a, i) => { if (a) res.push[i] = median(a) - base[i]; });
        // reach
        if (!skipAll) res.box = await (async () => {
          Object.assign(view, { step: view.step + 1, id: 'range', title: 'Reach', hint: 'Open your hands and pull back. Now sweep them slowly around the whole area you can reach comfortably: far left, far right, up high, down low. The box shows what you have covered; it finishes when the box stops growing.', warn: '', prog: [0, 0], skip: false, done: false, meter: null, box: null, trail: [] });
          await demo('range', 4.4);
          const us = [], vs = []; let t0 = null, grew = ms(), bx = null, ref = null, bx0 = null; const big = b => !!b && b.u1 - b.u0 >= MIN_BOX.w && b.v1 - b.v0 >= MIN_BOX.h;
          for (;;) {
            await frame();
            const { fresh } = tick();
            if (skipAll) return (steps.range = 'skipped', null);
            if (view.skip) { if (big(bx)) break; return (steps.range = 'skipped', null); }     /* the button reads Done here: it accepts the box so far */
            if (fresh) st.forEach((S, i) => { if (!S.seen || !view.need[i]) return; if (t0 === null) t0 = ms(); us.push(S.u); vs.push(S.v); view.trail.push(S.u, S.v); if (view.trail.length > 1600) view.trail.splice(0, 2); });
            if (fresh && us.length >= 16) {
              const b = { u0: pct(us, 0.015), u1: pct(us, 0.985), v0: pct(vs, 0.015), v1: pct(vs, 0.985) };
              if (!ref || b.u0 < ref.u0 - 0.012 || b.u1 > ref.u1 + 0.012 || b.v0 < ref.v0 - 0.012 || b.v1 > ref.v1 + 0.012) { grew = ms(); ref = b; }     /* still expanding */
              bx = view.box = b; if (!bx0 && us.length >= 20) bx0 = { ...b };     /* where the hands started: the sweep has to go well beyond it */
            }
            const el = t0 === null ? 0 : (ms() - t0) / 1000;
            view.prog = view.need.map(n => (n ? clamp(Math.min(el / T(6), big(bx) ? 1 : 0.6), 0, 1) : 0));
            view.warn = el > 7 && !big(bx) ? 'Reach farther out: the box should cover the space you want to use.' : '';
            const swept = bx0 && (bx.u1 - bx.u0 - (bx0.u1 - bx0.u0) > 0.12 || bx.v1 - bx.v0 - (bx0.v1 - bx0.v0) > 0.12);
            if (el > T(6) && swept && big(bx) && ms() - grew > T(2.5) * 1000) break;      /* only after a real sweep; a pause at a corner must not end it */
            if (el > 20 || (t0 === null && ms() - grew > 25000)) break;
          }
          if (!big(bx)) return (steps.range = 'timeout', null);
          steps.range = 'ok'; view.done = true; await pause(T(0.45));
          const mu = 0.02 * (bx.u1 - bx.u0), mv = 0.02 * (bx.v1 - bx.v0);     /* a little inside the extremes, so the screen edges are reached without straining */
          return { u0: clamp(bx.u0 + mu, 0.02, 0.98), u1: clamp(bx.u1 - mu, 0.02, 0.98), v0: clamp(bx.v0 + mv, 0.02, 0.98), v1: clamp(bx.v1 - mv, 0.02, 0.98) };
        })();
      }
      for (const id of STEPS) steps[id] ??= 'skipped';
      cal = this.deriveCal(res);
    }
    st.forEach((S, i) => { S.lnk0 = res.lnk0[i] ?? res.lnk0[1 - i] ?? S.lnk0; S.lnkRef = S.lnk; S.G.reset(); S.back = true; });
    this.applyCal(cal); this.seated = false;
    const stored = cal.source === 'calibrated' ? this.saveCal(cal) : false;
    const cam = this.vision.video, fb = cal.fallback || {};
    const missing = [fb.pinch?.some(Boolean) && 'pinch', fb.grab?.some(Boolean) && 'grab', ...(CM ? [fb.hover && 'the resting pose', fb.reach && 'your reach'] : [fb.push?.some(Boolean) && 'push depth', fb.range && 'reach'])].filter(Boolean);
    const ok = cal.source !== 'default' && !missing.length;
    this.bus.emit('calibration', { type: 'webcam_hands', ok, mode: cal.source === 'saved' ? 'quick' : 'full', source: cal.source, steps, mapping: this.mapping, grasp: cal.grasp, counter: cal.counter || null, ...(CM ? {} : { box: cal.box, carry: CARRY, pressAt: PRESS_AT, liftGain: cal.liftGain, cutoff: cal.cutoff }),
      lnk0: st.map(S => S.lnk0), measured: cal.measured || null, fallback: cal.fallback || null, hands: view.need, stored, rate: +this.rate.toFixed(1), video: [cam?.videoWidth || null, cam?.videoHeight || null], tracker: this.vision.info?.points ?? null });
    Object.assign(view, { step: view.n + 1, id: 'done', phase: 'do', demoId: '', done: true, warn: '', meter: null, plan: null, prog: [0, 0], title: cal.source === 'default' ? 'Using standard settings' : 'All set',
      hint: cal.source === 'saved' ? 'Using your saved calibration. Press K at any time to measure again.'
        : cal.source === 'default' ? 'Nothing was measured. Press K at any time to calibrate.'
        : missing.length ? `Could not measure ${missing.join(' and ')}, so standard settings are used for that. Press K to try again.` : CM ? 'The counter is lined up with you, and pinch and grab are tuned to your hands. Press K at any time to redo this.' : 'Pinch, grab, press depth and reach are now tuned to your hands. Press K at any time to redo this.' });
    await pause(skipAll ? 0 : cal.source === 'saved' ? T(0.9) : T(2.2));
    ui?.hide(); this.calView = null; this.calibrating = false;
    return { ok, cal, steps };
  }

  // the hovering hands -> the counter's frame; a single hand hovers where a hand does, 13 cm to its side of the middle
  hoverOf(hover) { const F = hoverFrame(hover); if (F && F.one !== null) { const s = F.one ? -0.13 : 0.13; F.c0 = F.c0.map((x, i) => x + s * F.M[i]); } return F; }
  // put the counter where the participant's hands hover now. fix: the turn that wiping added to the hover frame
  seat(C, F, hover, fix = null) { C.M = fix ? times(fix, F.M) : [...F.M]; C.c0 = [...F.c0]; C.lev = [0, 1].map(i => (hover[i] ? levelling(C.M, hover[i]) : hover[1 - i] ? mirrorTurn(levelling(C.M, hover[1 - i])) : [...EYE])); return C; }

  // measurements -> settings (see calibrate). Whatever was not measured this time keeps the value in use now:
  // an earlier calibration if there is one (so a cancelled or partial redo never throws good values away), else the standard.
  deriveCal(res, prev = this.cal) {
    const CM = this.mapping === 'counter', P = prev?.fallback ? prev : { ...this.defaultCal(), fallback: { pinch: [true, true], grab: [true, true], push: [true, true], range: true, hover: true, reach: true }, measured: {} };
    const keep = k => res[k].map((x, i) => x ?? P.measured?.[k]?.[i] ?? null), r3 = a => a.map(x => (x === null ? null : +x.toFixed(4)));
    const cal = { ...structuredClone(P), v: 2, t: Date.now(), source: 'calibrated', mapping: this.mapping,
      measured: Object.fromEntries(['openP', 'openG', 'pinch', 'grab', 'gapOpen', 'gapPinch', 'curlOpen', 'curlGrab', 'push', 'jitter'].map(k => [k, r3(keep(k))])) }, fb = cal.fallback, news = { pinch: [false, false], grab: [false, false], push: [false, false] };
    for (const i of [0, 1]) {
      const zp = zeroOf(res.openP[i], res.pinch[i], GRASP_ZERO.pinch), zg = zeroOf(res.openG[i], res.grab[i], GRASP_ZERO.grab);
      if (zp) { cal.grasp[i].pinch = zp; fb.pinch[i] = false; news.pinch[i] = true; } if (zg) { cal.grasp[i].grab = zg; fb.grab[i] = false; news.grab[i] = true; }
      if (res.push[i] !== null && res.push[i] >= 0.05) { cal.liftGain[i] = clamp(CARRY / (PRESS_AT * res.push[i]), 0.25, 1.4); fb.push[i] = false; news.push[i] = true; }      // height: the object touches down at PRESS_AT of the comfortable push
    }
    for (const k of ['pinch', 'grab', 'push']) for (const i of [0, 1]) if (fb[k][i] && news[k][1 - i]) { if (k === 'push') cal.liftGain[i] = cal.liftGain[1 - i]; else cal.grasp[i][k] = [...cal.grasp[1 - i][k]]; }     /* one hand measured, the other never: it borrows */
    if (!CM) {
      if (res.box && res.box.u1 - res.box.u0 >= MIN_BOX.w * 0.9 && res.box.v1 - res.box.v0 >= MIN_BOX.h * 0.9) { cal.box = res.box; fb.range = false; }
      // smoothing: just enough to bring this camera's jitter, as it lands on the screen, down to ~0.1% of the screen
      const js = res.jitter.filter(x => x !== null); if (js.length) { const s = js.reduce((a, b) => a + b, 0) / js.length / Math.min(cal.box.u1 - cal.box.u0, cal.box.v1 - cal.box.v0), fs = clamp(this.rate || 30, 10, 60), a = 0.001 / Math.max(s, 1e-6), al = a >= 1 ? 0.999 : 2 * a * a / (1 + a * a); cal.cutoff = clamp(al * fs / (2 * Math.PI * (1 - al)), 1.0, 3.0); }
    } else if (res.frame) {
      const F = res.frame, W = res.wipe, C = cal.counter, M = W?.ok ? W.M : F.M; C.fix = times(M, turned(F.M)); if (res.hover.some(Boolean)) fb.hover = false;
      if (W?.ext) { C.g = gains(W.ext, C_HALFW, C_DEPTH); fb.reach = !((W.ext.left + W.ext.right) / 2 > 0.1 || W.ext.far > 0.06); cal.measured.reach = r3([W.ext.left, W.ext.right, W.ext.near, W.ext.far]); cal.measured.tilt = +(W.turned * 57.2958).toFixed(1); }
      this.seat(C, F, res.hover, C.fix);
    }
    if (CM ? fb.pinch.every(Boolean) && fb.hover && fb.reach : [fb.pinch, fb.push, fb.range].flat().every(Boolean)) cal.source = 'default';
    return cal;
  }
}
