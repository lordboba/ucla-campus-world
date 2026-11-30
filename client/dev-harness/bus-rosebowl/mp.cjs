// Two players against the real server: zone visibility across a bus ride, riders seeing each other
// on the bus and at the Rose Bowl. Needs the server on :8799 and the harness preview on :5392.
const { chromium } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:5392';
const SHOTS = path.join(__dirname, '..', '..', '.shots', 'bus-rosebowl');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = [];
  const open = async (name, color) => {
    const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
    page.on('pageerror', (e) => errors.push(name + ' pageerror ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(name + ' console ' + m.text().slice(0, 200)); });
    await page.goto(BASE + '/dev-harness/bus-rosebowl/index.html?res=1&ride=6');
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    return page;
  };
  const st = (page) => page.evaluate(() => { const s = window.__game.getState(); return { net: s.net.status, zone: s.zone, scene: s.scene, interior: s.interior, anim: s.anim, players: s.counts.players, remoteVisible: s.counts.remoteVisible, riding: s.bus.riding, phase: s.bus.phase }; });
  const until = async (page, fn, label, tries = 400) => { for (let i = 0; i < tries; i++) { const s = await st(page); if (fn(s)) return s; await sleep(150); } throw new Error('timeout: ' + label + ' ' + JSON.stringify(await st(page))); };
  const a = await open('Alice', '#ffd100'), b = await open('Bob', '#e4572e');
  await until(a, (s) => s.net === 'online' && s.players === 2, 'both online');
  const atStop = (page, dx) => page.evaluate((d) => { const g = window.__game, z = g.game.currentZone(); const s = z.busStops.find((x) => x.id === 'node/6356007095'); g.teleport(s.pos[0] + d, s.pos[1] - 0.6); g.look(0.6, 0.3, 12); }, dx);
  await atStop(a, 0); await atStop(b, 1.2);
  console.log('1 both at the UCLA stop    A', JSON.stringify(await until(a, (s) => s.remoteVisible === 1, 'A sees B')), 'B', JSON.stringify(await until(b, (s) => s.remoteVisible === 1, 'B sees A')));
  // Alice rides alone
  await a.evaluate(() => window.__game.interact());
  await until(a, (s) => s.scene === 'ride:bus', 'A on the bus');
  console.log('2 Alice riding             A', JSON.stringify(await st(a)), 'B', JSON.stringify(await until(b, (s) => s.remoteVisible === 0, 'B no longer sees A')));
  await until(a, (s) => s.zone === 'rosebowl' && !s.riding, 'A arrived');
  await sleep(1200);
  console.log('3 Alice at the Rose Bowl   A', JSON.stringify(await st(a)), 'B', JSON.stringify(await st(b)));
  // Bob follows
  await b.evaluate(() => window.__game.interact());
  await until(b, (s) => s.zone === 'rosebowl' && !s.riding, 'B arrived');
  console.log('4 both at the Rose Bowl    A', JSON.stringify(await until(a, (s) => s.remoteVisible === 1, 'A sees B at RB')), 'B', JSON.stringify(await until(b, (s) => s.remoteVisible === 1, 'B sees A at RB')));
  await a.evaluate(() => window.__game.look(window.__game.game.player.yaw + 3.14, 0.25, 9));
  await sleep(1500);
  await a.screenshot({ path: path.join(SHOTS, '40-mp-alice-sees-bob-rosebowl.png') });
  // ride back together: both press E while the arrival bus / next bus is there
  const stopRB = (page, dx) => page.evaluate((d) => { const g = window.__game, z = g.game.currentZone(); const s = z.busStops.find((x) => x.id.startsWith('synthetic/')); g.teleport(s.pos[0] + d, s.pos[1] - 0.6); }, dx);
  await stopRB(a, 0); await stopRB(b, 1.2); await sleep(600);
  // (each client runs its own bus timetable, so board both programmatically at the same moment)
  await Promise.all([a.evaluate(() => { void window.__game.rideBus('ucla'); }), b.evaluate(() => { void window.__game.rideBus('ucla'); })]);
  await until(a, (s) => s.scene === 'ride:bus', 'A on return bus'); await until(b, (s) => s.scene === 'ride:bus', 'B on return bus');
  let together = null;
  for (let i = 0; i < 60 && !together; i++) { const sa = await st(a), sb = await st(b); if (sa.scene === 'ride:bus' && sb.scene === 'ride:bus' && sa.remoteVisible === 1 && sb.remoteVisible === 1) together = [sa, sb]; else await sleep(100); }
  console.log('5 on the return bus together', JSON.stringify(together));
  if (together) await a.screenshot({ path: path.join(SHOTS, '41-mp-two-riders.png') });
  await until(a, (s) => s.zone === 'ucla' && !s.riding, 'A back'); await until(b, (s) => s.zone === 'ucla' && !s.riding, 'B back');
  console.log('6 back at UCLA             A', JSON.stringify(await until(a, (s) => s.remoteVisible === 1, 'A sees B at UCLA')), 'B', JSON.stringify(await st(b)));
  console.log('errors', JSON.stringify(errors));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
