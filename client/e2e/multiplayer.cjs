// Two browsers against a running game server (default http://127.0.0.1:8787,
// which also serves client/dist). Verifies join, remote avatar interpolation,
// zone/interior visibility rule and chat. Usage: node e2e/multiplayer.cjs
const { chromium } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const report = { checks: {} };
  const check = (name, ok, detail) => { report.checks[name] = ok ? 'ok' : `FAIL ${detail ?? ''}`; };
  const errors = [];
  const open = async (name, color) => {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
    await page.goto(BASE + '/?aa=0&res=0.6');
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    return page;
  };
  const state = (p) => p.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; };

  const a = await open('Alice', '#e4572e');
  check('A online', await waitFor(async () => (await state(a)).net.status === 'online'), JSON.stringify((await state(a)).net));
  const b = await open('Bob', '#3bb273');
  check('B online', await waitFor(async () => (await state(b)).net.status === 'online'));
  check('A sees B', await waitFor(async () => (await state(a)).counts.remotePlayers === 1), JSON.stringify((await state(a)).counts));
  check('B sees A', await waitFor(async () => (await state(b)).counts.remotePlayers === 1));
  check('remote visible in same zone', await waitFor(async () => (await state(a)).counts.remoteVisible === 1));
  report.pingMs = (await state(a)).net.pingMs;

  // B stands 4 m north of A and walks; A looks at B and must see B's interpolated position follow
  const pa = (await state(a)).position;
  await b.evaluate(([x, z]) => { window.__game.teleport(x + 2, z - 5); window.__game.look(Math.PI / 2); }, [pa.x, pa.z]);
  await a.evaluate(() => window.__game.look(0, 0.2, 6));
  await sleep(1200);
  const remotePos = () => a.evaluate(() => { const g = window.__game.game.remotes.group.children[0]; return g ? { x: g.position.x, z: g.position.z, visible: g.visible } : null; });
  const r0 = await remotePos();
  const b0 = (await state(b)).position;
  check('remote avatar at sender position', !!r0 && Math.hypot(r0.x - b0.x, r0.z - b0.z) < 1.5, JSON.stringify([r0, b0]));
  await b.bringToFront();
  await b.keyboard.down('KeyW'); await sleep(2500); await b.keyboard.up('KeyW');
  await sleep(1200);
  const r1 = await remotePos(), b1 = (await state(b)).position;
  check('B moved', Math.hypot(b1.x - b0.x, b1.z - b0.z) > 1, JSON.stringify([b0, b1]));
  check('remote avatar followed', !!r1 && Math.hypot(r1.x - b1.x, r1.z - b1.z) < 1.5, JSON.stringify([r1, b1]));
  await a.screenshot({ path: path.join(SHOTS, '20-mp-alice-sees-bob.png') });

  // chat
  await b.keyboard.press('Enter'); await sleep(200); await b.keyboard.type('hi alice'); await b.keyboard.press('Enter');
  check('chat delivered to A', await waitFor(async () => (await a.locator('#chat-log').innerText()).includes('hi alice'), 5000), await a.locator('#chat-log').innerText());
  check('chat echoed to B', await waitFor(async () => (await b.locator('#chat-log').innerText()).includes('hi alice'), 5000));
  report.hudA = await a.locator('#hud-info').innerText();

  // visibility rule: other zone → hidden; simulated interior → hidden; back → visible
  await b.evaluate(() => window.__game.setZone('rosebowl'));
  check('hidden in other zone', await waitFor(async () => (await state(a)).counts.remoteVisible === 0 && (await state(a)).counts.remotePlayers === 1));
  await b.evaluate(() => window.__game.setZone('ucla'));
  check('visible again', await waitFor(async () => (await state(a)).counts.remoteVisible === 1));
  await b.evaluate(() => { window.__game.game.state.interior = 'way/1'; });
  check('hidden when in an interior', await waitFor(async () => (await state(a)).counts.remoteVisible === 0));
  await b.evaluate(() => { window.__game.game.state.interior = null; });
  check('visible when back outside', await waitFor(async () => (await state(a)).counts.remoteVisible === 1));

  // leave
  await b.close();
  check('A sees B leave', await waitFor(async () => (await state(a)).counts.remotePlayers === 0));
  report.gameState = await a.evaluate(() => window.__game.game.state.game);
  report.errors = errors;
  await browser.close();
  console.log(JSON.stringify(report, null, 1));
  process.exit(Object.values(report.checks).some((v) => v !== 'ok') || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
