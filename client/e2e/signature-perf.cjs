// Frame time and draw calls in the largest signature spaces (real game server, default :8787).
// SOFTWARE WebGL (SwiftShader) numbers: only useful relative to each other, not as GPU frame times.
//   NODE_PATH=/opt/node-tools/node_modules node e2e/signature-perf.cjs
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SPOTS = [['royce', 'house'], ['royce', 'balcony'], ['powell', 'crossing'], ['powell', 'rotunda'], ['kerckhoff', 'salon']];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
  await page.goto(BASE + '/?aa=0&res=1');
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Perf', '#2774ae'));
  const out = [];
  for (const [key, space] of SPOTS) {
    await page.evaluate((k) => window.__game.signature.enter(k), key);
    await sleep(1500);
    await page.evaluate((s) => window.__game.signature.goSpace(s), space);
    for (const dir of ['n', 'e', 's', 'w']) {
      await page.evaluate((d) => window.__game.signature.view(d, 10), dir);
      await sleep(1200);
      // measure wall-clock frame intervals over 4 s with requestAnimationFrame
      const m = await page.evaluate(() => new Promise((res) => {
        const t = []; const r = window.__game.game.renderer;
        const f = (now) => { t.push(now); if (now - t[0] < 4000) requestAnimationFrame(f); else res({ frames: t.length - 1, avgMs: (t[t.length - 1] - t[0]) / (t.length - 1), draws: r.info.render.calls, tris: r.info.render.triangles, geos: r.info.memory.geometries, texs: r.info.memory.textures, cpuMs: window.__game.getState().frameMs }); };
        requestAnimationFrame(f);
      }));
      out.push({ key, space, dir, ...m, avgMs: +m.avgMs.toFixed(1) });
      console.log(key, space, dir, JSON.stringify(m));
    }
    const d = await page.evaluate(() => window.__game.signature.describe());
    console.log(key, 'scene stats', JSON.stringify(d?.stats), 'compileMs', d?.compileMs, 'quality', JSON.stringify(d?.quality));
  }
  console.log(JSON.stringify(out));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(2); });
