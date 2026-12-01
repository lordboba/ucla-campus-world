// Dining venue performance (software WebGL / SwiftShader): chunk load, enter time, draw calls / triangles, frame time,
// and memory after N enter/leave cycles (heap via CDP after GC, renderer.info.memory).
//   npm run build && NODE_PATH=/opt/node-tools/node_modules node e2e/dining-perf.cjs --serve [--port=8798] [--q=phone] [--cycles=30]
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? true] : [a, true]; }));
const ROOT = path.resolve(__dirname, '..', '..'), PORT = Number(args.port ?? 8798), BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function up() { try { return (await fetch(BASE + '/')).ok; } catch { return false; } }
(async () => {
  let server = null;
  if (args.serve) { server = spawn('npm', ['--prefix', path.join(ROOT, 'server'), 'start'], { env: { ...process.env, PORT: String(PORT), CLIENT_DIST: path.join(ROOT, 'client', 'dist') }, stdio: 'ignore', detached: true }); for (let i = 0; i < 120 && !(await up()); i++) await sleep(500); }
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const out = { label: typeof args.label === "string" ? args.label : null, q: args.q ?? 'phone', note: 'software WebGL (SwiftShader), headless Chromium, 640x400', venues: {}, errors: [] };
  try {
    const ctx = await browser.newContext({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage(); page.setDefaultTimeout(0);
    page.on('pageerror', (e) => out.errors.push(e.message));
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    const cdp = await ctx.newCDPSession(page);
    const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage'); const u = await cdp.send('Runtime.getHeapUsage'); return Math.round(u.usedSize / 1048576 * 10) / 10; };
    await page.goto(`${BASE}/?q=${out.q}&aa=0&res=1&ride=3&perf=0`);
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(() => window.__game.start('Perf', '#2774ae'));
    await page.evaluate(() => window.__game.setSkyForTest({ time: new Date('2026-12-01T12:30:00-08:00').toISOString() }));
    const ev = (fn, a) => page.evaluate(fn, a);
    const info = () => ev(() => { const R = window.__game.game.renderer; return { calls: R.info.render.calls, triangles: R.info.render.triangles, geometries: R.info.memory.geometries, textures: R.info.memory.textures }; });
    const frames = (n) => ev(async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)); }, n);
    const z = await ev(() => window.__game.campus.zone.spawn); await ev((z) => window.__game.teleport(z[0], z[1]), z); await frames(10);
    out.chunkLoadMs = await ev(async () => { const t = performance.now(); await window.__game.dining.load(); return Math.round(performance.now() - t); });
    const base = { heap: await heap(), info: await info() };
    out.baseline = base;
    for (const id of String(args.venues ?? 'de-neve,feast-rieber,the-study').split(',')) {
      const r = {};
      r.enter = await ev(async (id) => { const t0 = performance.now(); window.__game.dining.enter(id); const t1 = performance.now(); for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r)); return { syncMs: Math.round(t1 - t0), toFramesMs: Math.round(performance.now() - t0) }; }, id);
      await frames(3);
      r.info = await info();
      r.frame = await ev(async () => { const d = []; let l = performance.now(); const end = l + 3000; while (performance.now() < end) { await new Promise((r) => requestAnimationFrame(r)); const t = performance.now(); d.push(t - l); l = t; } d.sort((a, b) => a - b); return { mean: Math.round(d.reduce((a, b) => a + b, 0) / d.length * 10) / 10, p95: Math.round(d[Math.floor(d.length * 0.95)] * 10) / 10 }; });
      r.heapInside = await heap();
      await ev(() => window.__game.exitBuilding()); await frames(3);
      out.venues[id] = r;
      console.error(id, JSON.stringify(r));
    }
    const before = { heap: await heap(), info: await info() };
    const N = Number(args.cycles ?? 30);
    for (let i = 0; i < N; i++) { await ev(() => window.__game.dining.enter('feast-rieber')); await frames(2); await ev(() => window.__game.exitBuilding()); await frames(2); }
    await frames(10);
    const after = { heap: await heap(), info: await info() };
    out.cycles = { n: N, venue: 'feast-rieber (via Rieber Hall foyer)', before, after, delta: { heapMB: Math.round((after.heap - before.heap) * 10) / 10, geometries: after.info.geometries - before.info.geometries, textures: after.info.textures - before.info.textures } };
  } catch (e) { out.errors.push(String(e && e.stack || e)); }
  await browser.close();
  if (server) try { process.kill(-server.pid); } catch {}
  console.log(JSON.stringify(out, null, 1));
})();
