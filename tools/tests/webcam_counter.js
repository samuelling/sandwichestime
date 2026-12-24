// The counter mapping, end to end, with generated hands (synth.js): palm-down hands at real 3D places in front of a
// pinhole camera whose lens and tilt the page does not know. Runs the calibration (hover, wipe, pinch, grab), then
// checks that hands go where the participant's own directions say, and does real work with them.
// Run in the page (see tools/test_controls.py counter) at ?input=webcam&fakecam=1&calib=full&webcammap=counter.
// VIEW: 'front' (on the screen, tipped down), 'overhead' (above the counter, picture top toward the participant) or
// 'side' (off to the left, looking across).
(async () => {
  const VIEW = '__VIEW__'.startsWith('__') ? 'front' : '__VIEW__';
  const S = window.__sandwich, WH = S.webcamHands, Y = await import('/tools/tests/synth.js'), CF = await import('/src/interact/counterframe.js');
  const raf = () => new Promise(r => requestAnimationFrame(r)), ms = () => performance.now();
  const sleep = async t => { const t0 = ms(); while (ms() - t0 < t) await raf(); };
  const until = async (f, t = 60000) => { const t0 = ms(); while (!f()) { if (ms() - t0 > t) return false; await raf(); } return true; };
  const out = window.__cout = {}, check = (name, ok, info) => { out[name] = { ok: !!ok, ...(info !== undefined ? { info } : {}) }; };
  const r3 = x => (x == null ? x : +(+x).toFixed(3));
  // where the camera stands: its axes seen from the participant (right, up, toward them), and the hands' resting place in front of it
  const D = Math.PI / 180, frame = (up, right) => { const n = v => Math.hypot(...v), u = up.map(x => x / n(up)), d = right.reduce((s, x, i) => s + x * u[i], 0), q = right.map((x, i) => x - d * u[i]), r = q.map(x => x / n(q)); return [...r, ...u, r[1] * u[2] - r[2] * u[1], r[2] * u[0] - r[0] * u[2], r[0] * u[1] - r[1] * u[0]]; };
  const CAM = { front: { M: frame([0, -Math.cos(28 * D), -Math.sin(28 * D)], [-1, 0.03, 0.12]), c0: [0.02, 0.05, 0.56] }, overhead: { M: frame([0.05, 0.1, -1], [-1, 0.06, 0]), c0: [0, 0.02, 0.7] }, side: { M: frame([0, -Math.cos(35 * D), -Math.sin(35 * D)], [-0.8, 0, 0.6]), c0: [0.02, 0.05, 0.75] } }[VIEW];
  const REST = { Y: 0, Z: 0 }, X0 = 0.13, blank = { ...REST, pinch: 0, fist: 0, yaw: 0, pitch: -0.12, roll: 0, on: true };      // X right, Y up, Z forward (m)
  const state = { L: { ...blank, X: -X0 }, R: { ...blank, X: X0 } };
  let run = true;
  (function pump() { if (!run) return; const hs = ['L', 'R'].filter(s => state[s].on).map(s => Y.overCounter(s, { ...state[s], yaw: state[s].yaw + (s === 'L' ? -0.2 : 0.2) }, CAM.M, CAM.c0)); window.__fakeHands(Y.result(hs)); requestAnimationFrame(pump); })();
  const both = f => { f(state.L, -1); f(state.R, 1); };
  const ramp = async (st, key, to, t = 400) => { const from = st[key], a = ms(); for (;;) { const u = Math.min(1, (ms() - a) / t); st[key] = from + (to - from) * u * u * (3 - 2 * u); if (u >= 1) break; await raf(); } await sleep(250); };
  const step = id => until(() => WH.calView?.id === id && WH.calView.phase === 'do', 70000);

  // ---- calibration: hover, wipe, pinch, grab ----
  check('calibration starts with the counter poses', await until(() => WH.calView?.id === 'open', 30000) && WH.calView.n === 4 && WH.mapping === 'counter', WH.calView?.n);
  check('rest pose demonstrated over a counter', await until(() => WH.demosShown?.[0] === 'open') && WH.calView.demoId === 'c_open', WH.calView?.demoId);
  await step('wipe');
  { const t0 = ms(); while (WH.calView?.id === 'wipe' && ms() - t0 < 30000) { const t = (ms() - t0) / 1000, w = Math.min(1, t), th = 2 * Math.PI * t / 1.9; both((s, m) => { s.X = m * (X0 + w * 0.13 * (0.35 + Math.sin(th))); s.Z = w * 0.10 * (0.6 - Math.cos(th)); s.Y = 0.004 * Math.sin(1.7 * th); }); await raf(); }
    both((s, m) => { s.X = m * X0; s.Z = 0; s.Y = 0; }); }
  await step('pinch'); both(s => (s.pinch = 1));
  await step('grab'); both(s => { s.pinch = 0; s.fist = 1; });
  await until(() => WH.calView?.id === 'done' || !WH.calibrating, 40000); both(s => (s.fist = 0));
  await until(() => !WH.calibrating, 20000);
  const cal = WH.cal, C = cal.counter, fb = cal.fallback;
  check('calibrated: every counter pose measured', cal.source === 'calibrated' && fb && !fb.hover && !fb.reach && !fb.pinch.some(Boolean) && !fb.grab.some(Boolean), fb);
  const turn = (A, B) => { const Q = CF.times(A, CF.turned(B)); return Math.acos(Math.min(1, (Q[0] + Q[4] + Q[8] - 1) / 2)) / D; }, upOff = Math.acos(Math.min(1, [3, 4, 5].reduce((s, k) => s + C.M[k] * CAM.M[k], 0))) / D;
  check('it found which way is up, forward and sideways for this camera', turn(C.M, CAM.M) < 10 && upOff < 7, { off_deg: r3(turn(C.M, CAM.M)), up_off_deg: r3(upOff), tilt_added_by_wiping: cal.measured.tilt });
  out['(tracker answers per second)'] = { ok: true, info: r3(WH.rate) };
  check('reach measured: a comfortable wipe spans the counter', C.g[0] > 1.8 && C.g[0] < 3.5 && C.g[2] > 1.8 && C.g[2] < 3.5 && Math.max(C.g[0] / C.g[2], C.g[2] / C.g[0]) < 1.36, C.g.map(r3));
  check('saved for this participant, separately from the upright mapping', WH.calKey.includes(':counter:') && !!WH.savedCal());
  await until(() => S.logger?.recording, 20000); await sleep(800);

  // ---- the mapping ----
  const P = i => WH.st[i].P, R = S.hands[1], Lh = S.hands[0], body = S.body, V3 = S.camera.position.constructor;
  const near = (a, b, tol) => Math.abs(a - b) < tol;
  check('hands are their own side', WH.vision.track.hands.every((h, i) => h && h.side === i) && P(1).x > P(0).x + 0.3);
  check('rest pose: hands over the near edge of the counter, at hover height', near(P(1).z, -0.1, 0.06) && near(P(1).y, 0.91 + 0.12, 0.04) && near(P(0).z, -0.1, 0.06) && P(1).x - body.x > 0.12 && P(0).x - body.x < -0.12, [P(0).toArray().map(r3), P(1).toArray().map(r3)]);
  check('palm down, thumbs inward, fingers pointing away from the body', new V3(0, 0, 1).applyQuaternion(R.quat).y > 0.8 && R.joints[4].x < R.joints[17].x && Lh.joints[4].x > Lh.joints[17].x && R.joints[12].z < R.joints[0].z - 0.05, [r3(new V3(0, 0, 1).applyQuaternion(R.quat).y)]);
  // a straight movement of the real hand -> the same direction in the kitchen
  const go = async (key, by, name, want, tol = 14) => { await sleep(400); const a = P(1).clone(); await ramp(state.R, key, state.R[key] + by, 600); await sleep(600); const d = P(1).clone().sub(a), n = d.clone().normalize(), off = Math.acos(Math.min(1, n.dot(want))) / D; check(name, off < tol && d.length() > 1.2 * Math.abs(by), [`${r3(off)}° off`, d.toArray().map(r3)]); await ramp(state.R, key, state.R[key] - by, 500); };
  await go('Z', 0.13, 'reaching toward the screen goes to the back of the counter, at the same height', new V3(0, 0, -1));
  await go('Y', 0.18, 'raising the hand raises it, without moving it forward or sideways', new V3(0, 1, 0), 16);      // the page does not know this camera's lens (73 degrees; it assumes 63), which tilts "up" a little
  await go('X', 0.10, 'moving right goes right', new V3(1, 0, 0));
  { state.R.Z = 0.06; state.R.X = X0 + 0.06; await sleep(700); const a = P(1).clone(); state.R.X = X0 - 0.02; state.R.Z = 0.0; await sleep(700); const d = P(1).clone().sub(a); check('a diagonal stays a diagonal', Math.abs(Math.atan2(d.z, -d.x) / D - Math.atan2(0.06, 0.08) / D) < 14, d.toArray().map(r3)); state.R.X = X0; await sleep(400); }

  // drive a hand to a world point the way a person does: glide there, look, correct
  const goto = async (side, target, tol = 0.012) => {
    const i = side === 'L' ? 0 : 1, st = state[side];
    for (let n = 0; n < 14; n++) {
      const e = target.clone().sub(P(i)), far = e.length(); if (n && far < tol) return true;
      const a = { X: st.X, Y: st.Y, Z: st.Z }, b = { X: st.X + 0.95 * e.x / C.g[0], Y: st.Y + 0.95 * e.y / C.g[1], Z: st.Z - 0.95 * e.z / C.g[2] }, t0 = ms(), T = 260 + 500 * Math.min(1, far);
      for (;;) { const u = Math.min(1, (ms() - t0) / T), w = u ** 3 * (10 - 15 * u + 6 * u * u); for (const k in a) st[k] = a[k] + (b[k] - a[k]) * w; if (u >= 1) break; await raf(); }
      await sleep(260);
    }
    return target.distanceTo(P(i)) < tol;
  };
  const T = S.L.task, pos = e => (e ? e.root.getWorldPosition(new V3()) : new V3(NaN, NaN, NaN)), ev = type => S.logger.events.filter(e => e.type === type);

  // the left hand works on the left of the counter, as a person would; the right one waits out of its way
  const L = state.L, Lh_ = Lh;
  state.R.X = 0.24; await sleep(300);
  // 1) the clip: hover over it, pinch, carry, lower to put it down
  await goto('L', pos(T.bag.clip).add(new V3(0, 0.08, 0)), 0.005);
  check('hovering a little above the clip offers it', Lh.hover?.id === 'bread_clip', Lh.hover?.id);
  const seenHint = []; let watch = true; (async () => { while (watch) { seenHint.push([Lh.pickHint?.id ?? '-', r3(WH.st[0].G.L), Lh.pinch, JSON.stringify(Lh.pickWhy)]); await raf(); } })();
  await ramp(L, 'pinch', 1); watch = false;
  check('pinch takes the clip and opens the bag', Lh.holding?.id === 'bread_clip' && ev('bag_open').length === 1, [Lh.holding?.id, seenHint.filter((x, k, a) => !k || x[0] !== a[k - 1][0] || x[2] !== a[k - 1][2])]);
  if (Lh.holding?.id !== 'bread_clip') { run = false; return JSON.stringify({ pass: false, out, errors: window.__errors || null, trace: seenHint.slice(0, 12) }); }     /* the rest depends on it */
  const spot = new V3(body.x - 0.6, 0, -0.12);
  await goto('L', spot.clone().setY(1.05), 0.02);
  check('carried away from the bag', Lh.holding?.id === 'bread_clip', [Lh.holding?.id, P(0).toArray().map(r3)]);
  const yCarry = pos(Lh.holding).y;
  await goto('L', spot.clone().setY(0.855), 0.02); await sleep(300);
  check('lowering the hand sets it down on the counter (pressed)', Lh.press && yCarry - pos(Lh.holding).y > 0.06, [r3(yCarry), r3(pos(Lh.holding).y)]);
  await ramp(L, 'Y', L.Y + 0.01 / C.g[1], 150); await sleep(300);      // ~1 cm back up in the kitchen
  const stillDown = Lh.press;
  await goto('L', spot.clone().setY(0.99), 0.02); await sleep(200);
  check('stays down when easing up a little, lifts when raised clear', stillDown && !Lh.press, [stillDown, Lh.press, r3(P(0).y), r3(WH.st[0].lift), WH.st[0].pressed, r3(Lh.grip.y), r3(pos(Lh.holding).y)]);
  await goto('L', spot.clone().setY(0.855), 0.02); await ramp(L, 'pinch', 0); await sleep(400);
  check('opening the hand lets go; the clip is on the counter', !Lh.holding && T.bag.clip.restingOn === 'counter', T.bag.clip.restingOn);

  // 2) a slice from the open bag onto the plate
  const top = T.bag.state.slices.reduce((a, b) => (b.state.index > a.state.index ? b : a));
  await goto('L', pos(top).add(new V3(0, 0.1, 0)), 0.006);
  await ramp(L, 'pinch', 1);
  const sl = Lh.holding;
  check('reaching over the open end takes a slice', sl?.kind === 'slice' && ev('slice_out').length === 1, sl?.id ?? Lh.hover?.id);
  if (sl) {
    await goto('L', pos(T.plate).add(new V3(-0.02, 0.12, 0)), 0.02);
    await goto('L', pos(T.plate).add(new V3(-0.02, -0.02, 0)), 0.02); await sleep(300);
    await ramp(L, 'pinch', 0); await sleep(600);
    check('lowered onto the plate, it stays there', sl.restingOn === 'plate', sl.restingOn);
    await goto('L', pos(T.plate).add(new V3(-0.2, 0.15, 0.05)), 0.03);
  }

  // 3) unscrew the peanut butter lid by turning the palm-down hand (like a real lid)
  const lid = pos(T.pb).add(new V3(0, T.pb.geom.rimY + 0.03, 0));
  await goto('L', lid, 0.006);
  let dir = 1, opened = false; const strokes = [];
  for (let k = 0; k < 4 && !opened; k++) {
    await ramp(L, 'yaw', -dir * 0.8, 250);
    await goto('L', lid, 0.006);      // turning the hand moves it a little: aim again, as a person would
    await ramp(L, 'pinch', 1);
    strokes.push([Lh.hold?.mode, Lh.holding?.id]);
    if (k === 0) check('pinching the lid starts a twist', Lh.hold?.mode === 'twist', [Lh.hold?.mode, Lh.hover?.id, Lh.holding?.id]);
    const o0 = T.pb.lid.state.openness || 0;
    await ramp(L, 'yaw', dir * 0.8, 700);
    opened = ev('lid_off').length > 0;
    if (!opened && (T.pb.lid.state.openness || 0) <= o0 + 0.05 && k === 0) dir = -1;
    if (!opened) await ramp(L, 'pinch', 0);
  }
  check('turning the hand unscrews the lid', opened, { openness: r3(T.pb.lid.state.openness), dir, strokes });
  if (Lh.holding) { await goto('L', pos(T.pb).add(new V3(-0.2, 0.06, 0.1)), 0.03); await goto('L', pos(T.pb).add(new V3(-0.2, -0.06, 0.1)), 0.03); await ramp(L, 'pinch', 0); }
  L.yaw = 0; await goto('L', new V3(body.x - 0.3, 1.03, -0.1), 0.03);

  // 4) a fist on the jelly lid: a whole-hand grab, then turning the hand unscrews it
  const J = T.jelly, side = 'R', Hs = side === 'R' ? R : Lh, Hst = state[side], other = state[side === 'R' ? 'L' : 'R'];
  other.X = side === 'R' ? -0.24 : 0.24; await sleep(300);
  const jlid = pos(J).add(new V3(0, J.geom.rimY + 0.03, 0));
  for (let n = 0; n < 6 && Math.abs(jlid.x - body.targetX) > 0.4; n++) { body.step(0.35 * Math.sign(jlid.x - body.targetX), S.world.bus); await sleep(700); }      // walk over to it first (A / D)
  let jopen = false; const before = ev('grasp').length; let dir2 = 1;
  for (let k = 0; k < 5 && !jopen; k++) {
    await ramp(Hst, 'yaw', -dir2 * 0.8, 250);
    await goto(side, jlid, 0.006);
    await ramp(Hst, 'fist', 1);
    if (k === 0) { await until(() => ev('grip').some(e => e.obj === 'jelly_lid'), 3000); const gp = ev('grip').filter(e => e.obj === 'jelly_lid').at(-1); check('a fist on the jelly lid takes hold of it to twist, logged as a grab', Hs.hold?.mode === 'twist' && gp?.obj === 'jelly_lid' && gp?.how === 'grab', [Hs.hold?.mode, Hs.holding?.id, gp?.how, gp?.obj]); }
    const o0 = J.lid.state.openness || 0;
    await ramp(Hst, 'yaw', dir2 * 0.8, 700);
    jopen = ev('lid_off').some(e => e.obj === 'jelly_lid');
    if (!jopen && (J.lid.state.openness || 0) <= o0 + 0.05 && k === 0) dir2 = -1;
    if (!jopen) await ramp(Hst, 'fist', 0);
  }
  check('turning the fist unscrews it', jopen, r3(J.lid.state.openness));
  if (Hs.holding) { await goto(side, pos(J).add(new V3(side === 'R' ? 0.18 : -0.18, -0.06, 0.1)), 0.03); await ramp(Hst, 'fist', 0); }
  check('opening the fist lets go', !Hs.holding);
  Hst.yaw = 0; Hst.X = side === 'R' ? X0 : -X0; Hst.Y = REST.Y; Hst.Z = REST.Z; other.X = side === 'R' ? -X0 : X0; await sleep(500);

  // 5) reaching well past the end of the counter steps sideways
  const x0 = body.targetX; state.R.X = X0 + 0.22; await until(() => body.targetX !== x0, 6000);
  check('reaching far to the side steps that way', body.targetX > x0, [x0, body.targetX]);

  // 6) nobody calibrated (skipped, or calib=off): the counter goes under the hands where they first hover quietly
  both((s, m) => Object.assign(s, { ...blank, X: m * (X0 + 0.05) })); body.targetX = body.x = 0; await sleep(300);
  WH.applyCal(WH.defaultCal()); WH.seated = false; WH._hov = null;
  const sat = await until(() => WH.seated, 8000); await sleep(700); const rest = [P(0).clone(), P(1).clone()];
  check('without a calibration, the counter is put where the hands first hover', sat && near(rest[0].z, -0.1, 0.05) && near(rest[1].z, -0.1, 0.05) && near(rest[0].y, 1.03, 0.05) && near(rest[1].y, 1.03, 0.05) && rest[0].x < -0.12 && rest[1].x > 0.12, rest.map(p => p.toArray().map(r3)));
  await go('Z', 0.13, 'and forward is still farther', new V3(0, 0, -1), 25);
  run = false;
  return JSON.stringify({ pass: Object.values(out).every(o => o.ok), out, errors: window.__errors || null });
})()
