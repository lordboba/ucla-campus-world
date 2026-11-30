// Extra checks: bus dwelling at the stop, walking (real key input) through a tunnel and up the
// field stairs, phone viewport. Usage as shots.cjs.
const { chromium, devices } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:5392';
const SHOTS = path.join(__dirname, '..', '..', '.shots', 'bus-rosebowl');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = [];
  const open = async (opts) => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|Failed to load resource/.test(m.text())) errors.push('console ' + m.text()); });
    await page.goto(BASE + '/dev-harness/bus-rosebowl/index.html?res=1&ride=3');
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(() => window.__game.start('Rider', '#ffd100'));
    return page;
  };
  const st = (page) => page.evaluate(() => { const s = window.__game.getState(); return { zone: s.zone, scene: s.scene, pos: [s.position.x.toFixed(1), s.position.y.toFixed(2), s.position.z.toFixed(1)], bus: s.bus.phase, eta: s.bus.eta, riding: s.bus.riding, groundY: +s.groundY.toFixed(2), near: s.nearBuilding, fps: s.fps }; });
  const page = await open({ viewport: { width: 1280, height: 720 } });

  // 1. bus dwelling at a UCLA stop without pressing E (it must come by itself and leave again)
  await page.evaluate(() => { const g = window.__game, z = g.game.currentZone(); const s = z.busStops.find((b) => /Young Hall/.test(b.name)) || z.busStops[3]; g.teleport(s.pos[0] + 1.5, s.pos[1] - 1); g.look(2.4, 0.28, 13); });
  const phases = new Set();
  for (let i = 0; i < 250; i++) { const s = await st(page); phases.add(s.bus); if (s.bus === 'dwell' && !phases.has('shot')) { phases.add('shot'); await sleep(900); await page.screenshot({ path: path.join(SHOTS, '03-ucla-bus-at-stop.png') }); } if (phases.has('departing') && s.bus === 'away') break; await sleep(200); }
  console.log('phases seen without pressing E', [...phases].join(','), JSON.stringify(await st(page)));

  // 2. Rose Bowl: walk in through the south tunnel with real key input
  await page.evaluate(() => window.__game.rideBus('rosebowl', true));
  const walk = async (label, setup, ms, key = 'KeyW') => {
    await page.evaluate(setup); await sleep(400);
    await page.keyboard.down('ShiftLeft'); await page.keyboard.down(key);
    await sleep(ms);
    await page.keyboard.up(key); await page.keyboard.up('ShiftLeft'); await sleep(300);
    console.log(label, JSON.stringify(await st(page)));
  };
  await walk('ran north from outside the south tunnel (expect: on the field or in tunnel, y 0)', () => { const g = window.__game, m = g.roseBowl.stadium.model, p = m.point(1.12, 0), q = m.point(0, 0); g.teleport(p[0], p[1]); g.look(Math.atan2(-(q[0] - p[0]), -(q[1] - p[1])), 0.3, 6); }, 14000);
  await page.screenshot({ path: path.join(SHOTS, '18-ran-through-tunnel.png') });
  await walk('ran up field stairs + stands (expect groundY well above 1.3)', () => { const g = window.__game, m = g.roseBowl.stadium.model, phi = 12 * Math.PI * 2 / 192, p = m.point(-0.1, phi), q = m.point(0.5, phi); g.teleport(p[0], p[1]); g.look(Math.atan2(-(q[0] - p[0]), -(q[1] - p[1])), 0.3, 7); }, 9000);
  await page.screenshot({ path: path.join(SHOTS, '17-walked-up.png') });
  await walk('ran at the facade from outside (expect near null / outside, y 0)', () => { const g = window.__game, m = g.roseBowl.stadium.model, phi = 30 * Math.PI * 2 / 192, p = m.point(1.1, phi), q = m.point(0.5, phi); g.teleport(p[0], p[1]); g.look(Math.atan2(-(q[0] - p[0]), -(q[1] - p[1])), 0.3, 7); }, 5000);
  await walk('ran from the rim towards the outside (expect still on the rim, y 20.62)', () => { const g = window.__game, m = g.roseBowl.stadium.model, phi = 30 * Math.PI * 2 / 192, p = m.point(0.9, phi), q = m.point(1.5, phi); g.game.player.groundY = 20.62; g.game.player.teleport(p[0], p[1], undefined, 20.62); g.look(Math.atan2(-(q[0] - p[0]), -(q[1] - p[1])), 0.3, 7); }, 5000);
  // return stop with the bus present
  await page.evaluate(() => { const g = window.__game, z = g.game.currentZone(); const s = z.busStops.find((b) => b.id.startsWith('synthetic/')); g.teleport(s.pos[0] + 1, s.pos[1] - 1.2); g.look(-2.2, 0.25, 15); });
  for (let i = 0; i < 200; i++) { const s = await st(page); if (s.bus === 'dwell') break; await sleep(200); }
  await sleep(1200);
  await page.screenshot({ path: path.join(SHOTS, '07-rosebowl-return-stop.png') });
  console.log('return stop', JSON.stringify(await st(page)));

  // 3. phone viewport with touch
  const phone = await open({ ...devices['iPhone 13'] });
  await phone.evaluate(() => { const g = window.__game, z = g.game.currentZone(); const s = z.busStops.find((b) => b.id === 'node/6356007095'); g.teleport(s.pos[0], s.pos[1] - 0.5); g.look(0.6, 0.3, 12); });
  await sleep(1500);
  await phone.screenshot({ path: path.join(SHOTS, '30-phone-stop.png') });
  await phone.locator('#prompt').tap();
  for (let i = 0; i < 300; i++) { const s = await st(phone); if (s.scene === 'ride:bus') break; await sleep(150); }
  await sleep(1500);
  await phone.screenshot({ path: path.join(SHOTS, '31-phone-ride.png') });
  for (let i = 0; i < 300; i++) { const s = await st(phone); if (s.zone === 'rosebowl' && !s.riding) break; await sleep(150); }
  await sleep(1500);
  await phone.screenshot({ path: path.join(SHOTS, '32-phone-rosebowl.png') });
  console.log('phone', JSON.stringify(await st(phone)));
  console.log('errors', JSON.stringify(errors));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
