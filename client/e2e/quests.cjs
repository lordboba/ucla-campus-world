// Quests end to end against the real game server (default http://127.0.0.1:8787 serving the built client):
//   - free roam shows nothing quest-related but the HUD button; board via J, the HUD button and an in-world board
//   - every solo quest: start -> abandon (+ undo), then start -> finish through window.__game.quests.completeObjective()
//     (real code paths: teleports, real rooms / dorm rooms / bus rides / plaques / tunnel pedestals / kicks)
//   - Class Rush opt-in from the board and from the menu toggle (one implementation), opted-out players get no rounds
//   - two players: cosmetics visible on the other client, Bruin Bear Tag (lobby, tag, full round), Hide and Seek in
//     classrooms (secrecy in the seeker's snapshot, found by walking in), per-zone interest management
//   - phone viewport: board, tracker, photo viewer, kick overlay, results, wardrobe
// Screenshots go to client/.shots/quests/. The sky is pinned to noon with the TEST-ONLY hook so the shots are legible.
//   BASE=http://127.0.0.1:5415 NODE_PATH=/opt/node-tools/node_modules node e2e/quests.cjs [solo|multi|persist|phone ...]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'quests');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARTS = process.argv.slice(2);
const want = (p) => PARTS.length === 0 || PARTS.includes(p);
const SOLO = ['first-day', 'photo-hunt', 'finals-delivery', 'game-day', 'dorm-move-in', 'swing-trials', 'landmark-tour', 'tunnel-survey'];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; console.log(ok ? 'ok  ' : 'FAIL', name, ok || detail === undefined ? '' : JSON.stringify(detail).slice(0, 600)); };
  const watch = (page, name) => {
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`${name}: [${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
  };
  const open = async (name, color, ctxOpts = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }, q = '?aa=0&res=0.6&ride=2') => {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    watch(page, name);
    // no pointer lock in automated runs (see e2e/full.cjs)
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/' + q);
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    await page.evaluate(() => { try { window.__game.setSkyForTest({ time: 'noon', weather: 'clear' }); } catch { /* sky feature absent */ } });
    return page;
  };
  const gs = (p) => p.evaluate(() => window.__game.getState());
  const qs = (p) => p.evaluate(() => window.__game.quests.state());
  const waitFor = async (fn, ms = 20000, step = 250) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch { /* page busy */ } await sleep(step); } return false; };
  const shot = async (p, name) => { await sleep(900); await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }); };
  const visible = (p, sel) => p.evaluate((s) => { const el = document.querySelector(s); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; }, sel);
  const clean = (st) => !st.solo && !st.props.beacon && st.props.rings.length === 0 && !st.props.cart && !st.props.carried && !(st.waypoint && st.waypoint.quest);
  const outside = (p) => p.evaluate(async () => { const g = window.__game; if (g.getState().interior === 'tunnels') g.tunnels.exitVia(g.tunnels.listNodes().find((n) => n.kind === 'access' && n.accessKind !== 'basement-door').id); g.leaveRoom(); g.exitBuilding(); if (g.getState().zone !== 'ucla') await g.rideBus('ucla', true); });

  // =====================================================================================================
  if (want('solo')) {
    const a = await open('Alice', '#e4572e');
    check('online', await waitFor(async () => (await gs(a)).net.status === 'online'));
    await sleep(1500);

    // ---------------- free roam: only the button
    const fr = await a.evaluate(() => ({
      tracker: !document.querySelector('.qs-tracker') || document.querySelector('.qs-tracker').classList.contains('qs-hidden'),
      banner: document.getElementById('rush-banner').classList.contains('hidden'),
      layer: !document.querySelector('.qs-layer'), result: !document.querySelector('.qs-result'), toasts: document.querySelector('.qs-toasts').childElementCount,
      // the HUD has no feature buttons: the Quest Board entry exists, but only inside the (closed) Esc menu
      button: !!document.getElementById('quests-toggle') && !!document.getElementById('quests-toggle').closest('#menu') && document.getElementById('quests-toggle').getBoundingClientRect().width === 0,
    }));
    check('free roam: nothing quest-related on screen (the board entry is in the closed menu)', fr.tracker && fr.banner && fr.layer && fr.result && fr.toasts === 0 && fr.button, fr);
    const st0 = await qs(a);
    check('free roam: no quest, no waypoint, no props, rush opted out', clean(st0) && !st0.activity && !st0.rush.optedIn && !st0.busy, st0);
    info.quests = (await a.evaluate(() => window.__game.quests.list())).map((q) => `${q.id}${q.available ? '' : ` (unavailable: ${q.reason})`}`);
    check('every quest of the board is available with the real data', (await a.evaluate(() => window.__game.quests.list())).every((q) => q.available), info.quests);
    info.data = await a.evaluate(() => window.__game.quests.data());

    // ---------------- the board: key J, menu entry, in-world board
    await a.keyboard.press('KeyJ'); await sleep(500);
    check('J opens the board', (await qs(a)).view === 'board' && await visible(a, '.qs-panel'));
    check('board blocks gameplay input', !(await a.evaluate(() => window.__game.game.input.enabled)));
    await shot(a, '01-quest-board');
    await a.keyboard.press('Escape'); await sleep(400);
    check('Esc closes the board (and does not open the menu)', (await qs(a)).view === null && !(await gs(a)).gameplay.menuOpen, (await gs(a)).gameplay.menuOpen);
    await a.keyboard.press('Escape'); await sleep(400);
    await a.click('#quests-toggle'); await sleep(400);
    check('the menu entry opens the board (and the menu closes)', (await qs(a)).view === 'board' && !(await gs(a)).gameplay.menuOpen);
    await a.evaluate(() => window.__game.quests.close());
    info.boards = await a.evaluate(() => window.__game.quests.boards());
    check('three in-world boards on campus, on the ground', info.boards.filter((b) => b.zone === 'ucla').length === 3 && (await qs(a)).props.boards.every((b) => b.inScene), info.boards);
    await a.evaluate(() => { const b = window.__game.quests.boards()[0]; window.__game.teleport(b.ix, b.iz - 4.5); window.__game.look(Math.PI, 0.12, 5.5); });
    await shot(a, '02-in-world-board');
    check('in-world board opens the same panel (E)', await a.evaluate(() => window.__game.quests.useBoard('bruin-plaza')));
    await a.evaluate(() => window.__game.quests.close());

    // ---------------- every solo quest: start -> abandon (+ undo once)
    for (const id of SOLO) {
      const r = await a.evaluate((id) => window.__game.quests.start(id, 3), id);
      await sleep(350);
      const st = await qs(a);
      const trackerShown = await visible(a, '.qs-tracker');
      const okStart = r.ok && st.solo && st.solo.questId === id && trackerShown;
      let undoOk = true;
      if (id === 'first-day') {
        await a.evaluate(() => window.__game.quests.abandon());
        undoOk = await a.evaluate(() => window.__game.quests.undo()) && (await qs(a)).solo?.questId === id;
      }
      const dropped = await a.evaluate(() => window.__game.quests.abandon());
      await sleep(350);
      const after = await qs(a);
      check(`${id}: start -> abandon leaves nothing behind`, okStart && undoOk && dropped && clean(after) && !(await visible(a, '.qs-tracker')), { r: r.ok ? 'started' : r.reason, trackerShown, undoOk, after: { solo: after.solo, props: after.props, wp: after.waypoint } });
    }

    // ---------------- First Day Schedule (tracker, indoor guidance, results)
    await a.evaluate(() => { window.__game.teleport(-94, 0); window.__game.look(0.6, 0.28, 9); });
    const calls0 = await a.evaluate(() => new Promise((res) => setTimeout(() => res(window.__game.game.renderer.info.render.calls), 600)));
    await a.evaluate(() => window.__game.quests.start('first-day', 11));
    await sleep(600);
    let st = await qs(a);
    check('first-day: quest waypoint with floor + room through the base guidance', !!st.waypoint && st.waypoint.quest === true && !!st.waypoint.classroomId && st.waypoint.floor !== undefined && !!(await gs(a)).gameplay.guide, st.waypoint);
    check('first-day: beacon at the waypoint, in the scene', !!st.props.beacon && st.props.beacon.inScene, st.props.beacon);
    await shot(a, '03-first-day-tracker');
    await a.evaluate((id) => window.__game.enterBuilding(id), st.waypoint.buildingId);
    await sleep(500);
    const b1 = (await gs(a)).gameplay.guide;
    check('first-day: indoor guidance to the classroom', !!b1 && /floor|Room/i.test(b1.text), b1);
    await shot(a, '03b-first-day-indoors');
    let fin = await a.evaluate(() => window.__game.quests.finish());
    check('first-day: finished through real rooms', fin.ok && fin.steps.length === 4, fin);
    await sleep(500);
    check('first-day: results card + rewards, first cosmetics auto-equipped and sent to the server', await visible(a, '.qs-result') && fin.result.rewards.includes('title-punctual') && (await qs(a)).cosmetics.sent.some((id) => /^title-/.test(id)) && (await qs(a)).cosmetics.me?.title == null /* own title is shown to others only (fun-fix r1) */ && (await qs(a)).cosmetics.me.trail === 'trail-bell-schedule', (await qs(a)).cosmetics);
    await shot(a, '04-results-rewards');
    await a.evaluate(() => { window.__game.quests.close(); document.querySelector('.qs-result button')?.click(); });
    await outside(a);

    // ---------------- Photo Hunt (viewer; the waypoint never names the room)
    await a.evaluate(() => window.__game.quests.start('photo-hunt', 5));
    await a.evaluate(() => window.__game.quests.openPhoto()); await sleep(1500);
    st = await qs(a);
    check('photo-hunt: viewer open, no waypoint before the building hint', st.view === 'photo' && !st.questWaypoint, { view: st.view, wp: st.questWaypoint });
    await shot(a, '05-photo-hunt-viewer');
    await a.evaluate(() => { window.__game.quests.hint(); window.__game.quests.hint(); });
    await sleep(300);
    st = await qs(a);
    check('photo-hunt: building hint gives a building waypoint without the room', !!st.waypoint && st.waypoint.quest && !st.waypoint.classroomId && !st.waypoint.room, st.waypoint);
    await a.evaluate(() => window.__game.quests.close());
    fin = await a.evaluate(() => window.__game.quests.finish());
    check('photo-hunt: finished by walking into the room', fin.ok, fin);
    await outside(a);

    // ---------------- Finals Week Delivery
    fin = await a.evaluate(() => window.__game.quests.finish('finals-delivery', 7));
    check('finals-delivery: three deliveries, carried item shown and removed', fin.ok && fin.steps.length === 6 && !(await qs(a)).props.carried, fin);
    await outside(a);

    // ---------------- Dorm Move-In (cart, box in the corridor)
    await a.evaluate(() => window.__game.quests.start('dorm-move-in', 7));
    await sleep(500);
    st = await qs(a);
    check('dorm-move-in: the cart stands by the hall', !!st.props.cart, st.props);
    await a.evaluate((c) => { window.__game.teleport(c.x + 3.5, c.z + 3.5); window.__game.look(Math.PI / 4, 0.3, 5); }, st.props.cart);
    await shot(a, '06-move-in-cart');
    await a.evaluate(() => { const t = window.__game.game.interactions.get('quest:cart'); window.__game.teleport(t.x + 0.5, t.z); window.__game.game.bus.emit('interact', { target: t, handled: false }); });
    await sleep(400);
    check('dorm-move-in: cart taken (2 boxes per trip)', (await qs(a)).solo.progress.cart === true && !(await qs(a)).props.cart, (await qs(a)).solo.progress);
    let step = await a.evaluate(() => window.__game.quests.completeObjective());
    st = await qs(a);
    check('dorm-move-in: boxes picked up at the curb and carried', step.ok && st.solo.progress.carrying === 2 && st.props.carried && st.carry.item === 'moving-box', { step: step.did, p: st.solo.progress, c: st.props.carried });
    const dormWp = st.waypoint;
    await a.evaluate((w) => { window.__game.enterBuilding(w.buildingId); window.__game.setFloor(w.floor); }, dormWp);
    await sleep(400);
    const dg = (await gs(a)).gameplay.guide;
    check('dorm-move-in: indoor guidance to the room in the hall', !!dg && new RegExp(`Room ${dormWp.room}`).test(dg.text), dg);
    // in the corridor by the elevator, facing the room; camera above and behind so the boxes in the arms show
    await a.evaluate((g) => { const p = window.__game.getState().position; window.__game.look(Math.atan2(-(g.x - p.x), -(g.z - p.z)), 0.55, 3.4); }, dg);
    await shot(a, '07-move-in-box-in-corridor');
    fin = await a.evaluate(() => window.__game.quests.finish());
    check('dorm-move-in: finished with the cart (mastery title)', fin.ok && fin.result.mastery && fin.result.rewards.includes('title-floor-legend'), fin);
    await outside(a);

    // ---------------- Swing Time Trials (rings; on foot while the traversal feature is absent)
    await a.evaluate(() => window.__game.quests.start('swing-trials', 5));
    await sleep(500);
    st = await qs(a);
    info.traversal = st.traversal;
    check('swing-trials: rings + beacon in the world', st.props.rings.length >= 2 && !!st.props.beacon, st.props);
    await a.evaluate((w) => { window.__game.teleport(w.x - 20, w.z + 20); const p = window.__game.getState().position; window.__game.look(Math.atan2(-(w.x - p.x), -(w.z - p.z)), 0.12, 7); }, st.questWaypoint);
    await sleep(700);
    info.drawCalls = { freeRoamBruinPlaza: calls0, withBeaconAnd3Rings: await a.evaluate(() => window.__game.game.renderer.info.render.calls) };
    await shot(a, '08-time-trial-rings');
    fin = await a.evaluate(() => window.__game.quests.finish());
    check('swing-trials: finished with a medal', fin.ok && !!fin.result.medal, fin);
    info.swing = fin.result;

    // ---------------- Game Day at the Rose Bowl (bus, section, 3D ball + overlay)
    await a.evaluate(() => window.__game.quests.start('game-day', 7));
    step = await a.evaluate(() => window.__game.quests.completeObjective());
    check('game-day: bus ride to the Rose Bowl', step.ok && (await gs(a)).zone === 'rosebowl', step.did);
    await a.evaluate(() => { try { window.__game.setSkyForTest({ time: 'noon', weather: 'clear' }); } catch { /* */ } });
    check('game-day: a quest board stands at the Rose Bowl', (await qs(a)).props.boards.some((b) => b.zone === 'rosebowl' && b.inScene), (await qs(a)).props.boards);
    // a wrong section first: the reducer says which one this is
    step = await a.evaluate(() => window.__game.quests.completeObjective());
    check('game-day: seat section found by standing in it', step.ok && step.state.solo.objective.kind === 'kick-field-goal', step);
    await a.evaluate(() => window.__game.look(0, 0.35, 10));
    await shot(a, '09-game-day-seats');
    await a.evaluate(() => { const t = window.__game.game.interactions.get('quest:kick-tee'); window.__game.teleport(t.x, t.z); window.__game.game.bus.emit('interact', { target: t, handled: false }); });
    await sleep(600);
    st = await qs(a);
    // ONE kick implementation: the tee opens the Rose Bowl Field Goal minigame in quest mode (app/features/minigames.ts);
    // every attempt there is a kick of the quest. (Without the minigames feature the quest's own overlay opens.)
    const mgKick = await a.evaluate(() => (window.__game.minigames ? window.__game.minigames.state() : null));
    let firstGood = true;
    if (mgKick) {
      check('game-day: the tee opens the Field Goal minigame in quest mode (one kick implementation)', mgKick.active === 'field-goal' && mgKick.quest === true && st.view !== 'kick', { active: mgKick.active, quest: mgKick.quest, view: st.view });
      await shot(a, '10-field-goal-overlay');
      await a.evaluate(() => window.__game.minigames.autoplay(1));
      const kicked = await waitFor(async () => ((await qs(a)).solo?.progress.kicksTaken ?? 9) >= 1, 150000, 500);
      await a.screenshot({ path: path.join(SHOTS, '10b-field-goal-flight.png'), timeout: 180000 });
      st = await qs(a);
      check('game-day: a kick in the minigame is a kick of the quest', kicked && !!st.solo && st.solo.objective.kind === 'kick-field-goal', st.solo && st.solo.progress);
      firstGood = !!st.solo && st.solo.progress.kicksGood === st.solo.progress.kicksTaken;
      await a.evaluate(() => window.__game.minigames.abandon());
      await sleep(500);
      st = await qs(a);
      check('game-day: leaving the minigame keeps the quest and its kicks', !!st.solo && st.solo.objective.kind === 'kick-field-goal' && st.solo.progress.kicksTaken >= 1 && (await a.evaluate(() => window.__game.minigames.state().active)) === null, st.solo && st.solo.progress);
    } else {
      check('game-day: tee interactable opens the overlay and stages the 3D ball', st.view === 'kick' && !!st.props.kickStage && st.props.kickStage.kick === 0, st.props.kickStage);
      await shot(a, '10-field-goal-overlay');
    }
    fin = await a.evaluate(() => window.__game.quests.finish());
    check('game-day: finished (mastery trail when every kick was good)', fin.ok && (fin.result.mastery || !firstGood), fin);
    await sleep(600);
    await shot(a, '11-game-day-result');
    await a.evaluate(() => { window.__game.quests.close(); document.querySelector('.qs-result button')?.click(); });
    await outside(a);
    await a.evaluate(() => { try { window.__game.setSkyForTest({ time: 'noon', weather: 'clear' }); } catch { /* */ } });

    // ---------------- Landmark Tour (plaques - Boelter Hall's at its door -, one classroom walked into, bus legs)
    // (THE ENTERABLE RULE opens only fleshed-out interiors: the indoor stop is a Royce Hall room, not Boelter 3420)
    await a.evaluate(() => window.__game.quests.start('landmark-tour', 7));
    await sleep(400);
    st = await qs(a);
    check('landmark-tour: a plaque to read at the first stop', st.solo.objective.kind === 'read-plaque' && !!st.props.plaque, st.props);
    fin = await a.evaluate(() => window.__game.quests.finish());
    info.tour = fin.steps;
    check('landmark-tour: every stop incl. a Royce Hall classroom, Boelter Hall, Fox Theater and the bus legs', fin.ok && fin.steps.some((s) => /enterRoom ROYCE-/.test(s)) && fin.steps.some((s) => /read plaque boelter-hall/.test(s)) && !fin.steps.some((s) => /BOELTER-3420/.test(s)) && fin.steps.some((s) => /fox-theater/.test(s)) && fin.steps.some((s) => /rose-bowl/.test(s)) && fin.result.mastery, fin);
    await outside(a);

    // ---------------- Steam Tunnel Survey
    await a.evaluate(() => window.__game.quests.start('tunnel-survey', 7));
    await sleep(300);
    st = await qs(a);
    check('tunnel-survey: above ground the waypoint leads to a way down', !!st.waypoint && /go down at/.test(st.waypoint.label), st.waypoint);
    step = await a.evaluate(() => window.__game.quests.completeObjective());
    st = await qs(a);
    check('tunnel-survey: first marker stamped underground, short beacon at the next one', step.ok && st.solo.progress.collected.length === 1 && (await gs(a)).interior === 'tunnels' && !!st.props.beacon, { step: step.did, props: st.props.beacon });
    await shot(a, '12-tunnel-survey');
    fin = await a.evaluate(() => window.__game.quests.finish());
    check('tunnel-survey: finished', fin.ok, fin);
    await outside(a);
    const end = await qs(a);
    check('all solo quests completed once; nothing left running', SOLO.every((id) => end.records[id]?.completions >= 1) && clean(end), end.records);
    info.rewards = end.rewards;

    // ---------------- wardrobe + cosmetics on the avatar
    await a.evaluate(() => window.__game.quests.openWardrobe()); await sleep(500);
    await shot(a, '13-wardrobe');
    await a.evaluate(() => window.__game.quests.close());
    await a.evaluate(() => { window.__game.quests.equip('title-punctual'); window.__game.quests.equip('acc-cardboard-box'); window.__game.quests.equip('trail-bell-schedule'); window.__game.quests.equip('line-gold-thread'); });
    await a.evaluate(() => { document.querySelectorAll('.qs-result button').forEach((b) => { if (/free roam/i.test(b.textContent)) b.click(); }); window.__game.teleport(-94, 0); window.__game.look(0.5, 0.2, 4.5); });
    await a.keyboard.down('KeyW'); await sleep(2500); await a.keyboard.up('KeyW');
    st = await qs(a);
    check('cosmetics: hat + trail on the avatar, title sent for the others (not over one\'s own head), line colour for traversal', st.cosmetics.me.title == null && st.cosmetics.sent.includes('title-punctual') && st.cosmetics.me.accessory === 'acc-cardboard-box' && st.cosmetics.me.trail === 'trail-bell-schedule' && st.cosmetics.lineColor === '#ffd100', st.cosmetics);
    await a.screenshot({ path: path.join(SHOTS, '14-cosmetics-on-avatar.png'), timeout: 180000 });
    await a.evaluate(() => document.querySelector('.qs-result button')?.click());
    await a.evaluate(() => window.__game.quests.unequip('title'));
    check('cosmetics: can be taken off', (await qs(a)).cosmetics.me.title === null && !(await qs(a)).cosmetics.sent.includes('title-punctual'));
    await a.evaluate(() => window.__game.quests.equip('title-punctual'));
    await a.context().close();
  }

  // =====================================================================================================
  if (want('multi')) {
    const a = await open('Alice', '#e4572e');
    const b = await open('Bob', '#3bb273');
    check('A online', await waitFor(async () => (await gs(a)).net.status === 'online'));
    check('B online', await waitFor(async () => (await gs(b)).net.status === 'online'));
    await waitFor(async () => !!(await qs(a)).playerId && !!(await qs(b)).playerId, 8000);
    const aid = (await qs(a)).playerId, bid = (await qs(b)).playerId;
    info.ids = { aid, bid };

    // ---------------- cosmetics are visible to the other player
    await a.evaluate(() => { window.__game.quests.grant('title-tour-guide'); window.__game.quests.equip('title-tour-guide'); window.__game.quests.grant('acc-foam-paw'); window.__game.quests.equip('acc-foam-paw'); });
    const pa = (await gs(a)).position;
    await b.evaluate(([x, z]) => { window.__game.teleport(x + 2.5, z - 3); window.__game.look(Math.atan2(2.5, -3) + Math.PI, 0.1, 3.5); }, [pa.x, pa.z]);
    check("B sees A's title and hat", await waitFor(async () => { const r = (await qs(b)).cosmetics.remotes[aid]; return !!r && r.title === 'Backwards Walker' && r.accessory === 'acc-foam-paw'; }, 8000), (await qs(b)).cosmetics.remotes);
    await a.evaluate(([x, z]) => window.__game.look(Math.atan2(-2.5, 3) + Math.PI, 0.1, 5), [pa.x, pa.z]);
    await shot(b, '20-remote-title-and-hat');

    // ---------------- Class Rush: one opt-in (board card = menu toggle = key R); rounds only for opted-in players
    await a.evaluate(() => window.__game.quests.setRush(true));
    check('rush: board opt-in joins the base Class Rush (banner, server round)', await waitFor(async () => { const g = (await gs(a)).gameplay.rush; return g.joined && g.online && !!g.targetId; }, 15000) && !(await a.evaluate(() => document.getElementById('rush-banner').classList.contains('hidden'))), (await gs(a)).gameplay.rush);
    const rb = (await gs(b)).gameplay.rush;
    check('rush: the opted-out player gets no round and sees no banner', !rb.joined && !rb.targetId && await b.evaluate(() => document.getElementById('rush-banner').classList.contains('hidden')) && (await b.evaluate(() => window.__game.game.state.game?.targetClassroomId ?? null)) === null, rb);
    await a.evaluate(() => window.__game.quests.openBoard()); await sleep(400);
    await shot(a, '21-board-class-rush-opted-in');
    await a.evaluate(() => window.__game.quests.close());
    await b.evaluate(() => window.__game.gameplay.rush.join()); // the menu button / key R path
    check('rush: the menu toggle flips the same opt-in', await waitFor(async () => (await qs(b)).rush.optedIn && !!(await gs(b)).gameplay.rush.targetId, 10000), (await qs(b)).rush);
    const target = (await gs(a)).gameplay.rush.targetId, score0 = (await gs(a)).gameplay.rush.myScore;
    await a.evaluate((id) => window.__game.enterRoom(id), target);
    check('rush: A wins the round on the server; B is told; A earns the Rush title', await waitFor(async () => (await gs(a)).gameplay.rush.myScore > score0, 12000) && await waitFor(async () => (await gs(b)).gameplay.rush.lastWinner === 'Alice', 6000) && (await qs(a)).rewards.includes('title-rush-regular'), (await gs(a)).gameplay.rush);
    await a.evaluate(() => { window.__game.gameplay.rush.leave(); window.__game.leaveRoom(); window.__game.exitBuilding(); });
    await b.evaluate(() => window.__game.quests.setRush(false));
    check('rush: opting out (menu on A, board on B) clears banner and opt-in on both', await waitFor(async () => !(await qs(a)).rush.optedIn && !(await qs(b)).rush.optedIn && !(await gs(a)).gameplay.rush.joined && !(await gs(b)).gameplay.rush.joined, 5000) && await a.evaluate(() => document.getElementById('rush-banner').classList.contains('hidden')), [(await qs(a)).rush, (await qs(b)).rush]);

    // ---------------- Bruin Bear Tag: lobby -> countdown -> tag -> full round -> result
    check('tag: A creates a lobby', await a.evaluate(() => window.__game.quests.lobby.create('bear-tag')) && await waitFor(async () => !!(await qs(a)).lobby.mine, 6000), (await qs(a)).lobby);
    const lobbyId = (await qs(a)).lobby.mine.id;
    await b.evaluate(() => window.__game.quests.openLobby('bear-tag'));
    check('tag: B sees the open lobby and joins', await waitFor(async () => (await qs(b)).lobby.open.some((l) => l.id === lobbyId), 8000) && await b.evaluate((id) => window.__game.quests.lobby.join(id), lobbyId) && await waitFor(async () => (await qs(a)).lobby.mine.playerIds.length === 2, 6000), (await qs(b)).lobby);
    // (both stand at Bruin Plaza already, so the optional "gather at the Bear" step is done the moment they join)
    check('tag: activity tracker for both, gather point is the Bruin Bear', await waitFor(async () => (await qs(b)).activity?.questId === 'bear-tag' && (await qs(a)).activity?.questId === 'bear-tag', 5000) && await visible(b, '.qs-tracker'), (await qs(b)).activity);
    const bear = await b.evaluate(() => window.__game.app.services.get('quests').manager.getState().activity.objectives[0].place.pos);
    check('tag: gather place resolved from the real Bruin Bear POI', Array.isArray(bear) && Math.hypot(bear[0] + 93.4, bear[1] - 6.5) < 5, bear);
    await a.evaluate(() => window.__game.quests.openLobby('bear-tag')); await sleep(700);
    await shot(a, '22-tag-lobby');
    await a.evaluate(() => window.__game.quests.close()); await b.evaluate(() => window.__game.quests.close());
    await a.evaluate(([x, z]) => { window.__game.teleport(x + 12, z + 6); }, bear);
    await b.evaluate(([x, z]) => { window.__game.teleport(x - 12, z + 6); }, bear);
    await sleep(600);
    check('tag: host starts, countdown, then playing', await a.evaluate(() => window.__game.quests.lobby.start()) && await waitFor(async () => (await qs(a)).lobby.tag?.phase === 'playing' && (await qs(b)).lobby.tag?.phase === 'playing', 15000), (await qs(a)).lobby);
    const it0 = (await qs(a)).lobby.tag.itId;
    const [itPage, runPage] = it0 === aid ? [a, b] : [b, a];
    check('tag: "IT" badge on the tagger for both players', await waitFor(async () => (await qs(itPage)).cosmetics.me?.badge === 'IT' && (await qs(runPage)).cosmetics.remotes[it0]?.badge === 'IT', 6000), [(await qs(itPage)).cosmetics.me, (await qs(runPage)).cosmetics.remotes]);
    await sleep(3400); // "count to three" freeze
    const rp = (await gs(runPage)).position;
    // The tagger runs for it the moment it claims the tag - in the same call that sends the claim. Two players left
    // side by side tag each other back once the new "it" has counted to three (3 s), and the server judges every claim
    // on the positions it last received. Reacting to the tag instead (a page timer watching the lobby state) lost the
    // round in 2 of 3 runs: a headless software-WebGL page took up to 4.4 s to see its own tag, the runner tagged the
    // still-reported tagger back, and the first "it" ended with the most time as it. Here the near position, the claim
    // and the position 70 m away leave on the one socket in that order: the server takes the claim at the runner's
    // side and has the tagger far away 3 s before a tag-back may be claimed.
    await itPage.evaluate(([x, z]) => {
      const g = window.__game, m = g.app.services.get('quests').manager, claim = m.claimTag;
      m.claimTag = function (id) {
        delete m.claimTag; // one claim, then the prototype's method again
        g.game.net.flush();                     // the position next to the runner, before the claim is judged
        const sent = claim.call(m, id);
        g.teleport(x + 70, z + 40); g.game.net.flush(); // ... and away, right behind it
        return sent;
      };
      g.teleport(x + 1.4, z + 0.6); g.look(0.4, 0.2, 6);
    }, [rp.x, rp.z]);
    check('tag: touching the runner tags them (claim validated by the server)', await waitFor(async () => (await qs(a)).lobby.tag?.itId !== it0 && (await qs(b)).lobby.tag?.itId !== it0, 12000), { it0, a: (await qs(a)).lobby.tag, feed: (await qs(itPage)).lobby.feed });
    // the tagger runs for it (two players left standing side by side just tag each other back every 3 s)
    await itPage.evaluate(([x, z]) => window.__game.teleport(x + 70, z + 40), [rp.x, rp.z]);
    await shot(runPage, '23-tag-round');
    info.tagEndsInS = Math.round(((await qs(a)).lobby.tag.endsAt - Date.now()) / 1000);
    console.log(`... waiting for the tag round to run out (~${info.tagEndsInS} s)`);
    check('tag: the round ends on time with a result for both', await waitFor(async () => !!(await qs(a)).lobby.result && !!(await qs(b)).lobby.result, 220000, 1000), (await qs(a)).lobby);
    const tagRes = (await qs(a)).lobby.result;
    info.tagRanking = tagRes?.ranking;
    const winner = tagRes?.ranking.find((r) => r.outcome === 'win');
    check('tag: ranking (least time as it wins), cosmetics for both, title for the winner', !!winner && winner.id === it0 && (await qs(a)).rewards.includes('trail-honey-paws') && (await qs(b)).rewards.includes('trail-honey-paws') && (await qs(it0 === aid ? a : b)).rewards.includes('title-untaggable'), { tagRes, it0, aid, ra: (await qs(a)).rewards, rb: (await qs(b)).rewards });
    await a.evaluate(() => window.__game.quests.openLobby('bear-tag')); await sleep(600);
    await shot(a, '24-tag-result');
    await a.evaluate(() => { window.__game.quests.close(); window.__game.quests.lobby.leave(); });
    await b.evaluate(() => window.__game.quests.lobby.leave());
    check('tag: leaving closes the lobby, nothing left running', await waitFor(async () => !(await qs(a)).lobby.mine && !(await qs(b)).lobby.mine && !(await qs(a)).activity && !(await qs(b)).activity, 6000), [(await qs(a)).lobby.mine, (await qs(b)).activity]);

    // ---------------- Hide and Seek in classrooms: secrecy, found by walking in, result
    const small = await a.evaluate(() => {
      // only buildings the player can enter (THE ENTERABLE RULE, shared/importance.ts: the directory badges every other
      // named building "Exterior"); the server's generateHideSeek refuses any other building
      const c = window.__game.campus, by = new Map();
      const enterable = new Set(c.directory().filter((e) => e.kind === 'building' && e.badge !== 'Exterior').map((e) => e.id));
      for (const r of c.classrooms) { const h = c.hostOf.get(r.id); if (!h || r.offCampusId || h !== r.osmBuildingId || !enterable.has(h)) continue; if (!by.has(h)) by.set(h, []); by.get(h).push(r); }
      const ok = [...by.entries()].filter(([, rs]) => rs.length >= 4 && rs.length <= 8).sort((x, y) => new Set(x[1].map((r) => r.floor)).size - new Set(y[1].map((r) => r.floor)).size || x[1].length - y[1].length);
      return ok.length ? ok[0][0] : null;
    });
    await a.evaluate((id) => window.__game.quests.lobby.create('hide-seek', id ? { buildingId: id } : {}), small);
    check('hide-seek: A creates a lobby for a building', await waitFor(async () => (await qs(a)).lobby.mine?.activity === 'hide-seek', 6000), (await qs(a)).lobby);
    const hsLobby = (await qs(a)).lobby.mine;
    info.hideSeek = { buildingId: hsLobby.buildingId, buildingName: hsLobby.buildingName };
    await b.evaluate(() => window.__game.quests.lobby.list());
    check('hide-seek: B joins', await waitFor(async () => (await qs(b)).lobby.open.some((l) => l.id === hsLobby.id), 8000) && await b.evaluate((id) => window.__game.quests.lobby.join(id), hsLobby.id) && await waitFor(async () => (await qs(a)).lobby.mine.playerIds.length === 2, 6000), (await qs(b)).lobby);
    await a.evaluate(() => window.__game.quests.openLobby('hide-seek')); await sleep(600);
    await shot(a, '25-hide-seek-lobby');
    await a.evaluate(() => window.__game.quests.close());
    check('hide-seek: host starts with A as the seeker; hiding phase', await a.evaluate((id) => window.__game.quests.lobby.start(id), aid) && await waitFor(async () => (await qs(b)).lobby.hs?.phase === 'hiding' && (await qs(a)).lobby.hs?.seekerId === aid, 8000), (await qs(a)).lobby.hs);
    const cfg = await b.evaluate(() => window.__game.app.services.get('quests').manager.getState().lobby.hs.config);
    info.hideSeek.rooms = cfg.classroomIds.length; info.hideSeek.hideS = cfg.hideMs / 1000; info.hideSeek.seekS = cfg.seekMs / 1000;
    const hideRoom = cfg.classroomIds[0], otherRoom = cfg.classroomIds[1];
    check('hide-seek: B hides in a classroom of the building', await b.evaluate((id) => window.__game.enterRoom(id), hideRoom) && (await gs(b)).room === hideRoom, (await gs(b)).room);
    await sleep(1500);
    const seen = await a.evaluate((id) => { const p = window.__game.game.state.players.get(id); return p ? { interior: p.interior, room: p.room, p: p.p } : null; }, bid);
    const view = (await qs(a)).lobby.hs.players.find((p) => p.id === bid);
    check("hide-seek: the seeker's snapshot and state hide where the hider is", !!seen && seen.room === null && seen.interior !== cfg.buildingId && seen.p.every((v) => v === 0) && view.room === null && view.hideRoom === null, { seen, view });
    console.log(`... waiting for the hiding phase to end (~${Math.round(((await qs(a)).lobby.hs.endsAt - Date.now()) / 1000)} s)`);
    check('hide-seek: seeking starts', await waitFor(async () => (await qs(a)).lobby.hs?.phase === 'seeking', 100000, 500), (await qs(a)).lobby.hs);
    await a.evaluate((id) => window.__game.enterRoom(id), otherRoom);
    await sleep(2500);
    const still = (await qs(a)).lobby.hs;
    check('hide-seek: an empty classroom finds nobody', still.phase === 'seeking' && !still.players.find((p) => p.id === bid).found && (await gs(a)).counts.remoteVisible === 0, still);
    await a.evaluate((id) => window.__game.enterRoom(id), hideRoom);
    check('hide-seek: walking into the right classroom shows and finds the hider; seeker wins', await waitFor(async () => !!(await qs(a)).lobby.result && !!(await qs(b)).lobby.result, 15000), { a: (await qs(a)).lobby, room: (await gs(a)).room });
    await a.evaluate(() => window.__game.look(0, 0.25, 6));
    await shot(a, '26-hide-seek-found');
    const hsRes = (await qs(a)).lobby.result;
    info.hideSeekRanking = hsRes?.ranking;
    check('hide-seek: result + cosmetics (title for playing, hat for the winner)', hsRes?.ranking.find((r) => r.id === aid)?.outcome === 'win' && (await qs(a)).rewards.includes('acc-desk-fort') && (await qs(b)).rewards.includes('title-good-hider'), hsRes);
    await a.evaluate(() => { window.__game.quests.lobby.leave(); window.__game.leaveRoom(); window.__game.exitBuilding(); });
    await b.evaluate(() => { window.__game.quests.lobby.leave(); window.__game.leaveRoom(); window.__game.exitBuilding(); });
    await waitFor(async () => !(await qs(a)).lobby.mine && !(await qs(b)).lobby.mine, 6000);

    // ---------------- interest management: another zone costs nothing here, but the roster stays global
    check('zones: both on campus see each other', await waitFor(async () => (await gs(a)).counts.remoteVisible === 1, 8000), (await gs(a)).counts);
    await b.evaluate(() => window.__game.rideBus('rosebowl', true));
    check('zones: B at the Rose Bowl is still on the roster with its zone, but not in A\'s snapshots', await waitFor(async () => (await a.evaluate((id) => window.__game.game.state.players.get(id)?.zone, bid)) === 'rosebowl' && (await gs(a)).counts.remoteVisible === 0, 10000), await a.evaluate((id) => window.__game.game.state.players.get(id), bid));
    const frozen = await a.evaluate((id) => window.__game.game.state.players.get(id).p.join(','), bid);
    await b.evaluate(() => { const p = window.__game.getState().position; window.__game.teleport(p.x + 20, p.z + 20); });
    await sleep(2000);
    check('zones: A receives no positions from the other zone', (await a.evaluate((id) => window.__game.game.state.players.get(id).p.join(','), bid)) === frozen, frozen);
    await b.evaluate(() => window.__game.rideBus('ucla', true));
    check('zones: back on campus B is visible again', await waitFor(async () => (await gs(a)).counts.remoteVisible === 1, 10000));
    await a.context().close(); await b.context().close();
  }

  // =====================================================================================================
  // PERSISTENCE (no accounts: localStorage): stamps, cosmetics / rewards, best times and the running quest
  // survive a real page reload.
  if (want('persist')) {
    const a = await open('Perry', '#2774ae');
    await waitFor(async () => (await gs(a)).net.status === 'online', 10000);
    let fin = await a.evaluate(() => window.__game.quests.finish('first-day', 11));
    check('persist: first-day finished before the reload', fin.ok, fin);
    await a.evaluate(() => { document.querySelector('.qs-result button')?.click(); window.__game.leaveRoom(); window.__game.exitBuilding(); });
    fin = await a.evaluate(() => window.__game.quests.finish('swing-trials', 5));
    check('persist: time trial finished before the reload (best time + medal)', fin.ok && !!fin.result.medal, fin);
    await a.evaluate(() => { document.querySelector('.qs-result button')?.click(); window.__game.quests.equip('title-punctual'); window.__game.quests.equip('line-gold-thread'); });
    // a run in the middle of an objective: dorm move-in with the first boxes in hand (an UNTIMED run: since fun-fix r1 a
    // run on a clock — finals delivery, first day, a started hoop dash — goes back to "available" on a reload)
    await a.evaluate(() => window.__game.quests.start('dorm-move-in', 7));
    const step = await a.evaluate(() => window.__game.quests.completeObjective());
    await a.evaluate(() => { window.__game.leaveRoom(); window.__game.exitBuilding(); });
    await sleep(1200); // saves are written on change; give the stores a beat
    const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)); // key order is not part of a save
    const pick = (st) => ({ rewards: [...st.rewards].sort(), equipped: st.equipped, records: st.records, solo: st.solo && { questId: st.solo.questId, seed: st.solo.seed, index: st.solo.index, progress: st.solo.progress, score: st.solo.score }, carry: st.carry });
    const before = pick(await qs(a));
    const stampsBefore = await a.evaluate(() => window.__game.facts.stampTotals().all.have);
    check('persist: there is something to lose (rewards, records, a carried item, stamps)', step.ok && before.rewards.length >= 2 && before.records['first-day']?.completions === 1 && before.records['swing-trials']?.bestMs > 0 && !!before.records['swing-trials']?.bestMedal && before.solo?.questId === 'dorm-move-in' && !!before.carry && stampsBefore > 0, { before, stampsBefore, step: step.did });
    await a.reload();
    await a.evaluate(() => window.__game.ready);
    await a.evaluate(() => window.__game.start('Perry', '#2774ae'));
    // the quests feature registers after the base game is ready: wait for its test API, then for its data (slow under software GL)
    await waitFor(() => a.evaluate(() => !!window.__game.quests), 60000);
    await waitFor(async () => (await qs(a)).ready, 60000);
    await sleep(1500);
    const st = await qs(a), after = pick(st);
    const stampsAfter = await a.evaluate(() => window.__game.facts.stampTotals().all.have);
    check('persist: rewards + equipped cosmetics survive the reload', canon(after.rewards) === canon(before.rewards) && canon(after.equipped) === canon(before.equipped), { before: before.rewards, after: after.rewards, eq: after.equipped });
    check('persist: equipped cosmetics are back on the avatar and sent to the server', st.cosmetics.sent.includes('title-punctual') /* own title: shown to others only (fun-fix r1) */ && st.cosmetics.sent.includes('line-gold-thread') && st.cosmetics.lineColor === '#ffd100', st.cosmetics);
    check('persist: best times / medals / completion counts survive the reload', canon(after.records) === canon(before.records), { before: before.records, after: after.records });
    check('persist: the running quest resumes where it was (objective, progress, carried item, tracker, waypoint)', canon(after.solo) === canon(before.solo) && canon(after.carry) === canon(before.carry) && st.props.carried && await visible(a, '.qs-tracker') && !!st.waypoint?.quest, { before: before.solo, after: after.solo, carried: st.props.carried, wp: st.waypoint });
    check('persist: Almanac stamps survive the reload (spawning may add one)', stampsBefore > 0 && stampsAfter >= stampsBefore, { stampsBefore, stampsAfter });
    fin = await a.evaluate(() => window.__game.quests.finish());
    check('persist: the resumed quest can be finished', fin.ok && fin.result.questId === 'dorm-move-in', fin);
    info.persist = { rewards: after.rewards, stamps: stampsAfter, records: Object.keys(after.records) };
    await a.context().close();
  }

  // =====================================================================================================
  if (want('phone')) {
    const p = await open('Pat', '#8e5bd6', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }, '?q=phone&aa=0&res=0.6&ride=2');
    await waitFor(async () => (await gs(p)).net.status === 'online', 10000);
    await sleep(1200);
    await p.screenshot({ path: path.join(SHOTS, 'p-00-free-roam.png'), timeout: 180000 });
    check('phone: free roam shows no tracker / banner', await p.evaluate(() => document.querySelector('.qs-tracker').classList.contains('qs-hidden') && document.getElementById('rush-banner').classList.contains('hidden')));
    await p.tap('#menu-toggle'); await sleep(300);
    check('phone: the Quest Board entry is in the menu', await visible(p, '#quests-toggle'));
    await p.tap('#quests-toggle'); await sleep(600);
    check('phone: board opens full screen', (await qs(p)).view === 'board');
    await shot(p, 'p-01-quest-board');
    await p.evaluate(() => window.__game.quests.close());
    await p.evaluate(() => window.__game.quests.start('first-day', 11)); await sleep(600);
    await p.evaluate(() => window.__game.look(0.6, 0.3, 9));
    await shot(p, 'p-02-first-day-tracker');
    await p.evaluate(() => window.__game.quests.abandon());
    await p.evaluate(() => window.__game.quests.start('photo-hunt', 5));
    await p.evaluate(() => window.__game.quests.openPhoto()); await sleep(1500);
    await shot(p, 'p-03-photo-hunt-viewer');
    await p.evaluate(() => window.__game.quests.close());
    let fin = await p.evaluate(() => window.__game.quests.finish());
    check('phone: photo hunt finished', fin.ok, fin);
    await sleep(500);
    await shot(p, 'p-04-results');
    await p.evaluate(() => { document.querySelector('.qs-result button')?.click(); window.__game.leaveRoom(); window.__game.exitBuilding(); });
    await p.evaluate(() => window.__game.quests.start('dorm-move-in', 7));
    await p.evaluate(() => window.__game.quests.completeObjective());
    const w = (await qs(p)).waypoint;
    await p.evaluate((w) => { window.__game.enterBuilding(w.buildingId); window.__game.setFloor(w.floor); }, w);
    await sleep(400);
    const g = (await gs(p)).gameplay.guide;
    await p.evaluate((g) => { const q = window.__game.getState().position; window.__game.look(Math.atan2(-(g.x - q.x), -(g.z - q.z)), 0.55, 3.4); }, g);
    await shot(p, 'p-05-move-in-box-in-corridor');
    await p.evaluate(() => { window.__game.quests.abandon(); window.__game.exitBuilding(); });
    await p.evaluate(() => window.__game.quests.start('game-day', 7));
    await p.evaluate(() => window.__game.quests.completeObjective());
    await p.evaluate(() => window.__game.quests.completeObjective());
    await p.evaluate(() => { const t = window.__game.game.interactions.get('quest:kick-tee'); window.__game.teleport(t.x, t.z); window.__game.game.bus.emit('interact', { target: t, handled: false }); });
    await sleep(700);
    await shot(p, 'p-06-field-goal-overlay');
    fin = await p.evaluate(() => window.__game.quests.finish());
    check('phone: game day finished', fin.ok, fin);
    await p.evaluate(() => { window.__game.quests.close(); document.querySelector('.qs-result button')?.click(); });
    await p.evaluate(() => window.__game.quests.openLobby('bear-tag')); await sleep(900);
    await shot(p, 'p-07-tag-lobby');
    await p.evaluate(() => window.__game.quests.openWardrobe()); await sleep(500);
    await shot(p, 'p-08-wardrobe');
    await p.evaluate(() => window.__game.quests.close());
    await p.context().close();
  }

  check('no console errors / warnings', errors.length === 0, errors.slice(0, 12));
  await browser.close();
  const failed = Object.entries(checks).filter(([, v]) => v !== 'ok');
  console.log(JSON.stringify({ info, failed, checks: Object.keys(checks).length, errors }, null, 1));
  console.log(failed.length === 0 ? `QUESTS E2E OK (${Object.keys(checks).length} checks)` : `QUESTS E2E FAILED: ${failed.length} of ${Object.keys(checks).length}`);
  process.exit(failed.length === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
