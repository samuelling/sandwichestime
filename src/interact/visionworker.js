// The vision worker: runs pipeline.js on camera frames sent from the page. A classic worker, because MediaPipe and
// LiteRT load their WebAssembly with importScripts, which module workers do not have.
let P = null;
self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.type === 'init') { if (!new OffscreenCanvas(1, 1).getContext('webgl2')) throw new Error('no WebGL in workers here');      // MediaPipe needs it even on the plain processor; the page then runs the pipeline itself
      const { Pipeline } = await import('./pipeline.js'); P = new Pipeline(); const info = await P.init({ ...m.opts, onNote: text => self.postMessage({ type: 'note', text }) }); self.postMessage({ type: 'ready', info }); }
    else if (m.type === 'frame') { let r; try { r = await P.frame(m.img, m.w, m.h, m.t); } finally { m.img.close(); } self.postMessage({ type: 'result', r }); }
  } catch (err) { self.postMessage({ type: m.type === 'init' ? 'failed' : 'error', error: String(err?.message || err) }); }
};
