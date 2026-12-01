// The Rose Bowl MODEL walked in the built game (default http://127.0.0.1:8787 serving the built client):
//   arrive by bus from UCLA, stand on the plaza; all 8 stops on the visible ground and clear of solids; the ground
//   level with the model along its whole perimeter (fence, apron ring, plaza); on foot from the shuttle stop through
//   the south gate and tunnel, down an aisle to the field; a diagonal tunnel end to end; no way out of it sideways where
//   it is walled, out into the concourse beyond its inner wall; from the west stop into the concourse and up to that wall;
//   the rows carried over a tunnel walked across and the corridor beneath walked under them; west tunnel 21 from the
//   pavilion's arcade to the cross-aisle; the players' tunnel; the entry tower in the fence line; a diagonal fence run.
// Every position comes from the model's manifest (src/world/landmarks/rose_bowl.json: frame, tunnels, gates, walls, apron).
// Screenshots go to client/.shots/rosebowl-glb/ (or SHOTS=...). The sky is pinned to noon with the TEST-ONLY hook.
//   BASE=http://127.0.0.1:8799 NODE_PATH=/opt/node-tools/node_modules node e2e/rosebowl-glb.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = process.env.SHOTS || path.join(__dirname, '..', '.shots', 'rosebowl-glb');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const M = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'world', 'landmarks', 'rose_bowl.json'), 'utf8'));
const F = M.frame;
const toWorld = (u, v) => [F.centre[0] + u * F.u[0] + v * F.v[0], F.centre[1] + u * F.u[1] + v * F.v[1]];
const toLocal = (x, z) => [(x - F.centre[0]) * F.u[0] + (z - F.centre[1]) * F.u[1], (x - F.centre[0]) * F.v[0] + (z - F.centre[1]) * F.v[1]];
const tunnelLength = (i) => Math.hypot(M.tunnels[i].b[0] - M.tunnels[i].a[0], M.tunnels[i].b[1] - M.tunnels[i].a[1]);
const tunnelDir = (i) => { const t = M.tunnels[i], l = tunnelLength(i); return [(t.b[0] - t.a[0]) / l, (t.b[1] - t.a[1]) / l]; };
/** `d` metres along tunnel i's centre line from its cross-aisle end (negative: on the cross-aisle), `off` metres aside. */
const along = (i, d, off = 0) => { const t = M.tunnels[i], [dx, dz] = tunnelDir(i); return [t.a[0] + dx * d - dz * off, t.a[1] + dz * d + dx * off]; };
const FENCE = M.walls.filter((w) => w.kind === 'fence');
const apronLocal = M.apron.map((p) => toLocal(p[0], p[1]));
/** Local v of the south edge of the levelled ground (the plaza's, 3 m beyond its paving). */
const V_SOUTH = Math.min(...apronLocal.map((p) => p[1]));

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
  info.manifest = { solids: M.solids.length, walls: M.walls.length, blocks: M.blocks.length, decks: M.decks.length };
  check('GLB mode: the manifest\'s oriented walls and blocks collide, its legacy wall boxes do not', st.glb && st.solids === M.solids.length && st.replaced > 400 && st.replaced < st.solids && st.walls === M.walls.length + M.blocks.length && st.colliderSolids === st.solids - st.replaced + st.walls, st);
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

  // ---------------- the ground against the model along its perimeter (fence runs, gate posts, just outside every tunnel mouth)
  const per = [];
  for (const f of FENCE) per.push(f.a, f.b, [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2]);
  for (const gt of M.gates) per.push(gt.a, gt.b);
  for (let i = 0; i < M.tunnels.length; i++) per.push(along(i, tunnelLength(i) + 3));
  for (let u = -34; u <= 34; u += 4) per.push(toWorld(u, V_SOUTH + 3.5), toWorld(u, V_SOUTH + 30));
  info.perimeter = await a.evaluate((pts) => {
    const g = window.__game, sc = g.game.scenes.current, pad = g.roseBowl.stadium.groundY; let max = 0, at = null;
    for (const [x, z] of pts) { const d = Math.abs(sc.terrainAt(x, z) - pad); if (d > max) { max = d; at = [x, z]; } }
    return { samples: pts.length, maxMismatch: +max.toFixed(3), at };
  }, per);
  check('ground level with the model on its whole perimeter', info.perimeter.maxMismatch < 0.05, info.perimeter);

  // plaza edge, where the pad meets the terrain: from the lawn south-west of it, and along its south edge
  const sw = toWorld(-46, V_SOUTH - 13);
  await tp(sw[0], sw[1]); await lookAt(...toWorld(0, V_SOUTH + 9), 0.2, 12); await shot('2-plaza-edge-skirt');
  await viewShot('2b-plaza-skirt-from-south', toWorld(-60, V_SOUTH - 42), toWorld(0, V_SOUTH + 13), 6, -6);

  const rel = async () => { const p = await pos(); return +(p[2] - st.groundY).toFixed(2); };
  const hud = async () => (await state()).nearBuilding;
  // ---------------- on foot: shuttle stop -> south gate -> south tunnel -> cross-aisle -> down the rows -> field
  const shuttle = stops.find((s) => s.id.startsWith('synthetic/'));
  await tp(shuttle.pos[0], shuttle.pos[1]);
  const sg = M.gates.find((gt) => gt.name === 'south'), gate = [(sg.a[0] + sg.b[0]) / 2, (sg.a[1] + sg.b[1]) / 2];
  const L0 = tunnelLength(0), mouth0 = along(0, L0 + 5), aisle0 = along(0, -1.4);
  info.walkIn = { gate: await walkToward(gate[0], gate[1]), mouth: await walkToward(mouth0[0], mouth0[1]), crossAisle: await walkToward(aisle0[0], aisle0[1]), y: await rel() };
  check('walked shuttle stop -> south gate -> tunnel -> cross-aisle (at grade)', info.walkIn.crossAisle < 3.1 && Math.abs(info.walkIn.y) < 0.4, info.walkIn);
  // the head wall over the mouth we came out of, and the rows carried on over the tunnel behind it
  await lookAt(...along(0, 12), -0.12, 6); await shot('3c-south-tunnel-mouth-headwall-from-cross-aisle');
  // down the rows 9 m aside of the tunnel (the players' tunnel is on the tunnel's own line), onto the field
  const rowsTop = along(0, -1.4, 9), rowsMid = along(0, -11, 9), onField = toWorld(toLocal(...along(0, -30, 9))[0] * 0.5, toLocal(...along(0, -30, 9))[1] * 0.75);
  await walkToward(rowsTop[0], rowsTop[1], 30000, 2);
  await walkToward(rowsMid[0], rowsMid[1], 30000, 2.5);
  await lookAt(st.f.cx, st.f.cz, 0.25, 5); await shot('4-field-from-the-rows');
  info.rows = { left: await walkToward(onField[0], onField[1], 40000, 3), near: await hud(), y: (await pos())[2], fieldY: st.baseY };
  check('down the rows onto the field', /On the field/.test(info.rows.near || '') && Math.abs(info.rows.y - st.baseY) < 0.1, info.rows);

  // ---------------- the players' tunnel: the cut through the front rows on the south axis, from the field
  const cheeks = M.walls.filter((w) => w.kind === 'fieldtunnel' && w.base <= F.field + 0.01);
  const nearer = (w) => (Math.hypot(w.a[0] - F.centre[0], w.a[1] - F.centre[1]) < Math.hypot(w.b[0] - F.centre[0], w.b[1] - F.centre[1]) ? [w.a, w.b] : [w.b, w.a]);
  const ce = cheeks.map(nearer), pt0 = [(ce[0][0][0] + ce[1][0][0]) / 2, (ce[0][0][1] + ce[1][0][1]) / 2], pt1 = [(ce[0][1][0] + ce[1][1][0]) / 2, (ce[0][1][1] + ce[1][1][1]) / 2];
  const ptl = Math.hypot(pt1[0] - pt0[0], pt1[1] - pt0[1]), ptd = [(pt1[0] - pt0[0]) / ptl, (pt1[1] - pt0[1]) / ptl];
  await tp(pt0[0] - ptd[0] * 9, pt0[1] - ptd[1] * 9);
  await lookAt(pt1[0], pt1[1], 0.1, 4); await shot('8-players-tunnel-from-the-field');
  const ptIn = await walkToward(pt1[0] + ptd[0] * 10, pt1[1] + ptd[1] * 10, 12000, 1, 0.15, 3);
  const pp = await pos(), ptAlong = (pp[0] - pt0[0]) * ptd[0] + (pp[1] - pt0[1]) * ptd[1], ptOff = Math.abs(-(pp[0] - pt0[0]) * ptd[1] + (pp[1] - pt0[1]) * ptd[0]);
  info.playersTunnel = { cut: +ptl.toFixed(1), reachedAlong: +ptAlong.toFixed(2), off: +ptOff.toFixed(2), aboveField: +(pp[2] - st.baseY).toFixed(2), left: +ptIn.toFixed(1), hud: await hud() };
  await shot('8b-players-tunnel-inside');
  check('players\' tunnel: walked from the field into the cut, between its cheeks, not up onto the rows', ptAlong > 0.5 && ptAlong < ptl + 8 && ptOff < 1.6 && info.playersTunnel.aboveField < 1, info.playersTunnel);

  // ---------------- a diagonal tunnel (4: about 51 deg round from the south axis), end to end, both ways
  const T = 4, LT = tunnelLength(T), tin = along(T, -1.4), tmid = along(T, LT * 0.62), tout = along(T, LT + 6);
  await tp(tout[0], tout[1]);
  const d1 = await walkToward(tmid[0], tmid[1], 40000);
  await lookAt(tin[0], tin[1], 0.12, 3.5); await shot('3a-diagonal-corridor-under-the-stands');
  info.corridorHud = await hud(); info.corridorY = await rel();
  check('in the corridor: at grade, HUD "Gate tunnel" (not lifted onto the rows above)', Math.abs(info.corridorY) < 0.1 && /Gate tunnel/.test(info.corridorHud || ''), [info.corridorY, info.corridorHud]);
  const tdeep = along(T, 9.5); // inside the roofed part (between the head wall and the concourse)
  await walkToward(tdeep[0], tdeep[1], 30000, 2.5);
  await lookAt(tin[0], tin[1], 0.1, 2.6); await shot('3-diagonal-tunnel');
  const d2 = await walkToward(tin[0], tin[1], 40000);
  const d3 = await walkToward(tout[0], tout[1], 60000);
  info.diagonal = { toMiddle: d1, toCrossAisle: d2, backOut: d3, y: await rel() };
  check('diagonal tunnel walked in and back out', d1 < 3.1 && d2 < 3.1 && d3 < 3.1 && Math.abs(info.diagonal.y) < 0.1, info.diagonal);
  // sideways out of it. The tunnel is walled from the cross-aisle as far as the concourse's inner wall (about a third
  // of its length: the well between its cheek walls, then the roofed part); beyond that wall it runs on across the
  // open concourse under the upper rows. So: no way out sideways in the walled part, and out at grade beyond it.
  const half = M.tunnels[T].width / 2, [tdx, tdz] = tunnelDir(T), ta = M.tunnels[T].a;
  const local = (p) => [(p[0] - ta[0]) * tdx + (p[1] - ta[1]) * tdz, -(p[0] - ta[0]) * tdz + (p[1] - ta[1]) * tdx]; // [along, aside]
  /** How far from the cross-aisle the tunnel's own side walls reach (m along it): the manifest's 'tunnel' runs beside its centre line. */
  const walledTo = Math.max(...M.walls.filter((w) => w.kind === 'tunnel').map((w) => [local(w.a), local(w.b)])
    .filter(([p, q]) => Math.abs(p[1]) < 4 && Math.abs(q[1]) < 4 && p[0] > -2 && p[0] < LT + 2).map(([p, q]) => Math.max(p[0], q[0])));
  const push = async (d, aside) => {
    const rows = [];
    for (const sgn of [1, -1]) {
      // (a teleport lands on top: the rows over the tunnel; walk in from outside instead)
      await tp(tout[0], tout[1]);
      const from = along(T, d), to = along(T, d, sgn * aside);
      await walkToward(from[0], from[1], 40000, 1.5);
      await walkToward(to[0], to[1], 9000, 1);
      const p = await pos(), l = local(p);
      rows.push({ off: +Math.abs(l[1]).toFixed(2), along: +l[0].toFixed(1), y: +(p[2] - st.groundY).toFixed(2), hud: await hud() });
    }
    return rows;
  };
  const walled = await push(walledTo * 0.6, 12), open = await push(LT * 0.62, 8);
  info.sideways = { halfWidth: +half.toFixed(2), length: +LT.toFixed(1), walledTo: +walledTo.toFixed(1), walled, open };
  check('no way out of the tunnel sideways where it is walled (cross-aisle to the concourse\'s inner wall)',
    walledTo > LT * 0.2 && walledTo < LT * 0.5 && walled.every((r) => (r.along > walledTo - 0.3 || r.along < 0.3 || r.off < half + 1.5) && Math.abs(r.y) < 0.3), info.sideways);
  check('beyond the inner wall the tunnel is open to the concourse: out sideways at grade, under the upper rows',
    open.every((r) => r.along > walledTo && r.along < LT && r.off > half + 4 && Math.abs(r.y) < 0.1 && /Concourse/.test(r.hud || '')), info.sideways);
  await lookAt(...along(T, walledTo + 1), 0.1, 4); await shot('3d-concourse-beside-tunnel-4');

  // ---------------- the rows carried over that tunnel: stand on them, walk across the slot along a row
  await tp(tmid[0], tmid[1]);
  info.deck = { onTop: await rel(), hud: await hud() };
  await lookAt(...along(T, LT * 0.62, -8), 0.35, 6); await shot('9-on-the-rows-over-tunnel-4');
  const rowA = along(T, LT * 0.62, 5), rowB = along(T, LT * 0.62, -5);
  await tp(rowA[0], rowA[1]); info.deck.beside = await rel();
  let minY = Infinity;
  await a.keyboard.down('KeyW');
  for (let t0 = Date.now(), best = Infinity; Date.now() - t0 < 30000;) {
    const r = await a.evaluate(([x, z]) => { const g = window.__game, p = g.game.player.position; const dx = x - p.x, dz = z - p.z; g.look(Math.atan2(-dx, -dz), 0.35, 6); return [Math.hypot(dx, dz), p.y]; }, rowB);
    minY = Math.min(minY, r[1] - st.groundY); best = Math.min(best, r[0]);
    if (r[0] < 1.2) break;
    await sleep(120);
  }
  await a.keyboard.up('KeyW'); await sleep(400);
  const pd = await pos();
  info.deck.across = { left: +Math.hypot(pd[0] - rowB[0], pd[1] - rowB[1]).toFixed(2), minY: +minY.toFixed(2), endY: await rel(), hud: await hud() };
  check('rows over a tunnel: on top after a teleport, walked across the slot along the row without dropping into the corridor',
    info.deck.onTop > F.tunnelClear && /Row \d+/.test(info.deck.hud || '') && info.deck.across.left < 2.5 && info.deck.across.minY > info.deck.beside - 1.5, info.deck);
  await shot('9b-across-the-slot');
  // up to the rim over the tunnel: the parapet
  const rimIn = along(T, LT - 2.5);
  await walkToward(rimIn[0], rimIn[1], 30000, 1.5, 0.3, 5);
  const beyond = along(T, LT + 8);
  await walkToward(beyond[0], beyond[1], 8000, 1, 0.3, 5);
  const pr = await pos(), prAlong = (pr[0] - M.tunnels[T].a[0]) * tdx + (pr[1] - M.tunnels[T].a[1]) * tdz;
  info.rim = { along: +prAlong.toFixed(2), length: +LT.toFixed(2), y: await rel(), rim: F.rim };
  check('at the rim over the tunnel: stopped by the parapet on the top row', prAlong < LT + 0.6 && info.rim.y > F.rim - 1.5, info.rim);
  await lookAt(beyond[0], beyond[1], 0.45, 6); await shot('10-rim-parapet-over-tunnel-4');
  await viewShot('10b-headwall-and-rows-over-tunnel-4', along(T, -9, 5), along(T, 12), 7, -12, 70);
  await viewShot('10c-rim-over-tunnel-4-from-outside', along(T, LT + 16, 6), along(T, LT - 2), 4, 20, 70);

  // ---------------- the pavilion: from the west stop under its arcade, into west tunnel 21, to the cross-aisle
  const west = stops.find((s) => s.id === 'return/rosebowl-west');
  await tp(west.pos[0], west.pos[1]);
  // straight at the bowl: under the block on its piers (it was the pavilion's back wall) into the concourse under the upper rows
  const wl = toLocal(west.pos[0], west.pos[1]), into = toWorld(-95, wl[1]);
  const wIn0 = await walkToward(into[0], into[1], 30000, 1.5);
  const pw = await pos(), pwl = toLocal(pw[0], pw[1]);
  info.pavilion = { westStopU: +wl[0].toFixed(1), left: +wIn0.toFixed(2), reachedU: +pwl[0].toFixed(2), y: await rel(), hud: await hud() };
  check('from the west stop: under the pavilion\'s arcade (it was a wall) into the concourse, at grade', wIn0 < 2.5 && pwl[0] > -100 && Math.abs(info.pavilion.y) < 0.1 && /Concourse/.test(info.pavilion.hud || ''), info.pavilion);
  await lookAt(...toWorld(pwl[0], pwl[1] - 30), 0.15, 5); await shot('5c-under-the-arcade');
  // on at the stand between two tunnels: the concourse's inner wall (under row 41) ends the walk, still at grade
  const V_WALL = 29, innerWalls = M.walls.filter((w) => w.kind === 'concourse' && w.base <= 0.01);
  /** Distance (m) from (x, z) to the nearest full-height run of the concourse's inner wall (its centre line). */
  const toInnerWall = (x, z) => Math.min(...innerWalls.map((w) => { const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], k = Math.min(1, Math.max(0, ((x - w.a[0]) * dx + (z - w.a[1]) * dz) / (dx * dx + dz * dz))); return Math.hypot(x - w.a[0] - dx * k, z - w.a[1] - dz * k); }));
  const lineUp = toWorld(-92, V_WALL), atStand = toWorld(-60, V_WALL);
  await walkToward(lineUp[0], lineUp[1], 30000, 1.5);
  await walkToward(atStand[0], atStand[1], 14000, 1);
  const pi = await pos(), pil = toLocal(pi[0], pi[1]);
  info.innerWall = { startU: -92, stoppedAtU: +pil[0].toFixed(2), v: +pil[1].toFixed(2), fromWallLine: +toInnerWall(pi[0], pi[1]).toFixed(2), y: await rel(), hud: await hud() };
  // (the player's circle against the wall's collision: 0.35 + half its thickness from the wall's line)
  check('the concourse ends at its inner wall under the stand (no way on between two tunnels)', pil[0] > -90 && info.innerWall.fromWallLine > 0.3 && info.innerWall.fromWallLine < 1.2 && Math.abs(info.innerWall.y) < 0.1 && /Concourse/.test(info.innerWall.hud || ''), info.innerWall);
  await lookAt(atStand[0], atStand[1], 0.1, 5); await shot('5e-concourse-inner-wall');
  const W = 21, LW = tunnelLength(W), wOut = along(W, LW + 1.5), wMid = along(W, LW * 0.55), wIn = along(W, -1.4), wOutL = toLocal(wOut[0], wOut[1]);
  // back to the stop, then along the arcade (between the two rows of piers) from north of the entry tower to tunnel 21's mouth
  // (the free-camera stills come after the walk: the player does not walk on after one until it is teleported)
  await tp(west.pos[0], west.pos[1]);
  const lane = toWorld(wOutL[0], wl[1]);
  const w0 = await walkToward(lane[0], lane[1], 30000, 1.5);
  await lookAt(wOut[0], wOut[1], 0.12, 5); await shot('5d-in-the-arcade');
  const w1 = await walkToward(wOut[0], wOut[1], 60000, 1.5, 0.15, 5);
  await lookAt(wIn[0], wIn[1], 0.08, 4); await shot('11-tunnel-21-mouth-from-the-arcade');
  const yArc = await rel();
  const w2 = await walkToward(wMid[0], wMid[1], 40000, 2);
  await lookAt(wIn[0], wIn[1], 0.1, 3.2); await shot('11c-inside-tunnel-21');
  const yMid = await rel(), hudMid = await hud();
  const w3 = await walkToward(wIn[0], wIn[1], 40000, 2);
  await lookAt(st.f.cx, st.f.cz, 0.2, 5); await shot('11d-tunnel-21-cross-aisle');
  info.tunnel21 = { toArcadeLane: w0, toMouth: w1, toMiddle: w2, toCrossAisle: w3, yArcade: yArc, yMiddle: yMid, hudMiddle: hudMid, yEnd: await rel(), hudEnd: await hud() };
  await viewShot('5-pavilion-outside', toWorld(-185, -75), toWorld(-116, 0), 14, -2, 75);
  await viewShot('5b-arcade-lengthwise', toWorld(wOutL[0], 60), toWorld(wOutL[0], 0), 1.8, 3, 75);
  check('west tunnel 21: from the west stop along the arcade, through the tunnel at grade, to the cross-aisle', w1 < 2.5 && w2 < 3.1 && w3 < 3.1 && Math.abs(yArc) < 0.2 && Math.abs(yMid) < 0.1 && /Gate tunnel/.test(hudMid || '') && Math.abs(info.tunnel21.yEnd) < 0.4, info.tunnel21);

  // ---------------- the entry tower in the fence line (the old west gate): straight at it from outside
  const tower = M.blocks.find((b) => /tower/.test(b.name || '')), tl = tower.ring.map((p) => toLocal(p[0], p[1]));
  const tU = Math.min(...tl.map((p) => p[0])), tV = (Math.min(...tl.map((p) => p[1])) + Math.max(...tl.map((p) => p[1]))) / 2;
  const tFrom = toWorld(tU - 9, tV), tTo = toWorld(tU + 30, tV);
  await tp(tFrom[0], tFrom[1]);
  await lookAt(tTo[0], tTo[1], 0.25, 9); await shot('12-entry-tower-in-the-fence-line');
  await walkToward(tTo[0], tTo[1], 9000, 1, 0.25, 7);
  const pt = await pos(), ptl2 = toLocal(pt[0], pt[1]);
  info.tower = { faceU: +tU.toFixed(1), stoppedAtU: +ptl2[0].toFixed(2) };
  check('the entry tower is solid (no west gate)', ptl2[0] < tU + 0.3, info.tower);
  await shot('12b-at-the-entry-tower-doors');
  await viewShot('12c-west-fence-meets-the-tower', toWorld(tU - 22, tV + 34), toWorld(tU + 4, tV + 8), 5, -6, 70);

  // ---------------- a diagonal fence run (south-east), from inside
  const run = FENCE.find((f) => { const [u, v] = toLocal((f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2); return u > 60 && v < -60; }) || FENCE[0];
  const fm = [(run.a[0] + run.b[0]) / 2, (run.a[1] + run.b[1]) / 2], fl = Math.hypot(run.b[0] - run.a[0], run.b[1] - run.a[1]);
  let fnx = -(run.b[1] - run.a[1]) / fl, fnz = (run.b[0] - run.a[0]) / fl;
  if ((fm[0] - st.f.cx) * fnx + (fm[1] - st.f.cz) * fnz < 0) { fnx = -fnx; fnz = -fnz; } // outward
  await tp(fm[0] - fnx * 5, fm[1] - fnz * 5);
  await walkToward(fm[0] + fnx * 8, fm[1] + fnz * 8, 8000, 1);
  const pf = await pos(), across = (pf[0] - fm[0]) * fnx + (pf[1] - fm[1]) * fnz;
  info.fence = { run: [run.a, run.b].map((p) => p.map((v) => +v.toFixed(1))), across: +across.toFixed(2) };
  check('a diagonal fence run blocks', across < -0.3, info.fence);
  await lookAt(run.b[0], run.b[1], 0.3, 9); await shot('6-fence-diagonal');
  await viewShot('7-overview-from-south-east', toWorld(230, -260), toWorld(0, -40), 60, -14, 60);

  check('no console errors', errors.length === 0, errors.slice(0, 8));
  fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify({ checks, info, errors }, null, 1));
  const failed = Object.values(checks).filter((v) => v !== 'ok').length;
  console.log(`rosebowl-glb: ${Object.keys(checks).length - failed}/${Object.keys(checks).length} checks ok; report ${path.join(SHOTS, 'report.json')}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
