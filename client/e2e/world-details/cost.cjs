const { chromium } = require('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: 480, height: 300 } })).newPage();
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await page.goto('http://127.0.0.1:8787/?aa=0&res=0.5', { timeout: 300000 });
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Cost', '#2774ae'));
  for (const q of ['phone', 'laptop']) {
    await page.evaluate((q) => window.__game.setQuality(q), q); await sleep(4000);
    for (const [label, x, z, yaw] of [['Portola stairs', -9, 140, 0], ['Boelter court', 90, 290, 0], ['Bruin Bear spawn', -87, 4, 1.5]]) {
      await page.evaluate(([x, z, yaw]) => { window.__game.teleport(x, z); window.__game.look(yaw, 0.3, 6); }, [x, z, yaw]); await sleep(3000);
      const r = await page.evaluate(() => {
        const g = window.__game, game = g.game, ext = game.exterior(), r = game.renderer, cam = game.camera;
        const m = () => { r.info.autoReset = false; r.info.reset(); r.render(ext.scene, cam); const o = { calls: r.info.render.calls, tris: r.info.render.triangles }; r.info.autoReset = true; return o; };
        const all = m();
        const st = ext.scene.getObjectByName('osm-stairs'), co = ext.scene.getObjectByName('courtyards');
        st.visible = false; const noSt = m(); st.visible = true;
        co.visible = false; const noCo = m(); co.visible = true;
        return { frame: all, stairs: { calls: all.calls - noSt.calls, tris: all.tris - noSt.tris }, courts: { calls: all.calls - noCo.calls, tris: all.tris - noCo.tris }, totals: { stairs: g.stairStats(), courts: g.courtyardStats() } };
      });
      console.log(q, label, JSON.stringify(r));
    }
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
