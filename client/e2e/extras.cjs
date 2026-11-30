// Extra checks: (1) fixture fallback when world/*.json is missing, (2) touch
// controls on an emulated phone, (3) the Vite dev server (DEV=http://127.0.0.1:5173).
const { chromium, devices } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:4173';
const DEV = process.env.DEV || '';
const SHOTS = path.join(__dirname, '..', '.shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const report = { checks: {} }, errors = [];
  const check = (name, ok, detail) => { report.checks[name] = ok ? 'ok' : `FAIL ${detail ?? ''}`; };
  const watch = (page, tag) => { page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`)); page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|404/.test(m.text())) errors.push(`${tag}: ${m.text()}`); }); };

  // 1. fixture fallback
  let page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  watch(page, 'fixture');
  await page.route('**/world/*.json', (r) => r.fulfill({ status: 404, body: 'nope' }));
  await page.goto(BASE + '/?res=1');
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => { window.__game.start('Fix', '#8e5fd0'); window.__game.look(0.6, 0.45, 40); });
  await sleep(2500);
  let s = await page.evaluate(() => window.__game.getState());
  check('fixture used on 404', s.fixture === true && s.counts.buildings > 5 && /fixture/.test(s.zoneName), JSON.stringify([s.fixture, s.zoneName, s.counts.buildings]));
  await page.screenshot({ path: path.join(SHOTS, '40-fixture.png') });
  await page.close();

  // 2. touch
  const ctx = await browser.newContext({ ...devices['Pixel 5'] });
  page = await ctx.newPage();
  watch(page, 'touch');
  await page.goto(BASE + '/?aa=0');
  await page.evaluate(() => window.__game.ready);
  await page.tap('#play');
  await sleep(800);
  check('touch controls visible', await page.locator('#touch-stick').isVisible());
  const p0 = (await page.evaluate(() => window.__game.getState())).position;
  const box = await page.locator('#touch-stick').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  await touch('touchStart', cx, cy); await touch('touchMove', cx, cy - 40); await sleep(2500); await touch('touchEnd');
  const p1 = (await page.evaluate(() => window.__game.getState())).position;
  check('joystick moves player', Math.hypot(p1.x - p0.x, p1.z - p0.z) > 0.8, JSON.stringify([p0, p1]));
  await page.tap('#touch-jump'); await sleep(350);
  report.touchJumpY = (await page.evaluate(() => window.__game.getState())).position.y;
  await page.screenshot({ path: path.join(SHOTS, '41-touch.png') });
  await ctx.close();

  // 3. dev server
  if (DEV) {
    page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    watch(page, 'dev');
    await page.goto(DEV + '/?aa=0&res=0.6');
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(() => window.__game.start('Dev', '#00a5b5'));
    await sleep(3000);
    s = await page.evaluate(() => window.__game.getState());
    check('dev server loads real data', s.fixture === false && s.counts.buildings > 1000, JSON.stringify(s.counts));
    report.devNet = s.net;
    await page.close();
  }
  report.errors = errors;
  await browser.close();
  console.log(JSON.stringify(report, null, 1));
  process.exit(Object.values(report.checks).some((v) => v !== 'ok') || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
