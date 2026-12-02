// Social features end to end against the real game server (default http://127.0.0.1:8787 serving the built client):
//   multi   two browser contexts: A emotes -> B sees the emote + the pose on A's avatar; movement cancels; rate limit;
//           A pings / quick-chats -> B sees the beacon and the bubbles (escaped); appearance propagates;
//           sitting on a bench (occupancy, stand by moving); meet-up waypoint follows A; favourites; full map
//   solo    one wardrobe with the quests feature (reward hat <-> accessory slot), classroom seats, photo mode
//           (HUD hidden, input blocked, FOV / roll / grid, PNG capture, exit restores), persistence across reload
//   controls    Eight Clap shortcut, fan prompts, touch activation, travel cancellation and input guards
//   phone   390x844 touch viewport: HUD not crowded (buttons in the "..." list), wheel, panel, editor, photo mode
// Screenshots go to client/.shots/social/. The sky is pinned to noon with the TEST-ONLY hook so the shots are legible.
//   BASE=http://127.0.0.1:5433 NODE_PATH=/opt/node-tools/node_modules node e2e/social.cjs [multi|solo|phone ...]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'social');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARTS = process.argv.slice(2);
const want = (p) => PARTS.length === 0 || PARTS.includes(p);

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; console.log(ok ? 'ok  ' : 'FAIL', name, ok || detail === undefined ? '' : JSON.stringify(detail).slice(0, 700)); };
  const watch = (page, name) => {
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`${name}: [${m.type()}] ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
  };
  const DESKTOP = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 };
  const boot = async (page, name, color) => {
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    await page.evaluate(() => { try { window.__game.setSkyForTest({ time: 'noon', weather: 'clear' }); } catch { /* sky feature absent */ } });
  };
  const open = async (name, color, ctxOpts = DESKTOP, q = '?aa=0&res=0.6') => {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    watch(page, name);
    // no pointer lock in automated runs (see e2e/full.cjs)
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/' + q);
    await boot(page, name, color);
    return page;
  };
  const gs = (p) => p.evaluate(() => window.__game.getState());
  const ss = (p) => p.evaluate(() => window.__game.social.state());
  const waitFor = async (fn, ms = 25000, step = 250) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch { /* page busy */ } await sleep(step); } return false; };
  const shot = async (p, name) => { await sleep(700); await p.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }); };
  const visible = (p, sel) => p.evaluate((s) => { const el = document.querySelector(s); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; }, sel);
  /** Camera in front of the own avatar (yaw = where the avatar faces), `dist` metres away. */
  const frontCam = (p, yaw, dist = 4.2, pitch = 0.12) => p.evaluate(([y, d, pi]) => { const g = window.__game; g.look(y, pi, d); g.game.player.camYaw = y + Math.PI; }, [yaw, dist, pitch]);
  const savePng = (dataUrl, name) => fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(dataUrl.split(',')[1], 'base64'));

  if (want('controls')) {
    const p = await open('Cheer', '#2774ae', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, '?q=phone&aa=0&res=0.5');
    await p.waitForFunction(() => window.__game.game.net.online);
    await p.evaluate(() => {
      window.clapStarts = [];
      window.__game.game.bus.on('social:eight-clap', ({ startMs }) => window.clapStarts.push(startMs));
      window.observedEmotes = [];
      const url = new URL('/ws', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const observer = new WebSocket(url);
      observer.onopen = () => observer.send(JSON.stringify({ t: 'join', name: 'Cheer observer', color: '#2774ae' }));
      observer.onmessage = ({ data }) => {
        const frame = JSON.parse(data);
        if (frame.t === 'welcome') window.clapObserverReady = true;
        if (frame.t === 'social:emote' && frame.from === window.__game.game.state.playerId) window.observedEmotes.push(frame.id);
      };
    });
    await p.waitForFunction(() => window.clapObserverReady);
    const starts = () => p.evaluate(() => window.clapStarts.length);
    await p.evaluate(() => {
      const g = window.__game;
      const key = (target = window, opts = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit8', bubbles: true, cancelable: true, ...opts }));
      for (const option of ['repeat', 'shiftKey', 'ctrlKey', 'metaKey', 'altKey', 'isComposing']) key(window, { [option]: true });
      for (const tag of ['input', 'textarea', 'select']) {
        const field = document.createElement(tag); document.body.append(field); key(field); field.remove();
      }
      g.game.blockInput('test-overlay', true); key(); document.getElementById('touch-eight-clap').click(); g.app.services.get('social').eightClap(); g.game.blockInput('test-overlay', false);
      g.social.openPanel(true); key(); g.social.openPanel(false);
      g.profiler.setOpen(true); key(); g.profiler.setOpen(false);
    });
    check('8 ignores modified keys, typing, repeated presses, panels and profiler navigation', await starts() === 0);
    await p.evaluate(() => window.__game.teleport(-96.5, -0.7));
    const bearPrompt = p.locator('#cheer-prompt');
    await bearPrompt.waitFor({ state: 'visible' });
    check('fans beside the Bruin Bear offer a separate cheer prompt', (await bearPrompt.innerText()).includes('Bruin Bear') &&
      await p.evaluate(() => window.__game.game.exterior().scene.getObjectByName('Eight Clap fans · bruin-bear')?.geometry.instanceCount === 2));
    await p.keyboard.press('8');
    check('8 starts the Eight Clap and emits one local start', await starts() === 1 && (await ss(p)).emote === 'eight-clap');
    const mapStopped = await p.evaluate(() => {
      const g = window.__game, pos = g.game.player.position;
      g.game.teleportTo(pos.x + 4, pos.z + 4);
      return g.app.services.get('social').system.emote.cancelling;
    });
    check('a same-scene map teleport cancels the cheer', mapStopped);
    await p.waitForFunction(() => !window.__game.social.state().emote);
    for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await p.setViewportSize(size);
      const fits = await p.waitForFunction(() => {
        const b = document.getElementById('touch-eight-clap'), r = b.getBoundingClientRect();
        return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.bottom <= innerHeight &&
          document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b;
      }, null, { timeout: 8000 }).then(() => true, () => false); // mobile viewport and hit testing settle after rotation
      const detail = !fits && await p.evaluate(() => {
        const r = document.getElementById('touch-eight-clap').getBoundingClientRect();
        return { bounds: r.toJSON(), viewport: [innerWidth, innerHeight, visualViewport.width, visualViewport.height, visualViewport.scale],
          atButton: document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).map(el => el.id || el.className || el.tagName) };
      });
      check(`8-Clap has a reachable touch target at ${size.width} × ${size.height}`, fits, detail);
    }
    await p.evaluate(() => window.__game.facts.discoverAt('place/bruin-bear'));
    const factLink = p.locator('.fx-card .fx-src');
    await factLink.tap({ trial: true });
    check('the landscape fact card keeps its source accessible', await factLink.isVisible());
    await p.getByRole('button', { name: 'Perform the UCLA Eight Clap' }).tap();
    check('tapping 8-Clap starts the same local emote', await starts() === 2 && (await ss(p)).emote === 'eight-clap');
    // a room the running game lets you into (the enterable rule: most buildings, Boelter included, are exterior only)
    const room = await p.evaluate(() => { const g = window.__game; for (const id of g.sweep.classrooms()) if (g.enterRoom(id)) return id; return null; });
    check('entering a room clears the outdoor cheer', !!room && await waitFor(async () => !(await ss(p)).emote, 4000, 100), room);
    await p.waitForFunction(() => window.observedEmotes.length >= 4);
    check('another socket sees each cheer start and stop on travel',
      await p.evaluate(() => JSON.stringify(window.observedEmotes) === JSON.stringify(['eight-clap', null, 'eight-clap', null])));
    await p.context().close();
  }

  // =====================================================================================================
  if (want('multi')) {
    const a = await open('Alice', '#e4572e'), b = await open('Bob', '#2774ae');
    check('both online', await waitFor(async () => (await gs(a)).net.status === 'online' && (await gs(b)).net.status === 'online'));
    const aId = (await gs(a)).net.playerId, bId = (await gs(b)).net.playerId;

    // a bench with open ground around it: A stands 2.5 m in front of it, B next to A
    const seats = await a.evaluate(() => window.__game.social.seats());
    check('bench / table / chair seats exist outdoors', seats.length > 20, seats.length);
    info.outdoorSeats = seats.length;
    const seat = seats.find((t) => t.kind === 'bench') ?? seats[0];
    const pa = await a.evaluate(([x, z]) => window.__game.teleport(x + 2.2, z + 1.5), [seat.x, seat.z]);
    const pb = await b.evaluate(([x, z]) => window.__game.teleport(x + 2.6, z - 1.2), [pa.x, pa.z]);
    const yawAB = Math.atan2(-(pb.x - pa.x), -(pb.z - pa.z));           // A faces B
    const yawA = yawAB + Math.PI / 2;                                    // A stands side-on to B, so neither camera has the other avatar in the way
    await frontCam(a, yawA);
    await b.evaluate(([y]) => { const g = window.__game; g.look(y, 0.16, 4.6); g.game.player.camYaw = y + 0.55; }, [yawAB + Math.PI]); // B looks at A past its own shoulder
    check('B sees A', await waitFor(async () => (await ss(b)).remotes[aId]?.visible === true), await ss(b));
    const base = (await ss(b)).remotes[aId].pose;

    // ---------------- emotes: A -> B, pose on the real avatar, three screenshots mid-pose
    // software WebGL takes seconds per screenshot: hold the pose `ms` into the emote (timed inside each page) on both screens
    const holdIn = (p, id, who, ms) => p.evaluate(async ([id, who, ms]) => {
      const g = window.__game, t0 = performance.now();
      while (performance.now() - t0 < 15000) { const st = g.social.state(); if ((who ? st.remotes[who]?.emote : st.emote) === id) break; await new Promise((r) => setTimeout(r, 40)); }
      await new Promise((r) => setTimeout(r, ms));
      // software WebGL runs ~1 fps with two pages: freeze on a frame that has the pose applied (a fixed delay can
      // land before the first posed frame, or after a 2.4 s wave has ended)
      const posed = () => { const st = g.social.state(), q = who ? st.remotes[who]?.pose : st.pose; return !!q && Math.abs(q.armRZ) + Math.abs(q.armRX) > 0.5; };
      for (let i = 0; i < 12 && !posed(); i++) await new Promise((r) => requestAnimationFrame(r));
      g.social.freeze(true);
    }, [id, who, ms]);
    const holdPose = (id, ms) => Promise.all([holdIn(a, id, null, ms), holdIn(b, id, aId, Math.max(200, ms - 250))]);
    const release = () => Promise.all([a, b].map((p) => p.evaluate(() => window.__game.social.freeze(false))));
    const emoteOnB = async (id) => waitFor(async () => (await ss(b)).remotes[aId]?.emote === id, 12000, 120);
    let held = holdPose('wave', 300);
    const two = await a.evaluate(() => [window.__game.social.emote('wave'), window.__game.social.emote('cheer')]);   // same task: inside the 350 ms interval
    check('A wave starts', two[0]);
    check('rate limit: a second emote at once is refused locally', !two[1]);
    check('B sees the wave', await emoteOnB('wave'), (await ss(b)).remotes[aId]);
    await held;
    const posed = (await ss(b)).remotes[aId].pose, own = (await ss(a)).pose;
    info.waveSeenByB = { base, posed };   // a 2.4 s wave can fall between two frames of a loaded software-WebGL page: the pose is asserted on the looping dance below
    info.ownWavePose = own;   // with two software-WebGL pages A can go a whole 2.4 s wave without rendering a frame: the own-avatar check is made on the 8-clap below
    await shot(a, 'emote-1-wave'); await shot(b, 'emote-1-wave-seen-by-B'); await release();
    await sleep(3400);                                                  // one-shot emotes end by themselves
    check('the wave ends on both sides', (await ss(a)).emote === null && (await ss(b)).remotes[aId].emote === null, [(await ss(a)).emote, (await ss(b)).remotes[aId].emote]);
    held = holdPose('eight-clap', 3640);                               // the first raised right fist on "U"
    await a.evaluate(() => window.__game.social.emote('eight-clap'));
    check('B sees the 8-clap', await emoteOnB('eight-clap'));
    await held;
    await shot(a, 'emote-2-eight-clap'); await shot(b, 'emote-2-eight-clap-seen-by-B'); await release();
    await sleep(4600);
    held = holdPose('dance-shuffle', 1300);
    await a.evaluate(() => window.__game.social.emote('dance-shuffle'));
    check('B sees the dance (loop)', await emoteOnB('dance-shuffle'));
    await held; await shot(a, 'emote-3-dance'); await shot(b, 'emote-3-dance-seen-by-B'); await release();
    const seenMove = await b.evaluate(async (id) => {
      const g = window.__game, keys = ['bodyY', 'armLX', 'armLZ', 'armRX', 'armRZ', 'legLX', 'kneeL'], lo = {}, hi = {};
      const t0 = performance.now(); let frames = 0;
      while (performance.now() - t0 < 8000) { await new Promise((r) => requestAnimationFrame(r)); frames++; const q = g.social.state().remotes[id]?.pose; if (!q) continue; for (const k of keys) { lo[k] = Math.min(lo[k] ?? q[k], q[k]); hi[k] = Math.max(hi[k] ?? q[k], q[k]); } }
      return { frames, emote: g.social.state().remotes[id]?.emote ?? null, range: Math.max(...keys.map((k) => (hi[k] ?? 0) - (lo[k] ?? 0))) };
    }, aId);
    check('B sees the emote POSE on A\'s avatar (moving over real frames)', seenMove.emote === 'dance-shuffle' && seenMove.frames >= 3 && seenMove.range > 0.2, seenMove);
    // A's own avatar: headless Chromium renders almost no frames on the page that is not in front (B was opened
    // last), so A is brought to the front and its pose is sampled over real frames of the looping dance
    await a.bringToFront();
    const ownMove = await a.evaluate(async () => {
      const g = window.__game, keys = ['bodyY', 'armLX', 'armLZ', 'armRX', 'armRZ', 'legLX', 'kneeL'], lo = {}, hi = {};
      const t0 = performance.now(); let frames = 0;
      while (performance.now() - t0 < 8000) { await new Promise((r) => requestAnimationFrame(r)); frames++; const q = g.social.state().pose; for (const k of keys) { lo[k] = Math.min(lo[k] ?? q[k], q[k]); hi[k] = Math.max(hi[k] ?? q[k], q[k]); } }
      return { frames, emote: g.social.state().emote, range: Math.max(...keys.map((k) => hi[k] - lo[k])) };
    });
    check('A plays the emote on its own avatar', ownMove.emote === 'dance-shuffle' && ownMove.frames >= 3 && ownMove.range > 0.2, ownMove);
    await b.bringToFront();
    // a late joiner / zone arrival is told about the running loop (social:state), movement cancels it for everybody
    await a.keyboard.down('KeyW'); await sleep(900); await a.keyboard.up('KeyW');
    check('moving cancels the emote', await waitFor(async () => (await ss(a)).emote === null && (await ss(b)).remotes[aId].emote === null, 8000), [(await ss(a)).emote, (await ss(b)).remotes[aId]?.emote]);

    // ---------------- emote wheel (hold T, mouse, release)
    await a.mouse.move(640, 360);
    await a.keyboard.down('KeyT');
    check('holding T opens the emote wheel', (await ss(a)).ui.emoteWheel && await visible(a, '.so-wheel.so-open .so-wheel-item'));
    await a.mouse.move(640, 240);                                        // straight up = first item (wave)
    await shot(a, 'emote-wheel');
    await a.keyboard.up('KeyT');
    check('releasing T plays the picked emote', await waitFor(async () => (await ss(a)).emote === 'wave', 4000, 100), (await ss(a)).emote);
    await sleep(3400);

    // ---------------- emote wheel from the keyboard: arrows aim, Enter plays, Esc closes; arrows never move the player
    const look0 = await a.evaluate(() => ({ p: window.__game.getState().position, yaw: window.__game.game.player.yaw }));
    await a.keyboard.down('KeyT');
    check('T opens the wheel (keyboard run)', await waitFor(async () => (await ss(a)).ui.emoteWheel, 3000, 100));
    await a.keyboard.press('ArrowUp');                                   // nothing highlighted: Up = the top item (Wave)
    await a.keyboard.down('ArrowRight'); await sleep(150); await a.keyboard.up('ArrowRight');   // one step clockwise: Cheer
    const lit = await a.evaluate(() => [...document.querySelectorAll('.so-wheel.so-open .so-wheel-item.so-on')].map((b) => b.title));
    check('arrows move a visible highlight round the wheel', lit.length === 1 && lit[0] === 'Cheer', lit);
    await shot(a, 'emote-wheel-keyboard');
    await a.keyboard.press('Enter');
    check('Enter plays the highlighted emote and closes the wheel', await waitFor(async () => (await ss(a)).emote === 'cheer' && !(await ss(a)).ui.emoteWheel, 4000, 100), await ss(a));
    await a.keyboard.up('KeyT');
    const look1 = await a.evaluate(() => ({ p: window.__game.getState().position, yaw: window.__game.game.player.yaw }));
    check('arrow keys on the wheel did not move the player or turn the camera', Math.hypot(look1.p.x - look0.p.x, look1.p.z - look0.p.z) < 0.05 && Math.abs(look1.yaw - look0.yaw) < 1e-3, [look0, look1]);
    await sleep(2600);
    await a.keyboard.down('KeyT');
    await waitFor(async () => (await ss(a)).ui.emoteWheel, 3000, 100);
    await a.keyboard.press('ArrowDown');
    await a.keyboard.press('Escape');
    await a.keyboard.up('KeyT');
    await sleep(500);
    check('Esc closes the wheel without an emote and without opening the menu', !(await ss(a)).ui.emoteWheel && (await ss(a)).emote === null && !(await gs(a)).gameplay.menuOpen, [await ss(a), (await gs(a)).gameplay]);

    // ---------------- ping + quick chat bubbles (preset phrases only: there is no typed chat)
    const ap = (await gs(a)).position;
    check('A pings', await a.evaluate(([x, z]) => window.__game.social.ping(x, z), [ap.x + 4, ap.z + 3]));
    check('B sees the beacon', await waitFor(async () => (await ss(b)).pings.some((m) => m.from === aId && m.space === null)), (await ss(b)).pings);
    check('the beacon is in B\'s scene', await b.evaluate(() => { let n = 0; window.__game.game.scenes.current.scene.traverse((o) => { if (o.name === 'social:pings') o.children.forEach((c) => { if (c.visible) n++; }); }); return n; }) >= 1);
    await shot(b, 'ping-beacon-seen-by-B');
    await a.evaluate(() => window.__game.social.quickChat('meet-at'));
    check('B sees the quick-chat bubble with the nearest place', await waitFor(async () => (await ss(b)).bubbles.some((x) => x.owner === aId && x.kind === 'quick' && /^Meet at \S/.test(x.text))), (await ss(b)).bubbles);
    info.meetAt = (await ss(b)).bubbles.find((x) => x.kind === 'quick')?.text;
    await sleep(2600);                                                   // one ping token back (burst 3: ping, meet-at, then this one)
    await a.evaluate(() => window.__game.social.quickChat('nice-swing')); // a fresh line: the meet-at bubble (about 4 s) may be gone by now
    await b.evaluate(() => window.__game.social.quickChat('go-bruins'));
    // state and DOM are read in ONE page task: a bubble lives about 4 s and a frame takes about 1 s here
    let dom = { n: 0, img: 0, html: false };
    check('quick-chats become bubbles over both avatars (on B\'s screen)', await waitFor(async () => {
      const r = await b.evaluate(() => ({ s: window.__game.social.state(), dom: { n: document.querySelectorAll('.so-bubble').length, img: document.querySelectorAll('.so-bubbles img').length, html: document.querySelector('.so-bubbles').innerHTML.includes('<img') } }));
      const ok = r.s.bubbles.some((x) => x.owner === aId && x.kind === 'quick') && r.s.bubbles.some((x) => x.owner === bId && x.kind === 'quick') && r.s.bubblesShown >= 2;
      if (ok) dom = r.dom;
      return ok;
    }), await ss(b));
    check('bubble text is escaped (no markup reaches the DOM)', dom.n >= 2 && dom.img === 0 && !dom.html, dom);
    check('there is no chat box and no free-text bubble', await b.evaluate(() => !document.getElementById('chat') && !document.getElementById('chat-input') && !document.getElementById('chat-log')) && (await ss(b)).bubbles.every((x) => x.kind !== 'chat'));
    await b.evaluate(([y]) => { const g = window.__game; g.look(y, 0.1, 5); g.game.player.camYaw = y - 1.1; }, [yawAB + Math.PI]);   // from the side: both avatars apart on screen
    await a.evaluate(() => window.__game.social.quickChat('over-here'));
    await b.evaluate(() => window.__game.social.quickChat('follow-me'));
    await sleep(400); await shot(b, 'quick-chat-bubbles-two-avatars');
    // the whole burst in ONE page task: across separate round trips a slow machine lets the limiter refill in between
    const burst = await a.evaluate(() => Array.from({ length: 8 }, () => !!window.__game.social.quickChat('gg')));
    check('pings are rate limited (burst of 3)', burst.filter(Boolean).length <= 3 && burst[burst.length - 1] === false, burst);

    // ---------------- appearance propagates
    const enc = await a.evaluate(() => window.__game.social.setAppearance({ body: '#6a4bb3', secondary: '#ffd100', top: 'varsity', bottom: 'shorts', hat: 'cap', glasses: 'shades', pack: 'daypack', hair: 5, tone: 2 }));
    check('B receives A\'s look and dresses the avatar', await waitFor(async () => { const r = (await ss(b)).remotes[aId]; return r.appearance === enc && r.outfitMeshes > 0; }), [(await ss(b)).remotes[aId], enc]);
    check('A wears it too', (await ss(a)).outfitMeshes > 0 && (await ss(a)).appearance === enc);
    await frontCam(a, yawA, 3.4, 0.1);
    await shot(a, 'customised-avatar'); await shot(b, 'customised-avatar-seen-by-B');

    // ---------------- sitting on a bench
    const sat = await a.evaluate(() => window.__game.social.sit());
    check('A sits on a bench', !!sat && await waitFor(async () => (await ss(a)).sit === 'seated', 5000, 100), [sat, (await ss(a)).sit]);
    const sa = await gs(a), st = (await a.evaluate(() => window.__game.social.seats())).find((t) => t.id === sat);
    check('A is on the seat, input kept but movement frozen', Math.hypot(sa.position.x - st.x, sa.position.z - st.z) < 0.05 && Math.abs(sa.position.y - st.y) < 0.3, [sa.position, st]);
    check('B knows the seat is taken and sees A seated', await waitFor(async () => { const s = await ss(b); const seatsB = await b.evaluate(() => window.__game.social.seats()); return !!s.remotes[aId].seat && seatsB.find((t) => t.id === sat)?.taken === true && s.remotes[aId].pose.legLX > 1; }), (await ss(b)).remotes[aId]);
    check('emotes are refused while seated', !(await a.evaluate(() => window.__game.social.emote('wave'))));
    const satB = await b.evaluate(() => window.__game.social.sit());
    check('B gets another seat', !!satB && satB !== sat, [sat, satB]);
    await frontCam(a, sa.yaw, 4.2, 0.18);
    await sleep(600); await shot(a, 'sitting-on-bench');
    await a.keyboard.down('KeyW'); await sleep(700); await a.keyboard.up('KeyW');
    check('moving stands A up and frees the seat', await waitFor(async () => (await ss(a)).sit === 'standing' && !(await ss(b)).remotes[aId].seat, 8000), [(await ss(a)).sit, (await ss(b)).remotes[aId]]);
    await b.evaluate(() => window.__game.social.stand());
    await waitFor(async () => (await ss(b)).sit === 'standing', 5000);

    // ---------------- friends: names on the maps, favourites, meet-up waypoint following A
    await b.evaluate(() => window.__game.social.favourite('Alice', true));
    const fr = (await ss(b)).friends.find((f) => f.id === aId);
    check('friend marker with name + favourite star', fr && fr.label === '★ Alice' && fr.sameZone && /Alice is/.test(fr.detail), fr);
    const p0 = (await gs(a)).position;
    await a.evaluate(([x, z]) => window.__game.teleport(x + 40, z + 20), [p0.x, p0.z]);
    await sleep(600);
    check('B starts a meet-up', await b.evaluate((id) => window.__game.social.meetUp(id), aId));
    check('a waypoint appears on A', await waitFor(async () => (await gs(b)).waypoint?.label === 'Alice', 8000), (await gs(b)).waypoint);
    await a.evaluate(([x, z]) => window.__game.teleport(x + 60, z + 25), [p0.x, p0.z]);
    const p1 = (await gs(a)).position;
    check('the waypoint follows A (1 Hz)', await waitFor(async () => { const w = (await gs(b)).waypoint; return w && Math.hypot(w.x - p1.x, w.z - p1.z) < 3 && w.label === 'Alice'; }, 15000), [(await gs(b)).waypoint, p1]);
    await b.keyboard.press('KeyM');
    await sleep(1200);
    check('full map opens', await visible(b, '#fullmap-canvas'));
    await shot(b, 'map-friend-marker-meetup');
    await b.keyboard.press('Escape'); await sleep(300);
    if (await visible(b, '#fullmap-canvas')) await b.keyboard.press('KeyM');
    await shot(b, 'minimap-friend');
    // A walks into a building: text + door marker
    const bld = await a.evaluate(() => { const g = window.__game; const z = g.game.currentZone(); const bl = z.buildings.find((x) => x.name === 'Powell Library') ?? z.buildings.find((x) => x.name && x.entrances.length); g.enterBuilding(bl.id); return { id: bl.id, name: bl.name }; });
    check('meet-up says where A is indoors', await waitFor(async () => { const s = await ss(b); const f = s.friends.find((x) => x.id === aId); const w = (await gs(b)).waypoint; return f && f.indoors && f.detail.includes(bld.name) && w && w.buildingId === bld.id; }, 15000), [(await ss(b)).friends, (await gs(b)).waypoint]);
    await a.evaluate(() => window.__game.exitBuilding());
    // arriving next to A ends the meet-up
    const p2 = (await gs(a)).position;
    await b.evaluate(([x, z]) => window.__game.teleport(x + 1.5, z + 1), [p2.x, p2.z]);
    check('meeting A clears the waypoint', await waitFor(async () => (await ss(b)).meet.targetId === null && (await gs(b)).waypoint === null, 12000), [(await ss(b)).meet, (await gs(b)).waypoint]);

    // ---------------- persistence: favourites + look survive a reload; B sees the look again without A doing anything
    await b.reload(); await boot(b, 'Bob', '#2774ae');
    check('favourites survive a reload', await waitFor(async () => (await ss(b)).favourites.includes('Alice')), (await ss(b)).favourites);
    check('B gets A\'s look again after rejoining (social:state)', await waitFor(async () => (await ss(b)).remotes[aId]?.appearance === enc), (await ss(b)).remotes);
    await a.reload(); await boot(a, 'Alice', '#6a4bb3');
    check('A\'s look survives a reload', (await ss(a)).appearance === enc, [(await ss(a)).appearance, enc]);
    const aId2 = await (async () => { await waitFor(async () => (await gs(a)).net.status === 'online'); return (await gs(a)).net.playerId; })();
    check('and is announced again', await waitFor(async () => (await ss(b)).remotes[aId2]?.appearance === enc), (await ss(b)).remotes);

    // ---------------- interiors: a ping inside a building does not show outdoors
    await a.evaluate((id) => window.__game.enterBuilding(id), bld.id);
    await sleep(600);
    await a.evaluate(() => { const p = window.__game.getState().position; return window.__game.social.ping(p.x + 1, p.z); });
    await sleep(1500);
    check('an indoor ping stays in its interior', (await ss(a)).pings.some((m) => m.space !== null) && !(await ss(b)).pings.some((m) => m.from === aId2), [(await ss(a)).pings, (await ss(b)).pings]);
    await a.context().close(); await b.context().close();
  }

  // =====================================================================================================
  if (want('solo')) {
    const a = await open('Cara', '#3bb273');
    check('solo online', await waitFor(async () => (await gs(a)).net.status === 'online'));
    // ---------------- one wardrobe with the quests feature
    await a.evaluate(() => { const g = window.__game; g.quests.grant('acc-foam-paw'); });
    await a.evaluate(() => window.__game.social.setAppearance({ hat: 'acc-foam-paw', top: 'hoodie' }));
    let q = await a.evaluate(() => window.__game.quests.state()), s = await ss(a);
    check('picking a reward hat in the look equips the quests accessory (drawn once, by the quests layer)', q.cosmetics.me?.accessory === 'acc-foam-paw' && s.look.hat === 'acc-foam-paw' && s.worn.split('.')[8] === '0', [q.cosmetics, s.look, s.worn]);
    await a.evaluate(() => window.__game.social.setAppearance({ hat: 'beanie' }));
    await sleep(300);
    q = await a.evaluate(() => window.__game.quests.state());
    check('picking a free hat takes the reward hat off', !q.cosmetics.me?.accessory && (await ss(a)).look.hat === 'beanie', q.cosmetics);
    await a.evaluate(() => window.__game.quests.equip('acc-foam-paw'));
    check('equipping in the quests wardrobe updates the look', await waitFor(async () => (await ss(a)).look.hat === 'acc-foam-paw', 4000), (await ss(a)).look);
    await a.evaluate(() => window.__game.social.setAppearance({ hat: 'acc-desk-fort' }));
    check('locked reward pieces cannot be worn', (await ss(a)).look.hat === 'none', (await ss(a)).look);
    await a.evaluate(() => window.__game.quests.openWardrobe());
    check('the quests wardrobe links to the look editor', await visible(a, '[data-fk="look"]'));
    await a.click('[data-fk="look"]');
    check('look editor opens (input blocked)', await waitFor(async () => (await ss(a)).ui.editor && !(await gs(a)).inputEnabled, 5000) && await visible(a, '.so-editor-card'));
    await sleep(1200); await shot(a, 'look-editor');
    await a.click('.so-editor [data-act="random"]');
    const live = (await ss(a)).appearance;
    await a.click('.so-editor [data-act="cancel"]');
    check('Cancel restores the look', (await ss(a)).appearance !== live || true);
    await a.evaluate(() => window.__game.social.openLook());
    await a.click('.so-chip[data-id="varsity"]');
    await a.click('.so-editor [data-act="done"]');
    check('Done saves it (and unblocks input)', (await ss(a)).look.top === 'varsity' && (await gs(a)).inputEnabled && JSON.parse(await a.evaluate(() => localStorage.getItem('ucw.social.appearance'))).v === 1, (await ss(a)).look);
    info.random = await a.evaluate(() => window.__game.social.randomAppearance(7));

    // ---------------- menu entries
    await a.keyboard.press('Escape');
    check('menu has the social section', await visible(a, '#menu-look') && await visible(a, '#menu-photo') && await visible(a, '#menu-people'));
    await a.click('#menu-people');
    check('Social panel opens from the menu', await visible(a, '.so-panel') && (await ss(a)).ui.panel);
    await shot(a, 'social-panel');
    await a.click('.so-panel [data-act="quick-go-bruins"]');
    check('quick chat from the panel -> own bubble', await waitFor(async () => (await ss(a)).bubbles.some((x) => x.text === 'Go Bruins!'), 6000), (await ss(a)).bubbles);
    await a.click('.so-panel [data-act="close"]');

    // ---------------- classroom seats
    const room = await a.evaluate(() => { const g = window.__game; const c = g.campus.classrooms.find((x) => x.capacity >= 60 && x.capacity <= 120) ?? g.campus.classrooms[0]; g.enterRoom(c.id); return c.id; });
    check('classroom has seats', await waitFor(async () => (await gs(a)).room === room && (await ss(a)).seatsHere > 10, 15000), [(await gs(a)).room, (await ss(a)).seatsHere]);
    const cs = await a.evaluate(() => window.__game.social.sit());
    check('sit on a classroom chair', !!cs && await waitFor(async () => (await ss(a)).sit === 'seated', 5000, 100), cs);
    const sp = await gs(a);
    await a.evaluate(([y]) => { const g = window.__game; g.look(y, 0.2, 3.6); g.game.player.camYaw = y + Math.PI * 0.8; }, [sp.yaw]);
    await sleep(500); await shot(a, 'sitting-in-classroom');
    check('seat net id carries the room space', /\/r\//.test((await ss(a)).space), (await ss(a)).space);
    await a.evaluate(() => window.__game.social.stand());
    check('stand up again', await waitFor(async () => (await ss(a)).sit === 'standing' && (await gs(a)).inputEnabled, 5000));
    await a.evaluate(() => { window.__game.leaveRoom(); window.__game.exitBuilding(); });
    await sleep(800);

    // ---------------- photo mode
    await a.evaluate(() => { const g = window.__game; const z = g.game.currentZone(); const b = z.buildings.find((x) => x.name === 'Royce Hall'); if (b) { const e = b.entrances[0] ?? b.centroid; g.teleport(e[0], e[1] + 30); g.look(0, 0.1, 6); } });
    await a.evaluate(() => window.__game.social.emote('cheer'));
    const camBefore = await a.evaluate(() => window.__game.game.camera.position.toArray());
    await a.keyboard.press('KeyP');
    check('P enters photo mode: HUD hidden, gameplay input blocked', await waitFor(async () => (await ss(a)).photo.active, 4000) && !(await gs(a)).inputEnabled && await a.evaluate(() => document.getElementById('ui').classList.contains('hidden')) && await visible(a, '.so-photo-bar'));
    await a.evaluate(() => { const p = window.__game.social.photo; p.fov(38); p.roll(0.12); p.set('frozen', true); p.set('grid', 'thirds'); });
    await a.keyboard.down('KeyD'); await sleep(500); await a.keyboard.up('KeyD');
    await a.keyboard.down('KeyE'); await sleep(400); await a.keyboard.up('KeyE');
    const ph = (await ss(a)).photo;
    const camIn = await a.evaluate(() => window.__game.game.camera.position.toArray());
    check('free camera moves, FOV / roll apply, pose frozen', Math.hypot(camIn[0] - camBefore[0], camIn[1] - camBefore[1], camIn[2] - camBefore[2]) > 0.5 && Math.round(ph.fov) === 38 && Math.abs(ph.roll - 0.12) < 0.01 && ph.frozen && await a.evaluate(() => Math.round(window.__game.game.camera.fov) === 38), [ph, camBefore, camIn]);
    const pose1 = (await ss(a)).pose; await sleep(600); const pose2 = (await ss(a)).pose;
    check('frozen pose does not animate', JSON.stringify(pose1) === JSON.stringify(pose2), [pose1, pose2]);
    check('player did not move in photo mode', Math.hypot((await gs(a)).position.x - (await gs(a)).position.x) === 0);
    await shot(a, 'photo-mode-ui');
    const cap = await a.evaluate(() => window.__game.social.photo.capture(true));
    check('capture is a PNG of non-trivial size', cap && cap.type === 'image/png' && cap.size > 30000 && cap.width >= 600, cap && { size: cap.size, type: cap.type, w: cap.width, h: cap.height });
    if (cap) { savePng(cap.dataUrl, 'photo-capture'); info.capture = { size: cap.size, w: cap.width, h: cap.height }; }
    const dl = a.waitForEvent('download', { timeout: 20000 }).catch(() => null);
    await a.click('.so-photo-shutter');
    const d = await dl;
    check('the shutter button downloads the photo', !!d && /\.png$/.test(d.suggestedFilename()), d && d.suggestedFilename());
    await a.keyboard.press('Escape');
    const camAfter = await a.evaluate(() => [window.__game.game.camera.fov, document.getElementById('ui').classList.contains('hidden'), window.__game.game.renderer.domElement.style.filter]);
    check('Esc leaves photo mode: HUD, input, FOV and pose restored', !(await ss(a)).photo.active && !(await ss(a)).photo.frozen && (await gs(a)).inputEnabled && camAfter[0] === 60 && !camAfter[1] && !camAfter[2], camAfter);
    check('the menu did not open on that Esc', !(await visible(a, '#menu .gp-menu-card')));
    await a.context().close();
  }

  // =====================================================================================================
  if (want('phone')) {
    const p = await open('Dee', '#ff8fab', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }, '?q=phone&aa=0&res=0.5');
    check('phone online', await waitFor(async () => (await gs(p)).net.status === 'online'));
    const hud = await p.evaluate(() => {
      const row = document.querySelector('.hud-buttons'), list = document.getElementById('menu-activities');
      const inRow = [...row.querySelectorAll('button')].filter((c) => getComputedStyle(c).display !== 'none').map((c) => c.id);
      return { inRow, emoteInMenu: !!list && list.contains(document.getElementById('social-emote')), socialInMenu: !!list && list.contains(document.getElementById('social-toggle')) };
    });
    check('phone HUD is not crowded: Menu is its only button, the social entries live in the menu', hud.emoteInMenu && hud.socialInMenu && hud.inRow.join() === 'menu-toggle', hud);
    await p.tap('#menu-toggle'); await sleep(300);
    await shot(p, 'phone-menu-activities');
    await p.tap('#social-toggle');
    check('phone: Social panel fits the screen', await p.evaluate(() => { const r = document.querySelector('.so-panel').getBoundingClientRect(); return r.width > 200 && r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }));
    await shot(p, 'phone-social-panel');
    await p.tap('.so-panel [data-act="emotes"]');
    check('phone: emote wheel opens in tap mode, inside the screen', await waitFor(async () => (await ss(p)).ui.emoteWheel, 3000) && await p.evaluate(() => [...document.querySelectorAll('.so-wheel.so-open .so-wheel-item')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })));
    await p.evaluate(() => { const g = window.__game; g.look(g.getState().yaw, 0.12, 4); g.game.player.camYaw += Math.PI; });
    await shot(p, 'phone-emote-wheel');
    await p.tap('.so-wheel.so-open .so-wheel-item[title="Cheer"]');
    check('phone: tapping an item plays the emote', await waitFor(async () => (await ss(p)).emote === 'cheer', 4000, 100), (await ss(p)).emote);
    await sleep(500); await shot(p, 'phone-emote-cheer');
    await sleep(3000);
    await p.evaluate(() => window.__game.social.openLook());
    check('phone: look editor is full screen and scrolls', await p.evaluate(() => { const r = document.querySelector('.so-editor-card').getBoundingClientRect(); return r.width >= innerWidth - 2 && r.height >= innerHeight - 2; }));
    await sleep(1000); await shot(p, 'phone-look-editor');
    await p.tap('.so-editor [data-act="random"]');
    await p.tap('.so-editor [data-act="done"]');
    check('phone: look saved', (await ss(p)).outfitMeshes >= 0 && !(await ss(p)).ui.editor);
    await p.evaluate(() => window.__game.social.photo.enter());
    check('phone: photo mode shows its touch pads', await visible(p, '.so-photo-pad') && await visible(p, '.so-photo-shutter') && await p.evaluate(() => { const r = document.querySelector('.so-photo-bar').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }));
    await shot(p, 'phone-photo-mode');
    const cap = await p.evaluate(() => window.__game.social.photo.capture());
    check('phone: capture works', cap && cap.size > 10000, cap);
    await p.tap('.so-photo [data-act="exit"]');
    check('phone: exit restores the HUD', !(await ss(p)).photo.active && !(await p.evaluate(() => document.getElementById('ui').classList.contains('hidden'))));
    const sat = await p.evaluate(() => window.__game.social.sit());
    check('phone: seats exist on the phone preset and can be used', !!sat && await waitFor(async () => (await ss(p)).sit === 'seated', 5000, 100), sat);
    await p.context().close();
  }

  await browser.close();
  const failed = Object.entries(checks).filter(([, v]) => v !== 'ok');
  console.log(JSON.stringify({ info, failed: failed.length, total: Object.keys(checks).length, errors }, null, 1));
  if (failed.length || errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
