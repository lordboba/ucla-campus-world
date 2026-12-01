const { chromium } = require('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: 400, height: 260 } })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await page.goto('http://127.0.0.1:8787/?aa=0&res=0.5', { timeout: 300000 });
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Courts', '#2774ae'));
  await page.evaluate(() => window.__game.setQuality('phone'));
  const inRing = (x, z, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const courts = await page.evaluate(() => fetch('./world/courtyards.json').then((r) => r.json()));
  const court = (id) => courts.courtyards.find((c) => c.id === id);
  // 1. Boelter passage
  const bo = court('relation/6287582#hole0'), p = bo.passages[0];
  await page.evaluate(([x, z, ix, iz]) => { const l = Math.hypot(x - ix, z - iz); window.__game.teleport(x + (x - ix) / l * 3.5, z + (z - iz) / l * 3.5); }, [...p.outer, ...p.inner]);
  await sleep(1500);
  const focus = await page.evaluate(() => { const g = window.__game.game; return [...g.interactions.byId.values()].filter((i) => i.kind === 'courtyard:passage').length; });
  console.log('focus', await page.evaluate(() => { const g = window.__game.game, f = g.interactions.focus, s = window.__game.getState().position; return JSON.stringify([f && f.id, f && f.x, f && f.z, s.x, s.z, [...g.interactions.byId.values()].filter((i) => Math.hypot(i.x - s.x, i.z - s.z) < 6).map((i) => [i.id, +i.x.toFixed(1), +i.z.toFixed(1)])]); }));
  await page.evaluate(() => window.__game.interact());
  await sleep(1500);
  let pos = await page.evaluate(() => window.__game.getState().position);
  console.log('boelter passage interactables', focus, 'after interact at', pos.x.toFixed(1), pos.z.toFixed(1), 'in court:', inRing(pos.x, pos.z, bo.ring));
  // walk around inside the court: collision must not push out
  await page.keyboard.down('KeyW'); await sleep(2500); await page.keyboard.up('KeyW');
  pos = await page.evaluate(() => window.__game.getState().position);
  console.log('  after walking 2.5 s: in court', inRing(pos.x, pos.z, bo.ring));
  // 2. Bunche court door: stand in the court near the door, check the Enter prompt targets Bunche
  const bu = court('bunche-palm-court'), d = bu.doors[0];
  const r = await page.evaluate(([x, z]) => { const g = window.__game; g.teleport(x - 1.5, z - 1.5); const s = g.getState().position; return s; }, d.pos);
  await sleep(1500);
  const doors = await page.evaluate(() => window.__game.doorList().filter((x) => x.buildingId === 'relation/12967374'));
  console.log('bunche player at', r.x.toFixed(1), r.z.toFixed(1), 'in court', inRing(r.x, r.z, bu.ring), 'doors', JSON.stringify(doors.map((x) => [x.entranceIndex, +x.x.toFixed(1), +x.z.toFixed(1), x.enterable])));
  const idx = doors[doors.length - 1].entranceIndex;
  await page.evaluate((i) => window.__game.enterBuilding('relation/12967374', i), idx);
  await sleep(3000);
  console.log('  inside:', JSON.stringify((await page.evaluate(() => window.__game.getState())).indoor).slice(0, 160));
  console.log('errors', errs.slice(0, 3));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
