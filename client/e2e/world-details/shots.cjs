// usage: node shots.cjs views.json outdir   (views: [{name, stair?: id, side?: 1|-1, dist?, up?, tp?:[x,z], cam?:[x,y,z], at?:[x,y,z], top?: size}])
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const [,, viewsFile, outDir, quality = 'phone'] = process.argv;
const views = JSON.parse(fs.readFileSync(viewsFile, 'utf8'));
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 640, height: 400 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await page.goto((process.env.BASE || 'http://127.0.0.1:8787') + '/?aa=0&res=1', { timeout: 300000 });
  await page.evaluate(() => window.__game.ready, { timeout: 600000 });
  await page.evaluate(() => window.__game.start('Shots', '#2774ae'));
  await page.evaluate((q) => window.__game.setQuality && window.__game.setQuality(q), quality);
  await sleep(3000);
  await page.evaluate((t) => window.__game.setSkyForTest({ time: t, weather: 'clear' }), process.env.SKY || 'noon');
  console.log('stats', JSON.stringify(await page.evaluate(() => window.__game.stairStats && window.__game.stairStats())));
  for (const v of views) {
    const info = await page.evaluate((v) => {
      const g = window.__game, THREE = g.THREE;
      let cam = v.cam, at = v.at, tp = v.tp;
      if (v.stair) {
        if (v.preview !== undefined) g.previewStairTags(v.stair, v.preview);
        const d = g.stairSpec(v.stair);
        if (!d || !d.spec) return { err: 'no spec ' + v.stair + ' ' + (d && d.skip) };
        const s = d.spec, r = s.run, mid = Math.floor((r.length - 1) / 2);
        const a = r[0], b = r[r.length - 1];
        const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, my = (s.y0 + s.y1) / 2;
        const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
        const side = v.side || 1, dist = v.dist || Math.min(14, Math.max(5, s.length * 0.45));
        const rx = -dz / l * side, rz = dx / l * side;   // right of the climb
        // stand beside and a little below the flight, looking at its middle
        const along = v.along ?? -0.35;
        cam = [mx + rx * dist + dx / l * dist * along, my + (v.up ?? 4), mz + rz * dist + dz / l * dist * along];
        cam[1] = Math.max(cam[1], g.groundAt(cam[0], cam[2]) + (v.up ?? 4));
        at = [mx, my + 0.5, mz]; tp = [mx - rx * 8, mz - rz * 8];
        return { cam, at, tp, spec: { steps: s.steps, rise: +s.rise.toFixed(2), flights: s.flights.length, railing: s.railing, ramp: s.ramp, surface: s.surface, tactile: s.tactile, width: s.width, defaulted: s.defaulted, len: +s.length.toFixed(1) } };
      }
      if (v.eye) { cam = [cam[0], g.groundAt(cam[0], cam[2]) + 1.7, cam[2]]; at = [at[0], g.groundAt(at[0], at[2]) + 1.2, at[2]]; }
      return { cam, at, tp };
    }, v);
    if (info.err) { console.log(v.name, info.err); continue; }
    await page.evaluate((tp) => window.__game.teleport(tp[0], tp[1]), info.tp);
    await sleep(v.wait || 6000);
    const url = await page.evaluate(([cam, at, top, fov]) => {
      const g = window.__game, game = g.game;
      if (top) return g.topDown(at[0], at[2], top, 640);
      const scene = game.scenes.current;
      const c = game.camera.clone(); c.fov = fov || 55; c.aspect = 640 / 400; c.near = 0.1; c.updateProjectionMatrix();
      c.position.set(cam[0], cam[1], cam[2]); c.lookAt(at[0], at[1], at[2]);
      c.updateMatrixWorld();
      const ext = game.exterior();
      ext && ext.update && ext.update(0.016, c, at[0], at[2]);
      game.renderer.setRenderTarget(null);
      game.renderer.render(scene.scene, c);
      return game.renderer.domElement.toDataURL('image/png');
    }, [info.cam, info.at, v.top, v.fov]);
    fs.writeFileSync(path.join(outDir, v.name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
    console.log(v.name, JSON.stringify(info.spec || {}), 'cam', (info.cam || []).map((n) => +(+n).toFixed(1)));
  }
  console.log('errors', errs.slice(0, 5));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
