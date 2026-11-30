// Extra beauty shots at fixed resolution (for visual review). Usage: node e2e/shots.cjs
const { chromium } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const SHOTS = path.join(__dirname, '..', '.shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(BASE + '/?res=1');
  await page.evaluate(() => window.__game.ready);
  await sleep(2500);
  await page.screenshot({ path: path.join(SHOTS, '30-start-screen.png') });
  await page.evaluate(() => window.__game.start('Shots', '#ffd100'));
  const view = async (name, js) => { await page.evaluate(js); await sleep(2200); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  await view('31-campus-high', () => { const g = window.__game; g.teleport(60, 150); g.look(0.3, 0.55, 60); });
  await view('32-houses', () => {
    const g = window.__game, z = g.game.currentZone();
    const h = z.buildings.filter((b) => b.kind === 'house'); const b = h[Math.floor(h.length / 2)];
    g.teleport(b.centroid[0] + 14, b.centroid[1] + 14); g.look(0.8, 0.35, 22);
  });
  await view('33-named', () => {
    const g = window.__game, z = g.game.currentZone();
    const b = z.buildings.find((x) => /Royce/.test(x.name || '')) || z.buildings.find((x) => x.name);
    const e = b.entrances[0]; const f = g.game.exterior().doors.find((d) => d.building === b).frame;
    g.teleport(e[0] + f.nx * 30, e[1] + f.nz * 30); g.look(Math.atan2(f.nx, f.nz), 0.1, 8);
  });
  await view('34-trees-lawn', () => {
    const g = window.__game, z = g.game.currentZone();
    const t = z.trees[Math.floor(z.trees.length / 2)]; g.teleport(t[0] + 6, t[1] + 6); g.look(0.7, 0.2, 9);
  });
  await page.evaluate(() => window.__game.setZone('rosebowl'));
  await view('35-rosebowl-wide', () => { const g = window.__game; g.teleport(0, 260); g.look(0, 0.35, 60); });
  await view('36-rosebowl-street', () => {
    const g = window.__game, z = g.game.currentZone(); const r = z.roads.find((x) => x.name && x.kind === 'residential');
    const p = r.points[Math.floor(r.points.length / 2)]; g.teleport(p[0], p[1]); g.look(0.4, 0.18, 8);
  });
  console.log(JSON.stringify(await page.evaluate(() => { const s = window.__game.getState(); return { fps: s.fps, calls: s.counts.drawCalls, tris: s.counts.triangles }; })));
  await browser.close();
})();
