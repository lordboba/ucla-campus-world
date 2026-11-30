const { chromium } = require('playwright');
const path = require('path');
// Regression walkthrough for the review findings (doors that win focus, '#' building ids, exits, generic rooms as
// separate spaces, phone layouts). Needs the server on :8787.  NODE_PATH=/opt/node-tools/node_modules node e2e/review.cjs
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'verify'); require('fs').mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = []; const out = {};
  const open = async (name, ctxOpts = { viewport: { width: 1280, height: 720 } }) => {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${name}: [${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
    await page.goto(BASE + '/?aa=0&res=0.6&ride=3');
    await page.evaluate(() => window.__game.ready);
    await page.evaluate((n) => window.__game.start(n, '#e4572e'), name);
    return page;
  };
  const state = (p) => p.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(150); } return false; };
  const a = await open('Alice');
  await waitFor(async () => (await state(a)).net.status === 'online');

  // 1. exhaustive scan: every classroom's waypoint door focuses the host building's entrance
  out.scan = await a.evaluate(() => {
    const g = window.__game, col = g.game.scenes.current.collider;
    let ok = 0; const bad = [];
    for (const c of g.campus.classrooms) {
      const w = g.gameplay.guidance.waypointFor(c.id);
      const host = g.campus.hostOf.get(c.id);
      if (!w) { bad.push([c.id, 'no waypoint']); continue; }
      const p = { x: w.x, z: w.z };
      col.resolveCircle(p, 0.4, 0);
      const n = g.game.interactions.nearest(p.x, p.z);
      if (n && n.kind === 'entrance' && n.data.building.id === host && w.buildingId === host) ok++; else bad.push([c.id, host, n && n.id]);
    }
    return { total: g.campus.classrooms.length, ok, bad: bad.slice(0, 20), badCount: bad.length, approx: g.campus.approximate.size };
  }).catch((e) => ({ error: String(e) }));

  // 2. real E key at the guided door
  out.doors = {};
  for (const id of ['WGYOUNG-1033', 'DENT-A3011', 'GEOLOGY-4660', 'MOLSCI-3440', 'ANDERSON-G304', '700WWP-' ]) {
    const cid = await a.evaluate((id) => (window.__game.campus.classroomById.has(id) ? id : window.__game.campus.classrooms.find((c) => c.id.startsWith(id))?.id), id);
    await a.evaluate((id) => window.__game.goTo(id), cid);
    const w = (await state(a)).waypoint;
    const host = await a.evaluate((id) => window.__game.campus.hostOf.get(id), cid);
    await a.evaluate(([x, z]) => window.__game.teleport(x, z), [w.x, w.z]);
    await sleep(500);
    const before = await state(a);
    if (id === 'WGYOUNG-1033' || id === 'DENT-A3011') { await a.evaluate(() => window.__game.look(window.__game.game.player.yaw, 0.35, 9)); await sleep(400); await a.screenshot({ path: path.join(SHOTS, `door-${cid}.png`) }); }
    await a.bringToFront(); await a.keyboard.press('KeyE'); await sleep(900);
    const st = await state(a);
    out.doors[cid] = { host, focus: before.focus && before.focus.id, prompt: before.focus && before.focus.prompt, guideBefore: before.gameplay && before.gameplay.guide, interior: st.interior, ok: st.interior === host, classroomsInBuilding: st.indoor.classroomsInBuilding, title: st.indoor.title };
    if (id === 'GEOLOGY-4660') await a.screenshot({ path: path.join(SHOTS, 'lobby-geology.png') });
    // exit with real E at the lobby door
    await a.evaluate(() => window.__game.exitBuilding()); await sleep(500);
    const ex = await a.evaluate(() => { const g = window.__game, s = g.game.state; const p = { x: s.pos[0], z: s.pos[2] }; return { interior: s.interior, overlap: g.game.scenes.current.collider.resolveCircle(p, 0.4, 0) }; });
    out.doors[cid].exit = ex;
  }

  // 3. '#'-id buildings: generic door via real E
  out.hash = {};
  for (const bid of ['relation/12978307#1', 'relation/20665065#2', 'relation/20665065#4']) {
    const entered = await a.evaluate((b) => window.__game.enterBuilding(b), bid); await sleep(500);
    const door = await a.evaluate(() => { for (const it of window.__game.game.interactions.all()) { const sp = it.data && it.data.spot; if (sp && sp.kind === 'door' && sp.door && sp.door.kind === 'generic') return { id: it.id, x: it.x, z: it.z, key: sp.door.key }; } return null; });
    if (!door) { out.hash[bid] = { entered, door: null }; continue; }
    await a.evaluate(([x, z]) => window.__game.teleport(x, z), [door.x, door.z]); await sleep(400);
    const f = (await state(a)).focus;
    await a.bringToFront(); await a.keyboard.press('KeyE'); await sleep(800);
    const st = await state(a);
    if (bid === 'relation/12978307#1') await a.screenshot({ path: path.join(SHOTS, 'hash-generic-room.png') });
    await a.evaluate(() => window.__game.leaveRoom()); await sleep(300);
    await a.evaluate(() => window.__game.exitBuilding()); await sleep(400);
    const ex = await a.evaluate((b) => { const g = window.__game, s = g.game.state, B = g.campus.buildingById.get(b); let d = Infinity; for (const e of B.entrances) d = Math.min(d, Math.hypot(e[0] - s.pos[0], e[1] - s.pos[2])); return { distToOwnEntrance: d, interior: s.interior }; }, bid);
    out.hash[bid] = { focus: f && f.id, key: door.key, scene: st.scene, interior: st.interior, room: st.room, ok: st.scene === 'room:' + door.key && st.interior === bid, exit: ex };
  }

  // 4. exits that used to end inside a footprint
  out.exits = {};
  for (const bid of ['way/422876534', 'way/422876542', 'way/230758455', 'way/422876519', 'way/422876719']) {
    await a.evaluate((b) => window.__game.enterBuilding(b), bid); await sleep(300);
    await a.evaluate(() => window.__game.exitBuilding()); await sleep(600);
    out.exits[bid] = await a.evaluate(() => { const g = window.__game, s = g.game.state; const p = { x: s.pos[0], z: s.pos[2] }; const col = g.game.scenes.current.collider; return { overlap: col.resolveCircle(p, 0.4, 0), inside: col.polyAt(s.pos[0], s.pos[2]), scene: g.game.scenes.current.id }; });
    if (bid === 'way/422876534') await a.screenshot({ path: path.join(SHOTS, 'exit-cedar.png') });
  }

  // 5. hanging sign from both directions (Boelter floor 5)
  await a.evaluate(() => { window.__game.enterBuilding('relation/6287582'); window.__game.setFloor(5); }); await sleep(600);
  await a.evaluate(() => window.__game.look(Math.PI / 2, 0.05, 3)); await sleep(700); await a.screenshot({ path: path.join(SHOTS, 'sign-look-west.png') });
  await a.evaluate(() => { const s = window.__game.game.state; window.__game.teleport(s.pos[0] - 14, s.pos[2]); window.__game.look(-Math.PI / 2, 0.05, 3); }); await sleep(700); await a.screenshot({ path: path.join(SHOTS, 'sign-look-east.png') });
  await a.evaluate(() => { window.__game.setFloor(1); });

  // 6. generic rooms are separate spaces
  const b = await open('Bob');
  await waitFor(async () => (await state(b)).net.status === 'online');
  await b.evaluate(() => window.__game.enterBuilding('relation/6287582')); await sleep(1500);
  const vis = async () => [(await state(a)).counts.remoteVisible, (await state(b)).counts.remoteVisible];
  await sleep(1500);
  out.generic = { bothInLobby: await vis() };
  await a.evaluate(() => window.__game.interiors.enterRoom('relation/6287582#2:3')); await sleep(2000);
  out.generic.aState = await a.evaluate(() => ({ room: window.__game.game.state.room, scene: window.__game.game.scenes.current.id }));
  out.generic.aInGenericBInLobby = await vis();
  await b.evaluate(() => window.__game.interiors.enterRoom('relation/6287582#1:0')); await sleep(2000);
  out.generic.differentGenericRooms = await vis();
  await b.evaluate(() => window.__game.interiors.enterRoom('relation/6287582#2:3')); await sleep(2500);
  out.generic.sameGenericRoom = await vis();
  await a.evaluate(() => window.__game.look(Math.PI, 0.3, 5)); await sleep(600);
  await a.screenshot({ path: path.join(SHOTS, 'generic-room-two-players.png') });
  await b.context().close();

  // 7. phone portrait: chip must not cover the full map
  const ph = await open('Phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await ph.evaluate(() => window.__game.enterRoom('HAINES-39')); await sleep(1200);
  const mapBtn = ph.locator('.touch-buttons button', { hasText: 'Map' });
  await mapBtn.tap(); await sleep(700);
  out.phoneMap = await ph.evaluate(() => {
    const chip = document.querySelector('.int-chip'), fm = document.getElementById('fullmap');
    const r = chip.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { mapOpen: !fm.classList.contains('hidden'), chipCovered: !chip.contains(top), topEl: top && (top.id || top.className), chipRect: [r.left, r.top, r.width, r.height] };
  });
  await ph.screenshot({ path: path.join(SHOTS, 'phone-map.png') });
  await ph.locator('#map-close').tap(); await sleep(300);
  out.phoneMap.closed = await ph.evaluate(() => document.getElementById('fullmap').classList.contains('hidden'));
  await ph.context().close();

  // 8. phone landscape: chat must not overlap the HUD buttons
  const pl = await open('Land', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await waitFor(async () => (await pl.locator('#chat-log').innerText()).length > 0, 8000);
  await sleep(500);
  out.landscape = await pl.evaluate(() => {
    const R = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
    const hit = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
    const chat = R(document.querySelector('.chat')), btns = R(document.querySelector('.hud-buttons')), stick = R(document.querySelector('.touch-stick')), tb = R(document.querySelector('.touch-buttons')), hud = R(document.querySelector('.hud-left'));
    return { chat, btns, stick, touchButtons: tb, hud, chatText: document.getElementById('chat-log').innerText, overlapButtons: hit(chat, btns), overlapHud: hit(chat, hud), overlapStick: hit(chat, stick), overlapTouchButtons: hit(chat, tb) };
  });
  await pl.screenshot({ path: path.join(SHOTS, 'phone-landscape.png') });
  await pl.context().close();

  out.errors = errors;
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
