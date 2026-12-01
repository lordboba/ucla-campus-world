// Signature-interior walkthrough against the real game server (default http://127.0.0.1:8787 serving client/dist).
// For each signature building: stand outside a real exterior door, walk to it with W, press E, then walk the
// circulation route ON FOOT (W held, the script only steers the yaw along the nav grid), climbing every stair on
// the way, enter a classroom with E and leave it with E, and leave the building with E at an exit. Records per
// stop: reached / stuck / fell, storey and height; screenshots (game camera + first-person) per space go to
// client/.shots/signature/walk/<key>/ with report.json.
//   NODE_PATH=/opt/node-tools/node_modules node e2e/signature.cjs [powell|royce|kerckhoff ...]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const OUT = path.join(__dirname, '..', '.shots', 'signature', 'walk');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VIEW = { width: Number(process.env.W || 640), height: Number(process.env.H || 360) };
const FP = process.env.FP !== '0'; // first-person views per stop

// Stops: ['space', id] walk to a space · ['room', classroomId] E at its door, look, E to leave · ['exit', i] leave through exit spot i.
const ROUTES = {
  powell: {
    id: 'way/422876626', door: 0, outside: 6,
    stops: [['space', 'entry'], ['space', 'study'], ['space', 'gcorr'], ['space', 'group3'], ['space', 'bstair'], ['space', 'bcorr'], ['space', 'gcorr'],
      ['space', 'entry'], ['space', 'stairhall'], ['space', 'landing'], ['space', 'crossing'], ['space', 'reading_w'], ['space', 'game'], ['space', 'reading_e'],
      ['space', 'rotunda'], ['space', 'circ'], ['room', 'POWELL-270'], ['space', 'wing2'], ['space', 'rose'], ['space', 'wstair'], ['space', 'landing3'],
      ['space', 'hall3'], ['space', 'wing3'], ['space', 'rotunda'], ['space', 'landing'], ['space', 'stairhall'], ['space', 'clicc'], ['space', 'rear'], ['exit', 0]],
  },
  royce: {
    id: 'way/422876632', door: 1, outside: 7,
    stops: [['space', 'porch'], ['space', 'loggia_w'], ['space', 'loggia_e'], ['space', 'lobby'], ['space', 'house'], ['space', 'stage'], ['space', 'backstage'],
      ['space', 'rear_hall'], ['space', 'backstage'], ['space', 'wing1e'], ['space', 'house'], ['space', 'west_lobby'], ['space', 'wing1w'], ['space', 'lobby'],
      ['space', 'stair_e'], ['space', 'e_g2'], ['space', 'foyer2'], ['space', 'portico2'], ['space', 'balcony'], ['space', 'balc_w'], ['space', 'side_e2'], ['space', 'wing2e'],
      ['space', 'e_g3'], ['space', 'pass3'], ['room', 'ROYCE-362'], ['space', 'wing3e'], ['space', 'stair_e'], ['exit', 0]],
  },
  royce_rear: { key: 'royce', id: 'way/422876632', door: 0, outside: 6, stops: [['space', 'rear_hall'], ['space', 'backstage'], ['space', 'stage'], ['exit', 2]] },
  kerckhoff: {
    id: 'way/422876581', door: 0, outside: 6,
    stops: [['space', 'porch'], ['space', 'foyer'], ['space', 'gallery'], ['space', 'corridor1'], ['space', 'salon'], ['space', 'coffee'], ['space', 'patio'],
      ['space', 'corridorS'], ['space', 'room109'], ['space', 'transfer'], ['space', 'bbrc'], ['space', 'media'], ['space', 'stair'], ['space', 'stair_g2'],
      ['space', 'corridor2'], ['space', 'meeting2'], ['space', 'clubs2'], ['space', 'stair_g3'], ['space', 'corridor3'], ['space', 'lounge'], ['space', 'usac'],
      ['space', 'tower3'], ['space', 'tower4'], ['space', 'tower3'], ['space', 'corridor3'], ['space', 'stair'], ['exit', 1]],
  },
};

const HELPERS = () => {
  window.__walk = {
    sc() { return window.__game.game.scenes.current; },
    target(kind, arg) {
      const sc = this.sc(), nav = sc.world?.nav;
      if (!nav) return null;
      let p = null;
      if (kind === 'space') {
        // nearest walkable point to the space centre that is reachable from where the player stands
        const P = window.__game.game.state.pos, from = nav.freeNodeNear(P[0], P[2], P[1], 1.2), reach = from >= 0 ? nav.bfs([from]) : null;
        const sp = sc.layout.spaces.find((x) => x.id === arg);
        if (sp) {
          let cx = 0, cz = 0; for (const q of sp.pts) { cx += q[0]; cz += q[1]; } cx /= sp.pts.length; cz /= sp.pts.length;
          let best = -1, bd = Infinity;
          for (let k = 0; k < nav.nodeCount; k++) {
            if (!nav.free[k] || (reach && reach[k] < 0)) continue;
            const [kk, i] = nav.surfaceOf(k);
            if (kk !== 'space' || sc.layout.spaces[i] !== sp) continue;
            const q = nav.pos(k), d = Math.hypot(q.x - cx, q.z - cz);
            if (d < bd) { bd = d; best = k; }
          }
          if (best >= 0) p = nav.pos(best);
        }
      }
      else if (kind === 'room') { const s = sc.spots.find((x) => x.door?.key === arg); p = s && { x: s.x, y: s.y, z: s.z }; }
      else if (kind === 'exit') { const s = sc.spots.filter((x) => x.kind === 'exit')[arg]; p = s && { x: s.x, y: s.y, z: s.z }; }
      if (!p) return null;
      const t = nav.freeNodeNear(p.x, p.z, p.y, 1.5);
      if (t < 0) return null;
      this.goal = nav.pos(t); this.dist = nav.bfs([t], true);
      return this.goal;
    },
    step(ahead) {
      const sc = this.sc(), nav = sc.world.nav, P = window.__game.game.state.pos, g = this.goal;
      const from = nav.freeNodeNear(P[0], P[2], P[1], 1.2);
      const out = { pos: P.map((v) => +v.toFixed(2)), space: sc.space?.id ?? null, floor: sc.floor, ground: +sc.groundAt(P[0], P[2]).toFixed(2), straight: Math.hypot(g.x - P[0], g.z - P[2]) + Math.abs(g.y - P[1]) };
      if (from < 0) return { ...out, err: 'off-nav' };
      const d = this.dist[from];
      if (d < 0) return { ...out, err: 'unreachable' };
      const q = nav.pos(nav.descend(this.dist, from, ahead));
      let dx = q.x - P[0], dz = q.z - P[2];
      if (Math.hypot(dx, dz) < 0.25) { dx = g.x - P[0]; dz = g.z - P[2]; }
      window.__game.look(Math.atan2(-dx, -dz));
      return { ...out, rem: d * nav.cell };
    },
  };
};

async function main() {
  const which = process.argv.slice(2).length ? process.argv.slice(2) : ['powell', 'royce', 'royce_rear', 'kerckhoff'];
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const report = {};
  for (const name of which) {
    const R = ROUTES[name], key = R.key ?? name, dir = path.join(OUT, name);
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const errors = [], rep = { building: R.id, enteredBy: null, stops: [], problems: [] };
    report[name] = rep;
    const page = await (await browser.newContext({ viewport: VIEW })).newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|ws:\/\//.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
    // no pointer lock in automated runs (see e2e/full.cjs: headless Chromium + pointer lock = a mouse-move storm)
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/?aa=0&res=0.75');
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(() => window.__game.start('Walker', '#e4572e'));
    await page.evaluate(HELPERS);
    const st = () => page.evaluate(() => window.__game.getState());
    const waitFor = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(150); } return false; };
    let n = 0;
    const shot = async (label) => { await sleep(500); const f = `${String(n++).padStart(3, '0')}-${label}.png`; await page.screenshot({ path: path.join(dir, f) }); return f; };
    const fpViews = async (label) => {
      if (!FP) return [];
      const files = [];
      await page.addStyleTag({ content: '.toasts{display:none!important}' }).catch(() => {});
      await page.evaluate(() => { const t = document.querySelector('.toasts'); if (t) t.style.display = 'none'; });
      for (const d of ['n', 'e', 's', 'w']) { await page.evaluate((dd) => window.__game.signature.view(dd, 8), d); files.push(await shot(`${label}-fp-${d}`)); }
      await page.evaluate(() => window.__game.signature.view(null));
      await page.evaluate(() => { const t = document.querySelector('.toasts'); if (t) t.style.display = ''; });
      return files;
    };

    // ---- outside: walk up to the real door and press E
    const door = await page.evaluate(([id, i]) => { const d = window.__game.game.exterior().doors.find((x) => x.building.id === id && x.entranceIndex === i); return d ? { x: d.frame.x, z: d.frame.z, nx: d.frame.nx, nz: d.frame.nz } : null; }, [R.id, R.door]);
    if (!door) { rep.problems.push(`no exterior door ${R.door}`); await page.close(); continue; }
    await page.evaluate(() => window.__game.signature.list()); // registry is up
    await waitFor(() => page.evaluate((id) => window.__game.signature.list().find((e) => e.buildingId === id)?.loaded, R.id), 10000);
    await page.evaluate(([x, z, nx, nz, d]) => { window.__game.teleport(x + nx * d, z + nz * d); window.__game.look(Math.atan2(nx, nz), 0.2, 6); }, [door.x, door.z, door.nx, door.nz, R.outside]);
    await sleep(800);
    await shot('outside');
    await page.keyboard.down('KeyW');
    const gotPrompt = await waitFor(async () => {
      await page.evaluate(([x, z]) => { const p = window.__game.game.state.pos; window.__game.look(Math.atan2(-(x - p[0]), -(z - p[2]))); }, [door.x, door.z]);
      return (await st()).focus?.kind === 'entrance';
    }, 25000);
    await page.keyboard.up('KeyW');
    const focus = (await st()).focus;
    rep.prompt = focus?.prompt ?? null;
    if (!gotPrompt) rep.problems.push('no Enter prompt walking up to the door');
    await page.keyboard.press('KeyE');
    const inside = await waitFor(async () => (await st()).interior === R.id, 15000);
    if (!inside) { rep.problems.push('E at the door did not enter'); await page.close(); continue; }
    await waitFor(async () => !!(await page.evaluate(() => window.__game.game.scenes.current?.world)), 15000);
    await sleep(600);
    let s0 = await st();
    rep.enteredBy = { door: R.door, at: s0.position, label: s0.indoorLabel, signature: s0.indoor?.signature ?? null };
    const hud = await page.evaluate(() => [...document.querySelectorAll('#ui .dim')].map((e) => e.textContent).find((t) => /Indoors/.test(t)) ?? null);
    rep.hudNote = hud;
    await shot('spawn');

    for (const [kind, arg] of R.stops) {
      const stop = { kind, arg, ok: false };
      rep.stops.push(stop);
      const goal = await page.evaluate(([k, a]) => window.__walk.target(k, a), [kind, arg]);
      if (!goal) { stop.why = 'no target'; rep.problems.push(`${kind} ${arg}: no target`); continue; }
      const t0 = Date.now();
      let last = null, lastMove = Date.now(), r = null, stuck = 0, minGap = Infinity;
      const floorsSeen = new Set(), path2 = [];
      await page.keyboard.down('KeyW');
      while (Date.now() - t0 < 90000) {
        r = await page.evaluate(() => window.__walk.step(4));
        floorsSeen.add(r.floor);
        const gap = r.pos[1] - r.ground; minGap = Math.min(minGap, gap);
        if (path2.length < 400) path2.push([r.pos[0], r.pos[2], r.pos[1]]);
        if (r.err === 'unreachable') { stop.why = 'nav: unreachable from here'; break; }
        if (r.straight < 0.9 || (r.rem !== undefined && r.rem < 0.6)) { stop.ok = true; break; }
        if (!last || Math.hypot(r.pos[0] - last[0], r.pos[2] - last[2]) + Math.abs(r.pos[1] - last[1]) > 0.3) { last = r.pos; lastMove = Date.now(); }
        else if (Date.now() - lastMove > 3000) {
          stuck++;
          stop.stuckAt = stop.stuckAt ?? []; stop.stuckAt.push({ pos: r.pos, space: r.space });
          if (stuck > 3) { stop.why = 'stuck'; break; }
          await page.keyboard.up('KeyW');
          await page.keyboard.down(stuck % 2 ? 'KeyA' : 'KeyD'); await sleep(500); await page.keyboard.up(stuck % 2 ? 'KeyA' : 'KeyD');
          await page.keyboard.down('KeyS'); await sleep(300); await page.keyboard.up('KeyS');
          await page.keyboard.down('KeyW');
          lastMove = Date.now();
        }
        await sleep(90);
      }
      await page.keyboard.up('KeyW');
      if (!stop.ok && !stop.why) stop.why = 'timeout';
      stop.secs = +((Date.now() - t0) / 1000).toFixed(1);
      stop.end = { pos: r?.pos, space: r?.space, floor: r?.floor, ground: r?.ground };
      stop.floors = [...floorsSeen];
      stop.minGapToGround = +minGap.toFixed(2); // < -0.4 means the player sank below the floor
      if (minGap < -0.4) rep.problems.push(`${arg}: player ${minGap.toFixed(2)} m below the ground on the way`);
      if (!stop.ok) rep.problems.push(`${kind} ${arg}: ${stop.why} at ${JSON.stringify(r?.pos)} in ${r?.space}`);
      await sleep(300);
      const s = await st();
      stop.label = s.indoorLabel; stop.fps = s.fps; stop.frameMs = s.frameMs;
      stop.draws = await page.evaluate(() => window.__game.game.renderer.info.render.calls);
      stop.tris = await page.evaluate(() => window.__game.game.renderer.info.render.triangles);

      if (kind === 'space') {
        stop.shots = [await shot(`${arg}`), ...(await fpViews(arg))];
      } else if (kind === 'room') {
        const f = await waitFor(async () => (await st()).focus?.kind === 'door' || /Enter room/.test((await st()).focus?.prompt ?? ''), 4000);
        stop.prompt = (await st()).focus?.prompt ?? null;
        if (!f) rep.problems.push(`${arg}: no door prompt at the classroom door`);
        stop.shots = [await shot(`${arg}-door`)];
        await page.keyboard.press('KeyE');
        const inRoom = await waitFor(async () => (await st()).room === arg, 8000);
        stop.inRoom = inRoom;
        if (!inRoom) rep.problems.push(`${arg}: E at the door did not open the room`);
        else {
          await sleep(1200);
          stop.shots.push(await shot(`${arg}-room`));
          await page.evaluate(() => window.__game.look(Math.PI, 0.15));
          const fx = await waitFor(async () => /Leave/.test((await st()).focus?.prompt ?? ''), 5000);
          if (!fx) rep.problems.push(`${arg}: no "Leave the room" prompt at the spawn point`);
          await page.keyboard.press('KeyE');
          stop.leftRoom = await waitFor(async () => (await st()).room === null, 6000);
          if (!stop.leftRoom) rep.problems.push(`${arg}: E did not leave the room`);
          await sleep(800);
          const back = await st();
          stop.afterLeave = { pos: back.position, label: back.indoorLabel };
          stop.shots.push(await shot(`${arg}-back`));
        }
      } else if (kind === 'exit') {
        const f = await waitFor(async () => !!(await st()).focus, 4000);
        stop.prompt = (await st()).focus?.prompt ?? null;
        if (!f) rep.problems.push(`exit ${arg}: no prompt`);
        stop.shots = [await shot(`exit${arg}`)];
        await page.keyboard.press('KeyE');
        const out = await waitFor(async () => (await st()).interior === null, 8000);
        stop.outside = out;
        await sleep(1200);
        const o = await st();
        const ents = await page.evaluate((id) => window.__game.campus.zone.buildings.find((b) => b.id === id).entrances, R.id);
        const near = ents.map((e, i) => [i, Math.hypot(e[0] - o.position.x, e[1] - o.position.z)]).sort((a, b) => a[1] - b[1])[0];
        stop.outsideAt = { pos: o.position, nearestEntrance: near[0], dist: +near[1].toFixed(1) };
        stop.shots.push(await shot(`exit${arg}-outside`));
        if (!out) rep.problems.push(`exit ${arg}: E did not leave the building`);
      }
      console.log(name, kind, arg, stop.ok ? 'ok' : `FAIL ${stop.why}`, stop.secs + 's', JSON.stringify(stop.end), stop.prompt ?? '');
    }
    rep.consoleErrors = errors;
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(rep, null, 1));
    await page.close();
  }
  fs.writeFileSync(path.join(OUT, `report-${which.join('_')}.json`), JSON.stringify(report, null, 1));
  const bad = Object.entries(report).flatMap(([k, r]) => r.problems.map((p) => `${k}: ${p}`));
  console.log(bad.length ? `PROBLEMS\n${bad.join('\n')}` : 'ALL STOPS OK');
  await browser.close();
  process.exitCode = bad.length ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exit(2); });
