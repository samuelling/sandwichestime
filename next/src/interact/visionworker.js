// The vision worker: runs pipeline.js on camera frames sent from the page. A classic worker, because MediaPipe and
// LiteRT load their WebAssembly with importScripts, which module workers do not have. A second copy of it, asked for with
// a 'helper' message to the page, runs MediaPipe on its own ('serve'), and the two talk directly through a port.
let P = null;
const helper = opts => { const c = new MessageChannel(); self.postMessage({ type: 'helper', port: c.port2, opts }, [c.port2]); return c.port1; };
self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.type === 'serve') { const { serve } = await import('./pipeline.js'); await serve(m.port, m.opts); }
    else if (m.type === 'nohelper') P?.looker?.fail?.(m.error);
    else if (m.type === 'init') {
      if (!new OffscreenCanvas(1, 1).getContext('webgl2')) throw new Error('no WebGL in workers here');      // MediaPipe needs it even on the plain processor; the page then runs the pipeline itself
      const { Pipeline } = await import('./pipeline.js'); P = new Pipeline();
      const info = await P.init({ ...m.opts, port: m.helper ? () => helper({ hands: m.opts.hands, face: m.opts.face, delegates: m.opts.delegates }) : null, onNote: text => self.postMessage({ type: 'note', text }) }); self.postMessage({ type: 'ready', info });
    }
    else if (m.type === 'frame') { let r; try { r = await P.frame(m.img, m.w, m.h, m.t); } finally { m.img.close(); } self.postMessage({ type: 'result', r }); }
  } catch (err) { self.postMessage({ type: m.type === 'init' ? 'failed' : 'error', error: String(err?.message || err) }); }
};
