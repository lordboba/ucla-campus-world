// Full two-player walkthrough against the real game server (default http://127.0.0.1:8787 serving client/dist):
// join, movement, map + directory, building interior, floors, classroom + photo, Class Rush win,
// bus to the Rose Bowl and back, phone viewport. Screenshots go to client/.shots/final/.
//   NODE_PATH=/opt/node-tools/node_modules node e2e/full.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'final');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// THE ENTERABLE RULE (shared/importance.ts) opens only fleshed-out interiors: the classroom / floor / photo walk is in
// Royce Hall (a signature interior with 21 registrar rooms; ROYCE-362 on floor 3 has a photo), no longer Boelter Hall
const ROYCE = 'way/422876632', PHOTO_ROOM = 'ROYCE-362';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; if (!ok) console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); };
  const watch = (page, name) => {
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${name}: [${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
  };
  const open = async (name, color, ctxOpts = { viewport: { width: 1280, height: 720 } }, q = '?aa=0&res=0.75&ride=3') => {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    watch(page, name);
    // Headless Chromium + pointer lock = a synthetic mouse-move storm: a BLANK page drops from 60 to ~3 rAF/s and
    // the renderer grows by GBs until the OOM killer takes the page ("Target crashed" in the bus section, long
    // after the menu's close button re-locked the mouse). Not a game bug - no lock in automated runs.
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/' + q);
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    return page;
  };
  const state = (p) => p.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(200); } return false; };
  const shot = async (p, name) => { await sleep(700); await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }); }; // generous: software WebGL on a busy host can take a long time per frame

  // ---------------- join / see each other / move
  const a = await open('Alice', '#e4572e');
  const b = await open('Bob', '#3bb273');
  check('A online', await waitFor(async () => (await state(a)).net.status === 'online'));
  check('B online', await waitFor(async () => (await state(b)).net.status === 'online'));
  check('A sees B', await waitFor(async () => (await state(a)).counts.remoteVisible === 1), (await state(a)).counts);
  check('B sees A', await waitFor(async () => (await state(b)).counts.remoteVisible === 1));
  const pa = (await state(a)).position;
  await b.evaluate(([x, z]) => { window.__game.teleport(x + 2, z - 5); window.__game.look(Math.PI / 2); }, [pa.x, pa.z]);
  await a.evaluate(() => window.__game.look(0, 0.25, 7));
  await sleep(1200);
  const remotePos = (p) => p.evaluate(() => { const g = window.__game.game.remotes.group.children[0]; return g ? { x: g.position.x, y: g.position.y, z: g.position.z, visible: g.visible } : null; });
  const b0 = (await state(b)).position;
  await b.bringToFront(); await b.keyboard.down('KeyW'); await sleep(2500); await b.keyboard.up('KeyW');
  // Poll instead of a fixed sleep: on a slow page (~1 fps) the remote avatar lags well over a second.
  const near = async (viewer, mover) => { const r = await remotePos(viewer), m = (await state(mover)).position; return !!r && Math.hypot(r.x - m.x, r.z - m.z) < 1.5; };
  await waitFor(() => near(a, b), 15000);
  const b1 = (await state(b)).position, r1 = await remotePos(a);
  check('B walked with W', Math.hypot(b1.x - b0.x, b1.z - b0.z) > 1, [b0, b1]);
  check('A sees B move', !!r1 && Math.hypot(r1.x - b1.x, r1.z - b1.z) < 1.5, [r1, b1]);
  const a0 = (await state(a)).position;
  await a.bringToFront(); await a.keyboard.down('KeyD'); await sleep(1500); await a.keyboard.up('KeyD');
  await waitFor(() => near(b, a), 15000);
  const a1 = (await state(a)).position, ra = await remotePos(b);
  check('B sees A move', Math.hypot(a1.x - a0.x, a1.z - a0.z) > 1 && !!ra && Math.hypot(ra.x - a1.x, ra.z - a1.z) < 1.5, [a0, a1, ra]);
  await a.evaluate(() => window.__game.look(0.6, 0.3, 9));
  await shot(a, '01-campus-exterior');
  await a.evaluate(() => window.__game.look(0.6, 0.9, 60));
  await shot(a, '02-campus-overview');

  // ---------------- full map + directory + waypoint
  await a.keyboard.press('KeyM'); await sleep(500);
  check('map opens', await a.evaluate(() => !document.getElementById('fullmap').classList.contains('hidden')));
  info.directoryCount = await a.locator('#dir-count').innerText();
  await a.fill('#dir-search', 'royce 362'); await sleep(400);
  info.searchFirst = await a.locator('#dir-list button').first().innerText();
  await shot(a, '03-fullmap-directory');
  await a.locator('#dir-list button').first().click(); await sleep(400);
  const wp = (await state(a)).waypoint;
  check('directory pick sets classroom waypoint', !!wp && wp.classroomId === PHOTO_ROOM, wp);
  await shot(a, '04-fullmap-waypoint');
  await a.keyboard.press('KeyM'); await sleep(300);
  if (await a.evaluate(() => !document.getElementById('fullmap').classList.contains('hidden'))) await a.click('#map-close');
  check('guide outdoors', await waitFor(async () => !!(await state(a)).gameplay.guide, 3000), (await state(a)).gameplay);
  info.guideOutdoor = (await state(a)).gameplay.guide;
  await shot(a, '05-waypoint-beacon-minimap');

  // ---------------- enter Royce Hall via E at the waypoint entrance
  await a.evaluate(([x, z]) => window.__game.teleport(x, z), [wp.x, wp.z]);
  check('entrance focus', await waitFor(async () => (await state(a)).focus?.kind === 'entrance', 5000), (await state(a)).focus);
  info.entrancePrompt = (await state(a)).focus?.prompt;
  const doorIdx = Number(String((await state(a)).focus?.id ?? '').split(':').pop()) || 0; // the door A walks in by (B follows it)
  await shot(a, '06-entrance-prompt');
  await a.keyboard.press('KeyE');
  check('A inside Royce Hall', await waitFor(async () => (await state(a)).interior === ROYCE, 5000), (await state(a)).interior);
  info.indoor = (await state(a)).indoor; info.guideLobby = (await state(a)).gameplay.guide;
  await a.evaluate(() => window.__game.look(-Math.PI / 2, 0.15, 4.5));
  await shot(a, '07-lobby');
  check('B (outside) hidden from A', await waitFor(async () => (await state(a)).counts.remoteVisible === 0, 5000));
  // THE ENTERABLE RULE (shared/importance.ts): an unnamed house is exterior only — no door, no prompt, no interior ...
  const house = await b.evaluate(() => { const g = window.__game; const bl = g.campus.zone.buildings.find((x) => !x.name && x.kind === 'house' && x.entrances.length); const d = g.game.exterior().doors.find((d) => d.building.id === bl.id); const e0 = bl.entrances[0], dx = e0[0] - bl.centroid[0], dz = e0[1] - bl.centroid[1], len = Math.hypot(dx, dz) || 1; return { id: bl.id, e: [e0[0] + (dx / len) * 1.5, e0[1] + (dz / len) * 1.5], door: d ? d.frame : null, prompt: !!g.game.interactions.get(`entrance:${bl.id}:0`) }; });
  check('unnamed house has no door marker and no entrance prompt', house.door === null && house.prompt === false, house);
  await b.evaluate(([x, z]) => window.__game.teleport(x, z), house.e);
  await sleep(600);
  check('no Enter focus at the house', (await state(b)).focus?.kind !== 'entrance', (await state(b)).focus);
  check('the house cannot be entered', (await b.evaluate((id) => window.__game.enterBuilding(id), house.id)) === false && (await state(b)).interior === null, (await state(b)).interior);
  const ext = await b.evaluate(() => { const e = window.__game.sweep.exteriorOnlyBuildings(); return { count: e.count, named: e.named.length, doorPrompts: e.doorPrompts, unregistered: e.unregisteredLandmarkBuildings }; });
  check('no exterior-only building has a door prompt', ext.count > 1000 && ext.doorPrompts === 0 && ext.unregistered.length === 0, ext);
  info.exteriorOnly = ext;
  // ... while an important building that hosts no classroom (LuValle Commons: a public campus building) is entered through E
  const commons = await b.evaluate(() => { const g = window.__game; const l = g.sweep.importantBuildings().find((x) => x.id === 'relation/6287588') ?? g.sweep.importantBuildings().find((x) => x.zone === 'ucla' && !x.reasons.includes('classroom') && x.prompts > 0); const d = g.game.exterior().doors.find((d) => d.building.id === l.id); return { id: l.id, name: l.name, reasons: l.reasons, x: d.frame.x + d.frame.nx * 1.2, z: d.frame.z + d.frame.nz * 1.2 }; });
  info.commons = commons;
  await b.evaluate(([x, z]) => window.__game.teleport(x, z), [commons.x, commons.z]);
  check('important building has entrance prompt', await waitFor(async () => (await state(b)).focus?.kind === 'entrance', 5000), [commons, (await state(b)).focus]);
  await b.evaluate(() => window.__game.interact());
  check('B inside the important building', await waitFor(async () => (await state(b)).interior === commons.id, 5000), (await state(b)).interior);
  await shot(b, '08-commons-lobby');
  await b.evaluate(() => window.__game.exitBuilding());
  check('B back outside', await waitFor(async () => (await state(b)).interior === null, 5000));
  // B joins A in Royce Hall by the same door (Royce's doors open onto different storeys; indoors only the same storey is seen)
  await b.evaluate(([id, i]) => window.__game.enterBuilding(id, i), [ROYCE, doorIdx]);
  check('A sees B in lobby', await waitFor(async () => (await state(a)).counts.remoteVisible === 1, 6000), (await state(a)).counts);
  // floors
  await a.keyboard.press('KeyF'); await sleep(500);
  check('floor picker opens', (await state(a)).indoor.pickerOpen);
  await shot(a, '09-floor-picker');
  await a.keyboard.press('Escape'); await sleep(300);
  await a.evaluate(() => window.__game.setFloor(3));
  check('A on floor 3', await waitFor(async () => (await state(a)).floor === 3, 4000), (await state(a)).floor);
  check('B on floor 1 hidden from A', await waitFor(async () => (await state(a)).counts.remoteVisible === 0, 6000));
  info.guideFloor3 = (await state(a)).gameplay.guide;
  await a.evaluate(() => { const p = window.__game.game.player.position; window.__game.game.teleport(p.x + 6, 0); window.__game.look(-Math.PI / 2, 0.12, 4.5); });
  await shot(a, '10-corridor-doors');
  await b.evaluate(() => window.__game.setFloor(3));
  check('A sees B on floor 3', await waitFor(async () => (await state(a)).counts.remoteVisible === 1, 6000));
  // classroom with photo
  await a.evaluate((id) => window.__game.enterRoom(id), PHOTO_ROOM);
  check(`A in ${PHOTO_ROOM}`, await waitFor(async () => (await state(a)).room === PHOTO_ROOM, 4000));
  check('photo texture loaded', await waitFor(async () => (await state(a)).indoor.room?.photosLoaded >= 1, 8000), (await state(a)).indoor.room);
  info.room = (await state(a)).indoor.room; info.guideRoom = (await state(a)).gameplay.guide;
  await a.evaluate(() => window.__game.look(0, 0.1, 4.5));
  await shot(a, '11-classroom-photos');
  await a.evaluate(() => window.__game.look(Math.PI * 0.75, 0.3, 4.5));
  await shot(a, '12-classroom-seats');
  await b.evaluate((id) => window.__game.enterRoom(id), PHOTO_ROOM);
  check('A sees B in the classroom', await waitFor(async () => (await state(a)).counts.remoteVisible === 1, 6000));
  await a.keyboard.press('KeyP'); await sleep(800);
  check('photo viewer opens', (await state(a)).indoor.viewerOpen);
  await shot(a, '13-photo-viewer');
  await a.keyboard.press('Escape'); await sleep(300);
  check('photo viewer closes', !(await state(a)).indoor.viewerOpen);
  // no-photo room
  await b.evaluate(() => window.__game.enterRoom('POWELL-186')); // (a room without a photo, in an enterable building)
  await waitFor(async () => (await state(b)).room === 'POWELL-186', 4000);
  await b.evaluate(() => window.__game.look(0, 0.1, 4.5));
  await shot(b, '14-classroom-no-photo');

  // ---------------- Class Rush on the server
  await a.evaluate(() => window.__game.gameplay.rush.join());
  await b.evaluate(() => window.__game.gameplay.rush.join());
  check('rush target known', await waitFor(async () => !!(await state(a)).gameplay.rush.targetId && (await state(a)).gameplay.rush.phase === 'active', 15000), (await state(a)).gameplay.rush);
  const rush0 = (await state(a)).gameplay.rush; info.rush = rush0;
  const wpr = (await state(a)).waypoint;
  check('rush auto waypoint', !!wpr && wpr.rush === true && wpr.classroomId === rush0.targetId, wpr);
  await a.evaluate(() => window.__game.leaveRoom()); await sleep(600);
  await shot(a, '15-rush-banner');
  await a.evaluate((id) => window.__game.enterRoom(id), rush0.targetId);
  check('A in target room', await waitFor(async () => (await state(a)).room === rush0.targetId, 5000), (await state(a)).room);
  check('A wins the round (server score)', await waitFor(async () => (await state(a)).gameplay.rush.myScore > rush0.myScore, 10000), (await state(a)).gameplay.rush);
  info.rushAfter = (await state(a)).gameplay.rush;
  await shot(a, '16-rush-won');
  check('B told about the winner', await waitFor(async () => (await state(b)).gameplay.rush.lastWinner === 'Alice', 5000), (await state(b)).gameplay.rush);
  await a.keyboard.down('Tab'); await sleep(500);
  info.scoreboard = await a.locator('#score-rows').innerText();
  check('scoreboard lists both', /Alice/.test(info.scoreboard) && /Bob/.test(info.scoreboard), info.scoreboard);
  await shot(a, '17-scoreboard');
  await a.keyboard.up('Tab');
  await a.evaluate(() => window.__game.gameplay.rush.leave()); await b.evaluate(() => window.__game.gameplay.rush.leave());

  // ---------------- Esc menu
  await a.keyboard.press('Escape'); await sleep(400);
  check('menu opens', (await state(a)).gameplay.menuOpen);
  await a.click('.gp-menu-tab[data-tab="settings"]').catch(() => {}); await shot(a, '18-menu-settings');
  await a.click('.gp-menu-tab[data-tab="controls"]').catch(() => {}); await shot(a, '19-menu-controls');
  await a.click('#menu-close'); await sleep(300);
  check('menu closes, input back', !(await state(a)).gameplay.menuOpen && (await state(a)).inputEnabled);
  // The close button re-captures the mouse. Headless Chromium (software GL) leaks memory in the browser and
  // renderer processes for as long as the pointer stays locked while frames are slow — it grows by GBs within
  // minutes and the tab is OOM-killed (reproduced on the pre-terrain base build too) — so release the lock here.
  // Losing the lock opens the menu again (as Esc does in a real browser); Esc closes it without re-locking.
  info.relocked = await a.evaluate(() => { const locked = !!document.pointerLockElement; document.exitPointerLock(); return locked; });
  await sleep(400);
  if ((await state(a)).gameplay.menuOpen) { await a.keyboard.press('Escape'); await sleep(300); }
  check('pointer released, menu closed, input back', !(await state(a)).gameplay.menuOpen && (await state(a)).inputEnabled && !(await a.evaluate(() => !!document.pointerLockElement)));

  // ---------------- exit through the lobby door with E
  await a.evaluate(() => window.__game.leaveRoom()); await a.evaluate(() => window.__game.exitBuilding());
  check('A outside again', await waitFor(async () => (await state(a)).interior === null && (await state(a)).scene === 'exterior:ucla', 5000), (await state(a)).scene);
  await b.evaluate(() => window.__game.exitBuilding());
  await waitFor(async () => (await state(b)).interior === null, 5000);

  // ---------------- bus to the Rose Bowl
  const stop = await a.evaluate(() => window.__game.game.zoneData('ucla').busStops.find((s) => s.name === 'UCLA Gateway Plaza'));
  await a.evaluate(([x, z]) => window.__game.teleport(x, z), stop.pos);
  check('bus stop focus', await waitFor(async () => (await state(a)).focus?.kind === 'busStop', 6000), (await state(a)).focus);
  info.busPrompt = (await state(a)).focus?.prompt;
  check('rideBus refused away from... (bus appears at stop)', await waitFor(async () => (await state(a)).bus.busVisible, 40000), (await state(a)).bus);
  await waitFor(async () => (await state(a)).bus.phase === 'dwell' || (await state(a)).bus.phase === 'waiting' || (await state(a)).bus.phase === 'stopped', 40000);
  info.busAtStop = (await state(a)).bus;
  await a.evaluate(() => window.__game.look(0.8, 0.3, 12));
  await shot(a, '20-bus-stop');
  await a.keyboard.press('KeyE');
  // E opens the destination picker (bus/picker.ts): search for the Rose Bowl, Enter rides
  check('bus picker opens', await waitFor(async () => (await state(a)).bus.pickerOpen, 5000), (await state(a)).bus);
  await a.keyboard.type('rose bowl'); await a.keyboard.press('Enter');
  check('riding (anim bus)', await waitFor(async () => { const s = await state(a); return s.bus.riding && s.anim === 'bus'; }, 45000), await state(a).then((s) => [s.bus, s.anim, s.scene]));
  await waitFor(async () => (await state(a)).scene !== 'exterior:ucla', 5000); await shot(a, '21-bus-ride');
  check('A arrives at the Rose Bowl', await waitFor(async () => { const s = await state(a); return s.zone === 'rosebowl' && !s.bus.riding && s.scene === 'exterior:rosebowl'; }, 40000), await state(a).then((s) => [s.zone, s.scene, s.bus]));
  check('B (ucla) hidden from A (rosebowl)', await waitFor(async () => (await state(a)).counts.remoteVisible === 0, 5000));
  await a.evaluate(() => window.__game.look(0, 0.35, 14));
  await shot(a, '22-rosebowl-arrival');
  await b.evaluate(() => window.__game.rideBus('rosebowl', true));
  check('B in rosebowl visible to A', await waitFor(async () => (await state(a)).counts.remoteVisible === 1, 15000), (await state(a)).counts);
  // walk into the bowl through a tunnel with the keyboard (from the arrival plaza towards the field centre)
  const st = await a.evaluate(() => window.__game.roseBowl.stadium.model.f);
  info.stadiumFrame = st;
  // `until`: an optional condition that ends the walk (checked every step, besides the distance and the time limit)
  const walkToward = async (tx, tz, ms, near = 6, sprint = true, until = null) => {
    const t0 = Date.now();
    // face the target before the first step (W is camera-relative)
    await a.evaluate(([x, z]) => { const g = window.__game, p = g.game.player.position; g.look(Math.atan2(-(x - p.x), -(z - p.z)), 0.3, 8); }, [tx, tz]);
    await a.keyboard.down('KeyW'); if (sprint) await a.keyboard.down('ShiftLeft');
    while (Date.now() - t0 < ms) {
      const d = await a.evaluate(([x, z]) => { const g = window.__game, p = g.game.player.position; const dx = x - p.x, dz = z - p.z; g.look(Math.atan2(-dx, -dz), 0.3, 8); return Math.hypot(dx, dz); }, [tx, tz]);
      if (d < near || (until && await until())) break;
      await sleep(250);
    }
    await a.keyboard.up('KeyW'); await a.keyboard.up('ShiftLeft'); await sleep(300);
  };
  // The stadium MODEL (world/landmarks: rose_bowl.glb): an open concourse under its upper rows with the Court of
  // Champions wall across it at the south end (a straight line from the plaza at the field no longer funnels into a
  // tunnel), and a field wall all round (no stair from the field up into the rows; the aisles start at row 1).
  // So the route is the one a visitor takes, on foot all the way: the south gate tunnel along its own centre line
  // (the manifest's `tunnels`), out onto the cross-aisle, a few metres along it, UP the rows — from row 41 on they
  // are the model's second layer, carried over the concourse — and then down the rows onto the field (9 m aside of
  // the tunnel: the players' tunnel is cut through the front rows on its line).
  // Without the model (procedural bowl, field at the ground): straight in, then up a stairway from the field.
  const route = await a.evaluate(() => {
    const s = window.__game.roseBowl.stadium, m = s.model, t = s.landmark?.tunnels?.[0];
    if (!t) return { start: m.toWorld(m.f.A + 12, 0), via: [] };
    const l = Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]), dx = (t.b[0] - t.a[0]) / l, dz = (t.b[1] - t.a[1]) / l;
    const at = (d, off = 0) => [t.a[0] + dx * d - dz * off, t.a[1] + dz * d + dx * off];
    return { start: at(l + 10), via: [at(l - 3), at(l / 2), at(-1.4), at(-1.4, 9)], up: at(26, 9), groundY: s.groundY };
  });
  // the bowl stands on a levelled terrain pad: heights are relative to its field (0 in a flat world)
  info.stadiumBaseY = await a.evaluate(() => window.__game.roseBowl.stadium.baseY || 0);
  const where = () => state(a).then((s) => ({ pos: s.position, near: s.nearBuilding, groundY: s.groundY }));
  const lookAtCentre = () => a.evaluate(([cx, cz]) => { const g = window.__game, p = g.game.player.position; g.look(Math.atan2(-(cx - p.x), -(cz - p.z)), 0.3, 6); }, [st.cx, st.cz]);
  const ontoField = async (extra) => {
    await walkToward(st.cx, st.cz, 60000);
    info.inBowl = await where();
    check('A walked through the tunnel onto the field', extra.ok && /On the field/.test(info.inBowl.near || ''), { ...info.inBowl, ...extra });
    await a.evaluate(() => window.__game.look(0.4, 0.2, 10));
    await shot(a, '23-rosebowl-field');
    await a.evaluate(() => window.__game.look(0.4, 0.75, 70));
    await shot(a, '24-rosebowl-bowl-high');
  };
  await a.evaluate(([x, z]) => window.__game.teleport(x, z), route.start);
  if (route.via.length) {
    // (walking, not sprinting: at 2 fps a sprinting frame is longer than the corridor is wide)
    const legs = [];
    // the leg out of the tunnel (via[2], 1.4 m past its end; legs[2] is what the check below reads) ends ON the rows
    // beyond it: by what the HUD says, not by a time or a 2 m radius (below 1 fps a walk that stops 2 m short of a
    // point 1.4 m past the tunnel's end is still inside the tunnel). (This rule sat on the LAST leg, via[3] — 9 m along
    // the rows — so the exit leg still stopped on the 2 m radius and failed the check in 2 of 2 runs at 83e3309.)
    const onRows = async () => /Row/.test((await state(a)).nearBuilding || '');
    for (const [i, p] of route.via.entries()) { const exit = i === 2; await walkToward(p[0], p[1], exit ? 120000 : 45000, exit ? 0.5 : 2, false, exit ? onRows : null); legs.push(await state(a).then((s) => ({ near: s.nearBuilding, y: +(s.position.y - route.groundY).toFixed(2) }))); }
    info.tunnelWalk = legs;
    // up the rows from the cross-aisle, on foot
    await walkToward(route.up[0], route.up[1], 45000, 2.5, false);
    info.inStands = await where();
    // well above the cross-aisle (which is at the stadium's ground, 8.4 m over the field): on the rows over the concourse
    check('A climbed the stairs into the stands', info.inStands.groundY - route.groundY > 4 && info.inStands.groundY - info.stadiumBaseY > 2 && /Row|Rim/.test(info.inStands.near || ''), { ...info.inStands, aboveStadiumGround: +(info.inStands.groundY - route.groundY).toFixed(2) });
    await lookAtCentre();
    await shot(a, '25-rosebowl-stands-view');
    // in the middle of the tunnel the walker was at grade under the rows it carries, and the HUD said so; it came out
    // at the cross-aisle (at 2 fps a frame can carry it a row or two past the 2 m wide aisle before the walk stops)
    await ontoField({ ok: /Gate tunnel/.test(legs[1].near || '') && Math.abs(legs[1].y) < 0.1 && Math.abs(legs[2].y) < 1.5 && /Row/.test(legs[2].near || ''), tunnelWalk: legs });
  } else {
    await ontoField({ ok: true });
    // up a stairway into the stands, on foot
    // Segment 12 is a stairway. Walk to its foot first and then straight up it: since the world has real heights
    // the player follows the ground and can no longer hop 1.3 m up the SIDE of a stair flight (climb rule in
    // player/controller.ts), so the route is the one a person would take.
    const [front, top, seat] = await a.evaluate(() => { const m = window.__game.roseBowl.stadium.model, phi = (12 / 192) * Math.PI * 2; const at = (t) => m.toWorld(m.a(t) * Math.cos(phi), m.b(t) * Math.sin(phi)); return [at(-0.45), at(0.03), at(0.55)]; });
    await walkToward(front[0], front[1], 60000, 2.5); // a spot on the field well in front of the 2.6 m wide flight, on its axis
    await walkToward(top[0], top[1], 60000);          // to the foot of the flight, lined up with it
    await walkToward(seat[0], seat[1], 60000);
    info.inStands = await where();
    check('A climbed the stairs into the stands', info.inStands.groundY - info.stadiumBaseY > 2 && /Row|Rim/.test(info.inStands.near || ''), info.inStands);
    await lookAtCentre();
    await shot(a, '25-rosebowl-stands-view');
  }
  // return bus
  const rstop = await a.evaluate(() => window.__game.game.zoneData('rosebowl').busStops.find((s) => s.id.startsWith('synthetic/')));
  await a.evaluate(([x, z]) => window.__game.teleport(x, z), rstop.pos);
  check('return stop focus', await waitFor(async () => (await state(a)).focus?.kind === 'busStop', 6000), (await state(a)).focus);
  info.returnPrompt = (await state(a)).focus?.prompt;
  await a.evaluate(() => window.__game.look(0.5, 0.3, 12)); await shot(a, '26-rosebowl-return-stop');
  await a.keyboard.press('KeyE');
  await waitFor(async () => (await state(a)).bus.pickerOpen, 5000);
  await a.keyboard.type('ucla'); await a.keyboard.press('Enter');
  check('A back at UCLA', await waitFor(async () => { const s = await state(a); return s.zone === 'ucla' && !s.bus.riding && s.scene === 'exterior:ucla'; }, 90000), await state(a).then((s) => [s.zone, s.scene, s.bus]));
  const back = (await state(a)).position;
  check('returned next to the boarding stop', Math.hypot(back.x - stop.pos[0], back.z - stop.pos[1]) < 25, [back, stop.pos]);
  info.fpsA = (await state(a)).fps; info.finalCounts = (await state(a)).counts;

  // ---------------- phone viewport with touch controls (offline rush fallback too)
  const ph = await open('Phone', '#ffd100', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, '?aa=0&res=0.6&round=60000&inter=2000');
  await sleep(1500);
  check('touch controls shown', await ph.evaluate(() => !!document.getElementById('touch-stick') && document.getElementById('touch-stick').getBoundingClientRect().width > 0));
  await shot(ph, '30-phone-exterior');
  await ph.evaluate(() => window.__game.enterRoom('MOORE-100')); await sleep(1500);
  await ph.evaluate(() => window.__game.look(0, 0.15, 4.5));
  await shot(ph, '31-phone-classroom');
  await ph.evaluate(() => window.__game.game.bus.emit('ui:map', { open: true })); await shot(ph, '32-phone-map');
  await ph.close();

  // ---------------- offline fallback: same mode locally (no server reachable: file served by vite preview is not needed, block /ws)
  const offCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const off = await offCtx.newPage(); watch(off, 'Offline');
  await off.routeWebSocket(/\/ws/, (ws) => ws.close());
  await off.goto(BASE + '/?aa=0&res=0.6&round=60000&inter=1500');
  await off.evaluate(() => window.__game.ready); await off.evaluate(() => window.__game.start('Solo', '#888888'));
  await sleep(1500);
  await off.evaluate(() => window.__game.gameplay.rush.join());
  check('offline rush starts', await waitFor(async () => { const r = (await state(off)).gameplay.rush; return !r.online && !!r.targetId; }, 8000), (await state(off)).gameplay.rush);
  const offT = (await state(off)).gameplay.rush.targetId;
  await off.evaluate((id) => window.__game.enterRoom(id), offT);
  check('offline rush win', await waitFor(async () => (await state(off)).gameplay.rush.myScore > 0, 6000), (await state(off)).gameplay.rush);
  await shot(off, '33-offline-rush');
  await offCtx.close();

  const offlineNoise = (e) => /Offline: .*(WebSocket|ws)/i.test(e) || /GPU stall due to ReadPixels/.test(e); // the latter is caused by page.screenshot()
  info.errors = errors.filter((e) => !offlineNoise(e));
  check('no console errors/warnings', info.errors.length === 0, info.errors.slice(0, 10));
  await browser.close();
  const failed = Object.entries(checks).filter(([, v]) => v !== 'ok');
  console.log(JSON.stringify({ checks, info, passed: Object.keys(checks).length - failed.length, failed: failed.length }, null, 1));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
