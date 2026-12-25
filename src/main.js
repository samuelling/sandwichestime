// sandwichestime — bootstrap: renderer, kitchen, layout, inputs, gaze, logging.
import * as THREE from 'three';
import { World } from './core/world.js';
import { Things } from './scene/things.js';
import { House, buildHouse } from './scene/house.js';
import { houseManager, setSurfaceAnisotropy, setDetail } from './scene/surfaces.js';
import { buildLayout, modelManager } from './scene/layout.js';
import { Movers, View, Lamps } from './scene/view.js';
import { Hand, HandRig, loadArms } from './interact/hand.js';
import { Manipulator } from './interact/manip.js';
import { MouseInput, Body } from './interact/mouse.js';
import { TouchInput } from './interact/touch.js';
import { Vision } from './interact/vision.js';
import { WebcamHands } from './interact/webcam.js';
import { Reacher } from './interact/reach.js';
import { CamPreview } from './ui/campreview.js';
import { CalibrationUI } from './ui/calibration.js';
import { HeadTracker } from './interact/headtrack.js';
import { GraspAids } from './ui/aids.js';
import { XRHands } from './interact/xr.js';
import { Autopilot } from './interact/autopilot.js';
import { Gaze, MouseGaze, SocketGaze, WebcamGaze } from './gaze/gaze.js';
import { AOIBuffer } from './gaze/aoibuffer.js';
import { Logger } from './log/logger.js';
import { TaskMonitor } from './task/task.js';
import { renderReport, quickMetrics } from './ui/report.js';
import { toast } from './util/util.js';

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
const form = $('#setup');
// A computer starts with webcam hands. Phones and tablets: touch controls, the smaller pictures and the simpler way of drawing. (URL parameters override both.)
const coarse = matchMedia('(pointer: coarse)').matches, small = Math.min(screen.width, screen.height) < 700, val = e => (e.type === 'checkbox' ? e.checked : e.value);
form.elements.input.value = 'webcam';
if (coarse) { form.elements.input.value = 'touch'; form.elements.quality.checked = false; form.elements.saliency.checked = false; form.elements.detail.value = 'lite'; if (small) { form.elements.distractors.value = 'sparse'; form.elements.room.value = 'plain'; } }
const usual = Object.fromEntries([...form.elements].filter(e => e.name).map(e => [e.name, val(e)]));
for (const [k, v] of params) { const el = form.elements[k]; if (el) { if (el.type === 'checkbox') el.checked = v !== '0'; else { if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === v)) el.add(new Option(v, v)); el.value = v; } } }
// The settings are folded away. The fold's own line says whose data this will be and what differs from the usual settings; the line under the button, how one works.
const SAYS = { condition: '%', layout: '% layout', seed: 'seed %', distractors: 'distractors: %', gaze: 'gaze: %', room: '% room' };
const HOW = {
  webcam: ['You use your own hands, and the webcam follows them. A short calibration comes first. No video leaves this computer.', ...(coarse ? ['Use touch instead', 'touch'] : ['No webcam? Use the mouse', 'mouse'])],
  mouse: ['Mouse and keyboard: point to move the hand, click to take hold and to let go.', 'Use your own hands, with the webcam', 'webcam'],
  touch: ['Tap to take hold or to put down, drag to move the hand.'],
  xr: ['In a headset, with your own hands: pinch or squeeze to take hold.'],
};
function describe() {
  const E = form.elements, now = $('#settings .now'), how = $('#how'), [text, other, to] = HOW[E.input.value] || [''];
  if (now) now.textContent = [E.participant.value.trim() || 'no participant ID', `session ${E.session.value || 1}`, ...Object.keys(SAYS).filter(k => val(E[k]) !== usual[k]).map(k => SAYS[k].replace('%', val(E[k])))].join(' · ');
  if (!how) return; how.querySelector('span').textContent = text; const b = how.querySelector('button'); b.hidden = !other; b.textContent = other || ''; b.onclick = () => { E.input.value = to; describe(); };
}
describe(); form.addEventListener('input', describe); form.addEventListener('invalid', () => { $('#settings').open = true; }, true);      // (a field the browser objects to must be in sight)
// ---- loading screen and visible errors: nothing should ever fail as a silent black screen ----
const loadEl = $('#loading');
const loading = {
  show(title) { loadEl.hidden = false; loadEl.classList.remove('err'); loadEl.querySelector('.t').textContent = title; },
  progress(done, total, note) { loadEl.querySelector('.bar i').style.width = `${total ? Math.round(100 * done / total) : 0}%`; loadEl.querySelector('.s').textContent = note ?? `${done} of ${total} files`; },
  hide() { if (!loadEl.classList.contains('err')) loadEl.hidden = true; },
  // a question with buttons (the first is the likelier answer); gives the number of the one pressed
  ask(title, text, choices) {
    loadEl.hidden = false; loadEl.classList.add('ask'); loadEl.querySelector('.t').textContent = title; loadEl.querySelector('.s').textContent = text; const row = document.createElement('div'); row.className = 'choices';
    return new Promise(ok => { choices.forEach((c, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = c; if (i) b.className = 'ghost'; b.onclick = () => { row.remove(); loadEl.classList.remove('ask'); ok(i); }; row.append(b); }); loadEl.querySelector('.box').append(row); row.firstChild.focus(); });
  },
  fatal(msg) { $('#cam').srcObject?.getTracks().forEach(t => t.stop()); loadEl.hidden = false; loadEl.classList.add('err'); loadEl.querySelector('.t').textContent = 'Could not start the kitchen'; loadEl.querySelector('.s').textContent = `${msg}\n\nReload to try again. If it keeps happening, send this message along.`; },
};
const problems = [];
function report(msg) {       // non-fatal: keep running, but say so on screen
  msg = String(msg).slice(0, 400); if (problems.includes(msg) || problems.length >= 4) return; problems.push(msg); console.error('[sandwichestime]', msg);
  let el = $('#diag'); if (!el) { el = document.createElement('div'); el.id = 'diag'; document.body.appendChild(el); }
  el.textContent = problems.join('\n'); window.__problems = problems;
}
addEventListener('error', e => report(`${e.message} (${String(e.filename || '').split('/').pop()}:${e.lineno})`));
addEventListener('unhandledrejection', e => report(e.reason?.message || e.reason));
const launch = () => start(readConfig()).catch(err => { console.error(err); window.__error = String(err.stack || err); loading.fatal(err.message || String(err)); });
form.addEventListener('submit', e => { e.preventDefault(); launch(); });
if (params.get('auto') === '1') queueMicrotask(launch);

function readConfig() {
  const f = new FormData(form), c = Object.fromEntries(f.entries());
  c.seed = +c.seed || 1; c.session = +c.session || 1; c.saliency = form.elements.saliency.checked; c.quality = form.elements.quality.checked;
  c.speed = +(params.get('speed') || 1);
  return c;
}

// ---- the camera: needed for webcam hands, webcam gaze and head tracking ----
// head tracking from the webcam: on by default with webcam hands (head=auto), or asked for (head=webcam), never in a headset
const wantsHead = cfg => cfg.input !== 'xr' && cfg.input !== 'autopilot' && (cfg.head === 'webcam' || ((cfg.head || 'auto') === 'auto' && cfg.input === 'webcam')), wantsCamera = cfg => cfg.input === 'webcam' || cfg.gaze === 'webcam' || wantsHead(cfg);
const CAMERA_SAYS = {
  NotAllowedError: ['The camera is blocked', 'Allow it for this page, next to the address at the top of the window, then try again. If it is allowed there, the computer may be blocking the browser: on a Mac, look in System Settings, Privacy & Security, Camera.'],
  NotFoundError: ['No camera found', 'Plug one in, then try again.'],
  NotReadableError: ['The camera is busy', 'Another program may be using it. Close that program, then try again.'],
};
let noCamera = null;      // why there was none, for the log
// Whatever needs the camera goes through here. If it fails, the person hears why and chooses: try again, or go on without one (gives null).
async function withCamera(cfg, act, what = 'The camera did not start') {
  for (;;) {
    try { if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser gives the camera only to pages opened over https, or from this computer (localhost).'); return await act(); }
    catch (err) {
      console.warn('camera:', err); const [title, text] = CAMERA_SAYS[err.name] || [what, String(err.message || err).slice(0, 300)];
      if (await loading.ask(title, text, ['Try again', cfg.input !== 'webcam' ? 'Go on without it' : coarse ? 'Use touch instead' : 'Use the mouse instead']) === 0) { loading.show('Starting the camera…'); loading.progress(0, 1, ''); continue; }
      noCamera = `${err.name}: ${err.message}`.slice(0, 200); if (cfg.input === 'webcam') cfg.input = coarse ? 'touch' : 'mouse'; if (cfg.gaze === 'webcam') cfg.gaze = 'none'; if (cfg.head === 'webcam') cfg.head = 'off'; return null;
    }
  }
}

// where the drawn arms come from: the shoulders below and beside the eyes
const _eye = new THREE.Vector3(), _sh = [new THREE.Vector3(), new THREE.Vector3()], shoulderBelow = (eye, yaw, side) => { const v = _sh[side === 'L' ? 0 : 1].set(side === 'L' ? -0.20 : 0.20, -0.36, -0.03); return v.applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw).add(eye); };
const headYaw = cam => { const d = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld); return Math.atan2(-d.x, -d.z); };

async function start(cfg) {
  $('#landing').hidden = true;
  loading.show('Setting up the kitchen…'); loading.progress(0, 1, 'Starting…');
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));      // let the loading screen paint before the heavy work
  // The camera first, while the click is fresh: the browser may ask the person, and without a camera there is a choice to make before anything is loaded
  let vision = null;
  if (wantsCamera(cfg)) {
    if (params.get('fakecam') === '1') { vision = Vision.fake(); window.__fakeHands = r => vision.injectHands(r); window.__fakeFace = r => { vision.faceResult = r; }; }
    else {
      vision = new Vision($('#cam')); loading.show('Starting the camera…'); loading.progress(0, 1, 'If your browser asks, choose Allow. The video stays on this computer.');
      if (!await withCamera(cfg, () => vision.ask(params.get('camera')))) vision = null;      // camera=: part of a camera's name
      loading.show('Setting up the kitchen…'); loading.progress(0, 1, 'Starting…');
    }
  }
  const counts = new Map(), tick = m => (url, done, total) => { counts.set(m, [done, total]); let d = 0, t = 0; for (const [a, b] of counts.values()) { d += a; t += b; } loading.progress(d, t); };
  THREE.DefaultLoadingManager.onProgress = tick('default'); modelManager.onProgress = tick('models'); houseManager.onProgress = tick('house');
  const slow = setTimeout(() => { const el = loadEl.querySelector('.t'); if (!loadEl.hidden && !loadEl.classList.contains('err')) el.textContent = 'Still loading… (slow connection?)'; }, 25000);
  // scene/view.js draws the picture, except in a headset and in scripted runs; there it needs no smoothing of its own on the canvas
  const canvas = $('#view'), viewed = cfg.input !== 'xr' && (params.get('fast') ? params.get('view') === '1' : params.get('view') !== '0'), dots = +params.get('pr') || Math.min(devicePixelRatio, 2);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !viewed, powerPreference: 'high-performance' });
  renderer.setPixelRatio(params.get('fast') && !params.get('pr') ? 0.5 : dots); renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.CustomToneMapping;      // the film curve of scene/light.js
  renderer.xr.enabled = cfg.input === 'xr';
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); loading.fatal('The browser dropped the graphics context, usually because it ran out of memory. Try the plain room, light texture detail, fewer distractors, or switching off “best picture”.'); });
  renderer.debug.onShaderError = (gl, program, vs, fs) => { const log = gl.getProgramInfoLog(program) || gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs) || 'unknown'; report('Shader failed to compile: ' + log); };
  setDetail(cfg.detail); setSurfaceAnisotropy(renderer.capabilities.getMaxAnisotropy());
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xd9d2c6);
  const camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.03, 30);
  // Wide screens: 56° vertical. Narrow / portrait screens: widen so about 66° of the counter is still visible left to right.
  const fitCamera = () => { const a = innerWidth / innerHeight; camera.aspect = a; camera.fov = a >= 1.3 ? 56 : Math.min(98, 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(33)) / a))); camera.updateProjectionMatrix(); };
  fitCamera();
  const world = new World(scene);
  window.__sandwich = { get headTracker() { return headTracker; }, get view() { return view; }, get movers() { return movers; }, world, scene, camera, renderer, cfg };

  const took = {}; let lap_ = performance.now(); const lap = k => { const t = performance.now(); took[k] = Math.round(t - lap_); lap_ = t; };      // ms per step of the start, for the log
  const [manifest, taskDef] = await Promise.all([fetch('assets/manifest.json').then(r => r.json()), fetch('task/sandwich_task.json').then(r => r.json())]);
  const tone = cfg.handtone || 'tone3', armsHere = loadArms('assets/', tone); armsHere.catch(() => {});
  const house = await House.load(renderer, 'assets/house/', { plain: cfg.room === 'plain' }); scene.environment = house.env; const kitchen = buildHouse(world, house), room = { detail: cfg.room === 'plain' ? 'plain' : 'full', placements: house.placements() }; lap('house');
  const things = await Things.load(house.pictures, house.base), L = await buildLayout(world, kitchen, things, manifest, cfg); lap('things');
  clearTimeout(slow);

  // hands
  const hands = [new Hand('L'), new Hand('R')];
  await armsHere.catch(() => {}); const rigs = hands.map(h => new HandRig(scene, h.side, { tone, pictures: house.pictures })); await Promise.all(rigs.map(r => r.loading)); lap('hands');
  const manip = new Manipulator(world, L.task, cfg, taskDef);
  const body = new Body(); body.applyToCamera(camera);

  let meta = { participant: cfg.participant, session: cfg.session, condition: cfg.condition, layout: cfg.layout, seed: cfg.seed, distractors: cfg.distractors,
    input: cfg.input, gaze: cfg.gaze, detail: cfg.detail || 'standard', endpoint: cfg.endpoint || null, userAgent: navigator.userAgent, screen: [innerWidth, innerHeight, devicePixelRatio], fovY: camera.fov, app: 'sandwichestime 0.10.1' };
  const logger = new Logger(meta); meta = logger.meta;      // the logger keeps its own copy: later additions (camera, aids, head, room) must go to that one
  logger.layout = { placements: L.placements, counterY: 0.91, room: room.placements };
  logger.task = taskDef;
  const monitor = new TaskMonitor(world, L.task, taskDef, cfg);

  // ---- inputs ----
  let input = null, xrHands = null, autopilot = null, webcamHands = null, headTracker = null;
  if (vision && !vision.isFake) {
    loadEl.querySelector('.t').textContent = 'Starting the tracking…';
    const got = await withCamera(cfg, () => vision.start({ hands: cfg.input === 'webcam', face: cfg.gaze === 'webcam' || wantsHead(cfg), faceEvery: cfg.gaze !== 'webcam' && cfg.input === 'webcam' ? 2 : 1, marks: cfg.gaze === 'webcam',
      points: params.get('points') || 'auto', worker: params.get('worker') !== '0', onNote: text => loading.progress(1, 1, text) }), 'The tracking did not start');      // points= auto | gpu | wasm | off
    if (got) meta.camera = got; else { vision.stop(); vision = null; }
  }
  Object.assign(meta, { input: cfg.input, gaze: cfg.gaze }); if (noCamera) meta.no_camera = noCamera; const headOn = wantsHead(cfg);
  if (cfg.input === 'mouse') input = new MouseInput(canvas, camera, world, hands, manip, body);
  if (cfg.input === 'touch') { input = new TouchInput(canvas, camera, world, hands, manip, body); toast('Tap to grab or put down · drag to move', 5000); setTimeout(() => $('#instruction').classList.add('dim'), 9000); }
  if (cfg.input === 'autopilot') { autopilot = new Autopilot(world, L.task, hands, manip, body, camera, cfg.seed); autopilot.speed = cfg.speed; }
  let preview = null;
  if (cfg.input === 'webcam') {
    webcamHands = new WebcamHands(vision, hands, body, world.bus, new Reacher(camera, world, manip, body), { participant: cfg.participant, mapping: cfg.webcammap || 'counter' });
    webcamHands.reacher.onLimit = () => toast('Out of reach: step sideways or use the other hand', 2600);
    if (params.get('preview') !== '0') preview = new CamPreview(vision, webcamHands);
  }
  if (input?.reacher) input.reacher.onLimit = () => toast('Out of reach: step sideways or use the other hand', 2600);
  if (cfg.input === 'xr') xrHands = new XRHands(renderer, scene, hands, world.bus);
  const aids = cfg.aids !== 'off' && cfg.input !== 'autopilot' ? new GraspAids(scene, world, hands, manip, camera) : null;
  meta.aids = !!aids; meta.handtone = tone; if (webcamHands) meta.webcammap = webcamHands.mapping;
  if (headOn) { headTracker = new HeadTracker(vision, world.bus, { flipYaw: params.get('headflip') === '1' }); if (preview) preview.head = headTracker; }
  meta.head = headOn ? 'webcam' : 'off'; meta.room = room.detail;

  // ---- gaze ----
  const gaze = new Gaze(world, camera, cfg, taskDef.thresholds);
  let webcamGaze = null;
  if (cfg.gaze === 'mouse' && input) gaze.setProvider(new MouseGaze(input));
  if (cfg.gaze === 'socket') gaze.setProvider(new SocketGaze(cfg.socket, world.bus));
  if (cfg.gaze === 'webcam') { webcamGaze = new WebcamGaze(vision, world.bus); gaze.setProvider(webcamGaze); }
  if (cfg.gaze === 'autopilot' && autopilot) gaze.setProvider(autopilot.gazeProvider());
  const aoiBuf = cfg.saliency && cfg.input !== 'xr' ? new AOIBuffer(renderer, scene, camera, world) : null;

  // ---- bus -> log ----
  const NOLOG = new Set(['settled']);
  const clean = p => JSON.parse(JSON.stringify(p, (k, v) => (v && v.isVector3 ? v.toArray() : v && typeof v === 'object' && v.root ? v.id : v)));
  world.bus.on('*', (type, p) => {
    if (!logger.recording && type !== 'calibration') return;
    if (type === 'settled') { logger.event('settled', { obj: p.entity.id, on: p.on, y: +p.y.toFixed(4), t: world.clockT }); return; }
    if (NOLOG.has(type)) return;
    logger.event(type, { ...clean(p), t: p.t ?? world.clockT });
  });

  // ---- rendering ----
  // The picture gets as many pixels as this computer can draw in a fixed share of each 1/60 s. With webcam hands that is less
  // than half: the rest belongs to the networks that follow them.
  const movers = new Movers(renderer, scene, world); let view = null;
  let shade = null;      // without the view: the shadows of what moves, looked up while drawing
  const draw = () => {
    movers.update(hands.some(h => h.tracked)); if (view) { view.render(); return; }
    if (shade === null) shade = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float') ? new Lamps(renderer, scene, { n: 512, together: true }) : false;
    if (shade) { if (movers.moved) shade.light(); shade.on(); } renderer.render(scene, camera); if (shade) shade.off();
  };
  const plainly = why => { view?.release(); view = null; shade = false; meta.picture = { ...meta.picture, plain: String(why).slice(0, 200) }; console.warn('drawing the plain way:', why); };
  if (viewed) {
    if (vision) vision.paused = true; loadEl.querySelector('.t').textContent = 'Setting up the picture…'; loading.progress(1, 1, 'Trying out the graphics…');
    try {
      view = new View(renderer, scene, camera, movers, { rich: cfg.quality, top: dots }); if (cfg.input === 'webcam') Object.assign(view, { share: 0.6, hands: () => vision.stats?.total }); movers.update(false);
      lap('controls'); await view.prepare((n, all) => loading.progress(n, all, `Preparing the graphics: ${n} of ${all}`)); lap('shaders'); loading.progress(1, 1, 'Trying out the graphics…');
      meta.picture = params.get('pr') ? { pixelRatio: dots } : await view.tune(cfg.input === 'webcam' ? 7 : 12); if (params.get('pr')) view.render(false); else if (!meta.picture.software) await view.around();
      if (!view.works()) plainly('the picture stayed black');
    } catch (err) { plainly(err.message); }
    if (vision) vision.paused = false; lap('picture');
  }
  meta.loading = took;
  addEventListener('resize', () => { fitCamera(); if (view) view.size(); else renderer.setSize(innerWidth, innerHeight); });

  // ---- HUD ----
  $('#hud').hidden = false;
  const instruction = taskDef.instructions[cfg.condition] || taskDef.instructions.standard;
  $('#instruction').textContent = instruction;

  let tTrial = null, ended = false, lastAOI = -1, aoiAt = null, lastFrame = -1, fpsN = 0, fpsT = 0, lastBackup = 0;
  const begin = () => { logger.start(performance.now() / 1000); tTrial = 0; world.clockT = 0; logger.event('trial_start', { t: 0, instruction }); if (headTracker) toast('Turn your head to look around · R recentres · H turns it off', 5000); };

  world.bus.on('bell', () => { if (tTrial !== null && tTrial > 3 && !ended) endTrial(); });
  function endTrial() {
    ended = true;
    logger.event('trial_end', { t: tTrial });
    logger.stop(); vision?.stop();      // (the camera is not needed for the report)
    const summary = monitor.summary(tTrial);
    logger.summary = { ...summary, handPath: { L: hands[0].path, R: hands[1].path } };
    logger.summary.quick = quickMetrics(logger, Object.keys(taskDef.task_objects));
    logger.backup();
    window.__log = logger;
    if (renderer.xr.isPresenting) renderer.xr.getSession()?.end();
    if (params.get('noreport') !== '1') setTimeout(() => renderReport($('#report'), logger, summary, hands, Object.keys(taskDef.task_objects), {
      onDownload: () => logger.download(),
      onUpload: () => logger.upload(cfg.endpoint),
      onAgain: () => { const u = new URL(location.href); for (const [k, v] of Object.entries({ ...cfg, session: cfg.session + 1, seed: cfg.seed + 1 })) u.searchParams.set(k, v); u.searchParams.delete('auto'); location.href = u.toString(); },
    }), 600);
    document.getElementById('touchbar')?.remove(); document.getElementById('campip')?.remove();
    window.__done = true;
  }

  const taskEntities = [...world.entities.values()].filter(e => e.role !== 'fixture' || e.constraint);
  // ?fast=N runs N fixed 1/60 s simulation steps per rendered frame (autopilot / headless tests)
  const simSteps = +(params.get('fast') || 0), noRender = params.get('render') === '0';
  let lastT = performance.now(), frameNo = 0, shown = false;
  function step(dt, tms, simulated) {
    const tAbs = performance.now() / 1000;
    if (tTrial !== null && !ended) { tTrial = simulated ? tTrial + dt : logger.rel(tAbs); world.clockT = tTrial; }
    const tt = world.clockT ?? 0;
    if (vision) vision.poll();
    if (input) input.update(dt);
    if (autopilot && tTrial !== null) autopilot.update(dt * (autopilot.speed || 1));
    if (webcamHands) { body.update(dt); webcamHands.update(dt, tAbs); }
    if (xrHands) xrHands.update(dt);
    if (headTracker) headTracker.update(dt, tAbs, body);
    if (cfg.input !== 'xr') body.applyToCamera(camera);
    manip.update(dt, hands, tt);
    input?.postUpdate();
    world.update(dt);
    const cam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
    gaze.camera = cam;
    gaze.update(tt, renderer.xr.isPresenting);
    if (logger.recording) {
      if (tt - lastFrame >= 1 / 90 - 1e-6) { lastFrame = tt; logger.frame(tt, { camera: cam, body, gaze, hands, joints: cfg.input !== 'mouse' && cfg.input !== 'touch' }); logger.objectPoses(tt, taskEntities); }
      if (aoiBuf && tt - lastAOI >= 0.2) { lastAOI = tt; if (simulated) logger.aoi(tt, aoiBuf.capture()); else aoiAt = tt; }
      if (tt - lastBackup > 15) { lastBackup = tt; logger.backup(); }
    }
    if (autopilot && autopilot.done && !ended && tTrial > 3) endTrial();
  }
  const drawHands = dt => {
    const xr = renderer.xr.isPresenting, cam = xr ? renderer.xr.getCamera() : null, yaw = xr ? headYaw(cam) : body.yaw, eye = xr ? cam.position : _eye.set(body.x, body.eye, body.z);
    rigs.forEach((r, i) => r.update(hands[i], shoulderBelow(eye, yaw, hands[i].side), yaw, dt));
  };
  const loop = tms => {
    const now = performance.now(); if (webcamHands && !simSteps && (view ? !view.due(now) : now - lastT < 11)) return;      // (a 120 Hz screen: every other refresh)
    const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    try {
      if (simSteps) { for (let k = 0; k < simSteps && !ended; k++) step(1 / 60, tms, true); }
      else step(dt, tms, false);
    } catch (err) { window.__errors = (window.__errors || []); if (window.__errors.length < 5) { window.__errors.push(String(err.stack || err)); console.error(err); } }
    drawHands(simSteps ? simSteps / 60 : dt);
    aids?.update(); preview?.update(now);
    fpsN++; fpsT += dt; if (fpsT > 0.5) { $('#fps').textContent = `${Math.round(fpsN / fpsT)} fps`; fpsN = 0; fpsT = 0; }
    if (input && !ended) { const h = hands[input.active]; $('#hand-ind').textContent = `${h.side === 'L' ? 'left' : 'right'} hand${h.holding ? ` · holding ${h.holding.id}` : h.hover ? ` · ${h.hover.id}` : ''}`; }
    frameNo++;
    if (simSteps && (noRender ? shown : frameNo % 20 !== 1 && !ended)) return; // fast mode: simulate, render occasionally (render=0: only the first frame, so that slow software rendering does not stall a test)
    try { draw(); }
    catch (err) { if (view) plainly(err.message); else report('Rendering failed: ' + err.message); }
    if (aoiAt !== null) { const t = aoiAt; aoiAt = null; aoiBuf.later(view).then(stats => { if (stats) logger.aoi(t, stats); }).catch(err => console.warn('labelled picture:', err)); }
    const change = view?.watch(now); if (change) world.bus.emit('picture', change);
    if (!shown) { shown = true; loading.hide(); }
  };
  renderer.setAnimationLoop(loop);
  // ---- calibration (with the scene already live), then start the trial ----
  (async () => {
    if (webcamHands) {
      // calib = auto (full the first time for this participant, then a quick check), full, quick, or off. Scripted runs (fakecam) default to off.
      const mode = params.get('calib') || (params.get('fakecam') === '1' ? 'off' : 'auto'), calUI = new CalibrationUI(vision, webcamHands), speed = +params.get('calibspeed') || 1;
      const run = m => webcamHands.calibrate(calUI, { mode: m === 'full' ? 'full' : m === 'quick' || webcamHands.savedCal() ? 'quick' : 'full', speed });
      if (mode !== 'off') { $('#instruction').textContent = 'Calibrating hand tracking…'; await run(mode); }
      else webcamHands.bus.emit('calibration', { type: 'webcam_hands', ok: false, mode: 'off', source: 'default', mapping: webcamHands.mapping, grasp: webcamHands.cal.grasp, counter: webcamHands.cal.counter || null, tracker: vision.info?.points ?? null });
      webcamHands.onRecalibrate = () => { if (hands.some(h => h.holding)) toast('Put things down first, then press K to calibrate', 2600); else if (!ended) run('full'); };
    }
    if (webcamGaze) {
      try { const r = await webcamGaze.calibrate($('#calib'), $('#calib-dot'), $('#calib-msg')); toast(`Gaze calibrated: ~${r.approxDeg}° median error`, 3500); }
      catch (e) { toast('Gaze calibration failed: ' + e.message, 5000); }
    }
    if (cfg.input === 'xr') {
      const b = document.createElement('button'); b.textContent = 'Enter headset'; Object.assign(b.style, { position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', zIndex: 30 });
      document.body.appendChild(b);
      await new Promise(res => b.onclick = async () => { try { await XRHands.enter(renderer); b.remove(); res(); } catch (e) { alert(e.message); } });
    }
    $('#instruction').textContent = instruction;
    setTimeout(begin, cfg.input === 'autopilot' ? 300 : 800);
  })();
  window.__sandwich = { ...window.__sandwich, webcamHands, vision, hands, manip, logger, monitor, L, kitchen, autopilot, gaze, body, endTrial, drawHands, loop, draw };
}
