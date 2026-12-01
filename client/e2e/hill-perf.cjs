// Dorm-interior performance harness (Playwright + Chromium, software WebGL = SwiftShader). Reusable baseline /
// regression measurement for client/src/dorms: for three contrasting dorms it records time to enter, draw calls /
// triangles, GPU resource counters, JS heap (after a forced GC), frame time standing in a corridor, walking one
// floor room by room, entering rooms, floor changes, and memory growth over N enter / leave cycles. It also
// lists the built JS chunks (client/dist) and which one holds the dorms code.
//
//   cd client && npm run build                      (or: npm run build at the repo root)
//   (cd .. && npm start) &                          serves client/dist on http://127.0.0.1:8787   — or pass --serve
//   NODE_PATH=/opt/node-tools/node_modules node e2e/hill-perf.cjs [--out file.json] [--label x]
//       [--serve]              start the game server itself (PORT=--port, CLIENT_DIST=--dist), stop it at the end
//       [--port=8787] [--dist=client/dist]   BASE env overrides the URL (default http://127.0.0.1:<port>)
//       [--presets=phone,laptop] [--dorms=dykstra-hall,rieber-terrace,hitch-suites] [--cycles=30]
//       [--viewport=640x400] [--res=1] [--stand=3000] [--walk=16] [--quick]
//
// All frame numbers come from software WebGL (SwiftShader) on the host CPU: compare runs on the same machine
// only, and read them as relative costs (draw calls, triangles, heap and resource counters are exact).
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');

const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`)); if (i < 0) return def; const a = argv[i]; return a.includes('=') ? a.slice(a.indexOf('=') + 1) : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const QUICK = !!opt('quick', false);
const PORT = Number(opt('port', 8787));
const BASE = process.env.BASE || `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(__dirname, '..', '..');
const DIST = path.resolve(opt('dist', path.join(ROOT, 'client', 'dist')));
const OUT = opt('out', null);
const LABEL = opt('label', 'run');
const PRESETS = String(opt('presets', 'phone,laptop')).split(',').filter(Boolean);
const DORMS = String(opt('dorms', 'dykstra-hall,rieber-terrace,hitch-suites')).split(',').filter(Boolean);
const CYCLES = Number(opt('cycles', QUICK ? 6 : 30));
const [VW, VH] = String(opt('viewport', '640x400')).split('x').map(Number);
const RES = Number(opt('res', 1));
const STAND_MS = Number(opt('stand', QUICK ? 1500 : 3000));
const WALK = Number(opt('walk', QUICK ? 6 : 16));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.error('[hill-perf]', ...a);

// ------------------------------------------------------------------ bundle sizes (client/dist)
function bundleSizes() {
  const assets = path.join(DIST, 'assets');
  if (!fs.existsSync(assets)) return { error: `no ${assets} (run npm run build)` };
  const html = fs.existsSync(path.join(DIST, 'index.html')) ? fs.readFileSync(path.join(DIST, 'index.html'), 'utf8') : '';
  // markers of the dorms module (client/src/dorms/buildFloor.ts, generate.ts) that survive minification
  const MARKERS = ['dorm-lit-tintmask', 'buildDormFloor: ', 'communal-bath'];
  const chunks = fs.readdirSync(assets).filter((f) => /\.(js|css)$/.test(f)).map((f) => {
    const buf = fs.readFileSync(path.join(assets, f));
    const txt = f.endsWith('.js') ? buf.toString('utf8') : '';
    return {
      file: `assets/${f}`, bytes: buf.length, gzip: zlib.gzipSync(buf, { level: 9 }).length, brotli: zlib.brotliCompressSync(buf).length,
      initial: html.includes(`assets/${f}`), dorms: MARKERS.filter((m) => txt.includes(m)).length >= 2,
    };
  }).sort((a, b) => b.bytes - a.bytes);
  const sum = (xs, k) => xs.reduce((n, c) => n + c[k], 0);
  const initJs = chunks.filter((c) => c.initial && c.file.endsWith('.js'));
  return {
    dist: DIST, chunks,
    initialJs: { files: initJs.map((c) => c.file), bytes: sum(initJs, 'bytes'), gzip: sum(initJs, 'gzip'), brotli: sum(initJs, 'brotli') },
    dormsChunk: chunks.filter((c) => c.dorms).map((c) => c.file),
  };
}

// ------------------------------------------------------------------ server
async function up(url) { try { const r = await fetch(url); return r.ok; } catch { return false; } }
async function startServer() {
  log(`starting game server on :${PORT} serving ${DIST}`);
  const child = spawn('npm', ['--prefix', path.join(ROOT, 'server'), 'start'], { env: { ...process.env, PORT: String(PORT), CLIENT_DIST: DIST }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 120; i++) { if (await up(BASE + '/')) return child; if (child.exitCode !== null) break; await sleep(500); }
  throw new Error(`server did not come up at ${BASE}:\n${out.slice(-2000)}`);
}

// ------------------------------------------------------------------ in-page helpers (installed once per page)
function installHelpers() {
  const g = window.__game;
  const R = g.game.renderer;
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const frames = async (n) => { for (let i = 0; i < n; i++) await frame(); };
  const info = () => ({ calls: R.info.render.calls, triangles: R.info.render.triangles, geometries: R.info.memory.geometries, textures: R.info.memory.textures, programs: R.info.programs ? R.info.programs.length : 0 });
  const stats = (xs) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b), q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const r = (x) => Math.round(x * 10) / 10;
    return { n: xs.length, mean: r(mean), p50: r(q(0.5)), p95: r(q(0.95)), max: r(s[s.length - 1]), fps: r(1000 / mean) };
  };
  /** rAF intervals for `ms` milliseconds. */
  const sample = async (ms) => {
    await frame();
    const dts = []; let last = performance.now(); const end = last + ms;
    while (performance.now() < end) { await frame(); const t = performance.now(); dts.push(t - last); last = t; }
    return stats(dts);
  };
  /** Synchronous cost of fn() and the time until `n` frames were presented after it. */
  const timed = async (fn, n = 2) => {
    await frame();
    const t0 = performance.now(); const ret = fn(); const t1 = performance.now();
    await frames(n);
    return { ret, syncMs: Math.round((t1 - t0) * 10) / 10, toFramesMs: Math.round((performance.now() - t0) * 10) / 10, info: info() };
  };
  const dorm = () => g.app.services.get('dorms').current();
  window.__perf = { frame, frames, info, stats, sample, timed, dorm };
}

async function heap(page, cdp) {
  await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage');
  const u = await cdp.send('Runtime.getHeapUsage');
  const pm = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));
  return { usedMB: Math.round((u.usedSize / 1048576) * 10) / 10, totalMB: Math.round((u.totalSize / 1048576) * 10) / 10, performanceMemoryMB: pm === null ? null : Math.round((pm / 1048576) * 10) / 10 };
}

// ------------------------------------------------------------------ one preset
async function runPreset(browser, preset) {
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.setDefaultTimeout(0);
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/GL Driver Message|WebSocket/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  // no pointer lock in automation (see e2e/full.cjs: headless + lock = mouse-move storm)
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  const cdp = await ctx.newCDPSession(page);
  const t0 = Date.now();
  await page.goto(`${BASE}/?q=${preset}&aa=0&res=${RES}&ride=3&perf=0`);
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Perf', '#2774ae'));
  await page.evaluate(installHelpers);
  const loadMs = Date.now() - t0;
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const settings = await ev(() => { const q = window.__game.quality ? window.__game.quality() : null; return q && { preset: q.preset, pixelRatioMax: q.pixelRatioMax, shadows: q.shadows, post: q.post, dynamicResolution: q.dynamicResolution }; });
  log(`${preset}: loaded in ${loadMs} ms`, JSON.stringify(settings));

  // outdoors at the spawn point: reference numbers + the memory baseline before ANY dorm was entered
  const spawnSettle = () => ev(async () => { const g = window.__game, z = g.campus.zone.spawn; g.teleport(z[0], z[1]); g.look(0, 0.3, 7); await __perf.frames(12); return __perf.info(); });
  await spawnSettle();
  await sleep(1500);
  const outdoor = { info: await spawnSettle(), frame: await ev((ms) => __perf.sample(ms), STAND_MS) };
  const baseline = { heap: await heap(page, cdp), info: await ev(() => __perf.info()) };
  log(`${preset}: outdoors`, JSON.stringify(outdoor.frame), JSON.stringify(baseline));

  const dorms = {};
  for (const id of DORMS) {
    const d = {};
    // ---- enter (the first dorm of the page also pays for shader compilation: "cold")
    d.enter = await ev((id) => __perf.timed(() => window.__game.dorms.enter(id), 2), id);
    d.enter.cold = Object.keys(dorms).length === 0;
    d.state = await ev(() => { const s = window.__game.dorms.state(); return s && { floors: s.floors, roomsOnFloor: s.roomsOnFloor, unitsOnFloor: s.unitsOnFloor, width: s.width, depth: s.depth, meshes: s.drawCalls }; });
    // same camera as the corridor sample below (the entrance pulls the camera in; the avatar is ~16 draw calls)
    await ev(async () => { const g = window.__game; g.look(g.getState().yaw, 0.25, 3.5); await __perf.frames(3); });
    d.lobby = { frame: await ev((ms) => __perf.sample(ms), STAND_MS), info: await ev(() => __perf.info()) };
    d.lobby.heap = await heap(page, cdp);
    // second enter of the same dorm (warm: programs compiled)
    await ev(async () => { window.__game.exitBuilding(); await __perf.frames(4); });
    d.reenter = await ev((id) => __perf.timed(() => window.__game.dorms.enter(id), 2), id);

    // ---- standing in an upper-floor corridor
    const floorIdx = await ev(() => Math.min(1, __perf.dorm().layout.floors.length - 1));
    d.corridor = await ev(async ({ fi, ms }) => {
      const alt = __perf.dorm(), g = window.__game;
      const t = alt.targets().find((x) => x.floor === fi && x.kind === 'corridor') || alt.targets().find((x) => x.floor === fi);
      const move = await __perf.timed(() => alt.goToRoom(t.roomId), 2);
      g.look(t.yaw, 0.25, 3.5); await __perf.frames(3);
      const fr = await __perf.sample(ms);
      return { floorIndex: fi, roomId: t.roomId, kind: t.kind, floorChange: { syncMs: move.syncMs, toFramesMs: move.toFramesMs }, frame: fr, info: __perf.info() };
    }, { fi: floorIdx, ms: STAND_MS });

    // ---- walk the floor: teleport through `walk` room targets of that floor (evenly spread), 3 frames each
    d.walk = await ev(async ({ fi, n }) => {
      const alt = __perf.dorm();
      const all = alt.targets().filter((x) => x.floor === fi);
      const pick = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / n)) === 0).slice(0, n);
      const dts = [], sync = [], calls = [], tris = [];
      for (const t of pick) {
        const t0 = performance.now(); alt.goToRoom(t.roomId); sync.push(performance.now() - t0);
        await __perf.frame(); let last = performance.now();
        for (let k = 0; k < 3; k++) { await __perf.frame(); const now = performance.now(); dts.push(now - last); last = now; }
        const i = __perf.info(); calls.push(i.calls); tris.push(i.triangles);
      }
      return { floorIndex: fi, roomsOnFloor: all.length, visited: pick.length, frame: __perf.stats(dts), teleportSyncMs: __perf.stats(sync), calls: { min: Math.min(...calls), max: Math.max(...calls) }, triangles: { min: Math.min(...tris), max: Math.max(...tris) } };
    }, { fi: floorIdx, n: WALK });

    // ---- enterRoom (service API) into resident rooms on other floors: includes the floor rebuild when the floor differs
    d.enterRoom = await ev(async (id) => {
      const g = window.__game, alt = __perf.dorm(), L = alt.layout.floors.length;
      const want = [...new Set([L - 1, Math.floor(L / 2), 0, Math.min(2, L - 1)])];
      const out = [];
      for (const fi of want) {
        const t = alt.targets().find((x) => x.floor === fi && (x.kind === 'bedroom' || x.kind === 'living')) || alt.targets().find((x) => x.floor === fi);
        const from = alt.scene.floorIndex;
        const r = await __perf.timed(() => g.dorms.enterRoom(id, `${t.label}@${t.roomId}`), 2);
        out.push({ fromFloor: from, toFloor: fi, room: t.label, kind: t.kind, ok: !!r.ret, syncMs: r.syncMs, toFramesMs: r.toFramesMs, calls: r.info.calls, triangles: r.info.triangles });
      }
      return out;
    }, id);

    // ---- floor changes (InteriorSystem.setFloor = elevator), each to a different floor
    d.floorChange = await ev(async () => {
      const g = window.__game, alt = __perf.dorm(), L = alt.layout.floors.length;
      if (L < 2) return null;
      const seq = []; for (let i = 0; i < Math.min(8, L * 2); i++) seq.push(1 + ((i * 3 + 1) % L));
      const rows = [];
      for (const lvl of seq) { if (alt.scene.floorIndex === lvl - 1) continue; const r = await __perf.timed(() => g.setFloor(lvl), 2); rows.push({ level: lvl, sync: r.syncMs, total: r.toFramesMs, ok: !!r.ret }); }
      return { n: rows.length, syncMs: __perf.stats(rows.map((r) => r.sync)), toFramesMs: __perf.stats(rows.map((r) => r.total)), allOk: rows.every((r) => r.ok) };
    });
    d.heapInside = await heap(page, cdp);
    d.infoInside = await ev(() => __perf.info());
    await ev(async () => { window.__game.exitBuilding(); await __perf.frames(4); });
    dorms[id] = d;
    log(`${preset}/${id}: enter ${d.enter.toFramesMs} ms (sync ${d.enter.syncMs}), re-enter ${d.reenter.toFramesMs}, corridor ${JSON.stringify(d.corridor.frame)} calls ${d.corridor.info.calls} tris ${d.corridor.info.triangles}`);
  }

  // ---- enter / leave cycles of one dorm, compared with the baseline taken before the first enter
  let cycles = null;
  if (CYCLES > 0) {
    const id = DORMS[0];
    await spawnSettle();
    const before = { heap: await heap(page, cdp), info: await ev(() => __perf.info()) };
    const per = await ev(async ({ id, n }) => {
      const g = window.__game, ms = [];
      for (let i = 0; i < n; i++) {
        const t0 = performance.now();
        g.dorms.enter(id); await __perf.frames(2);
        g.exitBuilding(); await __perf.frames(2);
        ms.push(performance.now() - t0);
      }
      return __perf.stats(ms);
    }, { id, n: CYCLES });
    await spawnSettle();
    const after = { heap: await heap(page, cdp), info: await ev(() => __perf.info()) };
    const delta = (a, b) => Object.fromEntries(Object.keys(b).filter((k) => typeof b[k] === 'number' && typeof a[k] === 'number').map((k) => [k, Math.round((b[k] - a[k]) * 10) / 10]));
    cycles = {
      dorm: id, n: CYCLES, roundTripMs: per, baseline, beforeCycles: before, after,
      deltaVsBaseline: { heap: delta(baseline.heap, after.heap), info: delta(baseline.info, after.info) },
      deltaVsBeforeCycles: { heap: delta(before.heap, after.heap), info: delta(before.info, after.info) },
    };
    log(`${preset}: ${CYCLES} cycles`, JSON.stringify(cycles.deltaVsBaseline), JSON.stringify(cycles.deltaVsBeforeCycles));
  }
  await ctx.close();
  return { preset, settings, viewport: `${VW}x${VH}`, res: RES, loadMs, outdoor, baseline, dorms, cycles, errors: errors.slice(0, 20) };
}

(async () => {
  let server = null;
  const result = { label: LABEL, date: new Date().toISOString(), base: BASE, renderer: 'software WebGL (SwiftShader), headless Chromium', bundle: bundleSizes(), presets: {} };
  try {
    if (opt('serve', false)) server = await startServer();
    else if (!(await up(BASE + '/'))) throw new Error(`nothing at ${BASE} — start the game server (npm start) or pass --serve`);
    try { result.commit = require('child_process').execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim(); result.dirty = require('child_process').execSync('git status --porcelain -- client/src server shared', { cwd: ROOT }).toString().trim().length > 0; } catch { /* not a checkout */ }
    const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
    result.chromium = browser.version();
    for (const p of PRESETS) {
      try { result.presets[p] = await runPreset(browser, p); } catch (e) { result.presets[p] = { error: String(e && e.stack || e) }; log(`${p} failed`, e); }
    }
    await browser.close();
  } finally {
    if (server) { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ } }
  }
  const json = JSON.stringify(result, null, 2);
  if (OUT) { fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true }); fs.writeFileSync(OUT, json + '\n'); log(`wrote ${OUT}`); }
  else process.stdout.write(json + '\n');
  process.exit(Object.values(result.presets).some((p) => p.error) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
