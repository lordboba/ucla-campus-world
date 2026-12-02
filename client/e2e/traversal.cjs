// Traversal (grapple-and-swing) checks against the real game. Modes (any combination as arguments):
//   solo    one player: mover outdoors / walker indoors, keyboard + touch SWING, events, reticle, zone change, soft edge
//   multi   two players (needs the game server): B sees A's line and swing pose
//   shots   screenshots (desktop + phone / touch): Dickson Court, past Royce, Janss Steps, the Hill
//   sweep   the pure-simulation route sweep on the LIVE integrated world (before = legacy switch, after)
//   trial   the Swing Time Trial switches to traversal hoops; the bot flies it
//   dump    write the integrated world to .shots/traversal-feel/world-ucla.json (for scripts/traversal-sweep.ts)
//   BASE=http://127.0.0.1:5423 NODE_PATH=/opt/node-tools/node_modules node e2e/traversal.cjs solo multi shots
// Headless Chromium renders with software WebGL (a few fps): the simulation is stepped through
// window.__game.traversal.advance() where timing matters. Bot-driven, not a human playtest.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:5423';
const SHOTS = path.join(__dirname, '..', '.shots', 'traversal-feel');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const modes = new Set(process.argv.slice(2));
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const PHONE = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true };
const DESKTOP = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 };

(async () => {
  const browser = await chromium.launch({ args: ARGS });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; if (!ok) console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); };
  const open = async (name, color, ctxOpts = DESKTOP, q = '?q=laptop&aa=0&res=0.6', offline = false) => {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() !== 'error' && m.type() !== 'warning') return;
      const t = m.text();
      if (/GL Driver Message|GPU stall/.test(t) || (offline && /WebSocket|ERR_CONNECTION/.test(t))) return; // software GL noise; no server in dev runs
      errors.push(`${name}: [${m.type()}] ${t}`);
    });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/' + q);
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    // the greenery (tree trunks + tree-top anchors) loads after the first frames: wait for the world to settle
    for (let i = 0; i < 60; i++) { const w = await page.evaluate(() => window.__game.traversal.worldInfo()); if (w && /:t:/.test(w.sig) && w.kinds.tree > 100) break; await sleep(1500); }
    return page;
  };
  const T = (p, fn, arg) => p.evaluate(fn, arg);
  const tstate = (p) => p.evaluate(() => window.__game.traversal.state());
  const tstats = (p) => p.evaluate(() => window.__game.traversal.stats());
  const waitFor = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; };
  const shot = async (p, name) => { await sleep(1800); await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }); };
  const offline = !modes.has('multi') && /:53\d\d/.test(BASE); // vite dev server: no /ws

  // ------------------------------------------------------------------ dump / sweep / trial (one page)
  if (modes.has('dump') || modes.has('sweep') || modes.has('trial')) {
    const p = await open('Sweep', '#2774ae', { viewport: { width: 800, height: 450 }, deviceScaleFactor: 1 }, '?q=phone&aa=0&res=0.3', offline);
    info.world = await T(p, () => window.__game.traversal.worldInfo());
    if (modes.has('dump')) {
      const dump = await T(p, () => window.__game.traversal.dumpWorld('ucla'));
      fs.writeFileSync(path.join(SHOTS, 'world-ucla.json'), JSON.stringify(dump));
      info.dump = { prisms: dump.prisms.length, anchors: dump.anchors.length };
    }
    if (modes.has('sweep')) {
      const run = (legacy, lookAhead) => T(p, ([legacy, lookAhead]) => {
        const g = window.__game, dbg = g.traversal.debug();
        dbg.legacyAim = legacy;
        const r = g.traversal.sweep({ variants: 3, lookAhead });
        dbg.legacyAim = false;
        return r;
      }, [legacy, lookAhead]);
      const before = await run(true, false), after1 = await run(false, false), after2 = await run(false, true);
      for (const [k, r] of [['BEFORE (pre-feel-pass aim + wall response, gen-1 bot)', before], ['AFTER (gen-1 bot)', after1], ['AFTER (look-ahead bot)', after2]]) console.log(`\n== ${k}\n${r.text}`);
      info.sweep = Object.fromEntries([['before', before], ['afterBot1', after1], ['afterBot2', after2]].map(([k, r]) => [k, { completed: `${r.completed}/${r.routes.length}`, meanProgress: +r.meanProgressSpeed.toFixed(2), impactsPerMin: +r.impactsPerMin.toFixed(2), stuck: r.stuckEvents, air: +r.airShare.toFixed(2), comboMean: +r.meanCombo.toFixed(2), comboMax: r.maxCombo }]));
      check('sweep: every route completes after tuning', after1.completed === after1.routes.length && after2.completed === after2.routes.length, info.sweep);
      check('sweep: wall impacts per minute dropped substantially', after1.impactsPerMin < before.impactsPerMin * 0.7, info.sweep);
      info.foot = await T(p, () => window.__game.traversal.measureFootFlat());
    }
    if (modes.has('trial')) {
      const res = [];
      for (const seed of [1, 3, 4, 7, 10]) {
        res.push(await T(p, async (seed) => {
          const g = window.__game;
          if (g.quests.state().solo) g.quests.abandon();
          const st = g.quests.start('swing-trials', seed);
          if (!st.ok) return { seed, error: st.reason };
          const q = g.app.services.get('quests'), tr = q.trialRings(), inst = q.manager.getState().solo, obj = inst.objectives[inst.index];
          g.teleport(tr.rings[0].x + 25, tr.rings[0].z + 25);
          const fly = await g.traversal.flyTrial({ maxPerRing: 70 });
          return { seed, label: obj.label, dist: obj.distance, medals: obj.medals, ringY: tr.rings.map((r) => Math.round(r.y - g.terrainAt(r.x, r.z))), radius: tr.rings[0].radius, fly, speed: fly.simSeconds ? +(obj.distance / fly.simSeconds).toFixed(1) : null };
        }, seed));
      }
      info.trials = res;
      check('trial: the quest uses the traversal hoops (9 m up, reach the ground) when the service exists', res.every((r) => r.ringY && r.ringY.every((y) => y === 9) && r.radius === 9) && await T(p, () => window.__game.quests.state().traversal), res.map((r) => r.ringY));
      check('trial: the bot finishes most courses', res.filter((r) => r.fly && r.fly.ok).length >= 3, res.map((r) => r.fly));
      await T(p, () => { if (window.__game.quests.state().solo) window.__game.quests.abandon(); });
    }
    await p.context().close();
  }

  // ------------------------------------------------------------------ solo
  if (modes.has('solo')) {
    const p = await open('Solo', '#e4572e', DESKTOP, '?q=laptop&aa=0&res=0.5', offline);
    await T(p, () => {
      const g = window.__game, c = (window.__feel = {});
      for (const e of ['player:step', 'player:jump', 'player:land', 'player:roll', 'traversal:fire', 'traversal:attach', 'traversal:release', 'traversal:combo', 'traversal:wind']) g.game.bus.on(e, (pl) => { c[e] = (c[e] || 0) + 1; c['last:' + e] = pl; });
    });
    let s = await tstate(p);
    check('mover drives the player outdoors', s.active && s.grounded && s.zone === 'ucla', s);
    info.world = await T(p, () => window.__game.traversal.worldInfo());
    check('world: prisms from the collider, anchors of every kind', info.world.prisms > 1000 && info.world.kinds.corner > 1000 && info.world.kinds.tree > 100 && info.world.kinds.landmark > 10, info.world);

    // ---- keyboard on foot (real key events, real frames): Bruin Plaza
    await T(p, () => { window.__game.teleport(-71, 2); window.__game.look(Math.PI / 2, 0.3, 8); });
    await p.bringToFront();
    const p0 = (await tstate(p));
    await p.keyboard.down('ShiftLeft'); await p.keyboard.down('KeyW'); await sleep(2500);
    const run = await tstate(p);
    // footfalls come from the stride clock on SIMULATED time: software WebGL runs a few fps with a clamped delta,
    // so 2.5 s of wall clock is a fraction of a second of game time. Keep sprinting until the stride has run
    // (a player at 60 fps is past this in a moment); the thresholds below are unchanged.
    for (let i = 0; i < 20 && (await T(p, () => window.__feel['player:step'] || 0)) < 3; i++) await sleep(500);
    await p.keyboard.down('Space'); await sleep(700); await p.keyboard.up('Space');
    await p.keyboard.up('KeyW'); await p.keyboard.up('ShiftLeft'); await sleep(1500);
    const p1 = await tstate(p), feel1 = await T(p, () => window.__feel);
    check('W + Shift sprints (speed ~10.5 m/s, anim run)', Math.hypot(p1.x - p0.x, p1.z - p0.z) > 8 && run.speed > 8, [p0, run, p1]);
    check('Space jumps; step / jump / land events on the bus', (feel1['player:step'] || 0) >= 3 && feel1['player:jump'] >= 1 && feel1['player:land'] >= 1, feel1);
    check('stops when the keys are released', p1.speed < 0.2 && p1.grounded, p1);

    // ---- hold Q: line to the reticle's anchor, anim swing, anchor in the shared state; release launches
    // (a spot with an anchor in reach: walk a grid around the Royce quad until the aim-assist has a candidate)
    const spot = await T(p, () => {
      const g = window.__game;
      for (let dz = -60; dz <= 60; dz += 12) for (let dx = -60; dx <= 60; dx += 12) {
        g.teleport(165 + dx, -140 + dz); g.look(-Math.PI / 2, 0.25, 9);
        const c = g.traversal.candidate();
        if (c) { g.look(Math.atan2(-(c.x - (165 + dx)), -(c.z - (-140 + dz))), 0.1, 9); return { x: 165 + dx, z: -140 + dz, c }; }
      }
      return null;
    });
    info.reticleSpot = spot;
    // the ring is drawn only on an anchor that is IN the frame (none is parked at the screen edge): look up at it
    let ringed = false;
    for (const pitch of [0.1, -0.1, -0.3, -0.5, -0.7]) {
      if (!spot || ringed) break;
      await T(p, ([sp, pt]) => window.__game.look(Math.atan2(-(sp.c.x - sp.x), -(sp.c.z - sp.z)), pt, 9), [spot, pitch]);
      ringed = await waitFor(async () => (await tstats(p)).reticle, 4000);
    }
    check('reticle marks the candidate anchor', !!spot && ringed, [spot, await tstats(p)]);
    await T(p, () => { window.__game.teleport(165, -140); window.__game.look(-Math.PI / 2, 0.25, 9); });
    await p.keyboard.down('ShiftLeft'); await p.keyboard.down('KeyW'); await sleep(1200);
    await p.keyboard.down('KeyQ');
    // (the line state and the shared state in ONE read, taken while attached: on a slow software-GL machine an
    // evaluate takes ~1 s and the swing can carry the player onto a roof, ending it, between two separate reads)
    let mid = null, gs = null;
    const attached = await waitFor(async () => {
      const r = await T(p, () => ({ mid: window.__game.traversal.state(), gs: { anim: window.__game.getState().anim, g: window.__game.game.state.g } }));
      if (r.mid.attached) ({ mid, gs } = r);
      return r.mid.attached;
    }, 12000);
    mid ??= await tstate(p); gs ??= { anim: null, g: null };
    check('hold Q attaches a line', attached && !!mid.anchor, mid);
    check('shared state carries anim + grapple anchor', !!gs.g && gs.g.length === 3 && ['swing', 'fall', 'climb', 'idle', 'walk', 'run'].includes(gs.anim), gs);
    await sleep(1200);
    await p.keyboard.up('KeyQ'); await p.keyboard.up('KeyW'); await p.keyboard.up('ShiftLeft');
    check('releasing Q lets go', await waitFor(async () => !(await tstate(p)).attached, 8000));
    await waitFor(async () => (await tstate(p)).grounded, 20000);
    const feel2 = await T(p, () => window.__feel);
    check('fire / attach / release events', feel2['traversal:fire'] >= 1 && feel2['traversal:attach'] >= 1 && feel2['traversal:release'] >= 1, feel2);


    // ---- a bot crossing with real frames + stepped time: combo, wind, camera feel, no stuck / NaN
    await T(p, () => { window.__game.teleport(165, -140); });
    const cross = await T(p, () => window.__game.traversal.swingTo([470, -120], { fast: true }));
    const st = await tstats(p), feel3 = await T(p, () => window.__feel);
    check('bot crosses Dickson Court swinging (stepped simulation on the live world)', cross.ok && cross.swings >= 2, cross);
    check('combo + wind events, no NaN resets / unsticks', (feel3['traversal:combo'] || 0) >= 1 && (feel3['traversal:wind'] || 0) >= 1 && st.nanResets === 0, [feel3, st]);
    info.cross = cross;

    // ---- camera feel + reduced motion
    await T(p, () => { window.__game.teleport(165, -140); window.__game.traversal.autopilot([470, -120]); });
    const sw = await T(p, () => window.__game.traversal.advanceUntil('swing', 40, false));
    await sleep(2500);
    const cam = (await tstats(p)).camFx;
    check('speed widens the FOV / pulls the boom back / leads the look', sw.hit && cam.fovAdd > 0.3 && cam.distScale > 1.01 && cam.lag > 0, [sw.state.speed, cam]);
    await T(p, () => window.__game.traversal.setReducedMotion(true));
    await sleep(1500);
    const cam2 = (await tstats(p)).camFx;
    check('reduced motion: no FOV kick, lead or lag', cam2.fovAdd === 0 && cam2.distScale === 1 && cam2.lag === 0 && cam2.lookX === 0, cam2);
    await T(p, () => { window.__game.traversal.setReducedMotion(false); window.__game.traversal.autopilot(null); });

    // ---- indoors the built-in walker runs; back outside the mover resumes
    await T(p, () => window.__game.enterBuilding('way/422876632')); // Royce Hall (only fleshed-out interiors open)
    await waitFor(async () => (await T(p, () => window.__game.getState().interior)) !== null, 30000);
    await sleep(1500);
    const inside = await tstate(p), gin = await T(p, () => ({ g: window.__game.game.state.g, anim: window.__game.getState().anim }));
    check('inside a building the traversal is off (walker, no anchor)', inside.active === false && !gin.g, [inside.active, gin]);
    await T(p, () => window.__game.exitBuilding());
    await waitFor(async () => (await tstate(p)).active, 30000);
    const out = await tstate(p), gp = await T(p, () => window.__game.getState().position);
    check('back outside the mover resumes where the player stands', out.active && Math.hypot(out.x - gp.x, out.z - gp.z) < 0.5 && out.grounded, [out, gp]);

    // ---- on a roof there is always a way down: zip up Powell, run off, land (no fall damage, no stuck)
    info.roof = await T(p, () => {
      const g = window.__game, tr = g.traversal, agl = () => { const s = tr.state(); return +(s.y - g.terrainAt(s.x, s.z)).toFixed(2); };
      // find a spot where the swing button would ZIP to a roof edge (a facade ahead, no clear arc) - judged with the very
      // input the press below uses (walking at the anchor): whether the arc is clear depends on the heading and the
      // movement keys, so a candidate judged with the last frame's idle input can swing instead of zipping when pressed
      let spot = null;
      for (let dz = -120; dz <= 120 && !spot; dz += 10) for (let dx = -120; dx <= 120 && !spot; dx += 10) {
        g.teleport(165 + dx, -140 + dz);
        const c = tr.candidate(), s0 = tr.state();
        if (!c || c.kind === 'tree' || c.y - s0.y <= 8) continue;
        const yaw = Math.atan2(-(c.x - s0.x), -(c.z - s0.z)), fire = { moveY: 1, camYaw: yaw };
        const cf = tr.candidate(fire);
        if (cf && cf.zip && cf.kind !== 'tree' && cf.y - s0.y > 8) spot = { x: s0.x, z: s0.z, c: cf, yaw }; // (pressed with exactly the judged input)
      }
      if (!spot) return { zip: false, reason: 'no zip candidate found' };
      g.look(spot.yaw, 0.2, 10);
      tr.setInput({ grapple: true, moveY: 1, camYaw: spot.yaw }, 0.4);
      const zip = tr.advanceUntil('zip', 4, false).hit;
      tr.setInput({ moveY: 1, run: true, camYaw: spot.yaw }, 2.5); tr.advance(2.5);
      const up = { agl: agl(), grounded: tr.state().grounded, y: tr.state().y, anchorY: spot.c.y };
      // ... and straight back off the roof edge: a fall, a landing, no damage, never stuck
      tr.setInput({ moveY: 1, run: true, camYaw: spot.yaw + Math.PI }, 20); tr.advance(20);
      const s = tr.state();
      return { zip, up, down: { agl: agl(), grounded: s.grounded, z: s.z }, impacts: tr.stats().impacts };
    });
    check('zip up a facade onto the roof, run off it and land', info.roof.zip && info.roof.up.agl > 5 && info.roof.down.grounded && info.roof.down.agl < 0.5, info.roof);

    // ---- soft edge of the map: a sprint south from the Fox theater is turned back
    await T(p, () => { window.__game.teleport(-286, 985); window.__game.traversal.setInput({ moveY: 1, run: true, camYaw: Math.PI }, 12); window.__game.traversal.advance(12); });
    const edge = await tstate(p);
    check('the soft boundary holds (z <= 1012)', edge.z <= 1012.01, edge);

    // ---- another zone: its own world, mover active
    await T(p, () => window.__game.setZone('rosebowl'));
    await sleep(2500);
    const rb = await tstate(p), rbw = await T(p, () => window.__game.traversal.worldInfo());
    check('Rose Bowl zone: traversal world + mover', rb.active && rb.zone === 'rosebowl' && rbw.zone === 'rosebowl' && rbw.prisms > 0, [rb.active, rbw]);
    await T(p, () => window.__game.setZone('ucla'));
    await sleep(2000);
    check('back at UCLA', (await tstate(p)).zone === 'ucla' && (await tstate(p)).active);
    info.soloStats = await tstats(p);
    // ---- swinging off the Bruin Bear, last on this page (it changes the look / position the zip search above starts from) (playtest: the bear vanished but the avatar kept the riding straddle):
    // mount, hold Q, the ride ends, the avatar swings in its normal pose, the bear can be summoned again
    if (await T(p, () => !!window.__game.mount)) {
      const M = () => T(p, () => window.__game.mount.state());
      const legs = () => T(p, () => {
        const body = window.__game.game.player.avatar.group.children.find((c) => !c.isMesh && c.children.length >= 6);
        return body.children.filter((c) => !c.isMesh && c.position.y <= 1.2 && c.children.some((k) => !k.isMesh)).map((l) => l.rotation.z);
      });
      await T(p, () => { window.__game.teleport(166, -150); window.__game.look(0, -0.1, 7); });
      await sleep(1200);
      await p.keyboard.press('KeyC');
      check('bear: C mounts', await waitFor(async () => (await M()).phase === 'riding', 8000), await M());
      await sleep(600);
      const straddle = await legs();
      await p.keyboard.down('KeyQ');
      const dropped = await waitFor(async () => (await M()).phase === 'off', 4000);
      await sleep(400);
      const mid = await T(p, () => ({ tr: window.__game.traversal.state(), m: window.__game.game.state.m ?? null, anim: window.__game.getState().anim }));
      const swingLegs = await legs();
      await shot(p, 'solo-bear-swing');
      await p.keyboard.up('KeyQ');
      check('bear: Q while riding gets off and throws the line (not mounted, not networked as riding)', dropped && mid.m === null && mid.tr.active, [mid, await M()]);
      check('bear: the avatar leaves the riding pose (no straddle on the line)', straddle.every((z) => Math.abs(z) > 0.3) && swingLegs.every((z) => Math.abs(z) < 0.05), [straddle, swingLegs, mid.anim]);
      await waitFor(async () => (await tstate(p)).grounded, 20000);
      await sleep(600);
      check('bear: on the ground the pose is normal', (await legs()).every((z) => Math.abs(z) < 0.05), await legs());
      await p.keyboard.press('KeyC');
      check('bear: C summons it again and the bear is drawn', await waitFor(async () => (await M()).phase === 'riding', 8000) && (await T(p, () => window.__game.mount.rider())).visible, await M());
      await p.keyboard.press('KeyC');
      await waitFor(async () => (await M()).phase === 'off', 6000);
    }
    await p.context().close();

    // ---- touch: ONE swing button (press = fire, hold = attached, release = launch)
    const t = await open('Touch', '#3bb273', PHONE, '?q=phone&aa=0&res=0.5', offline);
    await T(t, () => { window.__game.teleport(165, -140); window.__game.look(-Math.PI / 2, 0.25, 9); });
    const btn = await T(t, () => { const b = document.getElementById('touch-swing'); if (!b) return null; const r = b.getBoundingClientRect(), hits = (sel) => [...document.querySelectorAll(sel)].some((el) => { const o = el.getBoundingClientRect(); return o.width > 0 && !(r.right < o.left || r.left > o.right || r.bottom < o.top || r.top > o.bottom); }); return { x: r.x, y: r.y, w: r.width, h: r.height, hidden: !!b.closest('.hidden'), overlapsButtons: hits('.touch-buttons') || hits('.minimap') || hits('.touch-stick') }; });
    check('touch: a SWING button is on screen, clear of the other buttons, the stick and the minimap', !!btn && !btn.hidden && btn.w >= 60 && !btn.overlapsButtons && btn.y > 0, btn);
    await T(t, () => { const b = document.getElementById('touch-swing'); b.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, bubbles: true, pointerType: 'touch' })); });
    const tAtt = await waitFor(async () => (await tstate(t)).attached, 12000);
    check('touch: pressing SWING attaches to the best anchor', tAtt, await tstate(t));
    await T(t, () => { const b = document.getElementById('touch-swing'); b.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, bubbles: true, pointerType: 'touch' })); });
    check('touch: letting go releases (or the zip finishes)', await waitFor(async () => !(await tstate(t)).attached, 12000));
    await shot(t, 'phone-hud');
    await t.context().close();
  }

  // ------------------------------------------------------------------ shots
  if (modes.has('shots')) {
    const SCENES = [
      { id: 'dickson', from: [165, -140], to: [470, -120], yaw: -Math.PI / 2, what: 'swing' },
      { id: 'royce', from: [100, -150], to: [260, -150], yaw: -Math.PI / 2, what: 'swing' },
      { id: 'janss', from: [140, -135], to: [-129, -9], yaw: Math.PI / 2, what: 'fall' },
      { id: 'hill', from: [-560, 166], to: [-760, -312], yaw: 0.4, what: 'swing' },
    ];
    for (const [dev, ctxOpts, q] of [['desktop', DESKTOP, '?q=laptop&aa=0&res=0.75'], ['phone', PHONE, '?q=phone&aa=0&res=0.75']]) {
      const p = await open('Shots', '#e4572e', ctxOpts, q, offline);
      // TEST-ONLY sky override so the pictures are readable whatever the real Los Angeles time is (players have no such control)
      await T(p, () => window.__game.setSkyForTest({ time: 'noon', weather: 'clear' })).catch(() => {});
      for (const sc of SCENES) {
        await T(p, (sc) => { const g = window.__game; g.traversal.freeze(false); g.teleport(sc.from[0], sc.from[1]); g.look(sc.yaw, 0.2, 9); g.traversal.autopilot(sc.to); }, sc);
        const r = await T(p, (what) => window.__game.traversal.advanceUntil(what, 45, true), sc.what);
        await sleep(2500); // a few frames: camera settles, greenery LOD, line + pose
        await shot(p, `${dev}-${sc.id}`);
        info[`shot ${dev}-${sc.id}`] = { hit: r.hit, anim: r.state.anim, speed: +r.state.speed.toFixed(1), height: +r.state.height.toFixed(1), combo: r.state.combo };
        check(`shot ${dev}-${sc.id}: caught the moment`, r.hit, r.state);
      }
      // the real sky too (whatever time it is in Los Angeles right now)
      await T(p, () => { window.__game.setSkyForTest(null); }).catch(() => {});
      await T(p, () => { const g = window.__game; g.traversal.freeze(false); g.teleport(165, -140); g.look(-Math.PI / 2, 0.2, 9); g.traversal.autopilot([470, -120]); });
      await T(p, () => window.__game.traversal.advanceUntil('swing', 45, true));
      await shot(p, `${dev}-dickson-realtime`);
      const gs = await T(p, () => window.__game.getState());
      info[`frame ${dev}`] = { drawCalls: gs.counts.drawCalls, triangles: gs.counts.triangles, quality: gs.quality };
      await p.context().close();
    }
  }

  // ------------------------------------------------------------------ multi
  if (modes.has('multi')) {
    const a = await open('Alice', '#e4572e', DESKTOP, '?q=laptop&aa=0&res=0.5');
    const b = await open('Bob', '#3bb273', DESKTOP, '?q=laptop&aa=0&res=0.6');
    const state = (p) => p.evaluate(() => window.__game.getState());
    check('A online', await waitFor(async () => (await state(a)).net.status === 'online'));
    check('B online', await waitFor(async () => (await state(b)).net.status === 'online', 120000));   // second software-WebGL page: the world load alone can take over 30 s
    await T(a, () => { const g = window.__game; g.teleport(165, -140); g.look(-Math.PI / 2, 0.2, 9); });
    await T(b, () => { const g = window.__game; g.teleport(150, -125); });
    check('B sees A', await waitFor(async () => (await state(b)).counts.remoteVisible === 1), (await state(b)).counts);
    // A swings and is held mid-swing; B watches from the lawn
    await T(a, () => window.__game.traversal.autopilot([470, -120]));
    const sw = await T(a, () => window.__game.traversal.advanceUntil('swing', 40, true));
    const as = await tstate(a);
    await T(b, ([x, z]) => { const g = window.__game, p = g.getState().position; g.look(Math.atan2(-(x - p.x), -(z - p.z)) + 0.3, -0.2, 4); }, [as.x, as.z]);
    const seen = await waitFor(async () => {
      const r = await T(b, () => { const g = window.__game, st = g.game.remotes.states()[0], av = g.game.remotes.group.children[0]; return st ? { anim: st.anim, g: st.g || null, y: av ? av.position.y : null, lines: g.traversal.stats().remoteLines } : null; });
      info.remote = r;
      return !!r && r.anim === 'swing' && !!r.g && r.lines === 1 && r.y !== null && Math.abs(r.y - as.y) < 1.5;
    }, 30000);
    check('A is held mid-swing', sw.hit && as.attached, as);
    check('B sees A\'s swing pose, grapple anchor, line and height', seen, [info.remote, as.y]);
    check('the anchor B got is the one A hangs on', !!info.remote && !!info.remote.g && Math.hypot(info.remote.g[0] - as.anchor[0], info.remote.g[1] - as.anchor[1], info.remote.g[2] - as.anchor[2]) < 0.1, [info.remote, as.anchor]);
    await shot(b, 'multi-b-sees-a-swinging');
    await shot(a, 'multi-a-swinging');
    // A lets go: the line disappears for B
    await T(a, () => { const g = window.__game; g.traversal.autopilot(null); g.traversal.freeze(false); });
    check('after the release B draws no line', await waitFor(async () => (await T(b, () => window.__game.traversal.stats().remoteLines)) === 0 && !(await T(b, () => window.__game.game.remotes.states()[0].g)), 30000));
    // A rides the bear, then swings off it: B stops drawing the bear and A's avatar loses the straddle
    if (await T(a, () => !!window.__game.mount)) {
      await T(a, () => { const g = window.__game; g.teleport(166, -150); g.look(0, -0.1, 7); });
      await T(b, () => { const g = window.__game; g.teleport(158, -140); });
      await sleep(1200);
      await a.bringToFront();
      await a.keyboard.press('KeyC');
      await waitFor(async () => (await T(a, () => window.__game.mount.state().phase)) === 'riding', 8000);
      check('multi: B draws a bear under A', await waitFor(async () => (await T(b, () => window.__game.mount.stats().remoteBearsDrawn)) === 1, 30000));
      await a.keyboard.down('KeyQ');
      await waitFor(async () => (await T(a, () => window.__game.mount.state().phase)) === 'off', 4000);
      const bView = async () => T(b, () => {
        const g = window.__game, av = g.game.remotes.group.children[0];
        const body = av && av.children.find((c) => !c.isMesh && c.children.length >= 6);
        const legs = body ? body.children.filter((c) => !c.isMesh && c.position.y <= 1.2 && c.children.some((k) => !k.isMesh)).map((l) => l.rotation.z) : [];
        return { bears: g.mount.stats().remoteBearsDrawn, legs, m: g.game.remotes.states()[0]?.m ?? null };
      });
      const gone = await waitFor(async () => { const v = await bView(); return v.bears === 0 && v.m === null && v.legs.length === 2 && v.legs.every((z) => Math.abs(z) < 0.05); }, 30000);
      await a.keyboard.up('KeyQ');
      check('multi: after A swings off the bear, B sees no bear and no straddle', gone, await bView());
      await shot(b, 'multi-b-sees-a-swing-off-bear');
    }
    await a.context().close(); await b.context().close();
  }

  await browser.close();
  const failed = Object.values(checks).filter((v) => v !== 'ok').length;
  console.log(JSON.stringify({ checks, info, errors }, null, 1));
  console.log(`traversal e2e [${[...modes].join(' ')}]: ${Object.keys(checks).length - failed} passed, ${failed} failed, ${errors.length} console errors/warnings`);
  process.exit(failed || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
