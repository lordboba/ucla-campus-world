// Performance profile of the BUILT game (optimisation track): CPU profile through CDP (Profiler.start/stop),
// long tasks (PerformanceObserver), per-frame renderer.info and frame intervals — during LOAD (navigation ->
// first frame -> N s after Play) and in STEADY STATE at spawn, the Royce quad and the Hill.
//   BASE=http://127.0.0.1:5441 NODE_PATH=/opt/node-tools/node_modules node e2e/perf-profile.cjs <preset> [out.json] [query]
// Use an un-minified build (vite build --minify false) so function names are readable. Headless Chromium here
// renders with SOFTWARE WebGL: all times are relative only.
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:5441';
const preset = process.argv[2] || 'phone';
const out = process.argv[3] || '';
const extra = process.argv[4] || '';
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'];
const SETTLE = Number(process.env.SETTLE || 25), STEADY = Number(process.env.STEADY || 8);
const SPOTS = [
  { name: 'spawn', x: -94, z: 0, yaw: 0 },
  { name: 'royce-quad', x: 165, z: -135, yaw: 0 },
  { name: 'hill', x: -590, z: -110, yaw: Math.PI / 2 },
];

/** Aggregate a .cpuprofile: self + inclusive ms per function, optionally only inside [t0, t1] (µs, profile clock). */
function analyse(profile, t0 = -Infinity, t1 = Infinity) {
  const nodes = new Map();
  for (const n of profile.nodes) nodes.set(n.id, n);
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const key = (n) => `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.split('/').pop().split('?')[0]}:${n.callFrame.lineNumber + 1}`;
  const self = new Map(), incl = new Map();
  let t = profile.startTime, total = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    const dt = profile.timeDeltas[i]; t += dt;
    if (t < t0 || t > t1) continue;
    const n = nodes.get(profile.samples[i]);
    const fn = n.callFrame.functionName;
    if (fn === '(idle)' || fn === '(program)' && false) continue;
    total += dt;
    self.set(key(n), (self.get(key(n)) || 0) + dt);
    const seen = new Set();
    for (let id = n.id; id !== undefined; id = parent.get(id)) { const k = key(nodes.get(id)); if (!seen.has(k)) { seen.add(k); incl.set(k, (incl.get(k) || 0) + dt); } }
  }
  const top = (m, k) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([name, us]) => ({ name, ms: Math.round(us / 100) / 10 }));
  return { totalMs: Math.round(total / 1000), self: top(self, 30), inclusive: top(incl, 45).filter((e) => !/^\(root\)/.test(e.name)) };
}

(async () => {
  const browser = await chromium.launch({ args: ARGS });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message|GPU stall/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); };
    window.__lt = [];
    // clock alignment: a named busy loop the CPU profile can find (performance.now() of its start is recorded)
    window.__syncMarkerUcw = function __syncMarkerUcw() { const t = performance.now(); let x = 0; while (performance.now() - t < 30) x += Math.sqrt(x + 1); window.__markAt = t; return x; };
    // frame recorder from the very first frame (rAF intervals; renderer counters once the game exists)
    window.__fr = []; let last = performance.now();
    const loop = () => { requestAnimationFrame(loop); const n = performance.now(), g = window.__game && window.__game.game, i = g && g.renderer.info.render; window.__fr.push([Math.round(n), Math.round((n - last) * 10) / 10, i ? i.calls : 0, i ? i.triangles : 0]); last = n; };
    requestAnimationFrame(loop);
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ entryTypes: ['longtask'] }); } catch { /* */ }
  });
  // network accounting (transfer sizes up to first frame / total)
  const net = []; await cdp.send('Network.enable');
  const reqUrl = new Map();
  cdp.on('Network.requestWillBeSent', (e) => reqUrl.set(e.requestId, e.request.url));
  cdp.on('Network.loadingFinished', (e) => net.push({ url: reqUrl.get(e.requestId) || '', bytes: e.encodedDataLength, t: e.timestamp }));
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
  const wall0 = Date.now();
  await page.goto(`${BASE}/?q=${preset}${extra ? '&' + extra : ''}`);
  await page.waitForFunction(() => !!window.__game, null, { timeout: 60000 }).catch(() => { console.log('no __game', errors); });
  await page.evaluate(() => window.__game.ready);
  const readyMs = await page.evaluate(() => performance.now());
  await page.evaluate(() => { window.__syncMarkerUcw(); window.__startAt = performance.now(); window.__game.start('Prof', '#2774ae'); });
  await page.waitForTimeout(SETTLE * 1000);
  const load = await cdp.send('Profiler.stop');
  const loadInfo = await page.evaluate(() => ({ lt: window.__lt.slice(), fr: window.__fr.slice(), markAt: window.__markAt, startAt: window.__startAt, ttff: window.__game.game.perf.firstFrameAt, now: performance.now(), mem: window.__game.game.renderer.info.memory, heap: performance.memory && performance.memory.usedJSHeapSize }));
  const result = { preset, base: BASE, query: extra, wallToReadyMs: Date.now() - wall0 - SETTLE * 1000, readyMs: Math.round(readyMs), ttffMs: Math.round(loadInfo.ttff), errors };
  // long tasks during load, each attributed to its dominant functions
  const pStart = load.profile.startTime; // µs; align: profile clock vs performance.now() — use first sample ≈ navigation start
  const longs = loadInfo.lt.filter((l) => l[1] >= 100).sort((a, b) => b[1] - a[1]);
  result.load = {
    longTasks: loadInfo.lt.length, longTaskTotalMs: loadInfo.lt.reduce((s, l) => s + l[1], 0), over100: longs.length, over500: longs.filter((l) => l[1] >= 500).length,
    worst: longs.slice(0, 14).map(([start, dur]) => ({ startMs: start, durMs: dur })),
    frames: loadInfo.fr.length, worstFrames: loadInfo.fr.slice().sort((a, b) => b[1] - a[1]).slice(0, 10).map((f) => ({ atMs: f[0], ms: f[1], calls: f[2], tris: f[3] })),
    geometries: loadInfo.mem.geometries, textures: loadInfo.mem.textures, heapMB: loadInfo.heap ? Math.round(loadInfo.heap / 1048576) : null,
    cpu: analyse(load.profile),
  };
  // align the profile clock with performance.now() through the marker function, then attribute each stall
  {
    const prof = load.profile, nodes = new Map(prof.nodes.map((n) => [n.id, n]));
    let t = prof.startTime, markUs = null;
    for (let i = 0; i < prof.samples.length; i++) { t += prof.timeDeltas[i]; if (nodes.get(prof.samples[i]).callFrame.functionName === '__syncMarkerUcw') { markUs = t; break; } }
    if (markUs !== null) {
      const toUs = (ms) => markUs + (ms - loadInfo.markAt) * 1000;
      result.load.stalls = longs.slice(0, 14).map(([start, dur]) => {
        const a = analyse(prof, toUs(start), toUs(start + dur));
        const js = a.self.filter((e) => !/^\((program|idle)\)/.test(e.name)).reduce((s2, e) => s2 + e.ms, 0);
        return { startMs: start, durMs: dur, afterStart: start > loadInfo.startAt, jsMs: Math.round(js), top: a.inclusive.filter((e) => !/^\((program|idle)\)/.test(e.name)).slice(0, 60) };
      });
      const whole = analyse(prof, toUs(0), toUs(loadInfo.markAt));
      result.load.beforeReady = { jsMs: Math.round(whole.self.filter((e) => !/^\((program|idle)\)/.test(e.name)).reduce((s2, e) => s2 + e.ms, 0)), inclusive: whole.inclusive.slice(0, 60), self: whole.self.slice(0, 30) };
    }
    result.load.startAt = Math.round(loadInfo.startAt);
  }
  const ttffWall = net.length ? null : null;
  result.network = { requests: net.length, totalBytes: net.reduce((s, n) => s + n.bytes, 0), js: net.filter((n) => /\.js(\?|$)/.test(n.url)).reduce((s, n) => s + n.bytes, 0),
    biggest: net.slice().sort((a, b) => b.bytes - a.bytes).slice(0, 14).map((n) => ({ url: n.url.replace(BASE, ''), kB: Math.round(n.bytes / 1024) })) };
  void ttffWall; void pStart;

  // steady state per spot
  result.steady = [];
  for (const spot of SPOTS) {
    await page.evaluate((s) => { window.__game.teleport(s.x, s.z); window.__game.look(s.yaw, 0.25, 8); }, spot);
    await page.waitForTimeout(7000);
    await page.evaluate(() => { window.__fr.length = 0; window.__lt.length = 0; });
    await cdp.send('Profiler.start');
    await page.waitForTimeout(STEADY * 1000);
    const prof = await cdp.send('Profiler.stop');
    const d = await page.evaluate(() => ({ fr: window.__fr.slice(1), lt: window.__lt.slice(), rep: window.__game.getPerfReport() }));
    const ms = d.fr.map((f) => f[1]).sort((a, b) => a - b);
    const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
    await page.screenshot({ path: require('path').join(__dirname, '..', '.shots', 'optimize', `prof-${preset}-${spot.name}.png`), timeout: 120000 }).catch(() => {});
    result.steady.push({
      spot: spot.name, frames: ms.length, avgMs: Math.round(avg(ms)), p95Ms: ms[Math.floor(ms.length * 0.95)] || 0, worstMs: ms[ms.length - 1] || 0,
      calls: Math.round(avg(d.fr.map((f) => f[2]))), tris: Math.round(avg(d.fr.map((f) => f[3]))), pixelRatio: d.rep.pixelRatio, geometries: d.rep.geometries, textures: d.rep.textures,
      mainThreadBusyMs: analyse(prof.profile).totalMs, cpu: analyse(prof.profile),
    });
  }
  await browser.close();
  if (out) fs.writeFileSync(out, JSON.stringify(result, null, 1));
  // ---- printed summary
  const L = result.load;
  console.log(`# ${preset} ${extra}  ready ${result.readyMs} ms  first frame ${result.ttffMs} ms  (software WebGL)`);
  console.log(`load+${SETTLE}s: ${L.longTasks} long tasks, total ${L.longTaskTotalMs} ms, >=100ms: ${L.over100}, >=500ms: ${L.over500}; geometries ${L.geometries} textures ${L.textures} heap ${L.heapMB} MB`);
  console.log(' worst long tasks:', L.worst.map((w) => `${w.durMs}@${w.startMs}`).join(' '));
  console.log(' worst frames:', L.worstFrames.map((w) => `${w.ms}@${w.atMs}`).join(' '));
  console.log(` Play pressed at ${L.startAt} ms; frames before Play: ${loadInfo.fr.filter((f) => f[0] < L.startAt).length}`);
  for (const st of L.stalls || []) {
    // show the deepest distinctive frames: skip generic loop/render wrappers
    const names = st.top.filter((e) => e.ms >= Math.max(15, st.jsMs * 0.12)).map((e) => `${e.name.split(' ')[0]}:${Math.round(e.ms)}`).slice(0, 16).join(' ');
    console.log(`  stall ${st.durMs} ms @${st.startMs}${st.afterStart ? ' (after Play)' : ''} js ${st.jsMs} ms: ${names}`);
  }
  if (L.beforeReady) { console.log(` JS before ready: ${L.beforeReady.jsMs} ms`); }
  console.log(' load CPU inclusive:'); for (const e of L.cpu.inclusive.slice(0, 40)) console.log(`   ${String(e.ms).padStart(8)}  ${e.name}`);
  console.log(' load CPU self:'); for (const e of L.cpu.self.slice(0, 22)) console.log(`   ${String(e.ms).padStart(8)}  ${e.name}`);
  console.log(` network: ${result.network.requests} requests ${Math.round(result.network.totalBytes / 1024)} kB total, js ${Math.round(result.network.js / 1024)} kB;`, result.network.biggest.map((b) => `${b.url.split('/').pop()}=${b.kB}`).join(' '));
  for (const s of result.steady) {
    console.log(`## steady ${s.spot}: ${s.frames} frames avg ${s.avgMs} ms p95 ${s.p95Ms} worst ${s.worstMs}; calls ${s.calls} tris ${s.tris} ratio ${s.pixelRatio}; main thread busy ${s.mainThreadBusyMs} ms of ${STEADY * 1000}`);
    for (const e of s.cpu.self.slice(0, 14)) console.log(`   ${String(e.ms).padStart(8)}  ${e.name}`);
    console.log('   -- inclusive'); for (const e of s.cpu.inclusive.slice(0, 26)) console.log(`   ${String(e.ms).padStart(8)}  ${e.name}`);
  }
  if (errors.length) console.log('console errors:', errors.slice(0, 5));
})().catch((err) => { console.error(err); process.exit(1); });
