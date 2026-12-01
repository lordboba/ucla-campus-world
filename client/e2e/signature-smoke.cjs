// Cheapest in-game confirmation of signature interiors against the real server (default http://127.0.0.1:8787):
// walk into Powell through its front door (W + E), climb the grand stair on foot, walk back down and leave with E;
// then screenshots of Powell (reading room, rotunda), Royce (auditorium from the balcony) and Kerckhoff.
// Screenshots + report.json go to client/.shots/signature/smoke/.
//   NODE_PATH=/opt/node-tools/node_modules node e2e/signature-smoke.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const OUT = path.join(__dirname, '..', '.shots', 'signature', 'smoke');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const POWELL = 'way/422876626';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const results = [], errors = [];
  const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(ok ? 'ok  ' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); };
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|ws:\/\//.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await page.goto(BASE + '/?aa=0&res=0.75');
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Smoke', '#e4572e'));
  const st = () => page.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(150); } return false; };
  const shot = async (name) => { await sleep(900); await page.screenshot({ path: path.join(OUT, name + '.png'), timeout: 180000 }); };
  await waitFor(async () => (await st()).net.status === 'online', 20000);
  await waitFor(() => page.evaluate(() => window.__game.signature.list().every((e) => e.loaded)), 15000);

  // ---- Powell: in through the front door
  const door = await page.evaluate((id) => { const d = window.__game.game.exterior().doors.find((x) => x.building.id === id && x.entranceIndex === 0); return { x: d.frame.x, z: d.frame.z, nx: d.frame.nx, nz: d.frame.nz }; }, POWELL);
  await page.evaluate(([x, z, nx, nz]) => { window.__game.teleport(x + nx * 6, z + nz * 6); window.__game.look(Math.atan2(nx, nz), 0.2, 6); }, [door.x, door.z, door.nx, door.nz]);
  await sleep(900);
  await page.keyboard.down('KeyW');
  const prompt = await waitFor(async () => {
    await page.evaluate(([x, z]) => { const p = window.__game.game.state.pos; window.__game.look(Math.atan2(-(x - p[0]), -(z - p[2]))); }, [door.x + door.nx * 1.2, door.z + door.nz * 1.2]);
    return (await st()).focus?.kind === 'entrance';
  }, 20000);
  await page.keyboard.up('KeyW');
  check('Powell: Enter prompt after walking up to the front door', prompt, (await st()).focus?.prompt);
  await sleep(1200);
  await page.keyboard.press('KeyE');
  const inside = await waitFor(async () => (await st()).indoor?.signature?.key === 'powell', 15000);
  await sleep(800);
  const s0 = await st();
  const hud = await page.evaluate(() => document.getElementById('hud-info')?.textContent ?? document.querySelector('.hud-info')?.textContent ?? null);
  check('Powell: E opens the signature interior', inside, { label: s0.indoorLabel });
  // the HUD line is "building · floor · space" only; the hand-authored-approximation note is the entry toast + lobby plaque (Powell's longest line, 'Entrance floor · Night Powell · Entrance Hall (approx.)', is 78 characters; CSS ellipsis handles the width)
  check('HUD location line is short: names the building, no interior note', /Powell/.test(hud ?? '') && !/hand-authored|approximate\)/.test(hud ?? '') && (hud ?? '').length < 96, hud);
  await shot('powell-entry');

  // ---- walk along the nav grid to a point (W held, yaw steered)
  const walkTo = async (target, onTick) => {
    await page.evaluate((t) => {
      const sc = window.__game.game.scenes.current, nav = sc.world.nav;
      const p = t.space ? sc.standIn(t.space) : (() => { const s = sc.spots.filter((x) => x.kind === 'exit')[t.exit]; return { x: s.x, y: s.y, z: s.z }; })();
      const k = nav.freeNodeNear(p.x, p.z, p.y, 1.5);
      window.__w = { goal: nav.pos(k), dist: nav.bfs([k], true) };
    }, target);
    const t0 = Date.now(); let ok = false, minY = Infinity, maxY = -Infinity;
    await page.keyboard.down('KeyW');
    while (Date.now() - t0 < 120000) {
      const r = await page.evaluate(() => {
        const g = window.__game.game, sc = g.scenes.current, nav = sc.world.nav, P = g.state.pos, w = window.__w;
        const from = nav.freeNodeNear(P[0], P[2], P[1], 1.2);
        if (from < 0 || w.dist[from] < 0) return { err: true, pos: [...P] };
        const q = nav.pos(nav.descend(w.dist, from, Math.round(Math.min(4, Math.max(1.4, (5 / Math.max(1, g.state.fps)) * 2.5)) / nav.cell)));
        let dx = q.x - P[0], dz = q.z - P[2];
        if (Math.hypot(dx, dz) < 0.25) { dx = w.goal.x - P[0]; dz = w.goal.z - P[2]; }
        window.__game.look(Math.atan2(-dx, -dz));
        return { pos: [...P], rem: w.dist[from] * nav.cell, ground: sc.groundAt(P[0], P[2]) };
      });
      minY = Math.min(minY, r.pos[1]); maxY = Math.max(maxY, r.pos[1]);
      if (onTick) await onTick(r);
      if (r.rem !== undefined && r.rem < 0.7) { ok = true; break; }
      await sleep(90);
    }
    await page.keyboard.up('KeyW');
    return { ok, minY, maxY, secs: +((Date.now() - t0) / 1000).toFixed(0) };
  };
  let mid = false;
  const up = await walkTo({ space: 'landing' }, async (r) => {
    if (!mid && r.pos[1] > 2.2 && r.pos[1] < 4) {
      mid = true;
      await page.keyboard.up('KeyW');
      await page.evaluate(() => { const p = window.__game.game.player; p.camPitch = 0.35; p.camDist = 4.2; });
      await shot('powell-stair-mid-flight');
      await page.keyboard.down('KeyW');
    }
  });
  const sUp = await st();
  check('Powell: climbed the grand stair on foot (entrance floor 0 m -> landing 6 m)', up.ok && Math.abs(sUp.position.y - 6) < 0.1 && mid, { ...up, at: sUp.position, label: sUp.indoorLabel, floor: sUp.floor });
  const down = await walkTo({ exit: 0 });
  const sDown = await st();
  check('Powell: walked back down to the front door', down.ok && Math.abs(sDown.position.y) < 0.1, { ...down, at: sDown.position });
  const exitFocus = await waitFor(async () => (await st()).focus?.kind === 'int:exit', 4000);
  await page.keyboard.press('KeyE');
  const out = await waitFor(async () => (await st()).interior === null, 8000);
  await sleep(1200);
  const o = (await st()).position;
  const pushed = await page.evaluate(([x, y, z]) => { const q = { x, z }; return !!window.__game.game.scenes.current.collider.resolveCircle(q, 0.35, y); }, [o.x, o.y, o.z]);
  check('Powell: E at the exit leaves to the front door, outside every collider', exitFocus && out && !pushed && Math.hypot(o.x - door.x, o.z - door.z) < 6, { at: o, pushed });

  // ---- screenshots (first-person helper camera)
  const view = async (key, space, dir, pitch, name) => {
    const cur = (await st()).indoor?.signature?.key;
    if (cur !== key) { await page.evaluate((k) => window.__game.signature.enter(k), key); await waitFor(async () => (await st()).indoor?.signature?.key === key, 15000); await sleep(800); }
    const p = await page.evaluate((s) => window.__game.signature.goSpace(s), space);
    await page.evaluate(() => { const t = document.querySelector('.toasts'); if (t) t.style.display = 'none'; });
    await page.evaluate(([d, pt]) => window.__game.signature.view(d, pt), [dir, pitch]);
    await shot(name);
    await page.evaluate(() => window.__game.signature.view(null));
    const s = await st();
    check(`screenshot ${name}`, !!p, { space, label: s.indoorLabel, y: s.position.y });
  };
  await view('powell', 'crossing', 'w', 6, 'powell-reading-room');
  await view('powell', 'rotunda', 'n', 22, 'powell-rotunda');
  await view('royce', 'balcony', 'n', -14, 'royce-auditorium-from-balcony');
  await view('kerckhoff', 'salon', 'e', 4, 'kerckhoff-grand-salon');
  // one with the game's own orbit camera and HUD
  await page.evaluate(() => { const t = document.querySelector('.toasts'); if (t) t.style.display = ''; window.__game.signature.goSpace('foyer'); window.__game.signature.look('s', 0.2, 4.5); });
  await shot('kerckhoff-foyer-game-camera');
  await page.evaluate(() => window.__game.exitBuilding());

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ results, errors }, null, 1));
  const bad = results.filter((r) => !r.ok);
  console.log(bad.length ? `${bad.length} FAILED of ${results.length}` : `ALL ${results.length} OK`, errors.length ? errors : '');
  await browser.close();
  process.exitCode = bad.length ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(2); });
