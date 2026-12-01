// The six minigames end to end against the real game server (default http://127.0.0.1:8787 serving the built client).
// Every round is played by the bots through the REAL scene (window.__game.minigames.autoplay): the module's own bot
// for the camera minigames, a pilot that moves the real avatar for the real-player ones.
//   board   quest board "Activities" section (6 cards), a card button starts its activity
//   ft | derby | fg | trial | hunt | dash
//           started from the board card AND from its in-world post, played to the results card (medal, best,
//           board snippet), left -> free roam restored; abandoned mid-run -> restored; best persisted across a reload
//   extras  hunt solved at the real fact marker; dash glow sticks + lights-out in the real tunnel scene
//   multi   two contexts: A finishes a time trial and a tunnel dash -> B sees A on the boards and races A's ghost;
//           a run with a teleport is cancelled; point boards
//   input   real mouse / keyboard / touch (no bots): drag and Space shoot, Esc leaves, WASD + H in a hunt, Menu > Leave activity
//   phone   390x844 touch viewport: the board section and every minigame HUD stay inside the screen
// Screenshots go to client/.shots/minigames-intro/. The sky is pinned to noon with the TEST-ONLY hook.
//   BASE=http://127.0.0.1:5437 NODE_PATH=/opt/node-tools/node_modules node e2e/minigames.cjs [board|ft|derby|fg|trial|hunt|dash|input|extras|multi|phone ...]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'minigames-intro');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARTS = process.argv.slice(2);
const want = (p) => PARTS.length === 0 || PARTS.includes(p);
const IDS = { ft: 'free-throw', derby: 'home-run-derby', fg: 'field-goal', trial: 'swing-trial', hunt: 'scavenger-hunt', dash: 'tunnel-dash' };
const SPOT = { ft: 'pauley', derby: 'home-plate', fg: 'rose-bowl-tee', trial: 'trial-gate', hunt: 'hunt-box', dash: 'dash-start' };
const ZONE = { ft: 'ucla', derby: 'jrs', fg: 'rosebowl', trial: 'ucla', hunt: 'ucla', dash: 'ucla' };
/** Pilot speed (m/s) of the real-player rounds: brisk but below every server speed rule. */
const SPEED = { trial: 26, hunt: 40, dash: 11 };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; console.log(ok ? 'ok  ' : 'FAIL', name, ok || detail === undefined ? '' : JSON.stringify(detail).slice(0, 500)); };
  const watch = (page, name) => {
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`${name}: [${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
  };
  const DESKTOP = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 };
  const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true };
  const boot = async (page, name, color) => {
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    await page.evaluate(() => { try { window.__game.setSkyForTest({ time: 'noon', weather: 'clear' }); } catch { /* sky feature absent */ } });
  };
  const open = async (name, color, ctxOpts = DESKTOP, q = '?aa=0&res=0.5&q=phone') => {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    watch(page, name);
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/' + q);
    await boot(page, name, color);
    return page;
  };
  const gs = (p) => p.evaluate(() => window.__game.getState());
  const ms = (p) => p.evaluate(() => window.__game.minigames.state());
  const waitFor = async (fn, msMax = 25000, step = 300) => { const t = Date.now(); while (Date.now() - t < msMax) { try { if (await fn()) return true; } catch { /* page busy */ } await sleep(step); } return false; };
  const shot = async (p, name) => { await sleep(500); await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }); };
  /** Free roam is back: no session, input on, own HUD visible again, an exterior / tunnel scene, no minigame HUD left. */
  const restored = async (p) => { const st = await ms(p), g = await gs(p); return { ok: st.active === null && !st.inputBlocked && !st.hudFocus && st.huds === 0 && g.inputEnabled && !st.pilot && !/^arena:/.test(st.scene), st: { active: st.active, blocked: st.inputBlocked, focus: st.hudFocus, huds: st.huds, input: g.inputEnabled, scene: st.scene, pilot: st.pilot } }; };
  const inView = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && getComputedStyle(el).visibility !== 'hidden'; }).every((el) => { const r = el.getBoundingClientRect(); return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }), sel);
  const clickCard = (p, id, action = 'play') => p.evaluate(([i, a]) => { window.__game.quests.openBoard(); const b = document.querySelector(`[data-fk="act-${i}-${a}"]`); if (!b) return false; b.click(); return true; }, [id, action]);
  const playOut = async (p, key, tag, skill = 0.9, maxMs = 420000) => {
    const auto = await p.evaluate(([sk, sp]) => window.__game.minigames.autoplay(sk, sp ? { speed: sp } : {}), [skill, SPEED[key] || 0]);
    if (!auto.ok) return { ok: false, auto };
    await waitFor(async () => (await ms(p)).state === 'playing', 30000);
    await sleep(key === 'ft' ? 9000 : key === 'derby' ? 12000 : 6000);
    if (tag) await shot(p, `${tag}-play`);
    const done = await waitFor(async () => (await ms(p)).state === 'results', maxMs, 1000);
    if (tag) await shot(p, `${tag}-results`);
    return { ok: done, res: await p.evaluate(() => window.__game.minigames.results()), st: await ms(p) };
  };

  /** One activity: board start -> bot round -> results -> leave; post start -> abandon mid-run; reload -> best kept. */
  const activity = async (key) => {
    const id = IDS[key];
    const a = await open('Alice', '#e4572e');
    check(`${key}: online`, await waitFor(async () => (await gs(a)).net.status === 'online'));
    // ---- from the board card
    check(`${key}: board card starts the activity`, (await clickCard(a, id)) && await waitFor(async () => (await ms(a)).active === id && (await ms(a)).state === 'intro', 90000), await ms(a));
    let st = await ms(a);
    check(`${key}: rules card is modal (input held)`, st.inputBlocked && st.huds === 1 && st.zone === ZONE[key], { blocked: st.inputBlocked, huds: st.huds, zone: st.zone });
    await shot(a, `${key}-01-rules`);
    const round = await playOut(a, key, `${key}-02`);
    const res = round.res;
    check(`${key}: the bot plays the round to the results card`, round.ok && !!res && res.open && res.result.completed === true, { ok: round.ok, res, dbg: round.st && round.st.debug });
    if (res && res.result) {
      info[`${key}.result`] = { score: res.result.score, medal: res.result.medal, kind: res.result.scoreKind, boardId: res.result.boardId, stats: res.result.stats, hasGhost: !!res.result.ghost };
      check(`${key}: results show a score, the medal line and the personal best`, !!res.model && typeof res.model === 'object' && (res.result.scoreKind === 'time' ? res.result.score > 1000 : res.result.score >= 0), res.model);
      if (res.result.scoreKind === 'time') check(`${key}: the run produced a valid ghost`, !!res.result.ghost, res.result.stats);
    }
    const cardText = await a.evaluate(() => document.querySelector('.mg-card')?.textContent ?? '');
    check(`${key}: results card has Play again / Leave`, /again/i.test(cardText) && /leave|done|exit/i.test(cardText), cardText.slice(0, 300));
    await sleep(1500);
    const sub = (await ms(a)).lastSubmit;
    info[`${key}.submit`] = sub;
    check(`${key}: the round reached the online board`, !!sub && sub.accepted === true, sub);
    const boardRows = await a.evaluate(() => document.querySelectorAll('.mg-board div').length);
    check(`${key}: leaderboard snippet on the results card`, boardRows >= 1, boardRows);
    await a.evaluate(() => window.__game.minigames.input('secondary'));
    await sleep(600);
    let r = await restored(a);
    check(`${key}: leaving the results card restores free roam`, r.ok, r.st);
    const bests = await a.evaluate(() => window.__game.minigames.bests());
    info[`${key}.bests`] = { points: bests.points[id], medal: bests.medals[id], runs: bests.runs };
    // ---- from the in-world post, abandoned mid-run
    const used = await a.evaluate((sp) => window.__game.minigames.useSpot(sp), SPOT[key]);
    check(`${key}: the in-world post starts the activity`, used && (await ms(a)).active === id, await ms(a));
    await a.evaluate(([sk, sp]) => window.__game.minigames.autoplay(sk, sp ? { speed: sp } : {}), [0.5, SPEED[key] || 0]);
    await waitFor(async () => (await ms(a)).state === 'playing', 40000);
    await sleep(2500);
    check(`${key}: abandon mid-run`, (await a.evaluate(() => window.__game.minigames.abandon())) === true);
    await sleep(600);
    r = await restored(a);
    check(`${key}: abandoning restores free roam (input, camera, HUD)`, r.ok, r.st);
    const cam = (await gs(a)).camera;
    check(`${key}: the orbit camera is the player's again`, Number.isFinite(cam.yaw) && Math.abs((await a.evaluate(() => window.__game.game.camera.fov)) - 60) < 8, cam);
    const lastRes = await a.evaluate(() => window.__game.minigames.results());
    check(`${key}: an abandoned round is not a completed result`, !!lastRes && lastRes.open === false && (lastRes.result === null || lastRes.result.completed === false), lastRes && lastRes.result);
    // ---- persistence
    await a.reload();
    await boot(a, 'Alice', '#e4572e');
    await sleep(800);
    const after = await a.evaluate(() => window.__game.minigames.bests());
    const kept = res && res.result ? (res.result.scoreKind === 'points' ? (key === 'hunt' ? !!after.raw && Object.keys(after.raw.best || {}).some((k) => k.startsWith('scavenger-hunt')) : after.points[id] === bests.points[id] && after.points[id] !== null) : after.runs.length >= 1 && after.runs.some((x) => res.result.boardId.endsWith(x.courseId))) : false;
    check(`${key}: the best survives a reload`, kept, { before: info[`${key}.bests`], after: { points: after.points[id], runs: after.runs, raw: after.raw && after.raw.best } });
    await a.context().close();
  };

  // =====================================================================================================
  if (want('board')) {
    const a = await open('Alice', '#e4572e');
    await a.evaluate(() => window.__game.quests.openBoard());
    await sleep(500);
    const cards = await a.evaluate(() => [...document.querySelectorAll('[data-section="activities"] [data-activity]')].map((c) => ({ id: c.dataset.activity, title: c.querySelector('h3')?.textContent, buttons: [...c.querySelectorAll('button')].map((b) => b.textContent), rewards: c.querySelectorAll('.qs-reward').length })));
    check('board: the Activities section lists the six minigames', cards.length === 6 && Object.values(IDS).every((id) => cards.some((c) => c.id === id)), cards);
    check('board: every card shows its three cosmetic rewards and a start button', cards.every((c) => c.rewards === 3 && c.buttons.length >= 1), cards);
    check('board: ONE board (quests and activities in the same panel)', (await a.evaluate(() => document.querySelectorAll('.qs-panel').length)) === 1 && (await a.evaluate(() => document.querySelectorAll('.qs-grid').length)) === 2);
    await a.evaluate(() => document.querySelector('#qs-activities')?.scrollIntoView());
    await shot(a, 'board-01-activities');
    await a.evaluate(() => { [...document.querySelectorAll('.qs-tab')].find((t) => /Multiplayer/.test(t.textContent))?.click(); });
    await sleep(300);
    check('board: the Multiplayer filter hides the (solo) activities', (await a.evaluate(() => document.querySelectorAll('[data-section="activities"]').length)) === 0);
    await a.evaluate(() => window.__game.quests.close());
    const list = await a.evaluate(() => window.__game.minigames.list());
    check('helpers: list() has the six activities', list.length === 6, list.map((x) => x.id));
    const spots = await a.evaluate(() => window.__game.minigames.spots());
    info.spots = spots;
    check('in-world posts stand on the campus (free throws, time trial, hunt)', ['pauley', 'trial-gate', 'hunt-box'].every((id) => spots.some((s) => s.id === id && s.inScene && s.interactable)), spots);
    // rewards exist in the ONE cosmetics catalogue (the quests wardrobe)
    const granted = await a.evaluate(() => { const q = window.__game.quests; const ok = q.grant('mini-ft-wristband'); const eq = q.equip('mini-ft-wristband'); return { ok, eq, cos: q.state().cosmetics.sent }; });
    check('rewards: minigame cosmetics live in the quests wardrobe', granted.ok && granted.eq && granted.cos.includes('mini-ft-wristband'), granted);
    await a.context().close();
  }

  for (const key of ['ft', 'derby', 'fg', 'trial', 'hunt', 'dash']) if (want(key)) await activity(key);

  // =====================================================================================================
  if (want('input')) {
    // real devices, no bots: mouse drag + keyboard on the desktop page, taps on the phone page
    const a = await open('Alice', '#e4572e');
    await a.evaluate(() => window.__game.minigames.start('free-throw', { skipIntro: true }));
    await waitFor(async () => (await ms(a)).state === 'playing', 30000);
    const shots0 = (await ms(a)).debug.shots;
    await a.mouse.move(640, 300); await a.mouse.down(); await a.mouse.move(640, 380, { steps: 4 }); await a.mouse.move(640, 470, { steps: 4 }); await a.mouse.up();
    check('input: a mouse drag on the canvas shoots a free throw', await waitFor(async () => (await ms(a)).debug.shots > shots0, 8000), (await ms(a)).debug);
    await sleep(1500);
    const shots1 = (await ms(a)).debug.shots;
    await a.keyboard.down('Space'); await sleep(700); await a.keyboard.up('Space');
    check('input: holding and releasing Space shoots', await waitFor(async () => (await ms(a)).debug.shots > shots1, 8000), (await ms(a)).debug);
    check('input: the game input stays held during a camera minigame', (await gs(a)).inputEnabled === false);
    await a.keyboard.press('Escape');
    await sleep(500);
    check('input: Esc leaves a camera minigame', (await restored(a)).ok && (await a.evaluate(() => document.getElementById('menu').classList.contains('hidden'))), (await restored(a)).st);
    // real-player round: the avatar walks with the real keys under the minigame HUD; Esc opens the menu, which has the Leave button
    await a.evaluate(() => window.__game.minigames.start('scavenger-hunt', { skipIntro: true }));
    await waitFor(async () => (await ms(a)).state === 'playing', 30000);
    const p0 = (await gs(a)).position;
    await a.keyboard.down('KeyW'); await sleep(2500); await a.keyboard.up('KeyW');
    const p1 = (await gs(a)).position;
    check('input: WASD moves the real avatar during a hunt', Math.hypot(p1.x - p0.x, p1.z - p0.z) > 2 && (await gs(a)).inputEnabled, { p0, p1 });
    await a.keyboard.press('KeyH');
    check('input: H asks for a hint (hint ladder)', await waitFor(async () => (await ms(a)).debug.hintLevel === 1, 5000), (await ms(a)).debug);
    await a.keyboard.press('Escape');
    await sleep(400);
    const leaveBtn = await a.evaluate(() => { const b = document.getElementById('menu-leave-activity'); const open = !document.getElementById('menu').classList.contains('hidden'); return { open, shown: !!b && b.style.display !== 'none', text: b && b.textContent }; });
    check('input: Esc opens the menu with "Leave activity" during a real-player round', leaveBtn.open && leaveBtn.shown && /Leave activity/.test(leaveBtn.text), leaveBtn);
    await a.click('#menu-leave-activity');
    await sleep(500);
    check('input: Menu > Leave activity restores free roam', (await restored(a)).ok, (await restored(a)).st);
    await a.context().close();
    const p = await open('Pat', '#17bebb', PHONE);
    await p.evaluate(() => window.__game.minigames.start('field-goal', { skipIntro: true }));
    await waitFor(async () => (await ms(p)).state === 'playing' && (await ms(p)).debug.phase === 'aim', 60000);
    const kick = await p.evaluate(() => { const b = [...document.querySelectorAll('.mg-btn')].find((x) => /KICK/.test(x.textContent)); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await p.touchscreen.tap(kick[0], kick[1]);
    check('input (touch): tapping KICK starts the power meter', await waitFor(async () => (await ms(p)).debug.phase !== 'aim', 6000), (await ms(p)).debug);
    await p.touchscreen.tap(195, 420);
    await sleep(400);
    await p.touchscreen.tap(195, 420);
    check('input (touch): taps on the view stop the meters and the ball is kicked', await waitFor(async () => { const d = (await ms(p)).debug; return d.phase === 'flight' || d.phase === 'result' || d.index >= 1; }, 10000), (await ms(p)).debug);
    await p.evaluate(() => window.__game.minigames.abandon());
    await p.context().close();
  }

  // =====================================================================================================
  if (want('extras')) {
    const a = await open('Alice', '#e4572e');
    // ---- hunt: the REAL fact marker of the clue's place solves it (E at the plaque) and the fact joins the Almanac
    await a.evaluate(() => window.__game.minigames.start('scavenger-hunt', { skipIntro: true }));
    await waitFor(async () => (await ms(a)).state === 'playing', 30000);
    let d = (await ms(a)).debug;
    check('hunt: the clue never names the place', !!d.clue && !!d.target && !d.clue.text.includes(d.target.name || '\u0000'), d.clue);
    const cold = d.level;
    const read = await a.evaluate((t) => { const g = window.__game; g.teleport(t.pos[0], t.pos[1] + 1.5); g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]); const it = g.game.interactions.get('fact:' + t.placeId); if (!it) return { marker: false }; g.game.bus.emit('interact', { target: it, handled: false }); return { marker: true }; }, d.target);
    check('hunt: the place has a real fact marker', read.marker, d.target);
    check('hunt: reading the real plaque solves the clue', await waitFor(async () => (await ms(a)).debug.index === 1 || (await ms(a)).debug.score > 0, 8000), (await ms(a)).debug);
    const alm = await a.evaluate((t) => { const f = window.__game.app.services.get('facts'); return f.plaquesFor(t.placeId).some((p) => p.discovered > 0); }, d.target).catch((e) => String(e));
    check('hunt: the fact joined the Almanac', alm === true, alm);
    info.huntMeter = { before: cold };
    await a.evaluate(() => { try { document.querySelector('.fx-card-layer button')?.click(); } catch { /* no card */ } window.__game.minigames.abandon(); });
    await sleep(400);
    // ---- dash: glow sticks in the real corridor, lights-out fog for the round only
    await a.evaluate(() => window.__game.minigames.start('tunnel-dash', { variant: 'lights-out', skipIntro: true }));
    await waitFor(async () => (await ms(a)).state === 'playing', 40000);
    const fog = await a.evaluate(() => { const sc = window.__game.game.scenes.current.scene; return sc.fog ? { far: sc.fog.far, color: sc.fog.color.getHex() } : null; });
    check('dash lights-out: the real tunnel goes dark (short black fog)', !!fog && fog.far <= 15 && fog.color === 0 && (await ms(a)).debug.variant === 'lights-out', fog);
    await a.keyboard.press('KeyG');
    await sleep(600);
    const glow = await a.evaluate(() => { const g = window.__game.game.scenes.current.scene.getObjectByName('minigame:glow-sticks'); return { meshes: g ? g.children.length : -1, left: window.__game.minigames.state().debug.glowLeft }; });
    check('dash: G drops a glow stick in the real corridor', glow.meshes === 1 && glow.left === 9, glow);
    check('dash: the game minimap is hidden (the fog-of-war map is the only map)', await a.evaluate(() => getComputedStyle(document.querySelector('.minimap-wrap')).visibility === 'hidden' && !!document.querySelector('.mg-minimap')));
    await shot(a, 'dash-03-lights-out');
    await a.evaluate(() => window.__game.minigames.abandon());
    await sleep(400);
    const after = await a.evaluate(() => { const sc = window.__game.game.scenes.current.scene; return { dark: !!sc.fog && sc.fog.isFog === true && sc.fog.far <= 15, sticks: !!sc.getObjectByName('minigame:glow-sticks'), interior: window.__game.game.state.interior }; });
    check('dash: leaving restores the tunnel lighting and removes the sticks; the player stays underground in free roam', after.dark === false && !after.sticks && after.interior === 'tunnels' && (await restored(a)).ok, after);
    await a.context().close();
  }

  // =====================================================================================================
  if (want('multi')) {
    const a = await open('Alice', '#e4572e'), b = await open('Bob', '#2774ae');
    check('multi: both online', await waitFor(async () => (await gs(a)).net.status === 'online' && (await gs(b)).net.status === 'online'));
    // ---- A flies the featured time trial
    await a.evaluate(() => window.__game.minigames.start('swing-trial', { race: 'none' }));
    const ra = await playOut(a, 'trial', 'multi-01-a-trial');
    const boardId = ra.res && ra.res.result ? ra.res.result.boardId : '';
    await sleep(1500);
    check('multi: A finished the trial and the server accepted the ghost run', ra.ok && (await ms(a)).lastSubmit?.accepted === true, { sub: (await ms(a)).lastSubmit, res: ra.res && ra.res.result && ra.res.result.stats });
    const top = await b.evaluate((id) => window.__game.minigames.leaderboard(id), boardId).catch((e) => String(e));
    check('multi: B sees A\'s time on the course board', Array.isArray(top) && top.length >= 1 && top[0].name === 'Alice' && top[0].hasGhost === true && Math.abs(top[0].score - ra.res.result.score) < 2, top);
    const ghost = await b.evaluate((id) => window.__game.minigames.ghost(id, 'Alice'), boardId).catch((e) => String(e));
    check('multi: the server serves A\'s ghost', !!ghost && ghost.length > 50, ghost);
    await a.evaluate(() => window.__game.minigames.input('secondary'));
    // ---- B races A's ghost (the board's top ghost)
    const sb = await b.evaluate(() => window.__game.minigames.start('swing-trial', { race: 'top' }));
    const race = (await ms(b)).debug && (await ms(b)).debug.race;
    check('multi: B races the top ghost of the board (A)', sb.ok && !!race && race.source === 'shared' && race.label === 'Alice', race);
    const rb = await playOut(b, 'trial', 'multi-02-b-ghost-race', 0.7);
    check('multi: B finishes with split deltas against A', rb.ok && rb.res.result.stats.some((x) => /vs Alice/.test(x.label)), rb.res && rb.res.result && rb.res.result.stats);
    await sleep(1500);
    const top2 = await a.evaluate((id) => window.__game.minigames.leaderboard(id), boardId).catch((e) => String(e));
    check('multi: both are on the board, fastest first', Array.isArray(top2) && top2.length === 2 && top2[0].score <= top2[1].score, top2);
    await b.evaluate(() => window.__game.minigames.input('secondary'));
    // ---- a teleport during a timed run cancels it (client rule; the server refuses relocated runs as well)
    await a.evaluate(() => window.__game.minigames.start('swing-trial', { race: 'none' }));
    await a.evaluate(() => window.__game.minigames.autoplay(0.9, { speed: 20 }));
    await waitFor(async () => (await ms(a)).state === 'playing' && (await ms(a)).debug.started === true, 60000);
    await a.evaluate(() => { const g = window.__game; g.minigames.autoplay(null); g.teleport(g.game.state.pos[0] + 300, g.game.state.pos[2] + 200); });
    check('multi: a teleport cancels the timed run', await waitFor(async () => (await ms(a)).active === null, 15000), await ms(a));
    check('multi: after the cancel free roam is restored', (await restored(a)).ok, (await restored(a)).st);
    // ---- point board
    // a point board keeps each player's BEST: "Alice" may already be on it from the solo part of this run
    const ftBefore = await b.evaluate(() => window.__game.minigames.leaderboard('free-throw')).catch(() => []);
    const aliceBest = Array.isArray(ftBefore) ? Math.max(0, ...ftBefore.filter((e) => e.name === 'Alice').map((e) => e.score)) : 0;
    await a.evaluate(() => window.__game.minigames.start('free-throw', { skipIntro: true }));
    const rf = await playOut(a, 'ft', null, 0.8);
    await sleep(1500);
    const ftTop = await b.evaluate(() => window.__game.minigames.leaderboard('free-throw')).catch((e) => String(e));
    check('multi: point boards (free throws): B sees A\'s score', rf.ok && Array.isArray(ftTop) && ftTop.some((e) => e.name === 'Alice' && e.score === Math.max(aliceBest, rf.res.result.score)), { ok: rf.ok, aliceBest, scored: rf.res?.result?.score ?? null, state: rf.st?.state ?? null, board: ftTop });
    await a.context().close(); await b.context().close();
  }

  // =====================================================================================================
  if (want('phone')) {
    const p = await open('Pat', '#17bebb', PHONE);
    await p.evaluate(() => window.__game.quests.openBoard());
    await sleep(500);
    await p.evaluate(() => document.querySelector('#qs-activities')?.scrollIntoView());
    await shot(p, 'phone-01-board-activities');
    check('phone: activity cards fit the 390 px screen', await p.evaluate(() => [...document.querySelectorAll('[data-activity]')].every((c) => { const r = c.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; })));
    await p.evaluate(() => window.__game.quests.close());
    for (const key of ['ft', 'derby', 'fg', 'trial', 'hunt', 'dash']) {
      const s0 = await p.evaluate((id) => window.__game.minigames.start(id), IDS[key]);
      await sleep(600);
      check(`phone ${key}: rules card inside the screen`, s0.ok && await inView(p, '.mg-card, .mg-card button'), s0.reason);
      await shot(p, `phone-${key}-01-rules`);
      await p.evaluate(([sk, sp]) => window.__game.minigames.autoplay(sk, sp ? { speed: sp } : {}), [0.9, SPEED[key] || 0]);
      await waitFor(async () => (await ms(p)).state === 'playing', 40000);
      await sleep(key === 'ft' || key === 'derby' ? 9000 : 5000);
      check(`phone ${key}: HUD boxes and buttons inside the screen`, await inView(p, '.mg-box, .mg-btn, .mg-leave, .mg-clue, .mg-minimap'));
      if (IDS[key] === 'swing-trial' || IDS[key] === 'scavenger-hunt' || IDS[key] === 'tunnel-dash') check(`phone ${key}: the touch controls stay usable under the HUD`, await p.evaluate(() => { const st = document.getElementById('touch-stick'); if (!st) return false; const r = st.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && (st.contains(top) || top === st); }));
      await shot(p, `phone-${key}-02-play`);
      if (key === 'fg' || key === 'derby') { await waitFor(async () => (await ms(p)).state === 'results', 300000, 1000); check(`phone ${key}: results card inside the screen`, await inView(p, '.mg-card, .mg-card button')); await shot(p, `phone-${key}-03-results`); }
      await p.evaluate(() => window.__game.minigames.abandon());
      await sleep(500);
      check(`phone ${key}: back to free roam`, (await restored(p)).ok, (await restored(p)).st);
    }
    await p.context().close();
  }

  await browser.close();
  const failed = Object.entries(checks).filter(([, v]) => v !== 'ok');
  console.log(JSON.stringify({ info }, null, 1).slice(0, 6000));
  console.log(`\n${Object.keys(checks).length - failed.length}/${Object.keys(checks).length} checks ok; console errors/warnings: ${errors.length}`);
  for (const e of errors.slice(0, 30)) console.log('  ', e.slice(0, 400));
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
