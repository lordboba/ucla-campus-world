// Rose Bowl, the ways in that a player finds without knowing the stadium (manifest `approach` and `access`):
// a straight run north from the shuttle plaza through the main portal into tunnel 0 and out to the cross-aisle, and
// a field-access flight from the field up to row 1; the players' tunnel ends at closed doors; the named places of the
// manifest (`places`): on foot down the main tunnel's aisle to the Field Club, up a field flight into the UCLA student
// section (the HUD names each), and both listed in the map directory.
//   BASE=http://127.0.0.1:8787 NODE_PATH=/opt/node-tools/node_modules node e2e/rosebowl-access.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SHOTS = path.join(__dirname, '..', '.shots', 'rosebowl-access');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const M = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'world', 'landmarks', 'rose_bowl.json'), 'utf8'));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = []; let failed = 0, n = 0;
  const check = (name, ok, detail) => { n++; if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); };
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/GL Driver Message|GPU stall|AudioContext/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  const state = () => page.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; };
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, name + '.png'), timeout: 180000 }).catch(() => {});
  const here = async () => { const s = await state(); return { x: +s.position.x.toFixed(2), z: +s.position.z.toFixed(2), y: +s.position.y.toFixed(2), near: s.nearBuilding }; };
  // hold W along a fixed heading (no steering: a player pushing straight on), until `done` or the time is up
  const push = async (yaw, ms, done, sprint = false) => {
    await page.evaluate((y) => window.__game.look(y, 0.3, 7), yaw);
    await page.keyboard.down('KeyW'); if (sprint) await page.keyboard.down('ShiftLeft');
    const t0 = Date.now(); let ok = false;
    while (Date.now() - t0 < ms) { if (await done()) { ok = true; break; } await sleep(250); }
    await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft'); await sleep(300);
    return ok;
  };
  const yawTo = (from, to) => Math.atan2(-(to[0] - from[0]), -(to[1] - from[1]));

  await page.goto(BASE + '/?q=phone&aa=0&res=0.75&ride=3');
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Access', '#2774ae'));
  await waitFor(async () => (await state()).net.status === 'online');
  await page.evaluate(() => window.__game.setZone('rosebowl'));
  check('in the Rose Bowl zone with the stadium model', await waitFor(() => page.evaluate(() => !!window.__game.roseBowl?.stadium?.landmark), 60000));
  const groundY = await page.evaluate(() => window.__game.roseBowl.stadium.groundY);
  const fieldY = groundY + M.frame.field;

  // ---- 1. straight north from the plaza, no steering: through the portal and tunnel 0 to the rows
  const from = M.approach.from;
  await page.evaluate(([x, z]) => window.__game.teleport(x, z), from);
  await sleep(1500);
  await shot('1-plaza-approach');
  const onRows = async () => /Row|Section/.test((await state()).nearBuilding || '');
  const reached = await push(0, 240000, onRows); // yaw 0 = north
  const a1 = await here();
  check('pushing due north from the plaza ends on the rows (portal, vestibule, tunnel 0, cross-aisle)', reached && Math.abs(a1.y - groundY) < 2.5, { ...a1, groundY });
  await shot('2-after-approach');

  // ---- 2. a field-access flight: from the field up to row 1 on foot
  const acc = M.access.find((x) => x.kind === 'steps');
  const out = [acc.a[0] - (acc.b[0] - acc.a[0]) * 2.5, acc.a[1] - (acc.b[1] - acc.a[1]) * 2.5]; // on the field, in front of the flight, on its axis
  await page.evaluate(([x, z]) => window.__game.teleport(x, z), out);
  await sleep(1500);
  const f0 = await here();
  check('standing on the field in front of the flight', Math.abs(f0.y - fieldY) < 0.4 && /field/i.test(f0.near || ''), { ...f0, fieldY });
  const up = await push(yawTo(out, acc.b), 120000, async () => (await here()).y > fieldY + acc.rise - 0.25);
  const f1 = await here();
  check(`walked up field-access flight ${acc.id} (${acc.steps} risers, +${acc.rise} m) without jumping`, up && /Row/.test(f1.near || ''), { ...f1, want: +(fieldY + acc.rise).toFixed(2) });
  await page.evaluate(() => window.__game.look(Math.PI, 0.35, 9));
  await shot('3-field-access-flight');

  // ---- 3. the players' tunnel ends at closed doors: nothing walkable behind them
  const doors = M.walls.filter((w) => w.kind === 'door');
  check('the manifest closes the players\' tunnel with door walls', doors.length > 0, doors.length);
  if (doors.length) {
    const d = doors[0], mid = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2], c = M.frame.centre;
    const len = Math.hypot(mid[0] - c[0], mid[1] - c[1]), dir = [(mid[0] - c[0]) / len, (mid[1] - c[1]) / len];
    const start = [mid[0] - dir[0] * 6, mid[1] - dir[1] * 6];
    await page.evaluate(([x, z]) => window.__game.teleport(x, z), start);
    await sleep(1200);
    await push(yawTo(start, [mid[0] + dir[0] * 6, mid[1] + dir[1] * 6]), 12000, async () => false);
    const p = await here();
    const past = (p.x - mid[0]) * dir[0] + (p.z - mid[1]) * dir[1];
    check('a walker does not get past the doors', past < 0.6, { ...p, pastDoorsBy: +past.toFixed(2) });
    await shot('4-players-tunnel-doors');
  }

  const P = Object.fromEntries((M.places || []).map((p) => [p.id, p]));
  check('the manifest lists the student section, the Field Club and the mascots\' spot', !!(P['student-section'] && P['field-club'] && P['mascot-spot']), Object.keys(P));
  const inRing = (ring, x, z) => { let k = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > z) !== (b[1] > z) && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) k = !k; } return k; };
  const C = M.frame.centre, D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  // walk to a point holding W and turning toward it as a player would (no teleport); gives up after 10 s without progress
  const walkTo = async (to, ms) => {
    await page.keyboard.down('KeyW');
    const t0 = Date.now(); let best = Infinity, since = Date.now(), ok = false;
    while (Date.now() - t0 < ms) {
      const p = await here(), d = D([p.x, p.z], to);
      if (d < 0.8) { ok = true; break; }
      if (d < best - 0.1) { best = d; since = Date.now(); } else if (Date.now() - since > 10000) break;
      await page.evaluate((y) => window.__game.look(y, 0.3, 7), yawTo([p.x, p.z], to));
      await sleep(200);
    }
    await page.keyboard.up('KeyW'); await sleep(300);
    return ok;
  };
  // ---- 4. both places in the map directory: search, pick, waypoint (from the field, away from both: arriving clears a waypoint)
  for (const [q, id] of [['student section', 'rose-bowl:student-section'], ['field club', 'rose-bowl:field-club']]) {
    // (picking an entry closes the map: open it for each search)
    if (await page.evaluate(() => document.querySelector('#fullmap')?.classList.contains('hidden'))) await page.keyboard.press('KeyM');
    const mapOpen = await waitFor(() => page.evaluate(() => !document.querySelector('#fullmap')?.classList.contains('hidden')), 10000);
    check(`the map opens (${q})`, mapOpen);
    await page.fill('#dir-search', q);
    await sleep(600);
    const item = page.locator(`#dir-list .gp-dir-item.place[data-id="${id}"]`);
    const listed = await item.count() > 0;
    if (listed) await item.first().click();
    await sleep(400);
    const wp = (await state()).waypoint;
    check(`map directory lists "${id}" and picking it sets a waypoint there`, listed && !!wp && wp.zone === 'rosebowl' && D([wp.x, wp.z], (M.places || []).find((p) => p.id === id.split(':')[1]).pos) < 1, wp);
  }
  await shot('5-map-directory');

  // ---- 5. the Field Club: from the cross-aisle at the main tunnel (where the approach ends) down its aisle, then along the row
  if (P['field-club']) {
    const club = P['field-club'], t0 = M.tunnels.find((t) => t.gate === 1), len = D(t0.a, t0.b), dir = [(t0.a[0] - t0.b[0]) / len, (t0.a[1] - t0.b[1]) / len];
    const cross = [t0.a[0] + dir[0] * 1.4, t0.a[1] + dir[1] * 1.4];
    let k = 1.4; while (D([t0.a[0] + dir[0] * k, t0.a[1] + dir[1] * k], C) > D(club.pos, C) && k < 40) k += 0.1;
    const aisle = [t0.a[0] + dir[0] * k, t0.a[1] + dir[1] * k];
    // (back to where the approach of check 1 ended: tunnel 1's cross-aisle end)
    await page.evaluate(([x, z]) => window.__game.teleport(x, z), cross);
    await sleep(1500);
    const onX = Math.abs((await here()).y - groundY) < 0.3;
    const onA = onX && await walkTo(aisle, 90000);
    const onC = onA && await walkTo(club.pos, 90000);
    const c1 = await here();
    check('from the cross-aisle at the main tunnel: down its aisle and along the row to the Field Club, on foot', onC && /Field Club/.test(c1.near || '') && Math.abs(c1.y - (groundY + club.y)) < 0.5, { ...c1, want: +(groundY + club.y).toFixed(2) });
    await page.evaluate(() => window.__game.look(Math.PI, 0.25, 8));
    await shot('6-field-club');
    // straight up the seat slot behind it: the glass rail stops the walk
    const up = [club.pos[0] + (club.pos[0] - C[0]) * 0.12, club.pos[1] + (club.pos[1] - C[1]) * 0.12];
    await walkTo(up, 8000);
    const c2 = await here();
    check('the club\'s glass rail stops a walk up the seat slot behind it', c2.y < groundY + club.y + 1.5 && /Field Club/.test(c2.near || ''), c2);
  }

  // ---- 6. the UCLA student section: from the field in front of it, up its field-access flight, then up the rows
  if (P['student-section']) {
    const den = P['student-section'], fl = M.access.find((x) => x.kind === 'steps' && inRing(den.ring, x.b[0], x.b[1]));
    check('a field-access flight leads into the student section', !!fl, fl && fl.id);
    if (fl) {
      const fo = [fl.a[0] - (fl.b[0] - fl.a[0]) * 2.5, fl.a[1] - (fl.b[1] - fl.a[1]) * 2.5];
      await page.evaluate(([x, z]) => window.__game.teleport(x, z), fo);
      await sleep(1500);
      const s0 = await here();
      check('standing on the field in front of the student section', Math.abs(s0.y - fieldY) < 0.4, s0);
      await page.evaluate(() => window.__game.look(0, 0.2, 9));
      await shot('7-student-section-from-field');
      // straight up the flight and two rows further up its aisle before turning (off the side of a flight is the field)
      const fd = D(fl.a, fl.b), landing = [fl.b[0] + (fl.b[0] - fl.a[0]) / fd * 2.5, fl.b[1] + (fl.b[1] - fl.a[1]) / fd * 2.5];
      const onRow1 = await walkTo(landing, 90000);
      const onDen = onRow1 && await walkTo(den.pos, 120000);
      const s1 = await here();
      check('up the flight and the rows into the UCLA student section on foot (the HUD names it)', onDen && /UCLA Student Section/.test(s1.near || '') && Math.abs(s1.y - (groundY + den.y)) < 0.5, { ...s1, want: +(groundY + den.y).toFixed(2) });
      await page.evaluate(() => window.__game.look(Math.PI / 2, 0.3, 9));
      await shot('8-student-section');
    }
  }

  check('no console errors', errors.length === 0, errors.slice(0, 5));
  console.log(`rosebowl-access: ${n - failed}/${n} checks ok; screenshots in ${SHOTS}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
