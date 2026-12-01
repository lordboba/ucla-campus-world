// campus-life cost per quality preset (SOFTWARE WebGL / swiftshader numbers: relative only). For each preset and spot:
// draw calls, frame time and fps averaged over a window, with the feature on and off (__game.life.setEnabledForTest),
// plus the JS heap. Usage: NODE_PATH=/opt/node-tools/node_modules node e2e/life-perf.cjs [presets]
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SPOTS = { bruinwalk: [-60, 8, Math.PI / 2, 9.9], hill: [-575, 40, Math.PI / 2, 18.2] };
(async () => {
  const presets = (process.argv[2] || 'phone,laptop,desktop').split(',');
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
  for (const q of presets) {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 500 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(`${BASE}/?q=${q}&aa=0&res=0.6&perf=0`);
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(() => window.__game.start('Perf', '#2774ae'));
    await sleep(5000);
    for (const [name, [x, z, yaw, hr]] of Object.entries(SPOTS)) {
      await page.evaluate(([x, z, yaw, hr]) => { window.__game.teleport(x, z); window.__game.look(yaw); window.__game.life.setClockForTest(hr, 3); window.__game.ambient.setClockForTest(hr); window.__game.setSkyForTest({ time: Date.UTC(2026, 11, 2, 8) + hr * 3600e3, weather: 'clear' }); }, [x, z, yaw, hr]);
      await sleep(8000);
      const measure = async () => {
        const rows = [];
        for (let i = 0; i < 10; i++) { await sleep(1000); rows.push(await page.evaluate(() => { const g = window.__game.getState(); const l = window.__game.life.stats(); return { calls: g.counts.drawCalls, frameMs: g.frameMs, fps: g.fps, live: l && l.live, drawn: l && l.drawn, lifeCalls: l && l.drawCalls, census: l && l.censusMs, pose: l && l.frameMs, heap: performance.memory ? performance.memory.usedJSHeapSize : null }; })); }
        const avg = (k) => Math.round(rows.reduce((a, r) => a + (r[k] || 0), 0) / rows.length * 100) / 100;
        return { calls: avg('calls'), frameMs: avg('frameMs'), fps: avg('fps'), live: avg('live'), drawn: avg('drawn'), lifeCalls: avg('lifeCalls'), censusMs: avg('census'), poseMs: avg('pose'), heapMB: Math.round(avg('heap') / 1e5) / 10 };
      };
      const on = await measure();
      await page.evaluate(() => window.__game.life.setEnabledForTest(false));
      await sleep(2000);
      const off = await measure();
      await page.evaluate(() => window.__game.life.setEnabledForTest(true));
      const bench = await page.evaluate(() => [0, 0.25, 1, 2].map((d) => window.__game.life.bench(d, 12)));
      console.log(JSON.stringify({ preset: q, spot: name, hour: hr, on, off, bench }));
    }
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
