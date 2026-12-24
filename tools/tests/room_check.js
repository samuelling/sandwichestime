// The room around the kitchen: is it closed in every direction, is each thing where a look in its direction should
// find it, does sunlight come in through the windows only, and does the gaze picture label what one sees. Run at ?input=mouse (room=full, the default).
(async () => {
  const S = window.__sandwich, THREE = await import('three');
  const out = {}, check = (name, ok, info) => { out[name] = { ok: !!ok, ...(info !== undefined ? { info } : {}) }; };
  const raf = () => new Promise(r => requestAnimationFrame(r)); for (let i = 0; i < 4; i++) await raf();
  S.scene.updateMatrixWorld(true);
  const V = (x, y, z) => new THREE.Vector3(x, y, z), rc = new THREE.Raycaster();
  const meshes = []; S.scene.traverse(o => { if (o.isMesh && o.visible && !o.isSkinnedMesh) meshes.push(o); });
  const eye = V(0, 1.6, 0.5);

  const m = S.logger.meta, room = S.logger.layout.room || [];
  check('the log says which room was shown and lists what is in it', m.room === 'full' && room.length >= 40, [m.room, room.length]);

  // 1. closed: from the middle of the room and from the participant's eye, every direction ends on a surface
  const far = (from, n) => { let miss = 0, worst = 0; const dirs = [];
    for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; const d = V(Math.cos(a) * r, y, Math.sin(a) * r);
      rc.set(from, d); rc.far = 30; const h = rc.intersectObjects(meshes, false)[0]; if (!h) { miss++; dirs.push(d.toArray().map(v => +v.toFixed(2))); } else worst = Math.max(worst, h.distance); }
    return { miss, worst: +worst.toFixed(2), dirs: dirs.slice(0, 4) }; };
  const c1 = far(V(-0.3, 1.4, 1.4), 1500), c2 = far(eye, 1500);
  check('from the middle of the room, nothing is open to the void', c1.miss === 0, c1);
  check('nor from where the participant stands', c2.miss === 0, c2);

  // 2. what you find when you look
  const look = (to, names) => { rc.set(eye, to.clone().sub(eye).normalize()); rc.far = 30; const h = rc.intersectObjects(S.world.aoiMeshes, false)[0]; const a = h ? S.world.aoiOf(h.object) : null; return [names.includes(a), a]; };
  for (const [what, to, names] of [
    ['behind you, the door and the hall beyond it', V(0.2, 1.2, 3.07), ['door', 'hall']],
    ['the dresser to the rear left', V(-1.55, 0.5, 2.6), ['dresser']],
    ['the plates on its rack', V(-1.55, 1.75, 2.9), ['dresser']],
    ['the breakfast table to the right', V(1.2, 0.72, 1.3), ['table']],
    ['a chair at it', V(1.32, 0.42, 1.0), ['chair']],
    ['the side window', V(1.75, 1.3, 1.75), ['window_side']],
    ['the pendant over the table', V(1.35, 1.8, 1.75), ['pendant']],
    ['the print on the right wall', V(1.71, 1.56, 0.62), ['picture']],
    ['the radiator', V(1.23, 0.4, 2.93), ['radiator', 'chair']],
    ['the apron and towel on the peg rail', V(-2.68, 1.2, 1.2), ['apron', 'tea_towel', 'peg_rail']],
    ['the ceiling', V(-0.5, 2.6, 1.5), ['ceiling']],
  ]) { const [ok, a] = look(to, names); check('looking round finds ' + what, ok, a); }

  // 3. light: the sun comes in through the windows only, and the light worked out beforehand is there and makes sense
  const { LIGHT } = await import(new URL('src/scene/light.js', location.href).href), toSun = LIGHT.hSunDir.value.clone();
  const solid = meshes.filter(o => o.name !== 'garden' && !o.name.startsWith('glass') && !o.userData.target && ![o.material].flat().some(m => m.transparent || m.transmission > 0) && o.layers.test(S.camera.layers));
  const shaded = p => { rc.set(p, toSun); rc.far = 30; return rc.intersectObjects(solid, false).length > 0; };
  const dark = [['the floor by the dresser', V(-1.6, 0.02, 2.0)], ['the hall floor', V(0, 0.02, 4.4)], ['the left wall', V(-2.7, 1.5, 1.5)], ['the rear wall above the door', V(0.2, 2.3, 2.98)]].filter(([, p]) => !shaded(p)).map(([n]) => n);
  check('no sunlight where a wall or the ceiling is in the way', dark.length === 0, dark);
  let sunny = 0; for (let x = -0.4; x <= 0.8; x += 0.05) for (let z = -0.5; z <= 0; z += 0.05) sunny += !shaded(V(x, 0.95, z)); check('sunlight reaches the worktop through the window over the sink', sunny > 8, sunny);
  // six directions in the air over the middle of the worktop: upward is brightest, and there is light from everywhere
  const { probes: P } = S.kitchen.house.T, [nx, ny, nz] = P.n, A = LIGHT.hVolA.value.image.data, at = (p, c) => p.map((v, i) => Math.round((v - P.lo[i]) / (P.hi[i] - P.lo[i]) * (P.n[i] - 1))).reverse().reduce((s, v, i) => s * [nz, ny, nx][i] + v, 0), six = [0, 1, 2, 3, 4, 5].map(f => THREE.DataUtils.fromHalfFloat(A[(f * nx * ny * nz + at([0, 1.1, -0.2])) * 4 + 1]));
  check('light from all six sides in the air over the worktop', six.every(v => v > 0.02 && v < 20), six.map(v => +v.toFixed(2)));
  check('the sun, both windows and the shelf lamp are lit', LIGHT.hLamp.value.every(v => v.length() > 0.05), LIGHT.hLamp.value.map(v => +v.length().toFixed(2)));

  // 4. the picture that says which thing is seen where, for the gaze data: from where the participant stands, with a hand over the plate
  const { AOIBuffer } = await import(new URL('src/gaze/aoibuffer.js', location.href).href), ids = new AOIBuffer(S.renderer, S.scene, S.camera, S.world); S.body.applyToCamera(S.camera); S.camera.updateMatrixWorld(true);
  const share = ids.capture(), part = k => +(100 * (share[k]?.[0] || 0)).toFixed(1), least = { counter: 20, backsplash: 20, cabinet: 5, plate: 1.4, sink: 1, towel: 0.5, knife: 0.05 };
  check('the labelled picture shows the worktop and what is on it (% of the picture)', Object.entries(least).every(([k, v]) => part(k) >= v), Object.fromEntries(Object.keys(least).map(k => [k, part(k)])));

  return JSON.stringify({ pass: Object.values(out).every(o => o.ok), out, errors: window.__errors || null });
})()
