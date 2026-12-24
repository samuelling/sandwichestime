// try new versions of the drawing policy and the camera loop inside the live page
window.__patched = (async () => {
  const here = 'https://raw.githubusercontent.com/samuelling/sandwichestime/' + window.__sha + '/', base = new URL('src/', document.baseURI).href;
  const mod = async (f, dir) => { const t = (await (await fetch(here + f)).text()).replace(/from '\.\/([^']+)'/g, (_, p) => `from '${base}${dir}/${p}'`).replace(/import\.meta\.url/g, JSON.stringify(base + dir + '/' + f)); return import(URL.createObjectURL(new Blob([t], { type: 'text/javascript' }))); };
  const over = (A, B) => { for (const k of Object.getOwnPropertyNames(B.prototype)) if (k !== 'constructor') Object.defineProperty(A.prototype, k, Object.getOwnPropertyDescriptor(B.prototype, k)); };
  const [v0, v1, c0, c1] = await Promise.all([import(base + 'scene/view.js'), mod('view.js', 'scene'), import(base + 'interact/vision.js'), mod('vision.js', 'interact')]);
  over(v0.View, v1.View); over(c0.Vision, c1.Vision); Object.defineProperty(v0.View.prototype, 'ticks', { get() { return (this._k ||= []); }, set(x) { this._k = x; }, configurable: true }); c0.Vision.prototype.beat = 1 / 30;
  const T0 = v0.View.prototype.tune; v0.View.prototype.tune = async function (b) { Object.assign(this, { share: 0.6, hands: () => window.__sandwich?.vision?.stats?.total }); const t = performance.now(), r = await T0.call(this, b); r.took = Math.round(performance.now() - t); return r; };
  return 'patched';
})().catch(e => 'patch failed: ' + (e.stack || e));
