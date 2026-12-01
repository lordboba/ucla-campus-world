// The first minute end to end against the real game server (default http://127.0.0.1:8787 serving the built client).
// Automated browsers do not get the automatic intro (so the other suites keep a clean HUD): this suite opens the
// page with ?intro=1, which is exactly what a first-time player gets.
//   fresh   fresh profile: spawn view at the Bruin Bear, the intro starts, every step is completed by REAL input
//           (mouse look, W, Shift+W, Space, Q swing at the beacon, M), "What next?" card, reload -> not shown again
//   skip    Skip works at every step (Backspace and the Skip button); time-outs move on by themselves
//   next    the three "What next?" entries do what they say; Just explore; replay from the menu
//   tips    one-time tips through the real triggers, the rate limit, never during a minigame, the settings switch
//   phone   390x844 touch viewport: touch glyphs, real taps on Jump / Map, card inside the screen; reduced motion
// Screenshots go to client/.shots/minigames-intro/.
//   BASE=http://127.0.0.1:5437 NODE_PATH=/opt/node-tools/node_modules node e2e/intro.cjs [fresh|skip|next|tips|phone ...]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'minigames-intro');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARTS = process.argv.slice(2);
const want = (p) => PARTS.length === 0 || PARTS.includes(p);

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; console.log(ok ? 'ok  ' : 'FAIL', name, ok || detail === undefined ? '' : JSON.stringify(detail).slice(0, 600)); };
  const watch = (page, name) => {
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`${name}: [${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
  };
  const DESKTOP = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 };
  const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true };
  const boot = async (page, name = 'Newbie', color = '#e4572e') => {
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    await page.evaluate(() => { try { window.__game.setSkyForTest({ time: 'noon', weather: 'clear' }); } catch { /* sky feature absent */ } });
    await sleep(300);
  };
  const open = async (ctxOpts = DESKTOP, q = '?aa=0&res=0.5&q=phone&intro=1') => {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    watch(page, 'page');
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/' + q);
    await boot(page);
    return page;
  };
  const is = (p) => p.evaluate(() => window.__game.intro.state());
  const gs = (p) => p.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 20000, step = 200) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch { /* page busy */ } await sleep(step); } return false; };
  const shot = async (p, name) => { await sleep(350); await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }); };
  const stepIs = (p, step) => waitFor(async () => { const s = await is(p); return s.phase === 'step' && s.step === step; }, 15000);
  const inView = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && getComputedStyle(el).visibility !== 'hidden'; }).every((el) => { const r = el.getBoundingClientRect(); return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }), sel);
  /** Events that complete a step (for getting TO a step quickly; the 'fresh' part uses real input instead). */
  const DONE = { look: { type: 'looked', radians: 2 }, walk: { type: 'moved', metres: 6 }, sprint: { type: 'sprinted', seconds: 2 }, jump: { type: 'jumped' }, map: { type: 'mapOpened' } };
  const advanceTo = async (p, target) => {
    for (let guard = 0; guard < 40; guard++) {
      const s = await is(p);
      if (s.phase === 'card' || s.phase === 'done' || s.phase === 'idle') return target === 'card' && s.phase === 'card';
      if (s.phase === 'step' && s.step === target) return true;
      if (s.phase === 'step') {
        if (s.step === 'swing') { await p.evaluate(() => { const i = window.__game.intro; i.simulate({ type: 'grappleAttached' }); i.simulate({ type: 'swingReleased' }); }); }
        else await p.evaluate((ev) => window.__game.intro.simulate(ev), DONE[s.step]);
      }
      await sleep(350);
    }
    return false;
  };

  // =====================================================================================================
  if (want('fresh')) {
    // the spawn view without any overlay first
    const clean = await open(DESKTOP, '?aa=0&res=0.6&q=laptop&intro=0');
    await sleep(1200);
    const cs = await is(clean);
    info.spawnShot = cs.spawnShot;
    check('spawn: the camera frames the Bruin Bear and a second landmark', !!cs.spawnShot && cs.spawnShot.inView[0] === 'bruin-bear' && cs.spawnShot.inView.length >= 2, cs.spawnShot);
    check('spawn: ?intro=0 shows no intro', cs.active === false && !cs.chipVisible);
    await shot(clean, 'intro-00-spawn-view');
    await clean.context().close();

    const auto = await open(DESKTOP, '?aa=0&res=0.5&q=phone');
    check('automation: no automatic intro without ?intro=1 (other suites keep a clean HUD)', (await is(auto)).active === false && (await is(auto)).auto === false);
    await auto.context().close();

    const p = await open();
    let s = await is(p);
    info.traversal = s.traversal;
    check('fresh profile: the intro starts by itself, never blocking', s.active && s.phase === 'step' && s.step === 'look' && s.seen === false && s.inputEnabled === true, s);
    check('look: chip with the mouse glyph and a Skip button', s.chipVisible && /Look around/.test(s.chipTitle) && (await p.evaluate(() => !!document.querySelector('.ucw-intro-skip') && !!document.querySelector('.ucw-intro-glyphs .mouse'))), s);
    await shot(p, 'intro-01-look');
    // (software rendering: the screenshot above can take longer than the 7 s time-out of the first step, so the
    // step clock is restarted here; the profile is still a fresh one and every step below is done by real input)
    await p.evaluate(() => window.__game.intro.start());
    await sleep(200);
    // ---- look: real mouse drags across the view. The camera turns per RENDERED frame and software WebGL manages
    // about 3 fps, so one sweep delivers a fraction of the turn a player makes in a moment: drag until it is done.
    const drag = async () => {
      await p.mouse.move(400, 360); await p.mouse.down();
      for (let x = 400; x <= 1000; x += 200) { await p.mouse.move(x, 360); await sleep(120); }   // the page gets about one mouse event per rendered frame: few, long moves
      await p.mouse.up(); await sleep(200);
    };
    let looked = false;
    for (let i = 0; i < 8 && !looked; i++) { await drag(); looked = (await is(p)).step !== 'look'; }   // no restart: the step clock keeps running
    check('look: completed by dragging the mouse', looked && await stepIs(p, 'walk'), await is(p));
    check('walk: W A S D key glyphs', (await is(p)).glyphs.join('') === 'WASD', (await is(p)).glyphs);
    await p.keyboard.down('KeyW'); await waitFor(async () => (await is(p)).step !== 'walk' || (await is(p)).phase !== 'step', 12000); await p.keyboard.up('KeyW');
    check('walk: completed by walking with W', await stepIs(p, 'sprint'), await is(p));
    await shot(p, 'intro-03-sprint');
    await p.keyboard.down('ShiftLeft'); await p.keyboard.down('KeyW');
    await waitFor(async () => (await is(p)).step !== 'sprint' || (await is(p)).phase !== 'step', 12000);
    await p.keyboard.up('KeyW'); await p.keyboard.up('ShiftLeft');
    check('sprint: completed by holding Shift while moving', await stepIs(p, 'jump'), await is(p));
    await shot(p, 'intro-04-jump');
    await p.keyboard.press('Space');
    s = await is(p);
    if (s.traversal) {
      check('jump: completed with Space', await stepIs(p, 'swing'), await is(p));
      s = await is(p);
      check('swing: a beacon marks an easy anchor', !!s.beacon && /Swing once/.test(s.chipTitle), s);
      await shot(p, 'intro-05-swing');
      // aim at the beacon (test helper for the camera), then the REAL swing key: hold Q, let go
      if (s.beacon) await p.evaluate((b) => { const g = window.__game, pos = g.game.state.pos; const dx = b.x - pos[0], dz = b.z - pos[2]; g.look(Math.atan2(-dx, -dz), -Math.atan2(b.y - pos[1] - 1.6, Math.hypot(dx, dz)) * 0.9, 7); }, s.beacon);
      await sleep(400);
      await p.keyboard.down('KeyQ');
      const attached = await waitFor(async () => (await is(p)).chipTitle === 'Now let go!' || (await is(p)).step !== 'swing', 6000);
      if (attached) await shot(p, 'intro-05b-swing-attached');
      await sleep(900);
      await p.keyboard.up('KeyQ');
      const swung = await stepIs(p, 'map');
      info.swingOutcome = (await is(p)).outcomes.swing;
      check('swing: completed by a real swing (hold Q at the beacon, release)', swung && (await is(p)).outcomes.swing === 'success', { attached, outcomes: (await is(p)).outcomes });
    } else {
      check('jump: completed with Space; the swing step is passed over without traversal', await stepIs(p, 'map') && (await is(p)).outcomes.swing === 'early', await is(p));
    }
    s = await is(p);
    check('map: the Map button pulses', s.mapPulse === true && /Open the map/.test(s.chipTitle), s);
    await shot(p, 'intro-06-map');
    await p.keyboard.press('KeyM');
    await waitFor(async () => (await is(p)).outcomes.map === 'success', 8000);
    await sleep(2500);
    s = await is(p);
    // the intro is paused (hidden, timers stopped) while any panel is open: the card comes after the map is closed
    check('map: completed by opening the map; the intro waits, hidden, behind the open map', s.outcomes.map === 'success' && s.paused === true && s.chipVisible === false && s.cardVisible === false && s.mapPulse === false, s);
    await p.keyboard.press('KeyM');
    check('"What next?" card appears once the map is closed', await waitFor(async () => (await is(p)).cardVisible === true, 6000), await is(p));
    s = await is(p);
    info.outcomes = s.outcomes;
    check('every step was completed by the player (no time-out)', Object.values(s.outcomes).every((o) => o === 'success' || o === 'early') && Object.keys(s.outcomes).length === 6, s.outcomes);
    check('card: three suggestions + Just explore', s.suggestions.length === 3 && (await p.evaluate(() => document.querySelectorAll('.ucw-next-opt').length === 3 && !!document.querySelector('.ucw-next-explore'))));
    await shot(p, 'intro-07-what-next');
    await p.keyboard.press('Escape');
    await sleep(400);
    s = await is(p);
    check('card: Esc = Just explore -> free roam, nothing set, menu stays closed', s.phase === 'done' && s.doneReason === 'explore' && !s.cardVisible && s.inputEnabled && s.waypoint === null && (await p.evaluate(() => document.getElementById('menu').classList.contains('hidden'))), s);
    check('seen flag persisted', s.seen === true);
    await p.reload();
    await boot(p);
    await sleep(600);
    s = await is(p);
    check('reload: the intro is not shown again', s.active === false && s.seen === true && !s.chipVisible, s);
    // replay from the menu
    await p.keyboard.press('Escape');
    await sleep(300);
    check('menu: "Replay intro" button', await p.evaluate(() => !!document.getElementById('menu-replay-intro') && !document.getElementById('menu').classList.contains('hidden')));
    await p.click('#menu-replay-intro');
    await sleep(400);
    s = await is(p);
    check('menu: Replay intro starts it again for a returning player', s.active && s.step === 'look' && s.chipVisible, s);
    await p.evaluate(() => window.__game.intro.skip());
    await p.context().close();
  }

  // =====================================================================================================
  if (want('skip')) {
    const p = await open();
    const steps = (await is(p)).traversal ? ['look', 'walk', 'sprint', 'jump', 'swing', 'map'] : ['look', 'walk', 'sprint', 'jump', 'map'];
    for (const step of steps) {
      await p.evaluate(() => window.__game.intro.start());
      const at = await advanceTo(p, step);
      const before = await is(p);
      await p.keyboard.press('Backspace');
      await sleep(250);
      const s = await is(p);
      check(`skip at "${step}": Backspace ends the intro at once`, at && before.chipVisible && s.phase === 'done' && s.doneReason === 'skipped' && !s.chipVisible && !s.cardVisible && s.inputEnabled && s.beacon === null && !s.mapPulse, { at, before: before.step, s });
    }
    await p.evaluate(() => window.__game.intro.start());
    await sleep(300);
    await p.click('.ucw-intro-skip');
    await sleep(250);
    check('skip: the Skip button works too', (await is(p)).doneReason === 'skipped' && !(await is(p)).chipVisible, await is(p));
    // nobody is stuck: a step nobody performs times out and the intro moves on
    await p.evaluate(() => window.__game.intro.start());
    check('time-out: an ignored step moves on by itself', await waitFor(async () => (await is(p)).outcomes.look === 'timeout' && (await is(p)).step === 'walk', 20000, 500), await is(p));
    // doing something else (a door, the bus, a board) bows the intro out
    await p.evaluate(() => { const g = window.__game; const it = g.game.interactions.nearest(g.game.state.pos[0], g.game.state.pos[2]) || { id: 'x', kind: 'test', x: 0, z: 0, radius: 1, prompt: '', owner: 'test' }; g.game.bus.emit('interact', { target: it, handled: true }); });
    await sleep(200);
    check('interacting with the world ends the intro quietly', (await is(p)).doneReason === 'interrupted' && !(await is(p)).chipVisible, await is(p));
    await p.evaluate(() => { try { window.__game.quests.close(); window.__game.minigames.abandon(); } catch { /* nothing open */ } });
    await p.context().close();
  }

  // =====================================================================================================
  if (want('next')) {
    const p = await open();
    const toCard = async () => { await p.evaluate(() => window.__game.intro.start()); const ok = await advanceTo(p, 'card'); await waitFor(async () => (await is(p)).cardVisible, 6000); return ok; };
    // 1: the ghost race to Royce Hall
    check('card reached', await toCard(), await is(p));
    let s = await is(p);
    check('card: the game input is held while the dialog is up (released afterwards)', s.cardHeld === true && s.inputEnabled === false);
    await p.click('.ucw-next-opt[data-id="royce-race"]');
    const raced = await waitFor(async () => (await p.evaluate(() => window.__game.minigames.state())).active === 'swing-trial', 30000);
    const mg = await p.evaluate(() => window.__game.minigames.state());
    info.royceRace = { course: mg.course, race: mg.debug && mg.debug.race };
    check('"Swing to Royce Hall" opens the time-trial ghost race to Royce', raced && /Royce Hall/.test(mg.course.name) && !!mg.debug.race, info.royceRace);
    check('... with the start ring as the waypoint', /Start ring/.test(((await gs(p)).waypoint || {}).label || ''), (await gs(p)).waypoint);
    await shot(p, 'intro-08-royce-race');
    await p.evaluate(() => window.__game.minigames.abandon());
    await sleep(400);
    // 2: the Bruin Bear plaque
    await toCard();
    await p.keyboard.press('Digit2');
    await sleep(400);
    s = await is(p);
    const g2 = await gs(p);
    check('"Read the Bruin Bear plaque" sets a waypoint at the real plaque', s.doneReason === 'suggestion' && s.lastSuggestion === 'bear-plaque' && !!g2.waypoint && /Bruin Bear plaque/.test(g2.waypoint.label) && Math.hypot(g2.waypoint.x - g2.position.x, g2.waypoint.z - g2.position.z) < 60, g2.waypoint);
    const plaque = await p.evaluate(() => { const g = window.__game, w = g.game.state.waypoint; g.teleport(w.x, w.z + 1.5); g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]); const f = g.game.interactions.focus; if (f) g.interact(); return { focus: f && f.kind, id: f && f.id }; });
    await sleep(500);
    check('... and the plaque there can be read (the Almanac starts)', plaque.focus === 'fact' && /bruin-bear/.test(plaque.id), plaque);
    await shot(p, 'intro-09-bear-plaque');
    await p.keyboard.press('Escape');
    await p.evaluate(() => { window.__game.setWaypoint(0, 0); window.__game.game.setWaypoint(null); });
    // 3: the bus to the Rose Bowl
    await toCard();
    await p.click('.ucw-next-opt[data-id="rose-bowl-bus"]');
    await sleep(400);
    const g3 = await gs(p);
    const stops = await p.evaluate(() => window.__game.busStops().slice(0, 1));
    check('"Ride to the Rose Bowl" sets a waypoint at the nearest bus stop', !!g3.waypoint && /Bus stop/.test(g3.waypoint.label) && stops.length === 1 && Math.hypot(g3.waypoint.x - stops[0].pos[0], g3.waypoint.z - stops[0].pos[1]) < 1, { wp: g3.waypoint, stops });
    const ride = await p.evaluate(async () => { const g = window.__game, w = g.game.state.waypoint; g.teleport(w.x, w.z); const opened = g.openBusPicker(); const rows = g.busPickerRows(); return { opened, rose: rows.some((r) => r.zone === 'rosebowl') }; });
    check('... where the bus picker offers the Rose Bowl', ride.opened && ride.rose, ride);
    await p.keyboard.press('Escape');
    await p.context().close();
  }

  // =====================================================================================================
  if (want('tips')) {
    const p = await open();
    await p.evaluate(() => window.__game.intro.skip());
    const ts = () => p.evaluate(() => window.__game.intro.tips.state());
    let t = await ts();
    check('tips: enabled by default, strict rate limit (45 s)', t.enabled && t.minGapS === 45 && Object.values(t.seen).every((v) => v === false), t);
    // real trigger: walking up to an in-world quest board
    await p.evaluate(() => { const g = window.__game, b = g.quests.boards().find((x) => x.zone === 'ucla'); g.teleport(b.ix, b.iz); });
    check('tips: first quest board in reach shows its tip (real trigger)', await waitFor(async () => (await ts()).seen['quest-board'] === true && /Quest boards/.test((await ts()).toast || ''), 8000), await ts());
    await shot(p, 'intro-10-tip-quest-board');
    // rate limit: the plaque tip is held back (not used up), a later offer shows it
    const fire = (id) => p.evaluate((i) => window.__game.intro.tips.fire(i), id);
    const held = await fire('fact-plaque');
    check('tips: a second tip within 45 s is held back, not used up', held.shown === false && /rate limit/.test(held.why) && (await ts()).seen['fact-plaque'] === false, held);
    check('tips: a tip shows once ever', (await fire('quest-board')).why === 'seen');
    // never during a minigame / quest
    await p.evaluate(() => window.__game.intro.tips.reset());
    await p.evaluate(() => window.__game.minigames.start('scavenger-hunt', { skipIntro: true }));
    await waitFor(async () => (await p.evaluate(() => window.__game.minigames.state())).state === 'playing', 30000);
    const inGame = await fire('indoors');
    check('tips: never during a minigame', inGame.shown === false && /minigame/.test(inGame.why), inGame);
    await p.evaluate(() => window.__game.minigames.abandon());
    await sleep(300);
    // the settings switch
    await p.keyboard.press('Escape');
    await sleep(300);
    check('settings: "Show tips" checkbox in the menu', await p.evaluate(() => { const b = document.getElementById('set-tips'); return !!b && b.checked === true; }));
    await p.evaluate(() => { const b = document.getElementById('set-tips'); b.checked = false; b.dispatchEvent(new Event('change')); });
    await p.keyboard.press('Escape');
    await sleep(300);
    const off = await fire('indoors');
    check('settings: tips can be switched off (persisted)', off.shown === false && off.why === 'disabled' && (await p.evaluate(() => JSON.parse(localStorage.getItem('ucw.tips.v1')).enabled)) === false, off);
    await p.evaluate(() => window.__game.intro.tips.setEnabled(true));
    // first time indoors (real trigger)
    await p.evaluate(() => window.__game.enterBuilding(window.__game.sweep.buildings()[0]) /* an ENTERABLE building (the enterable rule): not every named building has a door */);
    check('tips: first time indoors shows its tip (real trigger)', await waitFor(async () => (await ts()).seen.indoors === true, 10000, 400), await ts());
    await shot(p, 'intro-11-tip-indoors');
    await p.evaluate(() => window.__game.exitBuilding());
    // first rain: the tip reads the live weather of the zone (injected here: the test server runs with WEATHER=off)
    await p.evaluate(() => { const g = window.__game; g.intro.tips.reset(); const w = g.app.weather.get('ucla') || {}; g.app.weather.set('ucla', { ...w, zone: 'ucla', source: 'nws', condition: 'rain', description: 'Light Rain', precipMmH: 1.2, cloudCover: 1, observedAt: Date.now(), fetchedAt: Date.now(), visibilityM: null, tempC: 14, windSpeedMs: 2, windDirDeg: 200, humidity: 0.9 }); });
    check('tips: first rain shows the real-weather line', await waitFor(async () => (await ts()).seen.rain === true && /raining in Westwood/.test((await ts()).toast || ''), 8000, 400), await ts());
    await p.context().close();
  }

  // =====================================================================================================
  if (want('phone')) {
    const p = await open({ ...PHONE, reducedMotion: 'reduce' });
    let s = await is(p);
    check('phone: the intro starts with touch prompts', s.active && s.device === 'touch' && /Drag anywhere/.test(s.chipHint), s);
    check('phone: prefers-reduced-motion is respected', await p.evaluate(() => document.querySelector('.ucw-intro').classList.contains('ucw-reduced')));
    check('phone: chip and Skip inside the screen', await inView(p, '.ucw-intro-chip, .ucw-intro-skip'));
    await shot(p, 'intro-phone-01-look');
    for (const step of ['walk', 'sprint', 'jump']) {
      await advanceTo(p, step);
      s = await is(p);
      check(`phone "${step}": touch glyphs (${s.glyphs.join(' ')})`, s.step === step && (step === 'walk' ? s.glyphs.some((g) => /stick/.test(g)) : step === 'sprint' ? s.glyphs.includes('Run') : s.glyphs.includes('Jump')) && await inView(p, '.ucw-intro-chip'), s.glyphs);
      await shot(p, `intro-phone-0${step === 'walk' ? 2 : step === 'sprint' ? 3 : 4}-${step}`);
    }
    // real taps on the touch buttons
    const tap = async (id) => { const c = await p.evaluate((i) => { const r = document.getElementById(i).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, id); await p.touchscreen.tap(c[0], c[1]); };
    await tap('touch-jump');
    check('phone: tapping Jump completes the jump step', await waitFor(async () => (await is(p)).outcomes.jump === 'success', 8000), await is(p));
    if ((await is(p)).traversal) { await advanceTo(p, 'swing'); s = await is(p); check('phone "swing": Swing button glyph', s.glyphs.includes('Swing') && await inView(p, '.ucw-intro-chip'), s.glyphs); await shot(p, 'intro-phone-05-swing'); }
    await advanceTo(p, 'map');
    s = await is(p);
    check('phone "map": Map glyph and the touch Map button pulses', s.glyphs.includes('Map') && await p.evaluate(() => document.getElementById('touch-map').classList.contains('ucw-map-pulse')), s.glyphs);
    await shot(p, 'intro-phone-06-map');
    await tap('touch-map');
    await waitFor(async () => (await is(p)).phase === 'card', 8000);
    await p.evaluate(() => document.getElementById('map-close')?.click());
    check('phone: tapping Map completes the step; the card shows after the map', await waitFor(async () => (await is(p)).cardVisible, 8000), await is(p));
    check('phone: the card and its buttons are inside the screen', await inView(p, '.ucw-next, .ucw-next-opt, .ucw-next-explore'));
    await shot(p, 'intro-phone-07-what-next');
    const ex = await p.evaluate(() => { const r = document.querySelector('.ucw-next-explore').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await p.touchscreen.tap(ex[0], ex[1]);
    await sleep(400);
    s = await is(p);
    check('phone: Just explore -> free roam', s.phase === 'done' && s.doneReason === 'explore' && s.inputEnabled && !s.cardVisible, s);
    await p.context().close();
  }

  await browser.close();
  const failed = Object.entries(checks).filter(([, v]) => v !== 'ok');
  console.log(JSON.stringify({ info }, null, 1).slice(0, 3000));
  console.log(`\n${Object.keys(checks).length - failed.length}/${Object.keys(checks).length} checks ok; console errors/warnings: ${errors.length}`);
  for (const e of errors.slice(0, 30)) console.log('  ', e.slice(0, 400));
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
