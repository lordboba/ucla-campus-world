// "Back to campus" from the two stadiums, end to end against the real game server (default http://127.0.0.1:8787
// serving the built client):
//   stops   the return points of shared/returnPoints.ts in the built Rose Bowl / Jackie Robinson scenes: on the ground,
//           3 m clear of every solid, the shuttle's standing place free, reachable on foot from the arrival stop
//           (flood fill with the controller's own collision + climb rule), a beacon and a map marker each
//   rb      Rose Bowl: from the arrival stop, from a gate stop, from a tunnel mouth and from a seat inside the bowl,
//           __game.backToCampus() (the menu / map button's action) lands at a UCLA stop within a few seconds, and a
//           second player on campus sees the first one there (the server accepted the move)
//   jrs     the same from Jackie Robinson Stadium (arrival stop, gate stop, home plate)
// Screenshots go to client/.shots/return/. The sky is pinned to noon with the TEST-ONLY hook.
//   BASE=http://127.0.0.1:5445 NODE_PATH=/opt/node-tools/node_modules node e2e/return.cjs [stops|rb|jrs ...]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'return');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARTS = process.argv.slice(2);
const want = (p) => PARTS.length === 0 || PARTS.includes(p);
/** Wall-clock budget of one "Back to campus" (the ride itself is 2 s with ?ride=2; software GL adds the zone switch). */
const RETURN_MS = 20000;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; console.log(ok ? 'ok  ' : 'FAIL', name, ok || detail === undefined ? '' : JSON.stringify(detail).slice(0, 700)); };
  const open = async (name, color) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`${name}: [${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/?aa=0&res=0.6&ride=2');
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    return page;
  };
  const noon = (p) => p.evaluate(() => { try { window.__game.setSkyForTest({ time: 'noon', weather: 'clear' }); } catch { /* sky feature absent */ } });
  const waitFor = async (fn, ms = 20000, step = 250) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(step); } return false; };
  const gs = (p) => p.evaluate(() => window.__game.getState());
  const shot = async (p, name) => { await sleep(700); await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }); };
  const goZone = async (p, zone) => { await p.evaluate((z) => window.__game.rideBus(z, true), zone); const ok = await waitFor(async () => { const s = await gs(p); return s.zone === zone && !s.bus.riding && s.scene === `exterior:${zone}`; }, 60000); await noon(p); await sleep(1200); return ok; };

  const a = await open('Returner', '#2774ae');
  const b = await open('Watcher', '#ffd100'); // stays on campus: what it is told about A is the server's view of A
  check('online', await waitFor(async () => (await gs(a)).net.status === 'online' && (await gs(b)).net.status === 'online', 15000));
  await waitFor(async () => !!(await a.evaluate(() => window.__game.quests.state().playerId)), 8000);
  const aid = await a.evaluate(() => window.__game.quests.state().playerId);

  // ------------------------------------------------------------------ the stops in the built scene
  /** Metrics of every return point of the current zone (collider, ground, shuttle place, on-foot reachability). */
  const stopReport = (p) => p.evaluate(() => {
    const g = window.__game, zone = g.game.currentZone(), w = g.app.world(zone.id), scene = g.game.scenes.current, col = scene.collider, probe = g.game.player.groundProbe;
    const R = 0.4, MAX_CLIMB = 0.9, CLIMB_RUN = 0.5, C = 0.5, X0 = -200, Z0 = -210, NX = 800, NZ = 840;
    const free = (x, z, r, y) => { const q = { x, z }; col.resolveCircle(q, r, y); return Math.hypot(q.x - x, q.z - z) < 0.01; };
    // flood fill of what can be walked to from where the player stands (player/controller.ts rules on a 0.5 m grid)
    const parent = new Int32Array(NX * NZ).fill(-1), Y = new Float32Array(NX * NZ), queue = new Int32Array(NX * NZ);
    const idx = (x, z) => Math.round((z - Z0) / C) * NX + Math.round((x - X0) / C);
    const pp = g.game.player.position, s0 = idx(pp.x, pp.z); let qh = 0, qt = 0;
    parent[s0] = s0; Y[s0] = probe(pp.x, pp.z, Infinity); queue[qt++] = s0;
    const pt = { x: 0, z: 0 };
    while (qh < qt) {
      const i = queue[qh++], ix = i % NX, iz = Math.floor(i / NX), ax = X0 + ix * C, az = Z0 + iz * C, y = Y[i];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const jx = ix + dx, jz = iz + dz; if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ) continue;
        const j = jz * NX + jx; if (parent[j] !== -1) continue;
        const bx = ax + dx * C, bz = az + dz * C;
        pt.x = bx; pt.z = bz; col.resolveCircle(pt, R, y); if (Math.hypot(pt.x - bx, pt.z - bz) > 0.02) continue;
        const gb = probe(bx, bz, y);
        if (gb > y) { const k = CLIMB_RUN / (Math.hypot(dx, dz) * C); if (gb - probe(bx - dx * C * k, bz - dz * C * k, y) > MAX_CLIMB) continue; }
        pt.x = bx; pt.z = bz; col.resolveCircle(pt, R, gb); if (Math.hypot(pt.x - bx, pt.z - bz) > 0.02) continue;
        Y[j] = gb; parent[j] = i; queue[qt++] = j;
      }
    }
    const reached = (x, z) => { for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) { const i = idx(x + dx * C, z + dz * C); if (i >= 0 && i < parent.length && parent[i] !== -1) return true; } return false; };
    // the shuttle halts 3 m from the stop towards the nearest road, along it (bus/path.ts)
    const nearestRoad = (x, z) => { let best = null, bs = Infinity; for (const road of zone.roads) { const pen = road.kind === 'service' ? 4 : 1; for (let i = 1; i < road.points.length; i++) { const p0 = road.points[i - 1], p1 = road.points[i], ex = p1[0] - p0[0], ez = p1[1] - p0[1], l2 = ex * ex + ez * ez; if (l2 < 1e-9) continue; const t = Math.max(0, Math.min(1, ((x - p0[0]) * ex + (z - p0[1]) * ez) / l2)), qx = p0[0] + ex * t, qz = p0[1] + ez * t, d = Math.hypot(qx - x, qz - z); if (d * pen < bs) { bs = d * pen; const l = Math.sqrt(l2); best = { qx, qz, d, tx: ex / l, tz: ez / l }; } } } return best; };
    const beacons = scene.scene.getObjectByName('return-beacons');
    const markers = g.game.ui.fullmap.markers.filter((m) => String(m.id).startsWith('return:'));
    return g.returnPoints(zone.id).filter((r) => r.dist !== null && r.dist < 400).map((r) => {
      const [x, z] = r.pos, y = w.groundAt(x, z, Infinity);
      let clear = 0; for (const rad of [1, 2, 3, 4, 6]) { if (!free(x, z, rad, y)) break; clear = rad; }
      let slope = 0; for (let k = 0; k < 8; k++) slope = Math.max(slope, Math.abs(w.groundAt(x + Math.cos(k * Math.PI / 4) * 3, z + Math.sin(k * Math.PI / 4) * 3, Infinity) - y));
      const hit = nearestRoad(x, z); let busFree = true, roadDist = null;
      if (hit) { roadDist = Math.round(hit.d * 10) / 10; const cx = x + ((hit.qx - x) / hit.d) * 3, cz = z + ((hit.qz - z) / hit.d) * 3; for (let k = -6.5; k <= 6.5; k += 1.3) { const bx = cx + hit.tx * k, bz = cz + hit.tz * k; if (!free(bx, bz, 1.5, w.groundAt(bx, bz, Infinity))) busFree = false; } }
      return { id: r.id, extra: r.extra, pos: r.pos, y: Math.round(y * 100) / 100, onTerrain: Math.abs(w.terrainAt(x, z) - y) < 0.05, clear, slope3m: Math.round(slope * 100) / 100, roadDist, busFree, reached: reached(x, z),
        beacon: !!beacons && beacons.children.some((m) => Math.hypot(m.position.x - x, m.position.z - z) < 0.5), marker: markers.some((m) => m.zone === zone.id && Math.hypot(m.x - x, m.z - z) < 0.5) };
    });
  });

  if (want('stops')) {
    check('stops: bus to the Rose Bowl', await goZone(a, 'rosebowl'), await gs(a).then((s) => [s.zone, s.scene]));
    const rb = await stopReport(a); info.rosebowlStops = rb;
    const gates = rb.filter((r) => r.extra);
    check('stops: seven gate stops round the Rose Bowl plus the south entrance shuttle stop', gates.length === 7 && rb.some((r) => r.id === 'synthetic/rosebowl-shuttle'), rb.map((r) => r.id));
    check('stops: every Rose Bowl gate stop is on the levelled ground, 3 m clear of every solid', gates.every((r) => r.onTerrain && r.clear >= 3 && r.slope3m <= 0.3), gates.filter((r) => !(r.onTerrain && r.clear >= 3 && r.slope3m <= 0.3)));
    check('stops: the shuttle has a free place to stand at every Rose Bowl gate stop', gates.every((r) => r.busFree && r.roadDist >= 7), gates.filter((r) => !(r.busFree && r.roadDist >= 7)));
    check('stops: every Rose Bowl stop can be walked to from the arrival stop', rb.every((r) => r.reached), rb.filter((r) => !r.reached));
    check('stops: a beacon and a map marker at every Rose Bowl stop', rb.every((r) => r.beacon && r.marker), rb.filter((r) => !(r.beacon && r.marker)));
    // the stops are not inside or under the west pavilion (the blocks of the stadium model's manifest; shared/returnPoints.ts)
    const inPavilion = await a.evaluate(() => {
      const g = window.__game, blocks = (g.roseBowl.stadium.landmark?.walls ?? []).filter((w) => w.kind === 'pavilion'), out = [];
      const inside = (ring, x, z) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > z) !== (b[1] > z) && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) c = !c; } return c; };
      for (const r of g.returnPoints('rosebowl')) { const b = blocks.find((w) => inside(w.ring, r.pos[0], r.pos[1])); if (b) out.push({ id: r.id, block: b.name }); }
      return { blocks: blocks.length, out };
    });
    check('stops: no Rose Bowl stop stands inside or under the west pavilion', inPavilion.blocks > 0 && inPavilion.out.length === 0, inPavilion);
    const gate = gates.find((r) => r.id === 'return/rosebowl-east');
    await a.evaluate(([x, z]) => { const g = window.__game; g.teleport(x - 5, z + 4); g.look(-0.9, 0.3, 11); }, gate.pos);
    await sleep(5000); await shot(a, '01-rosebowl-east-gate-stop');
    await a.evaluate(() => window.__game.game.bus.emit('ui:map', { open: true })); await shot(a, '02-rosebowl-map-markers');
    await a.evaluate(() => window.__game.game.bus.emit('ui:map', { open: false }));

    check('stops: bus to Jackie Robinson Stadium', await goZone(a, 'jrs'), await gs(a).then((s) => [s.zone, s.scene]));
    const jr = await stopReport(a); info.jrsStops = jr;
    const jg = jr.filter((r) => r.extra);
    check('stops: the gate stop at Jackie Robinson Stadium is on the ground, 3 m clear, shuttle place free, walkable from the arrival stop', jg.length === 1 && jg.every((r) => r.onTerrain && r.clear >= 3 && r.slope3m <= 0.5 && r.busFree && r.reached && r.beacon && r.marker), jr);
    await a.evaluate(([x, z]) => { const g = window.__game; g.teleport(x + 5, z + 5); g.look(0.8, 0.3, 11); }, jg[0].pos);
    await sleep(5000); await shot(a, '03-jrs-gate-stop');
    await a.evaluate(() => window.__game.rideBus('ucla', true));
    await waitFor(async () => (await gs(a)).zone === 'ucla' && !(await gs(a)).bus.riding, 60000);
  }

  // ------------------------------------------------------------------ Back to campus
  /** From where the player stands: the action, the landing at a UCLA stop, the time, the server's view through B. */
  const back = async (label) => {
    const before = await gs(a);
    const t0 = Date.now();
    const done = a.evaluate(() => window.__game.backToCampus());
    const landed = await waitFor(async () => { const s = await gs(a); return s.zone === 'ucla' && !s.bus.riding && s.scene === 'exterior:ucla'; }, 90000, 150);
    const ms = Date.now() - t0, ok = await done, s = await gs(a);
    const stop = await a.evaluate(() => { const g = window.__game, p = g.game.player.position; let bd = Infinity, name = ''; for (const st of g.game.zoneData('ucla').busStops) { const d = Math.hypot(st.pos[0] - p.x, st.pos[1] - p.z); if (d < bd) { bd = d; name = st.name; } } return { name, dist: Math.round(bd * 10) / 10 }; });
    check(`${label}: Back to campus lands at a UCLA stop`, landed && ok === true && stop.dist < 25, { ok, zone: s.zone, scene: s.scene, stop, from: before.position });
    check(`${label}: within a few seconds`, landed && ms < RETURN_MS, { ms });
    // B (on campus all along) is told A's zone and position by the server
    const seen = await waitFor(async () => { const r = await b.evaluate((id) => { const p = window.__game.game.state.players.get(id); return p ? { zone: p.zone, p: p.p } : null; }, aid); const me = (await gs(a)).position; return !!r && r.zone === 'ucla' && Array.isArray(r.p) && Math.hypot(r.p[0] - me.x, r.p[2] - me.z) < 20; }, 12000);
    check(`${label}: the server agrees (the other player sees the returner on campus, where the returner stands)`, seen, await b.evaluate((id) => window.__game.game.state.players.get(id) ?? null, aid));
    info[label] = { ms, stop, from: [before.position.x, before.position.y, before.position.z].map((v) => Math.round(v * 10) / 10) };
    await noon(a);
  };
  /** Are the two buttons offered? Looked at the way a player meets them: the Esc menu open, then the full map open. */
  const buttons = async (p) => {
    const shown = (id) => p.evaluate((i) => { const r = document.getElementById(i).getBoundingClientRect(); return r.width > 0 && r.height > 0; }, id);
    await p.keyboard.press('Escape'); await sleep(400);
    const menu = await shown('menu-back-to-campus');
    await p.keyboard.press('Escape'); await sleep(300);
    if ((await gs(p)).gameplay.menuOpen) { await p.keyboard.press('Escape'); await sleep(300); }
    await p.evaluate(() => window.__game.game.bus.emit('ui:map', { open: true })); await sleep(400);
    const map = await shown('map-back-to-campus');
    await p.evaluate(() => window.__game.game.bus.emit('ui:map', { open: false })); await sleep(200);
    return { menu, map };
  };

  if (want('rb')) {
    check('rb: no Back to campus button on campus', await buttons(a).then((x) => !x.menu && !x.map), await buttons(a));
    check('rb: bus to the Rose Bowl', await goZone(a, 'rosebowl'), await gs(a).then((s) => [s.zone, s.scene]));
    check('rb: Back to campus buttons exist at the Rose Bowl (menu + map)', await buttons(a).then((x) => x.menu && x.map), await buttons(a));
    await a.evaluate(() => window.__game.look(0, 0.35, 12)); await shot(a, '10-rosebowl-arrival');
    await back('rb from the arrival stop');

    // a gate stop: a few steps from its sign (nothing teleports: the ride starts where the player is)
    await goZone(a, 'rosebowl');
    const gate = await a.evaluate(() => window.__game.returnPoints('rosebowl').find((r) => r.id === 'return/rosebowl-north'));
    await a.evaluate(([x, z]) => window.__game.teleport(x + 2, z + 2), gate.pos); await sleep(800);
    const near = await a.evaluate(() => window.__game.returnPoints('rosebowl')[0]);
    check('rb: standing at the north gate stop', near.id === 'return/rosebowl-north' && near.dist < 6, near);
    await a.evaluate(() => window.__game.look(2.6, 0.3, 11)); await sleep(4000); await shot(a, '11-rosebowl-north-gate');
    await back('rb from a gate stop');

    // the mouth of an open tunnel (east side): the nearest return point is the gate's stop, in sight
    await goZone(a, 'rosebowl');
    const mouth = await a.evaluate(() => {
      // tunnel mouths from the model's manifest (`tunnels`: b = the rim end of the centre line); the one nearest the east stop
      const g = window.__game, st = g.roseBowl.stadium, e = g.returnPoints('rosebowl').find((r) => r.id === 'return/rosebowl-east');
      let best = null, bd = Infinity;
      for (const t of st.landmark.tunnels) { const d = Math.hypot(t.b[0] - e.pos[0], t.b[1] - e.pos[1]); if (d < bd) { bd = d; best = t; } }
      const l = Math.hypot(best.b[0] - best.a[0], best.b[1] - best.a[1]); // a few metres out of the mouth, on the tunnel's line
      return { at: [best.b[0] + ((best.b[0] - best.a[0]) / l) * 3, best.b[1] + ((best.b[1] - best.a[1]) / l) * 3], stopDist: bd };
    });
    await a.evaluate(([x, z]) => window.__game.teleport(x, z), mouth.at); await sleep(800);
    const fromMouth = await a.evaluate(() => window.__game.returnPoints('rosebowl')[0]);
    check('rb: outside an east tunnel the nearest return point is the east gate stop, a short walk away', fromMouth.id === 'return/rosebowl-east' && fromMouth.dist < 25, { fromMouth, mouth });
    await back('rb from a gate (tunnel mouth)');

    // a seat inside the bowl
    await goZone(a, 'rosebowl');
    const seat = await a.evaluate(() => { const g = window.__game, s = g.roseBowlSections()[17]; g.teleport(s.pos[0], s.pos[1]); return { id: s.id, pos: s.pos, y: s.y }; });
    await sleep(900);
    const atSeat = await gs(a);
    check('rb: sitting in the stands (HUD says the section)', new RegExp(`Section ${seat.id} `).test(atSeat.nearBuilding || '') && Math.abs(atSeat.position.y - seat.y) < 0.6, { near: atSeat.nearBuilding, pos: atSeat.position, seat });
    await a.evaluate(() => { const g = window.__game, f = g.roseBowl.stadium.model.f, p = g.game.player.position; g.look(Math.atan2(-(f.cx - p.x), -(f.cz - p.z)), 0.3, 8); }); await shot(a, '12-rosebowl-seat');
    // through the Esc menu's button, like a player
    await a.keyboard.press('Escape'); await sleep(500);
    check('rb: the Esc menu shows Back to campus', await a.evaluate(() => { const b = document.getElementById('menu-back-to-campus'); const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; }));
    await shot(a, '13-rosebowl-menu');
    await a.keyboard.press('Escape'); await sleep(300);
    if ((await gs(a)).gameplay.menuOpen) { await a.keyboard.press('Escape'); await sleep(300); }
    await back('rb from a seat inside the bowl');
  }

  if (want('jrs')) {
    check('jrs: bus to Jackie Robinson Stadium', await goZone(a, 'jrs'), await gs(a).then((s) => [s.zone, s.scene]));
    check('jrs: Back to campus buttons exist (menu + map)', await buttons(a).then((x) => x.menu && x.map), await buttons(a));
    await back('jrs from the arrival stop');
    await goZone(a, 'jrs');
    const gate = await a.evaluate(() => window.__game.returnPoints('jrs').find((r) => r.extra));
    await a.evaluate(([x, z]) => window.__game.teleport(x + 2, z + 2), gate.pos); await sleep(800);
    await a.evaluate(() => window.__game.look(0.8, 0.3, 11)); await sleep(3000); await shot(a, '20-jrs-gate');
    await back('jrs from the gate stop');
    await goZone(a, 'jrs');
    const plate = await a.evaluate(async () => { const site = await fetch('world/jrs-site.json').then((r) => r.json()); window.__game.teleport(site.home[0], site.home[1] - 14); return site.home; });
    await sleep(800);
    check('jrs: standing on the infield', await gs(a).then((s) => Math.hypot(s.position.x - plate[0], s.position.z - (plate[1] - 14)) < 6), await gs(a).then((s) => s.position));
    await back('jrs from the infield');
  }

  const failed = Object.entries(checks).filter(([, v]) => v !== 'ok');
  console.log(JSON.stringify({ info, failed, checks: Object.keys(checks).length, errors }, null, 1));
  await browser.close();
  if (failed.length || errors.length) { console.log(`RETURN E2E FAILED (${failed.length} of ${Object.keys(checks).length} checks, ${errors.length} console errors/warnings)`); process.exit(1); }
  console.log(`RETURN E2E OK (${Object.keys(checks).length} checks)`);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
