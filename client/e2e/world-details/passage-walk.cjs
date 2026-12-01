// walk each passage end to end (hold W) and report how far the player got
const { chromium } = require('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ids = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: 400, height: 260 } })).newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await page.goto((process.env.BASE || 'http://127.0.0.1:8787') + '/?aa=0&res=0.5', { timeout: 300000 });
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Walker', '#2774ae'));
  await page.evaluate(() => window.__game.setQuality('phone'));
  const list = await page.evaluate(() => window.__game.passageList());
  for (const id of ids) {
    const p = list.find((x) => x.id === id);
    if (!p) { console.log(id, 'not found'); continue; }
    // from 3 m beyond the first point of the line to the last one
    const a = p.line[0], b = p.line[p.line.length - 1];
    let segs = [];
    for (let i = 1; i < p.line.length; i++) segs.push([p.line[i - 1], p.line[i]]);
    const L = segs.reduce((s, [u, v]) => s + Math.hypot(v[0] - u[0], v[1] - u[1]), 0);
    let reached = 0, maxS = 0;
    await page.evaluate(([x, z]) => window.__game.teleport(x, z), a);
    await sleep(800);
    for (const [u, v] of segs) {
      const l = Math.hypot(v[0] - u[0], v[1] - u[1]); if (l < 0.3) continue;
      const tx = (v[0] - u[0]) / l, tz = (v[1] - u[1]) / l;
      await page.evaluate(([tx, tz]) => window.__game.look(Math.atan2(-tx, -tz), 0.3, 4), [tx, tz]);
      await page.keyboard.down('KeyW');
      const t0 = Date.now();
      while (Date.now() - t0 < l / 3.0 * 1000 + 1500) {
        await sleep(250);
        const s = await page.evaluate(() => window.__game.getState().position);
        const along = (s.x - u[0]) * tx + (s.z - u[1]) * tz;
        if (along >= l - 0.4) break;
      }
      await page.keyboard.up('KeyW');
      const s = await page.evaluate(() => window.__game.getState().position);
      const along = (s.x - u[0]) * tx + (s.z - u[1]) * tz, lat = Math.abs(-(s.x - u[0]) * tz + (s.z - u[1]) * tx);
      reached += Math.min(l, Math.max(0, along));
      if (along < l - 1.2 || lat > p.width) { console.log(`  ${id}: stuck on segment at ${along.toFixed(1)}/${l.toFixed(1)} m (lateral ${lat.toFixed(1)}) at ${s.x.toFixed(1)},${s.z.toFixed(1)}`); break; }
      // continue from where we are (teleport onto the next segment start to stay on the line)
      await page.evaluate(([x, z]) => window.__game.teleport(x, z), v);
    }
    console.log(`${id} ${p.kind} ${p.name || ''} [${p.buildingIds.join(',')}] walked ${reached.toFixed(1)} / ${L.toFixed(1)} m ${reached >= L - 1.5 ? 'OK' : 'BLOCKED'}`);
  }
  console.log('errors', errs.slice(0, 3));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
