// Minimal-HUD walkthrough against a running game server (default http://127.0.0.1:8787 serving client/dist):
// start screen (Credits link), the HUD right after start (Menu is its only button; no FPS / coordinates / compass /
// chat / help line), Enter opens no chat box, a raw 'chat' frame is refused and not relayed, emote + preset quick
// chat reach a raw socket and a second browser, quest board on J + tracker chip while a quest runs, the Esc menu
// (Activities entries, Controls incl. the bear line, Credits link), a phone viewport and credits.html.
// Screenshots + result.json go to client/.shots/hud/ (or $SHOTS).
//   NODE_PATH=/opt/node-tools/node_modules node e2e/hud.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = process.env.SHOTS || path.join(__dirname, '..', '.shots', 'hud');
fs.mkdirSync(SHOTS, { recursive: true });
const LOG = path.join(SHOTS, 'progress.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (s) => { fs.appendFileSync(LOG, `${new Date().toISOString()} ${s}\n`); console.log(s); };
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const checks = {}, errors = [], warnings = [], info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; note(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok || detail === undefined ? '' : JSON.stringify(detail)}`); };
  const watch = (page, name) => {
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); else if (m.type() === 'warning') warnings.push(`${name}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
  };
  const Q = '?aa=0&res=0.75';
  const openPage = async (name, ctxOpts, url = BASE + '/' + Q) => {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage(); watch(page, name);
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(url);
    return page;
  };
  const waitFor = async (fn, ms = 60000, step = 300) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch { /* busy */ } await sleep(step); } return false; };
  const shot = async (p, name, opts = {}) => { await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 240000, ...opts }); note(`shot ${name}`); };
  const gs = (p) => p.evaluate(() => window.__game.getState());
  const visible = (p, sel) => p.evaluate((s) => { const el = document.querySelector(s); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; }, sel);
  // which of the known HUD widgets are on screen right now
  const uiList = (p) => p.evaluate(() => {
    const known = ['#hud-info', '#menu-toggle', '.minimap', '#prompt', '.toast', '.trav-reticle', '#trav-combo', '#trav-speed', '.qs-tracker', '.gp-guide', '#rush-banner', '.int-chip', '.mount-chip', '.ucw-intro-chip',
      '.touch-stick', '#touch-swing', '#touch-run', '#touch-jump', '#touch-map', '#touch-use', '#touch-bear', '#touch-dash'];
    return known.filter((sel) => [...document.querySelectorAll(sel)].some((el) => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05; }));
  });
  const desk = { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 };

  // ---------- 1 start screen
  const a = await openPage('A', desk);
  await a.evaluate(() => window.__game.ready);
  await sleep(1500);
  const cred = await a.evaluate(() => { const l = document.querySelector('.start-credits'); return l ? { href: l.getAttribute('href'), text: l.textContent, w: l.getBoundingClientRect().width, keys: !!document.querySelector('.start-keys') } : null; });
  check('start screen: Credits link to credits.html, no key line', !!cred && cred.href === 'credits.html' && cred.w > 0 && !cred.keys, cred);
  await shot(a, '1-start-screen');

  // ---------- 2 in game, desktop
  await a.evaluate(() => window.__game.start('Alice', '#e4572e'));
  check('A online', await waitFor(async () => (await gs(a)).net.status === 'online'));
  await waitFor(async () => (await a.evaluate(() => document.getElementById('hud-info').textContent.length > 2)), 60000);
  await sleep(2500);
  info.hudDesktop = await uiList(a);
  const hudFacts = await a.evaluate(() => ({
    hudButtons: [...document.querySelectorAll('.hud .hud-buttons button')].map((b) => b.id),
    gone: ['fps-toggle', 'map-toggle', 'compass', 'chat', 'chat-input', 'chat-log', 'attribution', 'hud-more-toggle'].filter((id) => document.getElementById(id)),
    help: !!document.querySelector('.hud .help'), info: document.getElementById('hud-info').innerText,
  }));
  check('HUD: Menu is the only HUD button; FPS / Map buttons, compass, chat, help line, attribution absent', hudFacts.hudButtons.join() === 'menu-toggle' && hudFacts.gone.length === 0 && !hudFacts.help, hudFacts);
  info.hudInfoText = hudFacts.info;
  await shot(a, '2-hud-desktop');

  // ---------- Enter does not open a chat box
  await a.bringToFront();
  await a.keyboard.press('Enter'); await sleep(600);
  const ent = await a.evaluate(() => ({ active: document.activeElement?.tagName, inputs: [...document.querySelectorAll('#ui input, body > input')].filter((i) => i.getBoundingClientRect().width > 0).map((i) => i.id || i.type), inputEnabled: window.__game.game.input.enabled }));
  check('Enter does not open a chat box (no visible input, focus stays, gameplay input still on)', ent.inputs.length === 0 && ent.active !== 'INPUT' && ent.inputEnabled, ent);

  // ---------- raw sockets: 'chat' frame; social frames from A reach another client
  const save = () => fs.writeFileSync(path.join(SHOTS, 'result.json'), JSON.stringify({ checks, info, errors, warnings: warnings.slice(0, 40) }, null, 1));
  const aId = await a.evaluate(() => window.__game.game.state.playerId);
  const raw = await a.evaluate(() => new Promise((resolve) => {
    const mk = (name) => new Promise((res) => { const ws = new WebSocket(`ws://${location.host}/ws`); const got = []; ws.onmessage = (e) => got.push(JSON.parse(e.data)); ws.onopen = () => { ws.send(JSON.stringify({ t: 'join', name, color: '' })); setTimeout(() => { ws.send(JSON.stringify({ t: 'state', zone: 'ucla', interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' })); setTimeout(() => res({ ws, got }), 600); }, 400); }; });
    Promise.all([mk('RawC'), mk('RawD')]).then(([c, d]) => {
      c.got.length = 0; d.got.length = 0;
      c.ws.send(JSON.stringify({ t: 'chat', text: 'hello from a raw socket' }));
      setTimeout(() => {
        const out = { c: c.got.filter((m) => m.t !== 'snap' && m.t !== 'roster'), dTypes: [...new Set(d.got.map((m) => m.t))], dChat: d.got.filter((m) => m.t === 'chat' || JSON.stringify(m).includes('hello from a raw socket')).length };
        c.ws.close(); d.got.length = 0; window.__rawD = d;
        resolve(out);
      }, 2500);
    });
  }));
  const aChat = await a.evaluate(() => document.body.innerText.includes('hello from a raw socket'));
  check("server answers a raw 'chat' frame with an error", raw.c.length === 1 && raw.c[0].t === 'error' && /unknown message type/.test(raw.c[0].message), raw.c);
  check("the 'chat' frame is not relayed (raw client D got nothing, nothing on A's screen)", raw.dChat === 0 && !aChat, { raw, aChat });
  info.rawChat = raw;
  const ss = (p) => p.evaluate(() => window.__game.social.state());
  const em = await a.evaluate(() => window.__game.social.emote('dance-shuffle'));
  check('A starts an emote', em === true, em);
  const qc = await a.evaluate(() => window.__game.social.quickChat('go-bruins'));
  check('A sends a preset quick chat', qc === true, qc);
  const dGot = async () => a.evaluate(() => window.__rawD.got.filter((m) => String(m.t).startsWith('social:')));
  check("raw client D receives A's emote ('social:emote')", await waitFor(async () => (await dGot()).some((m) => m.t === 'social:emote' && m.from === aId && m.id === 'dance-shuffle'), 30000), await dGot());
  check("raw client D receives A's preset ('social:ping' with a phrase id, no free text)", await waitFor(async () => (await dGot()).some((m) => m.t === 'social:ping' && m.from === aId && m.phrase === 'go-bruins' && m.arg === undefined), 30000), await dGot());
  info.socialFrames = await dGot();
  await a.evaluate(() => { window.__rawD.ws.close(); window.__game.social.cancelEmote?.(); });
  save();

  // ---------- quests: hotkey, tracker chip
  await a.bringToFront();
  const qs = (p) => p.evaluate(() => window.__game.quests.state());
  await a.keyboard.press('KeyJ');
  check('J opens the quest board', await waitFor(async () => (await qs(a)).view === 'board' && await visible(a, '.qs-panel'), 30000), (await qs(a)).view);
  await sleep(1500); await shot(a, '6-quest-board');
  const focused = await a.evaluate(() => document.activeElement?.tagName);
  await a.keyboard.press('Enter'); await sleep(800);
  check('board: no button is focused by default, Enter starts no quest', focused !== 'BUTTON' && !(await qs(a)).solo && (await qs(a)).view === 'board', { focused, solo: (await qs(a)).solo });
  await a.keyboard.press('KeyJ'); await sleep(1200);
  check('J closes the board again (and it stays closed)', (await qs(a)).view === null && await a.evaluate(() => window.__game.game.input.enabled), (await qs(a)).view);
  await a.keyboard.press('KeyJ'); await waitFor(async () => (await qs(a)).view === 'board', 20000);
  await a.keyboard.press('Escape');
  check('Esc closes the board, menu stays closed', await waitFor(async () => (await qs(a)).view === null, 20000) && !(await gs(a)).gameplay.menuOpen);
  check('free roam: no tracker chip', !(await visible(a, '.qs-tracker')));
  const st = await a.evaluate(() => window.__game.quests.start('first-day', 11));
  check('a solo quest starts and the tracker chip shows', st.ok && await waitFor(async () => await visible(a, '.qs-tracker'), 30000), st);
  await sleep(2500); await shot(a, '7-quest-tracker');
  info.trackerText = await a.evaluate(() => document.querySelector('.qs-tracker')?.innerText.replace(/\s+/g, ' ').slice(0, 200));
  const dropped = await a.evaluate(() => window.__game.quests.abandon());
  check('abandoning removes the tracker chip', dropped && await waitFor(async () => !(await visible(a, '.qs-tracker')), 30000));

  // ---------- 3 menu
  await a.keyboard.press('Escape');
  check('Esc opens the menu', await waitFor(async () => await visible(a, '#menu .gp-menu-card'), 20000));
  info.menuGame = await a.evaluate(() => ({
    tabs: [...document.querySelectorAll('.gp-menu-tab')].map((t) => t.textContent),
    activities: [...document.querySelectorAll('#menu-activities button')].map((x) => ({ id: x.id, text: x.innerText.replace(/\s+/g, ' ').trim(), shown: x.getBoundingClientRect().width > 0 })),
    buttons: [...document.querySelectorAll('#menu .gp-menu-page:not(.hidden) button')].filter((x) => x.getBoundingClientRect().width > 0).map((x) => x.innerText.replace(/\s+/g, ' ').trim()),
    status: document.getElementById('menu-status')?.textContent, sky: document.getElementById('hud-sky')?.textContent,
    credits: document.getElementById('menu-credits')?.getAttribute('href'),
  }));
  check('menu: Activities holds the feature entries, Credits link present, tabs are Game/Settings/Controls', info.menuGame.activities.length >= 4 && info.menuGame.activities.every((x) => x.shown) && info.menuGame.credits === 'credits.html' && info.menuGame.tabs.join() === 'Game,Settings,Controls', info.menuGame);
  await sleep(1200); await shot(a, '3a-menu-game');
  await a.evaluate(() => document.querySelector('.gp-menu-body')?.scrollTo(0, 99999)); await sleep(500); await shot(a, '3a2-menu-game-scrolled');
  await a.click('.gp-menu-tab[data-tab="controls"]'); await sleep(800);
  info.controls = await a.evaluate(() => [...document.querySelectorAll('#menu-controls kbd')].map((k) => `${k.textContent}: ${k.nextElementSibling.textContent.slice(0, 50)}`));
  check('menu Controls: has the bear line, no Enter/chat, no F3', info.controls.some((l) => /^C: Ride the mini Bruin Bear/.test(l)) && !info.controls.some((l) => /^Enter|^F3|Chat$/.test(l)), info.controls);
  const keys = await a.evaluate(() => [...document.querySelectorAll('#menu-controls kbd')].map((k) => k.textContent));
  check('menu Controls: every gameplay key once (B J M P E C T V X, swing), touch rows last', new Set(keys).size === keys.length && ['B', 'J', 'M', 'P', 'E', 'C', 'T (hold)', 'V (hold)', 'X', 'Q or right mouse (hold)'].every((k) => keys.includes(k)) && keys.slice(-2).every((k) => /^Touch/.test(k)), keys);
  await shot(a, '3b-menu-controls');
  await a.evaluate(() => document.querySelector('.gp-menu-body')?.scrollTo(0, 99999)); await sleep(500); await shot(a, '3b2-menu-controls-scrolled');
  await a.click('.gp-menu-tab[data-tab="settings"]'); await sleep(800); await shot(a, '3c-menu-settings');
  await a.click('.gp-menu-tab[data-tab="game"]'); await sleep(500);
  await a.click('#quests-toggle');
  check('menu entry "Quest Board" opens the board and closes the menu', await waitFor(async () => (await qs(a)).view === 'board', 20000) && !(await gs(a)).gameplay.menuOpen);
  await a.evaluate(() => window.__game.quests.close());
  await a.keyboard.press('Escape'); await waitFor(async () => await visible(a, '#menu .gp-menu-card'), 20000);
  await a.click('#almanac-toggle');
  check('menu entry "Almanac" opens the almanac and closes the menu', await waitFor(async () => !(await gs(a)).gameplay.menuOpen && await a.evaluate(() => !window.__game.game.input.enabled), 20000));
  await sleep(800); await shot(a, '3d-almanac-from-menu');
  await a.keyboard.press('Escape'); await sleep(800);
  await a.keyboard.press('Escape'); await waitFor(async () => await visible(a, '#menu .gp-menu-card'), 20000);
  const menuOpenNow = await visible(a, '#menu .gp-menu-card');
  if (menuOpenNow) {
    const before = await a.evaluate(() => document.getElementById('life-chatter-toggle')?.textContent);
    await a.click('#life-chatter-toggle').catch(() => {});
    const after = await a.evaluate(() => document.getElementById('life-chatter-toggle')?.textContent);
    check('Chatter switch toggles and leaves the menu open', before !== after && await visible(a, '#menu .gp-menu-card'), { before, after });
    await a.click('#life-chatter-toggle').catch(() => {});
    await a.click('#social-toggle');
    check('menu entry "Social" opens the Social panel and closes the menu', await waitFor(async () => (await ss(a)).ui.panel && !(await gs(a)).gameplay.menuOpen, 20000));
    await sleep(800); await shot(a, '3e-social-panel');
    await a.click('.so-panel [data-act="close"]');
  } else check('menu reopened for the switch test', false, 'menu did not reopen');
  save();
  // ---------- second BROWSER client (light settings; two full pages do not always fit in this machine's memory)
  try {
    const b = await openPage('B', { viewport: { width: 480, height: 320 }, deviceScaleFactor: 1 }, BASE + '/?q=phone&aa=0&res=0.5');
    await b.evaluate(() => window.__game.ready);
    await b.evaluate(() => window.__game.start('Bob', '#3bb273'));
    check('B (browser) online', await waitFor(async () => (await gs(b)).net.status === 'online', 120000));
    check('B sees A', await waitFor(async () => (await gs(b)).counts.remoteVisible >= 1, 120000), (await gs(b)).counts);
    await sleep(1500);
    await a.evaluate(() => window.__game.social.emote('dance-shuffle'));
    check("B (browser) sees A's emote", await waitFor(async () => (await ss(b)).remotes[aId]?.emote === 'dance-shuffle', 90000), (await ss(b)).remotes[aId]);
    await a.evaluate(() => window.__game.social.quickChat('go-bruins'));
    check("B (browser) sees A's quick-chat bubble", await waitFor(async () => (await ss(b)).bubbles.some((x) => x.owner === aId && x.kind === 'quick' && x.text === 'Go Bruins!'), 90000), (await ss(b)).bubbles);
    await b.keyboard.press('Enter'); await sleep(400);
    await sleep(1500); await shot(b, '8-B-sees-A-emote-and-bubble');
    await b.context().close();
  } catch (e) { check('second browser client ran', false, String(e.message).slice(0, 200)); }
  save();
  await a.context().close().catch(() => {});

  // ---------- 4 phone
  const p = await openPage('Phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  await p.evaluate(() => window.__game.ready);
  await p.evaluate(() => window.__game.start('Dee', '#ff8fab'));
  check('phone online', await waitFor(async () => (await gs(p)).net.status === 'online'));
  await waitFor(async () => (await p.evaluate(() => document.getElementById('hud-info').textContent.length > 2)), 60000);
  await sleep(2500);
  info.hudPhone = await uiList(p);
  await shot(p, '4a-phone-hud');
  const ph = await p.evaluate(() => {
    const R = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] : null; };
    return { hudButtons: [...document.querySelectorAll('.hud .hud-buttons button')].map((x) => x.id), info: R('#hud-info'), menu: R('#menu-toggle'), minimap: R('.minimap'), touch: [...document.querySelectorAll('.touch button')].filter((x) => x.getBoundingClientRect().width > 0).map((x) => x.id) };
  });
  const hit = (r1, r2) => r1 && r2 && r1[0] < r2[2] && r2[0] < r1[2] && r1[1] < r2[3] && r2[1] < r1[3];
  check('phone: Menu is the only HUD button; location line and Menu do not overlap the minimap', ph.hudButtons.join() === 'menu-toggle' && !hit(ph.info, ph.minimap) && !hit(ph.menu, ph.minimap), ph);
  // touch players have no hotkeys: ONE compact Activities button (under Menu) opens the menu at Activities
  const act = await p.evaluate(() => {
    const R = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] : null; };
    return { extra: [...document.querySelectorAll('.hud-left button')].map((x) => x.id), act: R('#touch-activities'), menu: R('#menu-toggle'), info: R('#hud-info'), minimap: R('.minimap'), stick: R('#touch-stick'), swing: R('#touch-swing'), jump: R('#touch-jump'), run: R('#touch-run'), prompt: R('#prompt') };
  });
  check('phone: one Activities button, clear of the Menu button, location line, minimap, stick, Swing, Jump, Run', act.extra.join() === 'menu-toggle,touch-activities' && !!act.act && ['menu', 'info', 'minimap', 'stick', 'swing', 'jump', 'run'].every((k) => !hit(act.act, act[k])), act);
  check('phone: the interaction prompt (when shown) does not reach under the Swing button', !hit(act.prompt, act.swing), act);
  await p.tap('#touch-activities');
  const atAct = await p.evaluate(() => { const b = document.querySelector('.gp-menu-body').getBoundingClientRect(), a = document.getElementById('menu-activities-section').getBoundingClientRect(); return { open: !document.getElementById('menu').classList.contains('hidden'), top: Math.round(a.top - b.top), bottom: Math.round(a.bottom - b.bottom) }; });
  check('phone: Activities opens the menu with the Activities section in view', atAct.open && atAct.top >= -2 && atAct.bottom <= 2, atAct);
  await sleep(600); await shot(p, '4a2-phone-activities');
  await p.tap('#menu-close'); await sleep(400);
  info.phone = ph;
  await p.tap('#menu-toggle');
  check('phone: Menu opens by tap', await waitFor(async () => await visible(p, '#menu .gp-menu-card'), 20000));
  await sleep(1000); await shot(p, '4b-phone-menu');
  const fit = await p.evaluate(() => { const r = document.querySelector('#menu .gp-menu-card').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: innerWidth, h: innerHeight }; });
  check('phone: menu card fits the screen', fit.l >= 0 && fit.r <= fit.w + 1 && fit.b <= fit.h + 1, fit);
  await p.context().close(); save();

  // ---------- 5 credits page
  const c = await openPage('Credits', desk, BASE + '/credits.html');
  await sleep(800);
  info.credits = await c.evaluate(() => ({ title: document.title, h2: [...document.querySelectorAll('h2')].map((h) => h.textContent), back: document.querySelector('.back')?.getAttribute('href') }));
  await shot(c, '5a-credits'); await shot(c, '5b-credits-full', { fullPage: true });
  await c.context().close();

  check('no console errors / page errors', errors.length === 0, errors.slice(0, 10));
  fs.writeFileSync(path.join(SHOTS, 'result.json'), JSON.stringify({ checks, info, errors, warnings: warnings.slice(0, 40) }, null, 1));
  const fails = Object.entries(checks).filter(([, v]) => v !== 'ok');
  note(`DONE ${Object.keys(checks).length} checks, ${fails.length} failed, ${errors.length} console errors, ${warnings.length} warnings`);
  await browser.close();
})().catch((e) => { fs.appendFileSync(LOG, `CRASH ${e.stack}\n`); console.error(e); process.exit(1); });
