// Short single-player smoke run (about 5-8 minutes on software WebGL) for "light green" integration points:
// boot, join, minimal HUD, walk, enter + leave a building, the bear, the covered Strathmore tunnel, the bus to the
// Rose Bowl and back, no console errors. The full two-player walkthrough is e2e/full.cjs.
//   BASE=http://127.0.0.1:8787 NODE_PATH=/opt/node-tools/node_modules node e2e/smoke.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'smoke');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const POWELL = 'way/422876626';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = []; let failed = 0, n = 0;
  const check = (name, ok, detail) => { n++; if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', name, ok || detail === undefined ? '' : JSON.stringify(detail)); };
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/GL Driver Message|GPU stall|AudioContext/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  const state = () => page.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; };
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }).catch(() => {});

  await page.goto(BASE + '/?q=phone&aa=0&res=0.75&ride=3');
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Smoke', '#2774ae'));
  check('online', await waitFor(async () => (await state()).net.status === 'online'));

  // ---- HUD: only the location line, the Menu button, the minimap (prompt / toasts come and go)
  const hud = await page.evaluate(() => ({
    buttons: [...document.querySelectorAll('.hud-buttons button')].filter((b) => b.offsetParent !== null).map((b) => b.textContent.trim() || b.getAttribute('aria-label') || ''),
    chat: !!document.querySelector('#chat-input, .chat-input, #chat'),
    fps: !!document.querySelector('#fps-toggle'),
  }));
  check('HUD has the Menu button only, no chat, no FPS toggle', hud.buttons.length === 1 && /menu/i.test(hud.buttons[0]) && !hud.chat && !hud.fps, hud);

  // ---- walk: aim first, then hold W; the player moves and stays on the ground
  const p0 = (await state()).position;
  await page.evaluate(() => window.__game.look(Math.PI / 2, 0.3, 7));
  await page.keyboard.down('KeyW'); await sleep(4000); await page.keyboard.up('KeyW'); await sleep(500);
  const s1 = await state(), p1 = s1.position;
  const g1 = await page.evaluate(([x, z]) => window.__game.groundAt(x, z), [p1.x, p1.z]);
  check('walked with W', Math.hypot(p1.x - p0.x, p1.z - p0.z) > 1.5, [p0, p1]);
  check('on the ground after walking', Math.abs(p1.y - g1) < 0.4, { y: p1.y, ground: g1 });
  await shot('1-spawn');

  // ---- the bear
  if (await page.evaluate(() => !!window.__game.mount)) {
    await page.keyboard.press('KeyC');
    check('C summons the bear', await waitFor(async () => page.evaluate(() => window.__game.mount.state().riding), 20000), await page.evaluate(() => window.__game.mount.state().phase));
    await page.keyboard.press('KeyC');
    check('C gets off', await waitFor(async () => page.evaluate(() => !window.__game.mount.state().riding), 20000));
  }

  // ---- a building: in and out, back on the ground outside
  check('enter Powell', (await page.evaluate((id) => window.__game.enterBuilding(id, 0), POWELL)) !== false && await waitFor(async () => (await state()).interior === POWELL, 30000), (await state()).interior);
  await sleep(1500);
  await shot('2-powell');
  await page.evaluate(() => window.__game.exitBuilding());
  check('left Powell', await waitFor(async () => (await state()).interior === null, 30000));
  await sleep(800);
  const p2 = (await state()).position, g2 = await page.evaluate(([x, z]) => window.__game.groundAt(x, z), [p2.x, p2.z]);
  check('outside on the ground', Math.abs(p2.y - g2) < 0.5, { y: p2.y, ground: g2 });

  // ---- the covered street under Parking 8: walkable, and no tree stands in it
  await page.evaluate(() => { window.__game.teleport(-266, 247); window.__game.look(Math.PI / 2, 0.15, 6); });
  await sleep(2500);
  const t0 = (await state()).position;
  await page.keyboard.down('KeyW'); await sleep(4000); await page.keyboard.up('KeyW'); await sleep(400);
  const t1 = (await state()).position;
  check('walks along the Strathmore tunnel', Math.hypot(t1.x - t0.x, t1.z - t0.z) > 1.5 && t1.y < -5, [t0, t1]);
  await shot('3-tunnel');

  // ---- the bus to the Rose Bowl and back
  check('bus to the Rose Bowl', (await page.evaluate(() => window.__game.rideBus('rosebowl', true))) !== false && await waitFor(async () => (await state()).zone === 'rosebowl' && !(await state()).bus.riding, 90000), (await state()).zone);
  await sleep(2500);
  const r = (await state()).position, gr = await page.evaluate(([x, z]) => window.__game.groundAt(x, z), [r.x, r.z]);
  check('arrived on the ground at the Rose Bowl', Math.abs(r.y - gr) < 0.5, { y: r.y, ground: gr });
  await shot('4-rosebowl');
  check('bus back to UCLA', (await page.evaluate(() => window.__game.rideBus('ucla', true))) !== false && await waitFor(async () => (await state()).zone === 'ucla' && !(await state()).bus.riding, 90000), (await state()).zone);

  check('no console errors', errors.length === 0, errors.slice(0, 5));
  console.log(`SMOKE ${failed ? 'FAILED' : 'OK'}: ${n - failed}/${n} checks; screenshots in ${SHOTS}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
