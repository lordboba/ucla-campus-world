// Class Rush against the REAL server (server/) with a scripted WebSocket client as the second player.
// Usage (from client/):
//   PORT=8797 npm --prefix ../server run start &
//   npx vite build -c dev-harness/gameplay/vite.config.ts && npx vite preview -c dev-harness/gameplay/vite.config.ts &   (proxies /ws → 8797)
//   node dev-harness/gameplay/online.cjs
const { chromium } = require('playwright');
const path = require('path');
const WebSocket = require(path.join(__dirname, '..', '..', '..', 'server', 'node_modules', 'ws'));
const BASE = process.env.BASE || 'http://127.0.0.1:5393';
const WS = process.env.WS || 'ws://127.0.0.1:8797/ws';
const SHOTS = path.join(__dirname, '..', '..', '.shots', 'gameplay');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = []; let failed = 0;
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };

/** Minimal protocol client (shared/types.ts): joins, keeps the latest game state, can report a state and claim. */
function bot(name) {
  const ws = new WebSocket(WS);
  const b = { ws, id: null, game: null, events: [], errors: [], chats: [], players: [] };
  const send = (m) => ws.send(JSON.stringify(m));
  ws.on('open', () => send({ t: 'join', name, color: '#e4572e' }));
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.t === 'welcome') { b.id = m.id; b.game = m.game; }
    else if (m.t === 'game') { b.game = m.game; b.events.push(m.event ?? 'update'); }
    else if (m.t === 'snap') b.players = m.players;
    else if (m.t === 'error') b.errors.push(m.message);
    else if (m.t === 'chat') b.chats.push(m);
  });
  b.state = (room, interior = null, p = [0, 0, 0]) => send({ t: 'state', zone: 'ucla', interior, room, p, yaw: 0, anim: 'idle' });
  b.claim = (id) => send({ t: 'claim', classroomId: id });
  b.close = () => ws.close();
  return b;
}
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(BASE + '/dev-harness/gameplay/index.html?res=1');
  await page.evaluate(() => window.__gpReady.then(() => true));
  await page.evaluate(() => window.__game.start('Alice', '#2774ae'));
  const gp = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__gp.describe())));
  const vis = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && !e.closest('.hidden') && e.getClientRects().length > 0; }, sel);
  const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? '', sel);
  const toasts = () => page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
  const shot = async (name, ms = 500) => { await sleep(ms); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };

  check('browser client is online', await until(() => page.evaluate(() => window.__game.game.state.netStatus === 'online' && !!window.__game.game.state.game)));
  const b = bot('Bot');
  check('scripted ws client joined the real server', await until(() => !!b.id && !!b.game));

  // ---- free roam: the server is already running rounds, but nothing shows until the player joins ----
  let d = await gp();
  const serverTarget = await page.evaluate(() => window.__game.game.state.game.targetClassroomId);
  check('server runs a round, but the client is in free roam (no banner, no waypoint)', !!serverTarget && !d.rush.joined && d.waypoint === null && !(await vis('#rush-banner')), `server target ${serverTarget}`);
  await page.evaluate((t) => window.__int.enterRoom(t), serverTarget); await sleep(1500);
  check('free roam: standing in the server\'s target room does NOT claim', (await page.evaluate(() => { const s = window.__game.game.state; return s.game.scores[s.playerId]; })) === 0 && b.events.every((e) => e !== 'round-won'));
  await page.evaluate(() => window.__int.exitBuilding()); await sleep(600);

  // ---- join from the menu ----
  await page.keyboard.press('Escape'); await sleep(250);
  check('menu shows the online status', /Online · 2 players/.test(await text('#menu-status')), await text('#menu-status'));
  await page.locator('#menu-rush').dispatchEvent('click'); await sleep(600);
  d = await gp();
  check('joining adopts the server round: banner, countdown, rush waypoint', d.rush.joined && d.rush.online && d.rush.targetId === serverTarget && d.waypoint?.rush && d.waypoint.classroomId === serverTarget && d.rush.remainingMs > 0 && d.rush.remainingMs <= 180000 && await vis('#rush-banner'), JSON.stringify(d.rush));
  await shot('30-online-rush');
  await page.keyboard.down('Tab'); await sleep(500);
  const rows = await page.evaluate(() => [...document.querySelectorAll('#score-rows .gp-score-row')].map((r) => r.textContent));
  check('scoreboard lists both players', rows.length === 2 && rows.some((r) => /Alice \(you\)/.test(r)) && rows.some((r) => /Bot/.test(r)), JSON.stringify(rows));
  await shot('31-online-scoreboard', 100);
  await page.keyboard.up('Tab');

  // ---- round A: the browser player wins by walking into the room ----
  const roundA = d.rush.round;
  await page.evaluate((t) => window.__int.enterRoom(t), serverTarget);
  const won = await until(async () => (await gp()).rush.myScore === 100, 8000);
  d = await gp();
  check('entering the target room sends the claim; the server awards the win (+100)', won && d.rush.claimed && d.rush.phase === 'intermission' && d.rush.lastWinner === 'You', JSON.stringify(d.rush));
  check('the bot saw round-won from the server with our score', b.events.includes('round-won') && Object.values(b.game.scores).includes(100) && b.game.lastWinner !== b.id, JSON.stringify(b.game));
  check('win toast shown', (await toasts()).some((t) => /You won round \d+! \+100 points/.test(t)), JSON.stringify(await toasts()));
  check('no "claim rejected" errors from the server', !(await toasts()).some((t) => /Server:/.test(t)));
  await shot('32-online-won', 300);

  // ---- round B: the bot wins, the browser player arrives late ----
  check('next round starts after the 8 s intermission', await until(async () => (await gp()).rush.round === roundA + 1, 12000));
  d = await gp();
  const targetB = d.rush.targetId;
  check('new target + new rush waypoint', targetB && targetB !== serverTarget && d.waypoint?.classroomId === targetB && d.rush.phase === 'active' && !d.rush.claimed, JSON.stringify(d.rush));
  await page.evaluate(() => window.__int.exitBuilding()); await sleep(300);
  b.state(targetB, 'somewhere'); await sleep(250); b.claim(targetB);
  check('bot wins round B on the server', await until(() => b.game.lastWinner === b.id, 4000), JSON.stringify(b.errors));
  await until(async () => (await gp()).rush.phase === 'intermission', 3000); // the page renders ~5 fps under software GL
  d = await gp();
  check('client shows the other player\'s win and keeps the waypoint for late points', d.rush.phase === 'intermission' && d.rush.lastWinner === 'Bot' && d.waypoint?.rush === true && (await toasts()).some((t) => /Bot won round/.test(t)), JSON.stringify(d.rush));
  await shot('33-online-other-won', 200);
  await page.evaluate((t) => window.__int.enterRoom(t), targetB);
  const late = await until(async () => (await gp()).rush.myScore === 125, 6000);
  d = await gp();
  check('arriving during the intermission earns the late points (+25 → 125)', late && d.rush.claimed, JSON.stringify(d.rush));
  await page.keyboard.down('Tab'); await sleep(500);
  const rows2 = await page.evaluate(() => [...document.querySelectorAll('#score-rows .gp-score-row')].map((r) => [...r.children].map((c) => c.textContent).join('|')));
  check('scoreboard ranks Alice 125 over Bot 100', /^1\|\|Alice \(you\)\|.*\|125$/.test(rows2[0]) && /^2\|\|Bot\|.*\|100$/.test(rows2[1]), JSON.stringify(rows2));
  await shot('34-online-scoreboard-2', 100);
  await page.keyboard.up('Tab');

  // ---- leaving the mode ----
  check('round C starts', await until(async () => (await gp()).rush.round === roundA + 2, 12000));
  await page.evaluate(() => window.__int.exitBuilding()); await sleep(300);
  await page.keyboard.press('KeyR'); await sleep(400);
  d = await gp();
  const targetC = await page.evaluate(() => window.__game.game.state.game.targetClassroomId);
  check('R leaves: free roam again while the server keeps its round', !d.rush.joined && d.waypoint === null && !(await vis('#rush-banner')) && !!targetC);
  check('no page / console errors', errors.length === 0, errors.join(' | '));

  // ---- server goes away → offline fallback ----
  b.close();
  if (process.env.SERVER_PID) {
    await page.evaluate(() => window.__gp.rush.join()); await sleep(500);
    process.kill(Number(process.env.SERVER_PID));
    const offline = await until(async () => { const v = (await gp()).rush; return !v.online && v.round === 1 && !!v.targetId; }, 15000);
    d = await gp();
    check('when the server disappears a joined player falls back to local rounds', offline && d.waypoint?.rush === true, JSON.stringify(d.rush));
    await shot('35-fallback-offline', 300);
  }

  await browser.close();
  console.log(results.join('\n'));
  console.log(failed ? `\n${failed} FAILED` : `\nall ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
