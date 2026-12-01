// The Rose Bowl MODEL walked in the built game (default http://127.0.0.1:8787 serving the built client):
//   arrive by bus from UCLA, stand on the plaza; all 8 stops on the visible ground and clear of solids; the ground
//   level with the model along its whole perimeter (fence, apron ring, plaza); on foot from the shuttle stop through
//   the south gate and tunnel, down an aisle to the field; a diagonal tunnel end to end; no way out of it sideways;
//   the pavilion and a diagonal fence run block.
// Screenshots go to client/.shots/rosebowl-glb/ (or SHOTS=...). The sky is pinned to noon with the TEST-ONLY hook.
//   BASE=http://127.0.0.1:8799 NODE_PATH=/opt/node-tools/node_modules node e2e/rosebowl-glb.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const os = require('os');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = process.env.SHOTS || path.join(__dirname, '..', '.shots', 'rosebowl-glb');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// the model's geometry (src/rosebowl/geometry.ts is pure): bundled for node on the fly
const geoFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rb-geo-')), 'geometry.cjs');
require(path.join(__dirname, '..', 'node_modules', 'esbuild')).buildSync({ entryPoints: [path.join(__dirname, '..', 'src', 'rosebowl', 'geometry.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: geoFile, logLevel: 'silent' });
const G = require(geoFile);

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; console.log(ok ? 'ok  ' : 'FAIL', name, ok || detail === undefined ? '' : JSON.stringify(detail).slice(0, 600)); };
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  const a = await ctx.newPage();
  a.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
  a.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await a.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await a.goto(BASE + '/?aa=0&res=0.75&ride=3');
  await a.evaluate(() => window.__game.ready);
  await a.evaluate(() => window.__game.start('Walker', '#2774ae'));
  const state = () => a.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(200); } return false; };
  const shot = async (name) => { await sleep(900); await a.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }); };
  const pos = () => a.evaluate(() => { const p = window.__game.game.player.position; return [p.x, p.z, p.y]; });
  /** yaw that faces (tx, tz) from (x, z): 0 = north, PI/2 = west. */
  const yawTo = (x, z, tx, tz) => Math.atan2(-(tx - x), -(tz - z));
  const lookAt = async (tx, tz, pitch = 0.3, dist = 8) => { const p = await pos(); await a.evaluate(([y, pi, d]) => window.__game.look(y, pi, d), [yawTo(p[0], p[1], tx, tz), pitch, dist]); };
  /**
   * Hold W towards (tx, tz) (sprinting while far) until within `near` metres, `ms` passed, or no progress for 6 s.
   * Returns the closest the player came (software GL runs at 2-3 fps: a frame moves metres, so `near` is generous).
   */
  const walkToward = async (tx, tz, ms = 90000, near = 3, pitch = 0.3, dist = 8) => {
    const t0 = Date.now(); let best = Infinity, bestAt = Date.now(), sprint = false;
    await a.keyboard.down('KeyW');
    while (Date.now() - t0 < ms) {
      const d = await a.evaluate(([x, z, pi, di]) => { const g = window.__game, p = g.game.player.position; const dx = x - p.x, dz = z - p.z; g.look(Math.atan2(-dx, -dz), pi, di); return Math.hypot(dx, dz); }, [tx, tz, pitch, dist]);
      if (d < best - 0.3) { best = d; bestAt = Date.now(); } else if (Date.now() - bestAt > 6000) break;
      if (d < near) break;
      if (d > 25 && !sprint) { await a.keyboard.down('ShiftLeft'); sprint = true; } else if (d <= 25 && sprint) { await a.keyboard.up('ShiftLeft'); sprint = false; }
      await sleep(150);
    }
    await a.keyboard.up('KeyW'); if (sprint) await a.keyboard.up('ShiftLeft'); await sleep(400);
    return best;
  };
  /** A still from a free camera (window.__game.view: avatar and labels hidden): `height` m above the ground at `from`, aimed at `to`. */
  const viewShot = async (name, from, to, height, pitchDeg = -8, hfov = 70) => {
    const heading = (Math.atan2(to[0] - from[0], -(to[1] - from[1])) * 180) / Math.PI;
    const url = await a.evaluate(([x, z, h, hd, pt, fov]) => window.__game.view(x, z, h, hd, pt, fov, 960, 540), [from[0], from[1], height, heading, pitchDeg, hfov]);
    fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
  };
  const tp = async (x, z) => { await a.evaluate(([px, pz]) => window.__game.teleport(px, pz), [x, z]); await sleep(500); };
  const mid = (i) => (G.TUNNELS[i].psi0 + G.TUNNELS[i].psi1) / 2;

  check('online', await waitFor(async () => (await state()).net.status === 'online', 15000));
  // ---------------- by bus from UCLA (as e2e/full.cjs)
  const stop = await a.evaluate(() => window.__game.game.zoneData('ucla').busStops.find((s) => s.name === 'UCLA Gateway Plaza'));
  await tp(stop.pos[0], stop.pos[1]);
  await waitFor(async () => (await state()).focus?.kind === 'busStop', 6000);
  await waitFor(async () => (await state()).bus.busVisible, 40000);
  await waitFor(async () => ['dwell', 'waiting', 'stopped'].includes((await state()).bus.phase), 40000);
  await a.keyboard.press('KeyE');
  await waitFor(async () => (await state()).bus.pickerOpen, 5000);
  await a.keyboard.type('rose bowl'); await a.keyboard.press('Enter');
  check('riding', await waitFor(async () => (await state()).bus.riding, 45000), (await state()).bus);
  check('arrives at the Rose Bowl', await waitFor(async () => { const s = await state(); return s.zone === 'rosebowl' && !s.bus.riding && s.scene === 'exterior:rosebowl'; }, 90000), await state().then((s) => [s.zone, s.scene]));
  await a.evaluate(() => { try { window.__game.setSkyForTest({ time: 'noon', weather: 'clear' }); } catch { /* sky feature absent */ } });
  // the model itself (streamed): wait for it before looking
  check('stadium model loaded', await waitFor(() => a.evaluate(() => { const i = window.__game.buildingLandmarkInfo?.() ?? []; const r = i.find((x) => x.buildingId === 'relation/1640891'); return !!r && (r.loaded === true || r.state === 'loaded' || r.shown === 'model' || r.model === true); }), 120000), await a.evaluate(() => (window.__game.buildingLandmarkInfo?.() ?? []).find((x) => x.buildingId === 'relation/1640891')));
  await sleep(1500);
  const st = await a.evaluate(() => { const s = window.__game.roseBowl.stadium; return { groundY: s.groundY, baseY: s.baseY, glb: !!s.landmark, solids: s.landmark?.solids.length, replaced: s.landmark?.replacedSolids?.size, walls: s.landmark?.walls?.length, colliderSolids: s.wallCount, f: s.model.f }; });
  info.stadium = st;
  check('GLB mode with the collision rule applied (618 manifest boxes, 518 replaced, 579 walls)', st.glb && st.solids === 618 && st.replaced === 518 && st.walls === 579 && st.colliderSolids === 679, st);
  const arrival = await pos();
  const arrivalGround = await a.evaluate(([x, z]) => { const s = window.__game.game.scenes.current; return [s.terrainAt(x, z), s.groundAt(x, z)]; }, arrival);
  info.arrival = { pos: arrival, terrain: arrivalGround[0], ground: arrivalGround[1] };
  check('arrival: the player stands on the plaza (y = pad = visible ground)', Math.abs(arrival[2] - st.groundY) < 0.06 && Math.abs(arrivalGround[0] - st.groundY) < 0.06, info.arrival);
  await a.evaluate(() => window.__game.look(0, 0.3, 14));
  await shot('1-arrival');

  // ---------------- every stop: on the ground the model shows, clear of solids
  const stops = await a.evaluate(() => window.__game.game.currentZone().busStops.filter((s) => s.id.startsWith('return/') || s.id.startsWith('synthetic/')).map((s) => ({ id: s.id, pos: s.pos })));
  const stopRows = [];
  for (const s of stops) {
    await tp(s.pos[0], s.pos[1]); await sleep(400);
    stopRows.push(await a.evaluate(([id, x, z]) => {
      const g = window.__game, sc = g.game.scenes.current, p = g.game.player.position, q = { x, z };
      const moved = sc.collider.resolveCircle(q, 3, p.y);
      return { id, y: +p.y.toFixed(2), terrain: +sc.terrainAt(x, z).toFixed(2), ground: +sc.groundAt(x, z).toFixed(2), pad: +g.roseBowl.stadium.groundY.toFixed(2), solidWithin3m: moved };
    }, [s.id, s.pos[0], s.pos[1]]));
  }
  info.stops = stopRows;
  check('8 stops: player y == pad == terrain, nothing solid within 3 m', stopRows.length === 8 && stopRows.every((r) => Math.abs(r.y - r.pad) < 0.06 && Math.abs(r.terrain - r.pad) < 0.06 && !r.solidWithin3m), stopRows);

  // ---------------- the ground against the model along its perimeter (every ~5 m)
  const per = [];
  for (let i = 0; i < 220; i++) { const psi = (i / 220) * Math.PI * 2; per.push(G.contourPoint(G.FENCE_S, psi), G.contourPoint(G.APRON_S, psi), G.contourPoint(1 + 1 / 62, psi)); }
  for (let u = G.PLAZA.u0; u <= G.PLAZA.u1; u += 4) per.push(G.toWorld(u, G.PLAZA.v0), G.toWorld(u, G.PLAZA.v1));
  for (let v = G.PLAZA.v0; v <= G.PLAZA.v1; v += 4) per.push(G.toWorld(G.PLAZA.u0, v), G.toWorld(G.PLAZA.u1, v));
  info.perimeter = await a.evaluate((pts) => {
    const g = window.__game, sc = g.game.scenes.current, pad = g.roseBowl.stadium.groundY; let max = 0, at = null;
    for (const [x, z] of pts) { const d = Math.abs(sc.terrainAt(x, z) - pad); if (d > max) { max = d; at = [x, z]; } }
    return { samples: pts.length, maxMismatch: +max.toFixed(3), at };
  }, per);
  check('ground level with the model on its whole perimeter', info.perimeter.maxMismatch < 0.05, info.perimeter);

  // plaza edge, where the pad meets the terrain: from the lawn south-west of it, and along its south edge
  const sw = G.toWorld(G.PLAZA.u0 - 12, G.PLAZA.v0 - 16);
  await tp(sw[0], sw[1]); await lookAt(...G.toWorld(0, G.PLAZA.v0 + 6), 0.2, 12); await shot('2-plaza-edge-skirt');
  await viewShot('2b-plaza-skirt-from-south', G.toWorld(-60, G.PLAZA.v0 - 45), G.toWorld(0, G.PLAZA.v0 + 10), 6, -6);

  // ---------------- on foot: shuttle stop -> south gate -> south tunnel -> cross-aisle -> down an aisle -> field
  const shuttle = stops.find((s) => s.id.startsWith('synthetic/'));
  await tp(shuttle.pos[0], shuttle.pos[1]);
  const gate = G.toWorld(-3.9, -160), mouth0 = G.contourPoint(1 + 5 / 62, mid(0)), aisle0 = G.contourPoint((G.ROW_S[22] + G.ROW_S[23]) / 2, mid(0));
  info.walkIn = { gate: await walkToward(gate[0], gate[1]), mouth: await walkToward(mouth0[0], mouth0[1]), crossAisle: await walkToward(aisle0[0], aisle0[1]) };
  check('walked shuttle stop -> south gate -> tunnel -> cross-aisle', info.walkIn.crossAisle < 3.1, info.walkIn);
  const aisleSlot = G.SLOTS.find((s) => s.kind === 'A' && s.bay === 0), apsi = (aisleSlot.psi0 + aisleSlot.psi1) / 2;
  const aisleTop = G.contourPoint((G.ROW_S[22] + G.ROW_S[23]) / 2, apsi), aisleMid = G.contourPoint(G.ROW_S[12], apsi), onField = G.contourPoint(-0.25, apsi);
  await walkToward(aisleTop[0], aisleTop[1], 30000, 2);
  await walkToward(aisleMid[0], aisleMid[1], 30000, 2.5);
  await lookAt(st.f.cx, st.f.cz, 0.25, 5); await shot('4-field-from-aisle');
  info.aisle = { left: await walkToward(onField[0], onField[1], 40000, 3), near: (await state()).nearBuilding, y: (await pos())[2], fieldY: st.baseY };
  check('down the aisle onto the field', /On the field/.test(info.aisle.near || '') && Math.abs(info.aisle.y - st.baseY) < 0.1, info.aisle);

  // ---------------- a diagonal tunnel (bay 4: about 51 deg round from the south axis), end to end, both ways
  const T = 4, tin = G.contourPoint((G.ROW_S[22] + G.ROW_S[23]) / 2, mid(T)), tmid = G.contourPoint(0.72, mid(T)), tout = G.contourPoint(1 + 6 / 62, mid(T));
  await tp(tout[0], tout[1]);
  const d1 = await walkToward(tmid[0], tmid[1], 40000);
  await lookAt(tin[0], tin[1], 0.12, 3.5); await shot('3a-diagonal-corridor-under-the-stands');
  info.corridorHud = (await state()).nearBuilding;
  const tdeep = G.contourPoint(0.5, mid(T)); // inside the roofed part (between the lintel and the inner wall)
  await walkToward(tdeep[0], tdeep[1], 30000, 2.5);
  await lookAt(tin[0], tin[1], 0.1, 2.6); await shot('3-diagonal-tunnel');
  const d2 = await walkToward(tin[0], tin[1], 40000);
  const d3 = await walkToward(tout[0], tout[1], 60000);
  info.diagonal = { toMiddle: d1, toCrossAisle: d2, backOut: d3 };
  check('diagonal tunnel walked in and back out', d1 < 3.1 && d2 < 3.1 && d3 < 3.1, info.diagonal);
  // sideways out of it: from the middle, push at both walls for a few seconds
  const edge = G.contourPoint(0.72, G.TUNNELS[T].psi1), half = Math.hypot(edge[0] - tmid[0], edge[1] - tmid[1]), nx = (edge[0] - tmid[0]) / half, nz = (edge[1] - tmid[1]) / half;
  const side = [];
  for (const sgn of [1, -1]) {
    await tp(tmid[0], tmid[1]);
    await walkToward(tmid[0] + nx * sgn * 12, tmid[1] + nz * sgn * 12, 9000, 1);
    const p = await pos(), s = G.contourS(p[0], p[1]);
    side.push({ off: +Math.abs((p[0] - tmid[0]) * nx + (p[1] - tmid[1]) * nz).toFixed(2), s: +s.toFixed(3), y: +(p[2] - st.groundY).toFixed(2) });
  }
  info.sideways = { halfWidth: +half.toFixed(2), side };
  check('no way out of the tunnel sideways', side.every((r) => (r.s > 0.995 || r.s < G.TUNNEL_S0 + 0.005 || r.off < half + 1) && Math.abs(r.y) < 0.3), info.sideways);

  // ---------------- the pavilion: straight at it from the west stop
  const west = stops.find((s) => s.id === 'return/rosebowl-west');
  await tp(west.pos[0], west.pos[1]);
  const wl = G.toLocal(west.pos[0], west.pos[1]), into = G.toWorld(-70, wl[1]);
  await walkToward(into[0], into[1], 9000, 1);
  const pw = await pos(), pwl = G.toLocal(pw[0], pw[1]);
  info.pavilion = { stoppedAtU: +pwl[0].toFixed(2), backWallU: -116 };
  check('the pavilion blocks (stopped at its back wall)', pwl[0] < -116.3 && pwl[0] > -118, info.pavilion);
  await viewShot('5-pavilion-outside', G.toWorld(-185, -75), G.toWorld(-116, 0), 14, -2, 75);
  await viewShot('5b-pavilion-west-stop', G.toWorld(-128, 75), G.toWorld(-122, 20), 3, 2, 80);

  // ---------------- a diagonal fence run (south-east), from inside
  const runs = G.fenceSegments().filter((f) => !f.boxed);
  const run = runs.find((f) => { const [u, v] = G.toLocal((f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2); return u > 60 && v < -60; }) || runs[0];
  const fm = [(run.a[0] + run.b[0]) / 2, (run.a[1] + run.b[1]) / 2], fl = Math.hypot(run.b[0] - run.a[0], run.b[1] - run.a[1]);
  let fnx = -(run.b[1] - run.a[1]) / fl, fnz = (run.b[0] - run.a[0]) / fl;
  if ((fm[0] - st.f.cx) * fnx + (fm[1] - st.f.cz) * fnz < 0) { fnx = -fnx; fnz = -fnz; } // outward
  await tp(fm[0] - fnx * 5, fm[1] - fnz * 5);
  await walkToward(fm[0] + fnx * 8, fm[1] + fnz * 8, 8000, 1);
  const pf = await pos(), across = (pf[0] - fm[0]) * fnx + (pf[1] - fm[1]) * fnz;
  info.fence = { run: [run.a, run.b].map((p) => p.map((v) => +v.toFixed(1))), across: +across.toFixed(2) };
  check('a diagonal fence run blocks', across < -0.3, info.fence);
  await lookAt(run.b[0], run.b[1], 0.3, 9); await shot('6-fence-diagonal');
  await viewShot('7-overview-from-south-east', G.toWorld(230, -260), G.toWorld(0, -40), 60, -14, 60);

  check('no console errors', errors.length === 0, errors.slice(0, 8));
  fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify({ checks, info, errors }, null, 1));
  const failed = Object.values(checks).filter((v) => v !== 'ok').length;
  console.log(`rosebowl-glb: ${Object.keys(checks).length - failed}/${Object.keys(checks).length} checks ok; report ${path.join(SHOTS, 'report.json')}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
