// Playwright walk-through of the gameplay slice (directory, waypoints, Class Rush OFFLINE, menu/settings).
// Usage (from client/):
//   npx vite build -c dev-harness/gameplay/vite.config.ts && npx vite preview -c dev-harness/gameplay/vite.config.ts &
//   node dev-harness/gameplay/shots.cjs          (no game server running → the client is offline)
const { chromium } = require('playwright');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:5393';
const URL = BASE + '/dev-harness/gameplay/index.html';
const SHOTS = path.join(__dirname, '..', '..', '.shots', 'gameplay');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = []; let failed = 0;
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };
const GL = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

async function boot(browser, opts, query = '?res=1') {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage(); page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|ws:\/\/|ERR_CONNECTION|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(URL + query);
  await page.evaluate(() => window.__gpReady.then(() => true));
  return { ctx, page, errors };
}

(async () => {
  const browser = await chromium.launch({ args: GL });
  const { page, errors } = await boot(browser, { viewport: { width: 1280, height: 720 } }, '?res=1&round=40000&inter=4000');
  const shot = async (name, ms = 700) => { await sleep(ms); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const gp = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__gp.describe())));
  const st = () => page.evaluate(() => { const g = window.__game.game, s = g.state; return { zone: s.zone, interior: s.interior, room: s.room, floor: s.floor, pos: [...s.pos], enabled: g.input.enabled, scene: g.scenes.current.id, focus: g.interactions.focus?.prompt ?? null, fps: g.loop.fps }; });
  const vis = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && !e.closest('.hidden') && e.getClientRects().length > 0; }, sel);
  const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? '', sel);
  const cam = (yaw, pitch, dist) => page.evaluate(([y, p, d]) => { const pl = window.__game.game.player; pl.face(y); pl.camPitch = p; pl.camDist = d; }, [yaw, pitch, dist]);

  // ---- 0. before Play: nothing of the slice is visible ----
  check('widgets hidden behind the start screen', !(await vis('#menu-toggle')) && !(await vis('#rush-banner')) && !(await vis('#guide-bar')));
  await page.keyboard.press('Escape'); await sleep(100);
  check('Esc does nothing on the start screen', !(await gp()).menuOpen);
  await page.evaluate(() => window.__game.start('Shots', '#ffd100'));
  await sleep(900);

  // ---- 1. free roam is the default ----
  let d = await gp();
  check('free roam by default: not joined, no banner, no waypoint', !d.rush.joined && !(await vis('#rush-banner')) && d.waypoint === null && !(await vis('#guide-bar')), JSON.stringify(d.rush));
  check('menu button sits in the HUD button row', await page.evaluate(() => !!document.querySelector('.hud-buttons #menu-toggle')) && await vis('#menu-toggle'));
  await shot('01-free-roam');

  // ---- 2. directory in the full map ----
  await page.keyboard.press('KeyM'); await sleep(400);
  check('map opens with the directory mounted, built-in list hidden', d.directoryMounted && await vis('#directory') && !(await vis('#map-search')) && !(await vis('#map-list')));
  const counts = await text('#dir-count');
  const tabs = await page.evaluate(() => [...document.querySelectorAll('.gp-dir-tab')].map((b) => b.textContent));
  check('directory lists all buildings and all 1102 classrooms', /Classrooms 1102/.test(tabs.join('|')) && /Buildings 14\d\d/.test(tabs.join('|')), `${tabs.join(' | ')} / ${counts}`);
  const all = await page.evaluate(() => { const c = window.__campus; const dir = c.directory(); return { rooms: dir.filter((e) => e.kind === 'classroom').length, total: c.classrooms.length, buildings: dir.filter((e) => e.kind === 'building').length }; });
  check('every classroom in classrooms.json has a directory entry', all.rooms === all.total && all.total === 1102, JSON.stringify(all));
  await shot('02-directory-default', 300);
  await page.focus('#dir-search'); await page.keyboard.type('boelter 3400'); await sleep(250);
  const first = await page.evaluate(() => [...document.querySelectorAll('#dir-list .gp-dir-item')].map((r) => r.textContent).slice(0, 3));
  check('search "boelter 3400" finds the classroom', first.length === 1 && /Boelter Hall 3400/.test(first[0]), JSON.stringify(first));
  check('typing in the search box does not move/close anything', (await gp()).menuOpen === false && await vis('#fullmap'));
  await page.locator('#dir-list .gp-dir-item').first().dispatchEvent('click'); await sleep(400);
  d = await gp();
  check('picking sets a classroom waypoint with floor + room', d.waypoint && d.waypoint.classroomId === 'BOELTER-3400' && d.waypoint.buildingId === 'relation/6287582' && d.waypoint.floor === 3 && d.waypoint.room === '3400', JSON.stringify(d.waypoint));
  await shot('03-directory-picked');
  // tabs + paging
  await page.fill('#dir-search', ''); await page.locator('.gp-dir-tab[data-filter="classroom"]').first().dispatchEvent('click'); await sleep(200);
  let rows = await page.evaluate(() => document.querySelectorAll('#dir-list .gp-dir-item').length);
  check('classroom tab pages the list (120 rows + "show more")', rows === 120 && await vis('.gp-dir-more'), String(rows));
  await page.locator('.gp-dir-more').first().dispatchEvent('click'); await sleep(150);
  rows = await page.evaluate(() => document.querySelectorAll('#dir-list .gp-dir-item').length);
  check('"show more" extends the list', rows === 360, String(rows));
  await page.fill('#dir-search', 'royce'); await page.locator('.gp-dir-tab[data-filter="building"]').first().dispatchEvent('click'); await sleep(200);
  const royce = await page.evaluate(() => [...document.querySelectorAll('#dir-list .gp-dir-item .gp-dir-title')].map((r) => r.textContent));
  check('building tab + search finds Royce Hall', royce.includes('Royce Hall'), JSON.stringify(royce));
  await page.fill('#dir-search', 'zzzz'); await sleep(150);
  check('empty result message', await vis('.gp-dir-empty'));
  await page.fill('#dir-search', ''); await page.locator('.gp-dir-tab[data-filter="all"]').first().dispatchEvent('click');
  await page.keyboard.press('Escape'); await sleep(300);
  check('Esc closes the map without opening the menu', !(await vis('#fullmap')) && !(await gp()).menuOpen && (await st()).enabled);

  // ---- 3. outdoor guidance ----
  d = await gp();
  const gtxt = await text('#guide-bar .gp-guide-text'), gdist = await text('#guide-bar .gp-guide-dist');
  check('guide bar shows label + distance outdoors; compass waypoint text hidden', await vis('#guide-bar') && gtxt === 'Boelter Hall 3400' && /\d+ m/.test(gdist) && !(await vis('#compass .wp')), `${gtxt} / ${gdist}`);
  await cam(-2.2, 0.25, 9);
  await shot('04-guide-outdoor');
  await page.evaluate(() => { const g = window.__game.game, w = g.state.waypoint; g.teleport(w.x, w.z); });
  await sleep(400);
  const near = await text('#guide-bar .gp-guide-text');
  check('at the door the guide says to enter, then floor/room', /Enter here \(E\), then floor 3, room 3400/.test(near), near);
  let s = await st();
  check('entrance prompt in reach at the waypoint', /Enter Boelter Hall/.test(s.focus || ''), s.focus);
  await shot('05-guide-at-door');

  // ---- 4. indoor guidance: lobby → floor → door → room ----
  await page.keyboard.press('KeyE'); await sleep(700);
  s = await st(); d = await gp();
  check('E enters the building; guide switches to floor guidance + marker', s.interior === 'relation/6287582' && /Go to Floor 3, room 3400/i.test(d.guide?.text || '') && d.markerVisible, d.guide?.text);
  await cam(-Math.PI / 2, 0.2, 4.5);
  await shot('06-guide-lobby');
  await page.evaluate(() => window.__int.setFloor(3)); await sleep(500);
  d = await gp();
  check('on the right floor the guide names the door side', /Room 3400 — (left|right) side of the corridor/.test(d.guide?.text || '') && d.markerVisible, d.guide?.text);
  await page.evaluate(() => { const gd = window.__game.game.state.guide; window.__game.game.teleport(gd.x - 5, 0); });
  await cam(-Math.PI / 2, 0.12, 3.6);
  await shot('07-guide-corridor');
  await page.evaluate(() => window.__int.enterRoom('BOELTER-3400')); await sleep(700);
  d = await gp(); s = await st();
  check('entering the room clears the waypoint (arrived)', s.room === 'BOELTER-3400' && d.waypoint === null && d.guide === null && !(await vis('#guide-bar')), JSON.stringify(d.waypoint));
  // waypoint to another building while indoors → "exit" guidance
  await page.evaluate(() => window.__gp.goTo(window.__campus.zone.buildings.find((b) => b.name === 'Royce Hall').id)); await sleep(300);
  d = await gp();
  check('waypoint elsewhere while in a room → "Leave this room"', /Leave this room/.test(d.guide?.text || ''), d.guide?.text);
  await shot('08-guide-leave-room');
  await page.evaluate(() => window.__int.exitBuilding()); await sleep(600);
  d = await gp(); s = await st();
  check('outside again the guide points at Royce Hall', s.interior === null && d.guide?.text === 'Royce Hall', `${s.scene} ${d.guide?.text}`);
  await page.locator('.gp-guide-clear').first().dispatchEvent('click'); await sleep(200);
  check('the × on the guide bar clears the waypoint', (await gp()).waypoint === null);

  // ---- 5. Esc menu ----
  await page.keyboard.press('Escape'); await sleep(300);
  d = await gp(); s = await st();
  check('Esc opens the menu and blocks gameplay input', d.menuOpen && !s.enabled && await vis('#menu-resume'));
  check('menu explains free roam and offers to join', /Join Class Rush/.test(await text('#menu-rush')) && /Offline/.test(await text('#menu-status')));
  await shot('09-menu', 300);
  await page.locator('.gp-menu-tab[data-tab="settings"]').first().dispatchEvent('click'); await sleep(150);
  const setSlider = (id, v) => page.evaluate(([id, v]) => { const el = document.getElementById(id); el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, [id, v]);
  await setSlider('set-sens', 2); await setSlider('set-draw', 500);
  await page.selectOption('#set-quality', 'low'); await sleep(300);
  const eng = () => page.evaluate(() => { const g = window.__game.game; return { sens: g.player.sensitivity, far: g.camera.far, fog: g.scenes.current.scene.fog ? [g.scenes.current.scene.fog.near, g.scenes.current.scene.fog.far] : null, ratio: g.renderer.getPixelRatio(), stored: localStorage.getItem('ucw.settings') }; });
  let e = await eng();
  check('settings apply to the engine and persist (pixel ratio pinned by ?res=1)', e.sens === 2 && e.far === 900 && e.fog && e.fog[1] === 500 && JSON.parse(e.stored).quality === 'low', JSON.stringify(e));
  await shot('10-menu-settings', 200);
  await page.locator('.gp-menu-tab[data-tab="controls"]').first().dispatchEvent('click');
  check('controls help lists the keys', (await page.evaluate(() => document.querySelectorAll('#menu-controls kbd').length)) >= 12);
  await shot('11-menu-controls', 200);
  await page.locator('.gp-menu-tab[data-tab="about"]').first().dispatchEvent('click');
  check('about page states that interiors are procedural + attribution', /procedural approximations/.test(await text('.gp-about')) && /OpenStreetMap/.test(await text('.gp-about')));
  await shot('12-menu-about', 200);
  await page.keyboard.press('Escape'); await sleep(250);
  check('Esc closes the menu and restores input', !(await gp()).menuOpen && (await st()).enabled);
  await cam(0.6, 0.3, 10);
  await shot('13-draw-distance-500');
  await page.locator('#menu-toggle').first().dispatchEvent('click'); await sleep(200);
  check('Menu button opens the menu', (await gp()).menuOpen);
  await page.locator('.gp-menu-tab[data-tab="settings"]').first().dispatchEvent('click'); await page.locator('#set-reset').first().dispatchEvent('click'); await sleep(300);
  e = await eng();
  check('reset restores defaults (1700 m, 1.00×)', e.sens === 1 && e.far === 2100 && e.fog[1] === 1700, JSON.stringify(e));
  await page.locator('#menu').dispatchEvent('pointerdown'); await sleep(200);
  check('clicking the backdrop closes the menu', !(await gp()).menuOpen);

  // ---- 6. Class Rush, offline fallback ----
  await page.locator('#menu-toggle').first().dispatchEvent('click'); await sleep(150);
  await page.locator('#menu-rush').first().dispatchEvent('click'); await sleep(500);
  d = await gp();
  check('joining from the menu starts a local round with banner + rush waypoint', d.rush.joined && !d.rush.online && d.rush.round === 1 && !!d.rush.targetId && d.waypoint?.rush === true && d.waypoint.classroomId === d.rush.targetId && !d.menuOpen && await vis('#rush-banner'), JSON.stringify(d.rush));
  check('banner shows target, countdown and score', (await text('#rush-target')) === d.rush.targetTitle && /^0:\d\d$/.test(await text('#rush-clock')) && /0 pts/.test(await text('#rush-score')), `${await text('#rush-target')} ${await text('#rush-clock')}`);
  check('rush waypoint cannot be cleared from the guide bar', !(await vis('.gp-guide-clear')));
  await shot('14-rush-offline');
  await page.keyboard.down('Tab'); await sleep(450);
  check('Tab shows the scoreboard', await vis('#scoreboard') && /Shots/.test(await text('#score-rows')));
  await shot('15-scoreboard', 100);
  await page.keyboard.up('Tab'); await sleep(150);
  check('releasing Tab hides it', !(await vis('#scoreboard')));
  const target = d.rush.targetId;
  await page.evaluate((t) => window.__int.enterRoom(t), target); await sleep(900);
  d = await gp(); s = await st();
  check('entering the target room auto-claims: +100, round won', s.room === target && d.rush.myScore === 100 && d.rush.claimed && d.rush.phase === 'intermission' && d.rush.lastWinner === 'You', JSON.stringify(d.rush));
  await shot('16-rush-won', 300);
  await page.waitForFunction(() => window.__gp.rush.view().round === 2, null, { timeout: 9000 }).catch(() => {});
  await sleep(600); d = await gp();
  check('next round starts after the intermission with a new target + waypoint', d.rush.round === 2 && d.rush.targetId !== target && d.waypoint?.classroomId === d.rush.targetId && d.rush.phase === 'active', JSON.stringify(d.rush));
  check('indoors the guide leads out of the old room first', /Leave this room|exit|Go to/i.test(d.guide?.text || ''), d.guide?.text);
  await page.evaluate(() => window.__int.exitBuilding()); await sleep(500);
  // time-out: wait out the 40 s round
  await page.waitForFunction(() => window.__gp.rush.view().round === 3, null, { timeout: 50000 }).catch(() => {});
  d = await gp();
  check('a round that nobody wins times out and the next one starts (score kept)', d.rush.round === 3 && d.rush.myScore === 100, JSON.stringify(d.rush));
  await page.keyboard.press('KeyR'); await sleep(300);
  d = await gp();
  check('R leaves Class Rush: banner and rush waypoint gone', !d.rush.joined && d.waypoint === null && !(await vis('#rush-banner')));

  // ---- 7. other zone: guidance to the bus ----
  await page.evaluate(() => window.__game.game.setZone('rosebowl')); await sleep(1500);
  await page.evaluate(() => window.__gp.goTo('ROYCE-190')); await sleep(400);
  d = await gp();
  check('from the Rose Bowl a campus waypoint guides to the nearest bus stop (marker shown)', /Bus to UCLA — nearest stop/.test(d.guide?.text || '') && d.markerVisible, d.guide?.text);
  await page.evaluate(() => { const g = window.__game.game, gd = g.state.guide; g.teleport(gd.x + 14, gd.z + 10); });
  await page.evaluate(() => { const g = window.__game.game, gd = g.state.guide, s = g.state; g.player.face(Math.atan2(-(gd.x - s.pos[0]), -(gd.z - s.pos[2]))); g.player.camPitch = 0.2; g.player.camDist = 8; });
  await shot('17-guide-bus-stop');
  s = await st();
  results.push(`INFO frame rate at the end of the desktop run (software GL): ${s.fps.toFixed(1)} fps`);
  check('no console errors (desktop)', errors.length === 0, errors.join(' | '));

  // ---- 8. phone-sized viewport with touch ----
  const m = await boot(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, '?res=1&round=40000&inter=4000');
  const mp = m.page;
  await mp.evaluate(() => { localStorage.removeItem('ucw.settings'); window.__game.start('Phone', '#e4572e'); });
  await sleep(900);
  const mshot = async (name, ms = 600) => { await sleep(ms); await mp.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  await mp.evaluate(() => { window.__gp.rush.join(); }); await sleep(600);
  await mshot('20-phone-rush');
  const boxes = await mp.evaluate(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; }; return { top: r('#gp-top'), minimap: r('.minimap'), compass: r('#compass'), info: r('#hud-info'), w: innerWidth }; });
  check('phone: top stack fits the viewport and sits below minimap/compass', boxes.top && boxes.top[0] >= 0 && boxes.top[2] <= boxes.w && boxes.top[1] >= boxes.minimap[3] && boxes.top[1] >= boxes.compass[3], JSON.stringify(boxes));
  await mp.locator('#menu-toggle').first().dispatchEvent('click'); await sleep(300);
  check('phone: Menu button opens the menu', await mp.evaluate(() => window.__gp.menu.open));
  await mshot('21-phone-menu', 200);
  await mp.locator('.gp-menu-tab[data-tab="settings"]').first().dispatchEvent('click'); await mshot('22-phone-settings', 200);
  await mp.locator('.gp-menu-tab[data-tab="controls"]').first().dispatchEvent('click'); await mshot('23-phone-controls', 200);
  const fits = await mp.evaluate(() => { const c = document.querySelector('.gp-menu-card').getBoundingClientRect(); return c.left >= 0 && c.right <= innerWidth && c.top >= 0 && c.bottom <= innerHeight; });
  check('phone: menu card fits the screen', fits);
  await mp.locator('.gp-menu-tab[data-tab="game"]').first().dispatchEvent('click'); await mp.locator('#menu-scores').first().dispatchEvent('click'); await sleep(300);
  check('phone: scoreboard opens from the menu and stays', await mp.evaluate(() => window.__gp.scoreboard.isSticky && !window.__gp.menu.open));
  await mshot('24-phone-scoreboard', 200);
  await mp.locator('#score-close').first().dispatchEvent('click'); await sleep(200);
  check('phone: scoreboard closes, input restored', await mp.evaluate(() => !window.__gp.scoreboard.open && window.__game.game.input.enabled));
  await mp.locator('#menu-toggle').first().dispatchEvent('click'); await sleep(200); await mp.locator('#menu-map').first().dispatchEvent('click'); await sleep(500);
  await mp.focus('#dir-search'); await mp.keyboard.type('haines'); await sleep(300);
  await mshot('25-phone-directory', 200);
  await mp.evaluate(() => window.__gp.rush.leave());
  await mp.locator('#dir-list .gp-dir-item').first().dispatchEvent('click'); await sleep(400);
  check('phone: picking a directory entry sets the waypoint and closes the map', await mp.evaluate(() => !!window.__game.game.state.waypoint && !window.__game.game.ui.fullmap.open));
  await mshot('26-phone-guide');
  check('no console errors (phone)', m.errors.length === 0, m.errors.join(' | '));

  // ---- 9. 844x390 landscape phone: menu still fits ----
  const l = await boot(browser, { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  await l.page.evaluate(() => { window.__game.start('Land', '#3bb273'); }); await sleep(700);
  await l.page.evaluate(() => { window.__gp.rush.join(); window.__gp.menu.setOpen(true); }); await sleep(400);
  const lfits = await l.page.evaluate(() => { const c = document.querySelector('.gp-menu-card').getBoundingClientRect(); return c.top >= 0 && c.bottom <= innerHeight; });
  check('landscape phone: menu card fits (scrolls inside)', lfits);
  await l.page.screenshot({ path: path.join(SHOTS, '27-landscape-menu.png') });
  await l.page.evaluate(() => window.__gp.menu.setOpen(false)); await sleep(400);
  await l.page.screenshot({ path: path.join(SHOTS, '28-landscape-rush.png') });

  await browser.close();
  console.log(results.join('\n'));
  console.log(failed ? `\n${failed} FAILED` : `\nall ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
