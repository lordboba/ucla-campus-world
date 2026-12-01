// Mini Bruin Bear mount checks against the real game (needs the game server: `npm start`, BASE default :8787).
// Modes (any combination): solo | multi | phone | route   (default: all)
//   BASE=http://127.0.0.1:8787 NODE_PATH=/opt/node-tools/node_modules node e2e/mount.cjs solo multi phone
// Headless Chromium renders with software WebGL (a few fps). Real key presses drive summon / jump / dash / doors;
// long rides use window.__game.mount.autopilot + advance() (the same physics and world, stepped synchronously).
// Screenshots: client/.shots/mount/.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'mount');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const modes = new Set(process.argv.slice(2));
if (modes.size === 0) for (const m of ['solo', 'route', 'multi', 'phone']) modes.add(m);
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const DESKTOP = { viewport: { width: 800, height: 450 }, deviceScaleFactor: 1 };
const PHONE = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true };
// Bruin Bear stop -> along Bruin Walk -> north on the footway -> up Janss Steps (y 4 -> 18 between x 43 and 108 at z -132)
// -> the footways round the raised lawn walls -> Royce Quad stop (the campus footway network, ucla.json paths)
const ROUTE = [[-71, 3], [30, 3], [34, -8], [33, -66], [35, -122], [44, -132], [110, -134], [119, -134.5], [121, -137], [128.3, -137.5], [128.3, -154], [135, -155.5], [162, -155.5], [166.7, -138]];

(async () => {
  const browser = await chromium.launch({ args: ARGS });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; console.log(ok ? 'ok  ' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); };
  const open = async (name, color, ctxOpts = DESKTOP, q = '?q=phone&aa=0&res=0.7') => {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (/GL Driver Message|GPU stall|AudioContext/.test(t)) return;
      errors.push(`${name}: ${t}`);
    });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/' + q);
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    await page.evaluate(() => window.__game.setSkyForTest({ time: 'noon', weather: 'clear' }));
    await sleep(4000);
    return page;
  };
  const M = (p) => p.evaluate(() => window.__game.mount.state());
  const S = (p) => p.evaluate(() => window.__game.mount.stats());
  const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(200); } return false; };
  const shot = async (p, name) => { await sleep(1200); await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 120000 }); };
  const key = async (p, k, ms = 60) => { await p.keyboard.down(k); await sleep(ms); await p.keyboard.up(k); };
  const stopAt = async (p, id) => (await p.evaluate(() => window.__game.mount.stops())).find((s) => s.id === id);

  try {
    // ------------------------------------------------------------------ solo
    if (modes.has('solo') || modes.has('route')) {
      const p = await open('Rider', '#2774ae');
      const bearStop = await stopAt(p, 'bear-statue');
      check('bear stops placed (statue + plazas)', !!bearStop && (await S(p)).stops >= 4, await S(p));
      // ---- at the statue's bear stop: E summons
      await p.evaluate(([x, z]) => window.__game.teleport(x, z), [bearStop.x, bearStop.z]);
      await sleep(1500);
      await key(p, 'KeyE');
      const t0 = Date.now();
      check('E at the bear stop summons the bear', await waitFor(async () => (await M(p)).phase === 'riding', 8000), await M(p));
      info.mountWallMs = Date.now() - t0;
      await p.evaluate(() => window.__game.look(window.__game.mount.state().yaw + 2.4, 0.18, 4.5));
      await shot(p, 'solo-01-statue-mounted');
      const rider = await p.evaluate(() => window.__game.mount.rider());
      // the avatar's hips sit on the saddle: hip height above the bear's feet = saddle height (not floating / clipping)
      check('rider sits on the saddle', Math.abs(rider.hipY - rider.saddleY) < 0.05 && rider.saddleY - rider.bearY > 1.1 && rider.saddleY - rider.bearY < 1.6, rider);
      check('network flag set while riding', (await M(p)).net === 1);
      // ---- C dismounts (animated), C summons again
      await key(p, 'KeyC');
      check('C dismounts', await waitFor(async () => (await M(p)).phase === 'off', 6000), await M(p));
      check('network flag cleared on foot', (await M(p)).net === null);
      await key(p, 'KeyC');
      check('C summons again', await waitFor(async () => (await M(p)).phase === 'riding', 6000));

      // ---- live gallop with the real keys (W + Shift) on Royce Quad: faster than sprinting
      await p.evaluate(() => window.__game.teleport(150, -136));
      await sleep(1500);
      await p.evaluate(() => window.__game.look(-Math.PI / 2, 0.25, 7)); // facing east across the quad
      await p.keyboard.down('ShiftLeft'); await p.keyboard.down('KeyW');
      await waitFor(async () => (await M(p)).speed > 15, 8000);
      const gal = await M(p);
      await shot(p, 'solo-02-gallop');
      // pounce
      // counted by the mount's own jump / land counters: below 1 fps the whole pounce can fall between two polls of `grounded`
      const stats0 = await p.evaluate(() => window.__game.mount.stats());
      await key(p, 'Space');
      const air = await waitFor(async () => !(await M(p)).grounded || (await p.evaluate(() => window.__game.mount.stats())).jumps > stats0.jumps, 8000);
      await p.evaluate(() => window.__game.look(0, 0.12, 6));
      await shot(p, 'solo-03-pounce');
      check('Space pounces (airborne) and lands again', air && await waitFor(async () => { const st = await p.evaluate(() => window.__game.mount.stats()); return st.jumps > stats0.jumps && st.lands > stats0.lands && (await M(p)).grounded; }, 15000));
      // dash + roar: back on the open quad heading east (the side-view camera above steered the bear north), then F.
      // Checked through the dash counter + cooldown right after it fires: the 0.55 s dash itself can fall between two
      // samples at software-GL frame rates.
      await p.evaluate(() => { window.__game.teleport(150, -136); window.__game.look(-Math.PI / 2, 0.25, 7); });
      await waitFor(async () => (await M(p)).speed > 14, 8000);
      const d0 = (await S(p)).dashes;
      await key(p, 'KeyF');
      const fired = await waitFor(async () => (await S(p)).dashes > d0, 6000);
      const afterDash = await M(p);
      await sleep(1500);
      check('F dashes (counter, cooldown running, top speed > 21 m/s)', fired && afterDash.dashCd > 0 && (await S(p)).maxSpeed > 21, { afterDash, stats: await S(p) });
      await p.keyboard.up('KeyW'); await p.keyboard.up('ShiftLeft');
      // get off at a gallop: the hop lands beside where the bear pulls up, never snaps back (review finding)
      await waitFor(async () => (await M(p)).speed > 15, 6000);
      const at = await M(p);
      await p.keyboard.up('KeyW'); await key(p, 'KeyC');
      await waitFor(async () => (await M(p)).phase === 'off', 5000);
      const end = await M(p), me = (await p.evaluate(() => window.__game.getState().position));
      const ahead = (me.x - at.x) * -Math.sin(at.yaw) + (me.z - at.z) * -Math.cos(at.yaw);
      check('getting off at speed: player beside the stopped bear, no snap back', Math.hypot(me.x - end.x, me.z - end.z) < 1.8 && ahead > -0.5, { at: [at.x, at.z], bear: [end.x, end.z], me });
      await key(p, 'KeyC'); await waitFor(async () => (await M(p)).phase === 'riding', 6000);
      await p.keyboard.down('KeyW'); await p.keyboard.down('ShiftLeft');
      await waitFor(async () => (await M(p)).speed > 12, 6000);
      // hard brake: pull back
      await p.keyboard.up('KeyW'); await p.keyboard.up('ShiftLeft');
      await key(p, 'KeyS', 500);
      const st = await S(p);
      check('gallop speed is clearly faster than the on-foot sprint (10.5 m/s)', gal.speed > 15, { gallop: gal.speed });
      info.liveMaxSpeed = st.maxSpeed;
      check('gait galloping at speed', gal.gait.gallop > 0.9, gal.gait);
      check('jump, dash, footfalls, sounds counted', st.jumps >= 1 && st.dashes >= 1 && st.footfalls > 4, st);

      // ---- measured speeds (synchronous physics on the live world, flat quad)
      await p.evaluate(() => window.__game.teleport(130, -150));
      await sleep(800);
      const meas = await p.evaluate(() => {
        const m = window.__game.mount;
        const out = {};
        for (const [k, inp] of [['lope', { moveY: 1, run: false, camYaw: -Math.PI / 2 }], ['gallop', { moveY: 1, run: true, camYaw: -Math.PI / 2 }]]) {
          window.__game.teleport(120, -150);
          m.setInput(inp, 4); m.advance(2.5);             // get up to speed
          const a = m.state(); const r = m.advance(1);       // then one second
          out[k] = Math.hypot(r.pos[0] - a.x, r.pos[2] - a.z);
          out[k + 'From0'] = null;
        }
        window.__game.teleport(120, -150);
        m.setInput({ moveY: 1, run: true, camYaw: -Math.PI / 2 }, 3);
        let t = 0; while (m.state().speed < 17 && t < 5) { m.advance(0.05); t += 0.05; }
        out.zeroTo17s = t;
        return out;
      });
      info.speeds = { ...meas, footSprint: 10.5, footWalk: 5 };
      check('measured lope / gallop vs on-foot sprint', meas.lope > 12 && meas.gallop > 17, info.speeds);

      // ---- the route: Bruin Bear -> Bruin Walk -> up Janss Steps -> Royce Quad
      if (modes.has('route')) {
        await p.evaluate(([x, z]) => window.__game.teleport(x, z), [bearStop.x, bearStop.z]);
        await sleep(1000);
        const res = await p.evaluate((route) => {
          const m = window.__game.mount;
          m.autopilot(route, { run: true, arrive: 3 });
          const trace = [];
          let total = { time: 0, dist: 0, maxSpeed: 0, events: {} };
          for (let i = 0; i < 120; i++) {
            const r = m.advance(0.5);
            if (!r) break;
            total.time += r.time; total.dist += r.dist; total.maxSpeed = Math.max(total.maxSpeed, r.maxSpeed);
            for (const [k, v] of Object.entries(r.events)) total.events[k] = (total.events[k] ?? 0) + v;
            trace.push(r.pos.map((v) => Math.round(v * 10) / 10));
            if (m.autopilotState()?.done) break;
          }
          return { ...total, done: m.autopilotState()?.done ?? false, end: trace[trace.length - 1], maxY: Math.max(...trace.map((t) => t[1])), trace: trace.filter((_, i) => i % 4 === 0) };
        }, ROUTE);
        info.route = { time: +res.time.toFixed(1), dist: +res.dist.toFixed(0), maxSpeed: +res.maxSpeed.toFixed(1), done: res.done, end: res.end, events: res.events };
        check('route Bruin Bear -> Janss Steps -> Royce Quad completes', res.done && res.end[1] > 15, { ...info.route, trace: res.trace });
        await p.evaluate(() => window.__game.mount.autopilot(null));
        // live ride up the steps for the screenshot
        await p.evaluate(() => window.__game.teleport(36, -132));
        await sleep(1200);
        await p.evaluate(() => { window.__game.mount.setInput({ moveY: 1, run: true, camYaw: -Math.PI / 2 }, 6); window.__game.look(-Math.PI / 2 + 0.5, 0.22, 7); });
        await waitFor(async () => (await M(p)).x > 70, 25000);
        await shot(p, 'solo-04-janss-steps');
        const js = await M(p);
        check('bounds up Janss Steps live (terrain height followed)', js.y > 8, js);
      }

      // ---- grapple dismounts; C in the air queues; the bear meets you on landing
      await p.evaluate(() => window.__game.teleport(166, -150));
      await sleep(1200);
      if ((await M(p)).phase !== 'riding') { await key(p, 'KeyC'); await waitFor(async () => (await M(p)).phase === 'riding', 6000); }
      await p.evaluate(() => window.__game.look(0, -0.1, 7)); // look north at Powell / the trees
      await p.keyboard.down('KeyQ');
      const dropped = await waitFor(async () => (await M(p)).phase === 'off', 4000);
      await sleep(400);
      const trv = await p.evaluate(() => window.__game.traversal.state());
      await p.keyboard.up('KeyQ');
      check('Q (swing line) dismounts instantly and hands over to the traversal', dropped && (await S(p)).autoDismounts.grapple >= 1, { trv: { attached: trv.attached, active: trv.active }, stats: await S(p) });
      await key(p, 'KeyC');
      const q = (await M(p)).phase;
      check('C while airborne / on the line queues or mounts', q === 'queued' || q === 'mounting' || q === 'riding', q);
      check('the queued bear arrives once grounded', await waitFor(async () => (await M(p)).phase === 'riding', 15000), await M(p));

      // ---- enter a building through its door: auto-dismount; out again: one key
      await p.evaluate(() => window.__game.teleport(168.2, -97.5)); // Powell Library's south door
      await sleep(1500);
      if ((await M(p)).phase !== 'riding') { await key(p, 'KeyC'); await waitFor(async () => (await M(p)).phase === 'riding', 6000); }
      let inside = false;
      for (let i = 0; i < 3 && !inside; i++) { await key(p, 'KeyE'); inside = await waitFor(async () => !!(await p.evaluate(() => window.__game.getState().indoor)), 8000); }
      const afterDoor = await M(p);
      check('entering a building dismounts', inside && afterDoor.phase === 'off' && (await S(p)).autoDismounts.indoors >= 1, { inside, afterDoor: afterDoor.phase, stats: await S(p) });
      await key(p, 'KeyC');
      check('C indoors is refused (no bear inside)', (await M(p)).phase === 'off');
      await shot(p, 'solo-05-indoors');
      await p.evaluate(() => window.__game.exitBuilding());
      await waitFor(async () => !(await p.evaluate(() => window.__game.getState().indoor)), 10000);
      await sleep(1500);
      await key(p, 'KeyC');
      check('outside again: C re-summons', await waitFor(async () => (await M(p)).phase === 'riding', 6000), await M(p));
      // ---- the bus: boarding dismounts
      await p.evaluate(() => window.__game.rideBus(undefined, true));
      await waitFor(async () => (await M(p)).phase === 'off', 15000);
      check('boarding the bus dismounts', (await M(p)).phase === 'off', await S(p));
      info.soloStats = await S(p);
      await p.context().close();
    }

    // ------------------------------------------------------------------ multi: B sees A ride past
    if (modes.has('multi')) {
      const a = await open('Ann', '#e4572e');
      const b = await open('Bob', '#2774ae');
      await a.evaluate(() => window.__game.teleport(145, -152));
      await b.evaluate(() => window.__game.teleport(176, -144));
      await sleep(2000);
      await a.evaluate(() => window.__game.mount.setVariant('blanket'));
      await key(a, 'KeyC');
      await waitFor(async () => (await M(a)).phase === 'riding', 8000);
      await b.evaluate(() => window.__game.look(Math.PI / 2 + 0.45, 0.12, 5)); // B looks west-southwest towards A
      const seen = await waitFor(async () => (await b.evaluate(() => window.__game.mount.remotes())).length > 0, 15000);
      const r0 = await b.evaluate(() => window.__game.mount.remotes());
      check('B sees A on a bear (PlayerState.m relayed)', seen && r0[0]?.variant === 'blanket', r0);
      // A gallops east past B; B's camera tracks A and shoots when A is close
      await a.evaluate(() => window.__game.mount.setInput({ moveY: 0.4, run: true, camYaw: -Math.PI / 2 }, 9));
      let maxSeen = 0, shotTaken = false;
      for (let i = 0; i < 30; i++) {
        const r = await b.evaluate(() => {
          const rs = window.__game.mount.remotes(), me = window.__game.getState().position;
          if (rs[0]) window.__game.look(Math.atan2(-(rs[0].x - me.x), -(rs[0].z - me.z)), 0.15, 4.5);
          return rs[0] ? { ...rs[0], d: Math.hypot(rs[0].x - me.x, rs[0].z - me.z) } : null;
        });
        if (r) maxSeen = Math.max(maxSeen, r.speed);
        if (r && !shotTaken && r.d < 14 && r.speed > 3) { await b.screenshot({ path: path.join(SHOTS, 'multi-01-b-sees-a.png'), timeout: 120000 }); shotTaken = true; info.multiShot = r; }
        await sleep(150);
      }
      const r1 = await b.evaluate(() => window.__game.mount.remotes());
      check('remote bear gallops (gait from interpolated speed) with the rider on it', maxSeen > 5 && r1[0] && r1[0].riderY - r1[0].y > 0.3, { maxSeen, r1 });
      await key(a, 'KeyC');
      check('remote bear disappears when A gets off', await waitFor(async () => (await b.evaluate(() => window.__game.mount.remotes())).length === 0, 10000));
      await a.context().close(); await b.context().close();
    }

    // ------------------------------------------------------------------ phone: touch BEAR + DASH buttons
    if (modes.has('phone')) {
      const p = await open('Thumb', '#ffd100', PHONE);
      await p.evaluate(() => window.__game.teleport(150, -136));
      await sleep(1500);
      const hasBtn = await p.evaluate(() => !!document.getElementById('touch-bear'));
      check('touch: BEAR button exists', hasBtn);
      await p.tap('#touch-bear');
      check('touch: BEAR summons', await waitFor(async () => (await M(p)).phase === 'riding', 8000), await M(p));
      const dashVisible = await p.evaluate(() => getComputedStyle(document.getElementById('touch-dash')).display !== 'none');
      check('touch: DASH button shown while riding', dashVisible);
      await p.evaluate(() => window.__game.mount.setInput({ moveY: 1, run: true, camYaw: -Math.PI / 2 }, 30));
      await waitFor(async () => (await M(p)).speed > 10, 8000);
      const td0 = (await S(p)).dashes;
      await p.tap('#touch-dash');
      const tFired = await waitFor(async () => (await S(p)).dashes > td0, 6000);
      check('touch: DASH dashes (counter + cooldown)', tFired && (await M(p)).dashCd > 0, { state: await M(p), stats: await S(p) });
      await p.evaluate(() => window.__game.look(-Math.PI / 2 + 0.6, 0.2, 6));
      await shot(p, 'phone-01-riding');
      await p.tap('#touch-bear');
      check('touch: BEAR again dismounts', await waitFor(async () => (await M(p)).phase === 'off', 6000));
      await p.context().close();
    }
  } catch (err) {
    check('no exception', false, String(err && err.stack || err));
  }
  check('no console errors', errors.length === 0, errors.slice(0, 8));
  fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify({ checks, info, errors }, null, 2));
  console.log(JSON.stringify(info, null, 2));
  const failed = Object.values(checks).filter((v) => v !== 'ok').length;
  console.log(failed ? `${failed} FAILED` : 'ALL OK');
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
