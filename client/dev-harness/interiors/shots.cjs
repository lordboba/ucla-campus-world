// Playwright walk-through of the interiors slice against the dev harness.
// Usage (from client/): npx vite --port 5391 &  then  node dev-harness/interiors/shots.cjs
const { chromium } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:5391';
const SHOTS = path.join(__dirname, '..', '..', '.shots', 'interiors');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = []; let failed = 0;
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|ws:\/\/|ERR_CONNECTION|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(BASE + '/dev-harness/interiors/index.html?res=1');
  await page.evaluate(() => window.__intReady.then(() => true));
  await page.evaluate(() => window.__game.start('Shots', '#ffd100'));
  await sleep(800);
  const shot = async (name, ms = 900) => { await sleep(ms); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const st = () => page.evaluate(() => ({ ...window.__int.describe(), s: (({ interior, room, floor, indoorLabel, pos, zone }) => ({ interior, room, floor, indoorLabel, pos: [...pos], zone }))(window.__game.game.state), scene: window.__game.game.scenes.current.id, focus: window.__game.game.interactions.focus?.prompt ?? null, fps: window.__game.game.loop.fps }));
  const cam = (yaw, pitch, dist) => page.evaluate(([y, p, d]) => { const pl = window.__game.game.player; pl.face(y); pl.camPitch = p; pl.camDist = d; }, [yaw, pitch, dist]);
  const tp = (x, z) => page.evaluate(([x, z]) => window.__game.game.teleport(x, z), [x, z]);

  // ---- 1. enter Boelter Hall through its real entrance interactable (E) ----
  const ent = await page.evaluate(() => {
    const g = window.__game.game;
    const it = [...g.interactions.all()].find((i) => i.kind === 'entrance' && i.data.building.name === 'Boelter Hall' && i.data.entranceIndex === 2);
    g.teleport(it.x, it.z);
    return { x: it.x, z: it.z, id: it.id, count: [...g.interactions.all()].filter((i) => i.kind === 'entrance').length };
  });
  await sleep(300);
  let s = await st();
  check('entrance prompt in reach', /Enter Boelter Hall/.test(s.focus || ''), s.focus);
  await page.keyboard.press('KeyE');
  await sleep(500);
  s = await st();
  check('E enters the building', s.inside && s.s.interior === 'relation/6287582' && s.scene === 'interior:relation/6287582' && s.s.floor === 1, JSON.stringify(s.s));
  check('Boelter plan has floors 1..9 and 57 classrooms', s.floors.join() === '1,2,3,4,5,6,7,8,9' && s.classroomsInBuilding === 57, `${s.floors} / ${s.classroomsInBuilding}`);
  await cam(-Math.PI / 2, 0.22, 4.5);
  await shot('01-lobby');
  await tp(-6, 0); await cam(-Math.PI / 2, 0.12, 3.2);
  await shot('02-lobby-boards');

  // ---- 2. walk with the keyboard into the corridor; collisions keep us inside ----
  await page.mouse.click(640, 400);
  await page.keyboard.down('KeyW'); await page.waitForFunction(() => window.__game.game.state.pos[0] > 4, null, { timeout: 20000 }).catch(() => {}); await page.keyboard.up('KeyW');
  s = await st();
  check('walking east moves the player into the corridor', s.s.pos[0] > 1 && Math.abs(s.s.pos[2]) < 1.5, JSON.stringify(s.s.pos));
  await page.keyboard.down('KeyA'); await sleep(3000); await page.keyboard.up('KeyA');
  s = await st();
  check('corridor walls stop the player', Math.abs(s.s.pos[2]) <= 1.8 - 0.39 || s.s.pos[2] < -1.8, JSON.stringify(s.s.pos));

  // ---- 3. elevator: floor picker → floor 3 ----
  await tp(3.6, 1.1); await sleep(250);
  s = await st();
  check('elevator prompt', /Elevator/.test(s.focus || ''), s.focus);
  await page.keyboard.press('KeyE'); await sleep(300);
  s = await st();
  check('floor picker opens and blocks input', s.pickerOpen && !(await page.evaluate(() => window.__game.game.input.enabled)));
  await shot('03-floor-picker', 300);
  await page.click('[data-testid="floor-picker"] button[data-floor="3"]');
  await sleep(500);
  s = await st();
  check('picked floor 3', s.floor === 3 && s.s.floor === 3 && Math.abs(s.s.pos[1] - 8) < 0.01 && !s.pickerOpen && s.classroomsOnFloor === 10, JSON.stringify(s.s));
  check('input restored after picker', await page.evaluate(() => window.__game.game.input.enabled));
  await tp(4.5, 0); await cam(-Math.PI / 2, 0.1, 3.5);
  await shot('04-corridor-doors');
  await tp(12, 0.6); await cam(-Math.PI / 2 + 0.75, 0.05, 2.6);
  await shot('05-door-signs');

  // ---- 4. stairs ----
  await tp(1.7, -2.2); await sleep(250);
  s = await st();
  check('stairs-up prompt', /Stairs up to Floor 4/.test(s.focus || ''), s.focus);
  await page.keyboard.press('KeyE'); await sleep(400);
  s = await st();
  check('stairs go up one floor', s.floor === 4 && Math.abs(s.s.pos[1] - 12) < 0.01, JSON.stringify(s.s));
  await tp(3.1, -2.2); await sleep(250);
  await page.keyboard.press('KeyE'); await sleep(400);
  s = await st();
  check('stairs go down one floor', s.floor === 3, String(s.floor));
  await tp(2.4, -1.0); await cam(0, 0.15, 3.4);
  await shot('06-stairs');

  // ---- 5. classroom BOELTER-3400 through its door ----
  const door = await page.evaluate(() => { const g = window.__game.game; const it = [...g.interactions.all()].find((i) => i.kind === 'int:door' && i.data.spot.door.key === 'BOELTER-3400'); g.teleport(it.x, it.z); return { x: it.x, z: it.z, prompt: it.prompt }; });
  await sleep(250);
  s = await st();
  check('classroom door prompt shows number, capacity, type', s.focus === 'Enter room 3400 (174 seats · Classroom)', s.focus);
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => window.__int.describe().room?.photosLoaded === 1, null, { timeout: 8000 }).catch(() => {});
  s = await st();
  check('entered classroom', s.s.room === 'BOELTER-3400' && s.scene === 'room:BOELTER-3400' && s.s.interior === 'relation/6287582', JSON.stringify(s.s));
  check('auditorium layout with 174 seats and 1 photo texture loaded', s.room.kind === 'auditorium' && s.room.seats === 174 && s.room.photos === 1 && s.room.photosLoaded === 1, JSON.stringify(s.room));
  await cam(0, 0.25, 4.6);
  await shot('07-classroom-from-door');
  await tp(1.5, 3.2); await cam(Math.PI / 2 - 0.25, 0.02, 3.6);
  await shot('08-classroom-photo-wall');
  await tp(-2, 3.4); await cam(-Math.PI / 2 + 0.2, 0.02, 3.2);
  await shot('09-classroom-plaque');
  await tp(0, 1.4); await cam(Math.PI, 0.3, 4.2);
  await shot('10-classroom-seats');
  // tiers raise the player
  const y0 = (await st()).s.pos[1];
  await tp(-6.5, 16); await sleep(300);
  const y1 = (await st()).s.pos[1];
  check('tiered floor raises the player towards the back', y0 === 0 && y1 > 1, `${y0} -> ${y1}`);
  // photo viewer
  await page.keyboard.press('KeyP'); await sleep(600);
  s = await st();
  const img = await page.evaluate(() => { const i = document.querySelector('[data-testid="photo-viewer"] img'); return i ? { src: i.getAttribute('src'), w: i.naturalWidth } : null; });
  check('P opens the photo viewer with the real photo', s.viewerOpen && img && img.src === 'photos/BOELTER-3400-1.webp' && img.w > 0, JSON.stringify(img));
  await shot('11-photo-viewer', 300);
  await page.keyboard.press('Escape'); await sleep(200);
  s = await st();
  check('Esc closes the viewer and input is restored', !s.viewerOpen && await page.evaluate(() => window.__game.game.input.enabled));
  // leave through the door
  await page.evaluate(() => { const g = window.__game.game; const it = [...g.interactions.all()].find((i) => i.kind === 'room:exit'); g.teleport(it.x, it.z); });
  await sleep(250); await page.keyboard.press('KeyE'); await sleep(400);
  s = await st();
  check('leaving returns to the corridor in front of the door', s.scene === 'interior:relation/6287582' && s.s.room === null && s.room === null && Math.abs(s.s.pos[0] - door.x) < 0.5 && s.floor === 3, JSON.stringify(s.s));
  const tex = await page.evaluate(() => window.__game.game.renderer.info.memory.textures);

  // ---- 6. exit to the entrance used ----
  await page.evaluate(() => window.__int.setFloor(1));
  await page.evaluate(() => { const g = window.__game.game; const its = [...g.interactions.all()].filter((i) => i.kind === 'int:exit'); const e = window.__int.currentPlan.exits; const it = its.find((i) => i.data.spot.exit.index === (2 % e.length)); g.teleport(it.x, it.z); });
  await sleep(250);
  s = await st();
  check('exit prompt', s.focus === 'Exit to campus', s.focus);
  await page.keyboard.press('KeyE'); await sleep(600);
  s = await st();
  const d = Math.hypot(s.s.pos[0] - ent.x, s.s.pos[2] - ent.z);
  check('exit returns to the entrance used', s.scene === 'exterior:ucla' && s.s.interior === null && s.s.floor === null && !s.inside && d < 3, `d=${d.toFixed(2)} ${JSON.stringify(s.s)}`);
  check('interior scenes are unregistered after leaving', await page.evaluate(() => window.__game.game.scenes.ids().join()) === 'exterior:ucla');
  await cam(0, 0.3, 9); await shot('12-back-outside', 1200);

  // ---- 7. other room types (API shortcuts) ----
  const visit = async (id, name, view) => {
    const ok = await page.evaluate((id) => window.__int.enterRoom(id), id);
    await page.waitForFunction(() => { const r = window.__int.describe().room; return r && r.photosLoaded + r.photosFailed === r.photos; }, null, { timeout: 8000 }).catch(() => {});
    if (view) await view();
    await shot(name);
    const r = await st();
    return { ok, ...r };
  };
  const pick = await page.evaluate(() => {
    const cs = window.__campus.classrooms;
    const sem = cs.find((c) => c.type === 'Seminar Room' && c.photos.length && c.capacity <= 20);
    const desk = cs.find((c) => c.type === 'Classroom' && c.photos.length && c.capacity >= 40 && c.capacity <= 60);
    const big = cs.reduce((a, b) => ((b.capacity || 0) > (a.capacity || 0) ? b : a));
    const nophoto = cs.find((c) => !c.photos.length && c.buildingCode === 'FRANZ');
    const approx = cs.find((c) => window.__campus.approximate.has(c.id));
    return { sem: [sem.id, sem.capacity], desk: [desk.id, desk.capacity], big: [big.id, big.capacity], nophoto: nophoto.id, approx: approx.id };
  });
  s = await visit(pick.sem[0], '13-seminar-room', async () => { await cam(0.5, 0.3, 4.2); });
  check(`seminar room ${pick.sem[0]}`, s.ok && s.room.kind === 'seminar' && s.room.seats === pick.sem[1] && s.room.photosLoaded === 1 && s.s.room === pick.sem[0], JSON.stringify(s.room));
  s = await visit(pick.desk[0], '14-desks-room', async () => { await cam(0.35, 0.3, 4.4); });
  check(`desk classroom ${pick.desk[0]}`, s.ok && s.room.kind === 'desks' && s.room.seats === pick.desk[1] && s.room.photosLoaded === 1, JSON.stringify(s.room));
  s = await visit(pick.big[0], '15-largest-hall', async () => { await cam(0, 0.3, 4.6); });
  check(`largest hall ${pick.big[0]} (${pick.big[1]} seats)`, s.ok && s.room.kind === 'auditorium' && s.room.seats === pick.big[1], JSON.stringify(s.room));
  const fpsHall = (await st()).fps;
  s = await visit(pick.nophoto, '16-no-photo-room', async () => { await page.evaluate(() => { const l = window.__int.currentRoom.layout; window.__game.game.teleport(l.width / 2 - 1.5, 2.2); }); await cam(Math.PI / 2 - 0.3, 0.05, 3.4); });
  check(`room without photo ${pick.nophoto}: placard, derived capacity`, s.ok && s.room.photos === 0 && s.room.capacityKnown === false && s.room.seats >= 16 && await page.evaluate(() => !!window.__int.currentRoom.scene.getObjectByName('no-photo-placard')), JSON.stringify(s.room));
  await page.keyboard.press('KeyP'); await shot('17-no-photo-viewer', 400); await page.keyboard.press('KeyP');
  s = await visit(pick.approx, '18-standin-host-room', async () => { await page.evaluate(() => { window.__game.game.teleport(-1, 2.6); }); await cam(-Math.PI / 2 + 0.25, 0.02, 3); });
  check(`stand-in hosted room ${pick.approx}`, s.ok && s.s.room === pick.approx && s.inside, JSON.stringify(s.s));

  // ---- 8. a building without classrooms (house): lobby + generic rooms, entered via E ----
  await page.evaluate(() => window.__int.exitBuilding());
  const house = await page.evaluate(() => {
    const g = window.__game.game, z = g.currentZone();
    const b = z.buildings.find((x) => x.kind === 'house' && window.__isEnterable(x));
    const ok = window.__int.enterBuilding(b.id, 0);
    return { ok, id: b.id, levels: b.levels };
  });
  s = await st();
  check('house without classrooms is enterable: lobby + generic rooms', house.ok && s.s.interior === house.id && s.classroomsInBuilding === 0 && s.doorsOnFloor >= 2, JSON.stringify({ house, doors: s.doorsOnFloor, floors: s.floors }));
  await cam(-Math.PI / 2, 0.25, 4.5); await shot('19-house-lobby');
  const gkey = await page.evaluate(() => { const g = window.__game.game; const it = [...g.interactions.all()].find((i) => i.kind === 'int:door'); g.teleport(it.x, it.z); return it.data.spot.door.key; });
  await sleep(250); await page.keyboard.press('KeyE'); await sleep(400);
  s = await st();
  check('generic room is walk-in and leaves state.room null', s.scene === 'room:' + gkey && s.s.room === null && s.room && s.room.photos === 0, JSON.stringify(s.room));
  await cam(0.4, 0.35, 4); await shot('20-generic-room');
  // zone switch while indoors cleans up
  await page.evaluate(() => window.__game.game.setZone('ucla'));
  await sleep(300);
  s = await st();
  check('external scene switch resets indoor state', !s.inside && s.s.interior === null && s.s.room === null && await page.evaluate(() => window.__game.game.scenes.ids().join()) === 'exterior:ucla' && await page.evaluate(() => document.querySelector('[data-testid="indoor-chip"]').classList.contains('hidden')));
  const tex2 = await page.evaluate(() => window.__game.game.renderer.info.memory.textures);
  check('textures are released after leaving (no leak across 7 rooms)', tex2 <= tex + 2, `${tex} -> ${tex2}`);

  // ---- 9. every enterable building can be entered & left (sampled 40) and timing ----
  const sweep = await page.evaluate(() => {
    const g = window.__game.game, z = g.currentZone();
    const bs = z.buildings.filter(window.__isEnterable); let bad = [], t0 = performance.now(), n = 0;
    for (let i = 0; i < bs.length; i += Math.ceil(bs.length / 40)) {
      const b = bs[i]; n++;
      if (!window.__int.enterBuilding(b.id, b.entrances.length - 1) || g.state.interior !== b.id) bad.push(b.id + ' enter');
      if (!window.__int.exitBuilding() || g.state.interior !== null || g.scenes.current.id !== 'exterior:ucla') bad.push(b.id + ' exit');
    }
    return { n, bad, ms: Math.round((performance.now() - t0) / n) };
  });
  check(`sampled ${sweep.n} buildings enter + exit (${sweep.ms} ms each)`, sweep.bad.length === 0, sweep.bad.join(', '));

  // ---- 10. frame rate + phone viewport ----
  await page.evaluate(() => window.__int.enterRoom('BOELTER-3400'));
  await sleep(2500);
  const fpsRoom = (await st()).fps;
  await page.evaluate(() => window.__int.leaveRoom());
  await sleep(2500);
  const fpsCorr = (await st()).fps;
  results.push(`INFO fps (software WebGL, 1280x720): corridor ${fpsCorr.toFixed(0)}, 174-seat hall ${fpsRoom.toFixed(0)}, largest hall ${fpsHall.toFixed(0)}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__int.enterRoom('BOELTER-3400'));
  await cam(0, 0.25, 4.6); await shot('21-phone-classroom', 1200);
  await page.evaluate(() => window.__int.openPhoto(0)); await shot('22-phone-viewer', 500);
  await page.evaluate(() => { window.__int.closeOverlays(); window.__int.leaveRoom(); window.__int.openFloorPicker(); });
  await shot('23-phone-floor-picker', 500);
  await page.evaluate(() => { window.__int.closeOverlays(); window.__int.exitBuilding(); });

  check('no console errors / page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  console.log(results.join('\n'));
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); console.log(results.join('\n')); process.exit(2); });
