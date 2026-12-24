// The whole chain on pixels, in the browser: a filmed virtual participant (tools/virtual/clips.py, kind calfront /
// caloverhead / calside) stands in for the webcam and does each calibration pose when the page asks for it, then works.
// Camera frames -> worker -> hand finder and finger tracker -> fitted hands -> calibration -> kitchen, scored against
// where the participant's hands really were. Installed before the page loads (see tools/test_controls.py filmed).
// Slow machines: the film can be played at a fraction of its speed (RATE), with the page's holds stretched to match.
(() => {
  const DIR = '__DIR__', RATE = +'__RATE__', FPS = 30, W = 640, H = 360, cv = document.createElement('canvas'), g = cv.getContext('2d'); cv.width = W; cv.height = H;
  const cam = window.__film = { t: 0, a: 0.8, b: 2.0, mode: 'swing', dir: 1, shown: [], n: 0 }, img = new Map(); let truth = null;
  const get = k => { if (!img.has(k)) { const i = new Image(); i.src = `${DIR}/${String(k).padStart(4, '0')}.jpg`; img.set(k, i); if (img.size > 160) img.delete(img.keys().next().value); } return img.get(k); };
  let last = performance.now(), drawn = -1;
  const tick = () => { const now = performance.now(), dt = Math.min(0.2, (now - last) / 1000) * RATE; last = now;
    if (truth) { cam.t += dt * cam.dir; if (cam.mode === 'swing') { if (cam.t > cam.b) { cam.dir = -1; cam.t = Math.min(cam.t, cam.b); } if (cam.t < cam.a) { cam.dir = 1; cam.t = Math.max(cam.t, cam.a); } } else if (cam.mode === 'loop' && cam.t > cam.b) cam.t = cam.a; else if (cam.mode === 'once' && cam.t > cam.b) { cam.t = cam.b; cam.ended = true; }
      const k = Math.min(truth.frames.length - 1, Math.max(0, Math.floor(cam.t * FPS))); for (let j = 1; j < 12; j++) get(Math.min(truth.frames.length - 1, k + j)); const i = get(k); if (k !== drawn && i.complete && i.naturalWidth) { g.drawImage(i, 0, 0, W, H); drawn = k; cam.shown.push([now / 1000, k]); if (cam.shown.length > 4000) cam.shown.splice(0, 2000); } }
    setTimeout(tick, 8); };
  fetch(`${DIR}/truth.json`).then(r => r.json()).then(t => { truth = cam.truth = t; }); tick();
  cam.play = (a, b, mode = 'swing', from = a) => Object.assign(cam, { a, b, mode, t: from, dir: 1, ended: false });
  const dev = { kind: 'videoinput', deviceId: 'film', label: 'filmed participant', groupId: 'x' }; MediaDevices.prototype.enumerateDevices = async () => [dev];
  const ready = async () => { while (drawn < 0) await new Promise(r => setTimeout(r, 30)); };
  // playwright's WebKit cannot play a canvas stream in a video element: there the page is given the canvas itself, dressed as one
  if (/AppleWebKit/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent)) {
    let cbs = [], was = -1; Object.assign(cv, { id: 'cam', hidden: true, videoWidth: W, videoHeight: H, readyState: 4, play: ready, requestVideoFrameCallback: f => cbs.push(f) }); Object.defineProperty(cv, 'currentTime', { get: () => cam.t });
    setInterval(() => { if (drawn === was || !cbs.length) return; was = drawn; const c = cbs, t = performance.now(); cbs = []; for (const f of c) f(t, {}); }, 8);
    const get0 = document.getElementById.bind(document); document.getElementById = id => (id === 'cam' ? cv : get0(id)); const q0 = document.querySelector.bind(document); document.querySelector = s => (s === '#cam' ? cv : q0(s));
    const track = { stop() {}, label: dev.label, getSettings: () => ({ deviceId: 'film', width: W, height: H, frameRate: 30 }), getCapabilities: () => ({}) }; MediaDevices.prototype.getUserMedia = async () => { await ready(); return { getTracks: () => [track], getVideoTracks: () => [track] }; };
  } else MediaDevices.prototype.getUserMedia = async () => { await ready(); return cv.captureStream(30); };
})();
