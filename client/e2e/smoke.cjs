// Headless smoke test (not part of `npm test`): needs a built client served at
// BASE (default http://127.0.0.1:4173, i.e. `npm run preview`) and the globally
// installed Playwright. Usage: node e2e/smoke.cjs [zone]
// Writes screenshots to .shots/ and prints a JSON report; exits 1 on failure.
const { chromium } = require('playwright');
const path = require('path');

const BASE = (process.env.BASE || 'http://127.0.0.1:4173') + (process.env.QUERY || '');
const SHOTS = path.join(__dirname, '..', '.shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [], warnings = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); else if (m.type() === 'warning') warnings.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const report = { checks: {}, fps: {} };
  const check = (name, ok, detail) => { report.checks[name] = ok ? 'ok' : `FAIL ${detail ?? ''}`; };
  const shot = async (name) => { await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const state = () => page.evaluate(() => window.__game.getState());
  const sampleFps = async (ms = 2500) => { await sleep(ms); return (await state()).fps; };

  const t0 = Date.now();
  await page.goto(BASE, { waitUntil: 'load' });
  await page.evaluate(() => window.__game.ready);
  report.loadMs = Date.now() - t0;
  await sleep(1500);
  await shot('01-start');
  let s = await state();
  check('world loaded', s.counts.buildings > 0, JSON.stringify(s.counts));
  check('attribution visible', await page.locator('#attribution').isVisible());
  report.fixture = s.fixture; report.counts = s.counts;

  // start through the real UI
  await page.fill('#player-name', 'Smoke Tester');
  await page.click('#play');
  await sleep(1200);
  s = await state();
  check('started', s.started && s.inputEnabled);
  const spawn = s.position;
  report.fps.spawn = await sampleFps();
  await shot('02-spawn');

  // walk forward with the keyboard
  await page.keyboard.down('KeyW'); await sleep(1500);
  const walking = await state();
  await page.keyboard.up('KeyW');
  check('walk moves player', Math.hypot(walking.position.x - spawn.x, walking.position.z - spawn.z) > 2, JSON.stringify([spawn, walking.position]));
  check('walk anim', walking.anim === 'walk', walking.anim);
  await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW'); await sleep(1200);
  const running = await state();
  check('run anim', running.anim === 'run', running.anim);
  await shot('03-running');
  await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
  await page.keyboard.press('Space'); await sleep(250);
  check('jump', (await state()).position.y > 0.3);
  await sleep(900);

  // mouse look (drag fallback, pointer lock is unavailable headless)
  const yaw0 = (await state()).camera.yaw;
  await page.mouse.move(640, 360); await page.mouse.down(); await page.mouse.move(840, 380, { steps: 8 }); await page.mouse.up();
  await sleep(200);
  check('mouse look', Math.abs((await state()).camera.yaw - yaw0) > 0.2);

  // collision: run into the nearest building entrance from outside, must stay outside
  const probe = await page.evaluate(() => {
    const g = window.__game.game, ext = g.exterior();
    const door = ext.doors.find((d) => d.enterable) || ext.doors[0];
    if (!door) return null;
    const f = door.frame;
    window.__game.teleport(f.x + f.nx * 6, f.z + f.nz * 6);
    window.__game.look(Math.atan2(f.nx, f.nz), 0.25, 9); // face the door (moving along -normal)
    return { name: door.building.name, f, index: door.buildingIndex };
  });
  if (probe) {
    await sleep(300);
    await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW');
    // run until the wall stops us (frame rate independent)
    for (let i = 0, last = null; i < 40; i++) {
      await sleep(400);
      const p = (await state()).position;
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < 0.02) break;
      last = p;
    }
    await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
    await sleep(300);
    s = await state();
    const inside = await page.evaluate(() => { const g = window.__game.game; const p = g.state.pos; return g.exterior().collider.polyAt(p[0], p[2]); });
    const side = (s.position.x - probe.f.x) * probe.f.nx + (s.position.z - probe.f.z) * probe.f.nz;
    check('collision blocks building', inside === -1 && side > 0.3 && side < 0.6, JSON.stringify({ inside, side }));
    check('entrance prompt', !!s.focus && s.focus.kind === 'entrance', JSON.stringify(s.focus));
    report.prompt = await page.locator('#prompt').innerText().catch(() => null);
    await shot('04-entrance');
    await page.keyboard.press('KeyE'); await sleep(400);
    report.toastAfterE = await page.locator('.toast').last().innerText().catch(() => null);
  }

  // bus stop
  const bus = await page.evaluate(() => {
    const z = window.__game.game.currentZone(); const b = z.busStops[0]; if (!b) return null;
    window.__game.teleport(b.pos[0] + 1.5, b.pos[1] + 1.5); window.__game.look(0.6, 0.3, 10); return b.name;
  });
  if (bus) { await sleep(600); s = await state(); check('bus stop prompt', !!s.focus && s.focus.kind === 'busStop', JSON.stringify(s.focus)); await shot('05-busstop'); }

  // overview shots
  await page.evaluate(() => { const z = window.__game.game.currentZone(); window.__game.teleport(z.spawn[0], z.spawn[1]); window.__game.look(0.5, 0.75, 55); });
  report.fps.overview = await sampleFps();
  await shot('06-overview');
  await page.evaluate(() => window.__game.look(2.4, 0.12, 6));
  report.fps.street = await sampleFps(2000);
  await shot('07-street');

  // chat (offline echo or server echo)
  await page.keyboard.press('Enter'); await sleep(150);
  check('chat input opens', await page.locator('#chat-input').isVisible());
  await page.keyboard.type('hello campus'); await page.keyboard.press('Enter'); await sleep(500);
  check('chat line shown', (await page.locator('#chat-log').innerText()).includes('hello campus'));
  check('input restored after chat', (await state()).inputEnabled);

  // FPS toggle + map + waypoint
  await page.keyboard.press('F3'); await sleep(300);
  check('fps display', /fps/.test(await page.locator('.hud-fps').innerText()));
  await page.keyboard.press('KeyM'); await sleep(700);
  check('map opens', await page.locator('#fullmap').isVisible());
  const items = await page.locator('.fullmap-item').count();
  report.mapItems = items;
  if (items) {
    const first = (await page.locator('.fullmap-item').first().innerText()).trim();
    await page.fill('#map-search', first.slice(0, 5));
    await sleep(200);
    report.mapFiltered = await page.locator('.fullmap-item').count();
    await page.locator('.fullmap-item').first().click(); await sleep(500);
    s = await state();
    check('waypoint set from list', !!s.waypoint, JSON.stringify(s.waypoint));
  }
  await shot('08-map');
  await page.keyboard.press('Escape'); await sleep(300);
  check('map closes', !(await page.locator('#fullmap').isVisible()));
  await sleep(500);
  await shot('09-waypoint');

  // zone switch
  const other = process.argv[2] || 'rosebowl';
  const t1 = Date.now();
  s = await page.evaluate((id) => window.__game.setZone(id), other);
  report.zoneSwitchMs = Date.now() - t1;
  check('zone switch', s.zone === other && s.scene === 'exterior:' + other, s.scene);
  report.otherCounts = s.counts;
  await page.evaluate(() => window.__game.look(0, 0.5, 40));
  report.fps.otherZone = await sampleFps();
  await shot('10-' + other);
  await page.evaluate(() => window.__game.look(0, 0.15, 7));
  await sleep(600);
  await shot('11-' + other + '-ground');

  s = await state();
  report.final = { net: s.net, drawCalls: s.counts.drawCalls, triangles: s.counts.triangles };
  report.wsErrors = errors.filter((e) => /WebSocket/.test(e)).length;
  for (let i = errors.length - 1; i >= 0; i--) if (/WebSocket/.test(errors[i]) && s.net.status !== 'online') errors.splice(i, 1);
  report.errors = errors; report.warnings = warnings.slice(0, 10);
  await browser.close();
  const failed = Object.values(report.checks).filter((v) => v !== 'ok').length;
  console.log(JSON.stringify(report, null, 1));
  process.exit(failed || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
