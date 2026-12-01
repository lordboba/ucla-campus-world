// In-game benchmark check against the BUILT game: Menu › Settings › Graphics has the buttons, a tiny run through
// window.__game.benchmark() produces a report of the documented shape, the results card shows it with a
// working "Copy report", and the player / settings / sky are put back afterwards.
//   BASE=http://127.0.0.1:5441 NODE_PATH=/opt/node-tools/node_modules node e2e/bench.cjs [seconds] [full]
// `full` also prints a complete 3-preset report (software WebGL here: numbers are relative only).
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:5441';
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const seconds = Number(process.argv[2]) || 4;
const full = process.argv.includes('full');

(async () => {
  const browser = await chromium.launch({ args: ARGS });
  const checks = {}; const errors = [];
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; if (!ok) console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); };
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    const t = m.text();
    if (/GL Driver Message|GPU stall/.test(t)) return; // software GL noise
    errors.push(`[${m.type()}] ${t}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await page.goto(BASE + (full ? '/?q=laptop' : '/?q=phone&aa=0&res=0.4'));
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Bench', '#2774ae'));
  await page.waitForTimeout(1500);

  check('menu buttons', await page.evaluate(() => !!document.querySelector('#set-graphics #bench-run') && !!document.querySelector('#set-graphics #bench-run-all')));
  const before = await page.evaluate(() => ({ st: window.__game.getState(), q: window.__game.quality(), sky: window.__game.skyInfo().la }));

  const opts = full ? { preset: 'all', seconds } : { preset: ['phone', 'laptop'], seconds, warmup: 0.2 };
  const t0 = Date.now();
  const res = await page.evaluate((o) => window.__game.benchmark(o), opts);
  const took = Date.now() - t0;
  const { report, text } = res;
  const wanted = full ? ['phone', 'laptop', 'desktop'] : ['phone', 'laptop'];
  check('one run per preset', JSON.stringify(report.runs.map((r) => r.preset)) === JSON.stringify(wanted), report.runs.map((r) => r.preset));
  const numeric = ['frames', 'seconds', 'avgFps', 'low1Fps', 'avgMs', 'p50Ms', 'p95Ms', 'p99Ms', 'worstMs', 'drawCallsAvg', 'drawCallsMax', 'trianglesAvg', 'trianglesMax', 'pixelRatioMin', 'pixelRatioMax', 'geometries', 'textures'];
  for (const r of report.runs) {
    const bad = numeric.filter((k) => !(typeof r[k] === 'number' && Number.isFinite(r[k]) && r[k] > 0));
    check(`run ${r.preset}: numbers`, bad.length === 0, bad);
    check(`run ${r.preset}: ordering`, r.p50Ms <= r.p95Ms && r.p95Ms <= r.p99Ms && r.p99Ms <= r.worstMs && r.low1Fps <= r.avgFps + 1e-6 && r.drawCallsAvg <= r.drawCallsMax && r.trianglesAvg <= r.trianglesMax && r.pixelRatioMin <= r.pixelRatioMax, r);
    check(`run ${r.preset}: covers the run`, r.seconds > seconds * 0.4 && r.seconds < seconds + 15 && !r.aborted, r.seconds);
    check(`run ${r.preset}: shape`, Array.isArray(r.resolution) && r.resolution[0] > 0 && Array.isArray(r.pixelRatioRange) && typeof r.dynamicResolution === 'boolean' && Array.isArray(r.postPasses) && (r.heapMB === null || r.heapMB > 0), r);
  }
  const e = report.env;
  check('env', typeof e.gpu === 'string' && e.gpu.length > 3 && typeof e.userAgent === 'string' && e.userAgent.length > 10 && e.timeToFirstFrameMs > 0 && e.viewport[0] === 960 && e.viewport[1] === 540 && e.devicePixelRatio === 1 && e.seconds === seconds && e.zone === 'ucla', e);
  check('text block', text.startsWith('=== UCLA Campus World benchmark ===') && text.endsWith('=== end ===') && (text.match(/--- preset:/g) || []).length === wanted.length
    && ['gpu:', 'time to first frame:', 'user agent:', 'fps: avg', '1% low', 'p95', 'p99', 'worst', 'draw calls: avg', 'triangles: avg', 'geometries', 'textures', 'js heap', 'resolution:', 'pixel ratio'].every((k) => text.includes(k)), text);
  check('software renderer flagged', /SOFTWARE renderer/.test(text));
  if (!full) check('phone draws less than laptop', report.runs[0].trianglesAvg < report.runs[1].trianglesAvg, report.runs.map((r) => r.trianglesAvg));

  // results card + copy
  check('card shown', await page.evaluate(() => !!document.querySelector('#bench-card #bench-report') && document.querySelector('#bench-report').value.includes('=== end ===')));
  check('input blocked behind the card', await page.evaluate(() => window.__game.getState().inputEnabled === false));
  await page.click('#bench-copy');
  await page.waitForTimeout(400);
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch((err) => `ERR ${err.message}`);
  check('copy report', clip === text, clip.slice(0, 80));
  await page.screenshot({ path: require('path').join(__dirname, '..', '.shots', 'optimize', 'bench-card.png') }).catch(() => {});
  await page.click('#bench-close');
  const after = await page.evaluate(() => ({ st: window.__game.getState(), q: window.__game.quality(), sky: window.__game.skyInfo(), status: window.__game.benchmarkStatus() }));
  check('card closed, input back', !after.status.cardOpen && !after.status.running && after.st.inputEnabled === true, after.st.inputEnabled);
  check('settings restored', JSON.stringify(after.q) === JSON.stringify(before.q), { before: before.q.preset, after: after.q.preset });
  check('player back', Math.hypot(after.st.position.x - before.st.position.x, after.st.position.z - before.st.position.z) < 1.5 && after.st.zone === before.st.zone, after.st.position);
  // the sky pin is gone: the clock shown is the real one again (same minute or the next few as before the run)
  const mins = (s) => { const m = /(\d+):(\d+)\s*(AM|PM)/.exec(s || ''); return m ? ((Number(m[1]) % 12) + (m[3] === 'PM' ? 12 : 0)) * 60 + Number(m[2]) : NaN; };
  const dm = (mins(after.sky.la) - mins(before.sky) + 1440) % 1440;
  check('sky restored to real time', dm >= 0 && dm <= Math.ceil(took / 60000) + 1, { before: before.sky, after: after.sky.la });

  // abort: a second run stopped early still reports, flagged
  const p2 = page.evaluate(() => window.__game.benchmark({ seconds: 30, warmup: 0, show: false }));
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.__game.benchmarkAbort());
  const r2 = await p2;
  check('abort', r2.report.runs.length === 1 && r2.report.runs[0].aborted === true && r2.report.runs[0].seconds < 25 && /ABORTED/.test(r2.text), r2.report.runs.map((r) => [r.aborted, r.seconds]));

  check('no console errors', errors.length === 0, errors.slice(0, 5));
  console.log('\n' + text + '\n');
  const fails = Object.values(checks).filter((v) => v !== 'ok').length;
  console.log(JSON.stringify({ checks: Object.keys(checks).length, failed: fails, tookMs: took }));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
