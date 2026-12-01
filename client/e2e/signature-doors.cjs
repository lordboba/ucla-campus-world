// Exterior doors of the signature buildings against the real game server (default http://127.0.0.1:8787):
// for EVERY outside door of Powell, Royce and Kerckhoff (mapped entrances + shared/extraEntrances.ts): teleport a few
// metres in front of it, walk to it with W, press E, check the signature interior opened; a second client (the
// observer) must see the walker inside that building (= the server accepted the entry), then E at the exit spot,
// the observer must see the walker outdoors at the same place (= the server accepted the exit), and the walker must
// stand outside every collider. Then guidance: set a waypoint to a registrar classroom of Powell and of Royce from
// outside, walk in through a door and follow the guide marker ON FOOT (stairs included) into the room.
// Screenshots + report.json go to client/.shots/signature/doors/.
//   NODE_PATH=/opt/node-tools/node_modules node e2e/signature-doors.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const OUT = path.join(__dirname, '..', '.shots', 'signature', 'doors');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BUILDINGS = [
  { key: 'powell', id: 'way/422876626', doors: 4 },
  { key: 'royce', id: 'way/422876632', doors: 2 },
  { key: 'kerckhoff', id: 'way/422876581', doors: 2 },
];
const GUIDED = [
  { key: 'powell', id: 'way/422876626', door: 0, room: process.env.POWELL_ROOM || 'POWELL-320' },
  { key: 'royce', id: 'way/422876632', door: 1, room: process.env.ROYCE_ROOM || 'ROYCE-362' },
];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const results = [], errors = [], info = {};
  const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(ok ? 'ok  ' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); };
  const open = async (name, color, viewport = { width: 800, height: 450 }, q = '?aa=0&res=0.75') => {
    const page = await (await browser.newContext({ viewport })).newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|ws:\/\//.test(m.text())) errors.push(`${name}: ${m.text()}`); });
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/' + q);
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    return page;
  };
  const st = (p) => p.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(150); } return false; };
  const shot = async (p, name) => { await sleep(600); await p.screenshot({ path: path.join(OUT, name + '.png'), timeout: 180000 }); };

  const a = await open('Walker', '#e4572e');
  const b = await open('Observer', '#3bb273', { width: 320, height: 180 }, '?aa=0&res=0.25&shadows=0&post=0'); // only its roster is read: keep it cheap
  check('both online', await waitFor(async () => (await st(a)).net.status === 'online' && (await st(b)).net.status === 'online', 20000));
  await waitFor(() => a.evaluate(() => window.__game.signature.list().every((e) => e.loaded)), 15000);
  // what the observer's roster says about the walker (the server's accepted state)
  const seen = () => b.evaluate(() => { const r = window.__game.game.remoteStates().find((p) => p.name === 'Walker'); return r ? { interior: r.interior ?? null, room: r.room ?? null, p: r.p } : null; });
  const doorOf = (id, i) => a.evaluate(([bid, k]) => { const d = window.__game.game.exterior().doors.find((x) => x.building.id === bid && x.entranceIndex === k); return d ? { x: d.frame.x, z: d.frame.z, nx: d.frame.nx, nz: d.frame.nz, y: d.y } : null; }, [id, i]);
  const free = (p) => a.evaluate(([x, y, z]) => { const g = window.__game.game, q = { x, z }; const pushed = g.scenes.current.collider.resolveCircle(q, 0.35, y); return { pushed: !!pushed, by: +Math.hypot(q.x - x, q.z - z).toFixed(2) }; }, [p.x, p.y, p.z]);

  /** Teleport `outside` m in front of a door and walk to it; true when the Enter prompt of exactly this door is focused. */
  const walkToDoor = async (id, i, door, outside) => {
    await a.evaluate(([x, z, nx, nz, d]) => { window.__game.teleport(x + nx * d, z + nz * d); window.__game.look(Math.atan2(nx, nz), 0.2, 6); }, [door.x, door.z, door.nx, door.nz, outside]);
    await sleep(900);
    const start = (await st(a)).position;
    const startOff = +Math.hypot(start.x - (door.x + door.nx * outside), start.z - (door.z + door.nz * outside)).toFixed(1);
    await a.bringToFront();
    await a.keyboard.down('KeyW');
    const got = await waitFor(async () => {
      await a.evaluate(([x, z]) => { const p = window.__game.game.state.pos; window.__game.look(Math.atan2(-(x - p[0]), -(z - p[2]))); }, [door.x + door.nx * 1.2, door.z + door.nz * 1.2]);
      return a.evaluate(([bid, k]) => { const f = window.__game.game.interactions.focus; return !!f && f.kind === 'entrance' && f.data.building.id === bid && f.data.entranceIndex === k; }, [id, i]);
    }, 20000);
    await a.keyboard.up('KeyW');
    return { got, start, startOff };
  };

  for (const B of process.env.ONLY === 'guidance' ? [] : BUILDINGS) {
    for (let i = 0; i < B.doors; i++) {
      const tag = `${B.key} door ${i}`;
      const door = await doorOf(B.id, i);
      if (!door) { check(`${tag}: exists outside (collectDoors / the enterable rule)`, false); continue; }
      check(`${tag}: exists outside (collectDoors / the enterable rule)`, true, { x: +door.x.toFixed(1), z: +door.z.toFixed(1), n: [+door.nx.toFixed(2), +door.nz.toFixed(2)] });
      const w = await walkToDoor(B.id, i, door, 6);
      const at = (await st(a)).position;
      if (B.key === 'royce' && i === 1) { await a.evaluate(([nx, nz]) => window.__game.look(Math.atan2(nx, nz), 0.12, 9), [door.nx, door.nz]); await shot(a, 'royce-porch-door-outside'); }
      if (B.key === 'kerckhoff' && i === 0) { await a.evaluate(([nx, nz]) => window.__game.look(Math.atan2(nx, nz), 0.12, 9), [door.nx, door.nz]); await shot(a, 'kerckhoff-north-porch-outside'); }
      if (B.key === 'powell' && i === 0) { await a.evaluate(([nx, nz]) => window.__game.look(Math.atan2(nx, nz), 0.12, 9), [door.nx, door.nz]); await shot(a, 'powell-door0-outside'); }
      check(`${tag}: reachable on foot (Enter prompt after walking up)`, w.got, { teleportedOff: w.startOff, stoppedAt: [+at.x.toFixed(1), +at.y.toFixed(1), +at.z.toFixed(1)], distToDoor: +Math.hypot(at.x - door.x, at.z - door.z).toFixed(1), focus: (await st(a)).focus?.prompt ?? null });
      if (!w.got) continue;
      await sleep(1500); // let the server see the walker standing at the door
      await a.keyboard.press('KeyE');
      const inside = await waitFor(async () => { const s = await st(a); return s.interior === B.id && s.indoor?.signature?.key === B.key; }, 15000);
      const s1 = await st(a);
      check(`${tag}: E opens the signature interior`, inside, { label: s1.indoorLabel, sig: s1.indoor?.signature?.key ?? null, space: s1.indoor?.signature?.space?.id ?? null });
      if (!inside) continue;
      const srvIn = await waitFor(async () => (await seen())?.interior === B.id, 6000);
      check(`${tag}: server accepted the entry (observer's roster shows the walker inside)`, srvIn, await seen());
      await sleep(700);
      // the exit spot of this door is right behind the spawn point
      const exitFocus = await waitFor(async () => (await st(a)).focus?.kind === 'int:exit', 3000);
      const prompt = (await st(a)).focus?.prompt ?? null;
      if (exitFocus) await a.keyboard.press('KeyE'); else await a.evaluate(() => window.__game.exitBuilding());
      const out = await waitFor(async () => (await st(a)).interior === null, 8000);
      await sleep(1500);
      const o = (await st(a)).position;
      const f = await free(o);
      const back = +Math.hypot(o.x - door.x, o.z - door.z).toFixed(1);
      check(`${tag}: E at the exit spot leaves through the same door, outside every collider`, out && exitFocus && !f.pushed && back < 6, { prompt, at: [+o.x.toFixed(1), +o.y.toFixed(1), +o.z.toFixed(1)], distToDoor: back, collider: f });
      const srvOut = await waitFor(async () => { const r = await seen(); return !!r && r.interior === null && Math.hypot(r.p[0] - o.x, r.p[2] - o.z) < 2; }, 6000);
      check(`${tag}: server accepted the exit (observer sees the walker outdoors at the door)`, srvOut, await seen());
      // not walled in: walking straight away from the door moves the player
      await a.evaluate(([nx, nz]) => window.__game.look(Math.atan2(-nx, -nz)), [door.nx, door.nz]);
      await a.keyboard.down('KeyW'); await sleep(1600); await a.keyboard.up('KeyW');
      const o2 = (await st(a)).position;
      check(`${tag}: can walk away from the door`, Math.hypot(o2.x - o.x, o2.z - o.z) > 2, { moved: +Math.hypot(o2.x - o.x, o2.z - o.z).toFixed(1) });
    }
  }

  // ---------------- guidance to a registrar classroom, on foot from outside
  for (const G of GUIDED) {
    const tag = `guidance ${G.room}`;
    const door = await doorOf(G.id, G.door);
    await a.evaluate(([x, z, nx, nz]) => window.__game.teleport(x + nx * 6, z + nz * 6), [door.x, door.z, door.nx, door.nz]);
    await sleep(600);
    const set = await a.evaluate((id) => window.__game.goTo(id), G.room);
    const wp = await a.evaluate(() => { const w = window.__game.game.state.waypoint; return w ? { buildingId: w.buildingId, classroomId: w.classroomId, label: w.label } : null; });
    check(`${tag}: waypoint set from outside`, set && wp?.classroomId === G.room && wp?.buildingId === G.id, wp);
    const loc = await a.evaluate((id) => window.__game.interiors.locate(id), G.room);
    info[G.room] = { locate: loc };
    const w = await walkToDoor(G.id, G.door, door, 6);
    if (!w.got) { check(`${tag}: reached the door`, false); continue; }
    await a.keyboard.press('KeyE');
    await waitFor(async () => (await st(a)).interior === G.id, 15000);
    await sleep(800);
    const t0 = Date.now();
    let last = null, lastMove = Date.now(), stuck = 0, arrived = false, noGuide = 0, floors = new Set(), texts = new Set(), minY = Infinity, maxY = -Infinity;
    await a.keyboard.down('KeyW');
    while (Date.now() - t0 < 240000) {
      const r = await a.evaluate((room) => {
        const g = window.__game.game, s = g.state, gd = g.state.guide, f = g.interactions.focus;
        // The HUD marker (state.guide) is a point ~7 m ahead on the route and may be behind a corner; a person walks
        // around it, the script steers along the SAME route (SignatureScene.routeTo, what the guide is computed from)
        // with a short look-ahead (1.4 m, longer at software-rendering frame rates so one frame's step does not overshoot it). The guide must exist the whole way (checked below).
        const near = gd && g.scenes.current.routeTo ? g.scenes.current.routeTo(room, s.pos[0], s.pos[1], s.pos[2], Math.min(4, Math.max(1.4, (5 / Math.max(1, s.fps)) * 2.5))) : null;
        const aim = near ?? gd;
        if (aim) window.__game.look(Math.atan2(-(aim.x - s.pos[0]), -(aim.z - s.pos[2])));
        return { pos: [s.pos[0], s.pos[1], s.pos[2]], floor: s.floor, guide: gd ? { text: gd.text, x: gd.x, y: gd.y, z: gd.z } : null, atDoor: !!f && f.kind === 'int:door' && f.data.spot.door.key === room, prompt: f?.prompt ?? null };
      }, G.room);
      if (!r.guide) noGuide++;
      floors.add(r.floor); if (r.guide) texts.add(r.guide.text.replace(/\d+ m\)?$/, 'N m'));
      minY = Math.min(minY, r.pos[1]); maxY = Math.max(maxY, r.pos[1]);
      if (r.atDoor) { arrived = true; break; }
      if (!last || Math.hypot(r.pos[0] - last[0], r.pos[2] - last[2]) + Math.abs(r.pos[1] - last[1]) > 0.3) { last = r.pos; lastMove = Date.now(); }
      else if (Date.now() - lastMove > 3000) {
        if (++stuck > 4) break;
        await a.keyboard.up('KeyW'); await a.keyboard.down(stuck % 2 ? 'KeyA' : 'KeyD'); await sleep(500); await a.keyboard.up(stuck % 2 ? 'KeyA' : 'KeyD'); await a.keyboard.down('KeyW');
        lastMove = Date.now();
      }
      await sleep(90);
    }
    await a.keyboard.up('KeyW');
    const sA = await st(a);
    check(`${tag}: followed the guided route on foot to the room's door (guide marker shown all the way)`, arrived && noGuide === 0, { noGuide, secs: +((Date.now() - t0) / 1000).toFixed(0), floors: [...floors], y: [+minY.toFixed(1), +maxY.toFixed(1)], stuck, at: sA.position, label: sA.indoorLabel, texts: [...texts].slice(0, 6) });
    if (!arrived) { await a.evaluate(() => { window.__game.exitBuilding(); window.__game.game.setWaypoint(null); }); await sleep(1500); continue; }
    await shot(a, `${G.key}-guided-door-${G.room}`);
    await a.keyboard.press('KeyE');
    const inRoom = await waitFor(async () => (await st(a)).room === G.room, 8000);
    await sleep(600);
    // arriving in the room completes the waypoint: the guide either says "arrived" or is gone with the waypoint
    const gd = await a.evaluate(() => { const s = window.__game.game.state, g = s.guide; return { guide: g ? { text: g.text, arrived: g.arrived } : null, waypoint: s.waypoint ? s.waypoint.classroomId ?? s.waypoint.label : null }; });
    check(`${tag}: E opens the classroom; guidance is completed`, inRoom && (gd.guide ? gd.guide.arrived : gd.waypoint === null), { ...gd, label: (await st(a)).indoorLabel });
    const srvRoom = await waitFor(async () => (await seen())?.room === G.room, 6000);
    check(`${tag}: observer's roster shows the walker in the room`, srvRoom, await seen());
    await a.evaluate(() => { window.__game.leaveRoom(); window.__game.exitBuilding(); });
    await waitFor(async () => (await st(a)).interior === null, 8000);
    await a.evaluate(() => window.__game.game.setWaypoint(null));
    await sleep(1500);
  }

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ results, errors, info }, null, 1));
  const bad = results.filter((r) => !r.ok);
  console.log(bad.length ? `${bad.length} FAILED of ${results.length}` : `ALL ${results.length} OK`, errors.length ? errors : '');
  await browser.close();
  process.exitCode = bad.length ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(2); });
