// Playwright check of the bus + Rose Bowl slice against the harness page.
// Usage: (vite dev on :5391)  NODE_PATH=/opt/node-tools/node_modules node dev-harness/bus-rosebowl/shots.cjs
const { chromium } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:5391';
const SHOTS = path.join(__dirname, '..', '..', '.shots', 'bus-rosebowl');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const only = process.argv[2];
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|ws:\/\/|ERR_CONNECTION|502|Failed to load resource/.test(m.text())) errors.push('console ' + m.text()); });
  await page.goto(BASE + '/dev-harness/bus-rosebowl/index.html?res=1&ride=5');
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Rider', '#ffd100'));
  const shot = async (name, ms = 1500) => { await sleep(ms); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const st = () => page.evaluate(() => { const s = window.__game.getState(); return { zone: s.zone, scene: s.scene, interior: s.interior, anim: s.anim, pos: s.position, bus: s.bus, focus: s.focus && s.focus.prompt, groundY: s.groundY, near: s.nearBuilding, fps: s.fps, calls: s.counts.drawCalls, tris: s.counts.triangles }; });
  const log = async (label) => console.log(label, JSON.stringify(await st()));

  if (!only || only === 'bus') {
    // --- UCLA: walk up to Gateway Plaza stop, bus arrives ---
    const stop = await page.evaluate(() => { const g = window.__game; const z = g.game.currentZone(); const s = z.busStops.find((b) => b.id === 'node/6356007095') || z.busStops[0]; g.teleport(s.pos[0] + 14, s.pos[1] + 3); return s; });
    console.log('stop', JSON.stringify(stop));
    await sleep(600);
    await log('near stop (not in reach)');
    await page.evaluate((s) => { const g = window.__game; g.teleport(s.pos[0], s.pos[1] - 0.5); g.look(0.6, 0.3, 14); }, stop);
    await sleep(500);
    await log('at stop');
    await page.evaluate(() => window.__game.interact());   // calls the bus
    await shot('01-ucla-waiting', 300);
    await log('after E (waiting)');
    // bus arriving
    for (let i = 0; i < 40; i++) { const s = await st(); if (s.bus.phase === 'arriving' && s.bus.eta < 2.2) break; await sleep(200); }
    await shot('02-ucla-bus-arriving', 0);
    for (let i = 0; i < 60; i++) { const s = await st(); if (s.bus.riding || s.bus.phase === 'dwell') break; await sleep(100); }
    await shot('03-ucla-bus-at-stop', 0);
    await log('bus at stop / boarding');
    for (let i = 0; i < 40; i++) { const s = await st(); if (s.scene === 'ride:bus') break; await sleep(100); }
    await shot('04-ride', 1300);
    await log('riding');
    await shot('05-ride-sign', 1200);
    for (let i = 0; i < 150; i++) { const s = await st(); if (s.zone === 'rosebowl' && !s.bus.riding) break; await sleep(100); }
    await log('arrived rosebowl');
    await shot('06-rosebowl-arrival', 1500);
    await page.evaluate(() => { const g = window.__game; g.look(g.game.player.yaw + 2.6, 0.25, 12); });
    await shot('07-rosebowl-return-stop', 800);
  } else {
    await page.evaluate(() => window.__game.rideBus('rosebowl', true));
    await log('instant ride');
  }

  if (!only || only === 'bowl') {
    const G = (js) => page.evaluate(js);
    // exterior: marquee + south tunnel
    await G(() => { const g = window.__game, m = g.roseBowl.stadium.model, p = m.toWorld(m.f.A + 55, 6); g.teleport(p[0], p[1]); g.look(Math.atan2(m.f.lx, m.f.lz), 0.12, 10); });
    await shot('10-stadium-south-exterior');
    await log('south exterior');
    // aerial
    await G(() => { const g = window.__game, m = g.roseBowl.stadium.model, p = m.toWorld(m.f.A + 20, 0); g.teleport(p[0], p[1]); g.look(Math.atan2(m.f.lx, m.f.lz), 0.85, 60); g.game.player.camDist = 60; });
    await G(() => { const g = window.__game; g.game.player.camDist = 60; });
    await shot('11-stadium-aerial');
    // inside the south tunnel
    await G(() => { const g = window.__game, m = g.roseBowl.stadium.model, p = m.point(0.6, 0); g.teleport(p[0], p[1]); g.look(Math.atan2(m.f.lx, m.f.lz), 0.1, 4); });
    await shot('12-tunnel');
    await log('in tunnel');
    // on the field, looking north
    await G(() => { const g = window.__game, m = g.roseBowl.stadium.model, p = m.toWorld(40, 0); g.teleport(p[0], p[1]); g.look(Math.atan2(m.f.lx, m.f.lz), 0.18, 9); });
    await shot('13-field-north');
    await log('on field');
    await G(() => { const g = window.__game, m = g.roseBowl.stadium.model, p = m.toWorld(0, 0); g.teleport(p[0], p[1]); g.look(Math.atan2(m.f.lx, m.f.lz) + 1.57, 0.9, 40); });
    await shot('14-field-top');
    // stands: mid row
    await G(() => { const g = window.__game, m = g.roseBowl.stadium.model, p = m.point(0.45, Math.PI / 2 + 0.12); g.game.player.groundY = 10; g.game.player.teleport(p[0], p[1], undefined, 10); g.look(Math.atan2(m.f.wx, m.f.wz), 0.35, 7); });
    await shot('15-stands-view');
    await log('in stands');
    // rim concourse
    await G(() => { const g = window.__game, m = g.roseBowl.stadium.model, p = m.point(0.92, Math.PI + 0.5); g.game.player.groundY = 20.6; g.game.player.teleport(p[0], p[1], undefined, 20.6); g.look(Math.atan2(-m.f.lx, -m.f.lz) + 0.5, 0.3, 8); });
    await shot('16-rim');
    await log('on rim');
    // walk test with real input: from the field up the stairs at stair segment 12
    await G(() => { const g = window.__game, m = g.roseBowl.stadium.model, phi = 12 * Math.PI * 2 / 192, p = m.point(-0.12, phi), q = m.point(0.3, phi); g.teleport(p[0], p[1]); g.look(Math.atan2(-(q[0] - p[0]), -(q[1] - p[1])), 0.3, 7); });
    await sleep(300);
    await page.keyboard.down('KeyW'); await sleep(2500); await page.keyboard.up('KeyW');
    await log('walked up stairs (expect groundY > 1.3)');
    await shot('17-walked-up', 300);
    // walk into the field wall at a seat wedge (expect blocked, groundY 0)
    await G(() => { const g = window.__game, m = g.roseBowl.stadium.model, phi = 18 * Math.PI * 2 / 192, p = m.point(-0.12, phi), q = m.point(0.3, phi); g.teleport(p[0], p[1]); g.look(Math.atan2(-(q[0] - p[0]), -(q[1] - p[1])), 0.3, 7); });
    await sleep(300);
    await page.keyboard.down('KeyW'); await sleep(2500); await page.keyboard.up('KeyW');
    await log('walked into wall (expect groundY 0)');
  }

  if (!only || only === 'bus') {
    // --- return ride from the Rose Bowl stop ---
    const back = await page.evaluate(() => { const g = window.__game, z = g.game.currentZone(); const s = z.busStops.find((b) => b.id.startsWith('synthetic/')) || z.busStops[0]; g.teleport(s.pos[0], s.pos[1] - 0.5); g.look(0, 0.3, 12); return s; });
    await sleep(600);
    await log('at return stop ' + back.name);
    await page.evaluate(() => window.__game.interact());
    for (let i = 0; i < 300; i++) { const s = await st(); if (s.zone === 'ucla' && !s.bus.riding) break; await sleep(100); }
    await log('back at ucla');
    await shot('20-back-at-ucla', 1200);
  }
  console.log('errors', JSON.stringify(errors));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
