// Interiors-plus walkthrough against a running game (dev server or the game server serving client/dist):
// dorm interiors (floors, rooms, plaque, classroom wing), a Royce Hall classroom (Boelter 3420 and the Clark Library are shut by the enterable rule), the tunnels (ways down / up, stamps,
// notice), the off-campus Clark Library, basements, room variants, directory entries and a leak check over
// repeated enter / exit cycles. Screenshots go to client/.shots/interiors-plus/.
//   BASE=http://127.0.0.1:5311 NODE_PATH=/opt/node-tools/node_modules node e2e/interiors-plus.cjs [desktop|phone] [--cycles=200] [--quick]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:5311';
const MODE = process.argv.includes('phone') ? 'phone' : 'desktop';
const CYCLES = Number((process.argv.find((a) => a.startsWith('--cycles=')) || '--cycles=200').split('=')[1]);
const QUICK = process.argv.includes('--quick');
// --offline: served by the vite dev server without a game server behind /ws (the failed WebSocket is expected then)
const OFFLINE = process.argv.includes('--offline');
const SHOTS = path.join(__dirname, '..', '.shots', 'interiors-plus');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ROYCE = 'way/422876632', ROOM = 'ROYCE-362', SPROUL = 'way/422876661', DYK = 'way/422876544';

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const checks = {}; const errors = []; const info = {};
  const check = (name, ok, detail) => { checks[name] = ok ? 'ok' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; if (!ok) console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 600)); };
  const viewport = MODE === 'phone' ? { width: 844, height: 390 } : { width: 1280, height: 720 };
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: MODE === 'phone', isMobile: MODE === 'phone' });
  const page = await ctx.newPage();
  // "GPU stall due to ReadPixels" is the software-GL driver commenting on Playwright's own screenshots, not the game
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message .*ReadPixels/.test(m.text()) && !(OFFLINE && /WebSocket connection to .*\/ws' failed/.test(m.text()))) errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await page.goto(`${BASE}/?q=phone&aa=0&res=${MODE === 'phone' ? 0.6 : 0.75}&ride=3`);
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Tester', '#2774ae'));
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const state = () => ev(() => window.__game.getState());
  const shot = async (name, wait = 900) => { await sleep(wait); await page.screenshot({ path: path.join(SHOTS, `${MODE}-${name}.png`) }); };
  const look = (yaw, pitch, dist) => ev(([y, p, d]) => window.__game.look(y, p, d), [yaw, pitch, dist]);
  await sleep(1500);

  // ---------------------------------------------------------------- features registered
  const svc = await ev(() => ({ services: [...window.__game.app.services.keys()], api: ['sweep', 'dorms', 'tunnels', 'boelter3420', 'visitOffCampus'].filter((k) => k in window.__game) }));
  check('services registered', ['dorms', 'tunnels', 'offCampus', 'landmarks', 'infoCard'].every((k) => svc.services.includes(k)), svc);
  check('test api merged', svc.api.length === 5, svc.api);
  // Derived from the published world data and from the enterable rule as the running game applies it. (Hard-coded
  // counts went stale every time the rule or the data changed: the rule itself is what this check is about.)
  const sweep = await ev(async () => {
    const s = window.__game.sweep, d = s.dorms();
    const json = async (n) => (await fetch(`world/${n}.json`)).json();
    const [clsFile, dormFile, tunFile] = await Promise.all([json('classrooms'), json('dorms'), json('tunnels')]);
    const ids = s.buildings(), rule = s.importantBuildings().filter((b) => b.zone === 'ucla' || b.zone === 'offcampus');
    const ruleIds = new Set(rule.map((b) => b.id));
    const rooms = s.classrooms(), known = new Set(clsFile.classrooms.map((c) => c.id));
    return {
      buildings: ids.length, enterableByRule: rule.length,
      buildingsAreTheRule: ids.length === rule.length && new Set(ids).size === ids.length && ids.every((id) => ruleIds.has(id)),
      classrooms: rooms.length, dataClassrooms: clsFile.classrooms.length, roomsUnique: new Set(rooms).size === rooms.length,
      roomsFromData: rooms.filter((id) => known.has(id)).length, roomsBeyondData: rooms.filter((id) => !known.has(id)),
      dorms: d.length, dataDorms: dormFile.dorms.length, dormsAllKnown: d.every((x) => dormFile.dorms.some((y) => y.id === x.dormId)),
      everyDormHasRooms: d.every((x) => x.rooms.length + x.wings.reduce((m, w) => m + w.rooms.length, 0) > 0),
      dormRooms: d.reduce((n, x) => n + x.rooms.length + x.wings.reduce((m, w) => m + w.rooms.length, 0), 0),
      wings: d.reduce((n, x) => n + x.wings.length, 0), dormBuildings: d.reduce((n, x) => n + x.buildingIds.length, 0),
      tunnelNodes: s.tunnelNodes().length, dataTunnelNodes: tunFile.nodes.length, has3420: rooms.includes('BOELTER-3420'),
      // (only rooms a player can walk into: the published rooms whose building the rule opens)
      dataRoomsInRule: clsFile.classrooms.filter((c) => c.osmBuildingId && ruleIds.has(c.osmBuildingId)).length,
    };
  });
  info.sweep = sweep;
  check('sweep lists: enterable buildings are exactly the ones the rule names; rooms / dorms / tunnel nodes match the published data',
    sweep.buildings > 0 && sweep.buildingsAreTheRule
    && sweep.roomsUnique && sweep.roomsFromData + sweep.roomsBeyondData.length === sweep.classrooms && sweep.roomsFromData === sweep.dataRoomsInRule && sweep.roomsFromData > 20 && !sweep.has3420
    && sweep.dorms > 0 && sweep.dorms <= sweep.dataDorms && sweep.dormsAllKnown && sweep.everyDormHasRooms && sweep.dormRooms > sweep.dorms * 20
    && sweep.dormBuildings >= sweep.dorms && sweep.tunnelNodes === sweep.dataTunnelNodes, sweep);

  // ---------------------------------------------------------------- directory
  const dir = await ev(() => {
    const d = window.__game.gameplay.directory;
    const q = (t) => d.query(t, 'all').slice(0, 6).map((e) => `${e.badge || e.kind}|${e.title}|${e.id}`);
    return { clark: q('clark'), b3420: q('birthplace'), boelter: q('boelter'), dykstra: q('dykstra'), off: q('off campus').length, rose: q('rose avenue') };
  });
  info.directory = dir;
  // THE ENTERABLE RULE: the Clark Library (a generic interior, off campus) has no visit and its rooms are not listed;
  // Boelter 3420 is not listed (its building does not open), while Boelter Hall itself is still found (Exterior)
  check('directory: no Clark visit, no Clark rooms', !dir.clark.some((e) => /Off-campus: William Andrews Clark Memorial Library/.test(e) || e.includes('CLARK-')), dir.clark);
  check('directory: no Boelter 3420 entry; Boelter Hall is found as an exterior', !dir.b3420.some((e) => e.includes('BOELTER-3420')) && dir.boelter.some((e) => e === 'Exterior|Boelter Hall|relation/6287582'), [dir.b3420, dir.boelter]);
  check('directory: dorm badge + off-map dorms', dir.dykstra.some((e) => e.startsWith('Dorm|Dykstra Hall')) && dir.rose.some((e) => e.startsWith('Off campus|Rose Avenue (off campus)')), [dir.dykstra, dir.rose]);

  // ---------------------------------------------------------------- dorm: Dykstra (classic hall), triple room
  const dy = await ev(() => { const g = window.__game; const ok = g.dorms.enter('dykstra-hall'); return { ok, s: g.getState(), rooms: g.dorms.rooms().length }; });
  check('enter Dykstra', dy.ok && dy.s.scene === 'dorm:dykstra-hall' && dy.s.interior === DYK && dy.s.room === '#floor:0' && dy.s.floor === 1 && dy.s.indoor.alt.type === 'dorm' && /Dykstra Hall · Floor 1/.test(dy.s.indoorLabel), { s: dy.s.scene, i: dy.s.interior, r: dy.s.room, f: dy.s.floor, l: dy.s.indoorLabel });
  await look(Math.PI, 0.3, 4.4); await shot('dorm-dykstra-lobby-exit-side');
  await look((await state()).yaw + Math.PI, 0.3, 3.6); await shot('dorm-dykstra-lobby');
  const chip1 = await page.locator('[data-testid=indoor-chip]').innerText();
  check('dorm chip', /Dykstra Hall/.test(chip1) && /Floors \(F\)/.test(chip1) && /Exit building/.test(chip1), chip1);
  const plaque = await ev(() => { const m = window.__game.dorms.readPlaque(); return { title: m.title, rows: m.rows.filter((r) => r[1]).map((r) => r[0]), note: m.note, src: m.sourceUrl, open: window.__game.getState().inputEnabled }; });
  check('dorm plaque card', plaque.title === 'Dykstra Hall' && ['Housing type', 'Room types', 'Floors'].every((k) => plaque.rows.includes(k)) && /not a real floor plan/.test(plaque.note) && /^https:/.test(plaque.src) && plaque.open === false, plaque);
  await shot('dorm-dykstra-plaque', 400);
  await ev(() => window.__game.dorms.closeCard());
  const triple = await ev(() => {
    const g = window.__game, alt = g.app.services.get('dorms').current();
    // a triple: a bedroom with 3 beds on an upper floor
    let pick = null;
    for (const f of alt.layout.floors) { if (f.index < 2) continue; pick = f.rooms.find((r) => r.kind === 'bedroom' && r.beds === 3); if (pick) break; }
    if (!pick) return null;
    const ok = g.dorms.enterRoom('dykstra-hall', pick.label);
    const s = g.getState();
    return { ok, label: pick.label, floor: s.floor, room: s.room, where: s.indoorLabel, alt: s.indoor.alt, y: s.position.y };
  });
  info.triple = triple;
  check('Dykstra classic triple', !!triple && triple.ok && triple.alt.room && triple.alt.room.beds === 3 && triple.alt.room.label === triple.label && triple.floor === Math.floor(Number(triple.label) / 100) && triple.room === `#floor:${triple.floor - 1}` && triple.where.endsWith(`Room ${triple.label}`), triple);
  await ev((label) => { const g = window.__game, alt = g.app.services.get('dorms').current(); const r = alt.layout.floors.flatMap((f) => f.rooms).find((x) => x.label === label && x.kind === 'bedroom'); const yaw0 = g.getState().yaw; g.teleport((r.rect.x0 + r.rect.x1) / 2, (r.rect.z0 + r.rect.z1) / 2); g.look(yaw0, 0.5, 2.6); }, triple.label);
  await shot('dorm-dykstra-triple');
  // the corridor of that floor from above the ceiling line (cut-away)
  await look(Math.PI / 2, 1.2, 9); await shot('dorm-dykstra-triple-floor-cutaway');
  // floor picker
  const picker = await ev(() => { const g = window.__game; g.interiors.openFloorPicker(); const el = document.querySelector('[data-testid=floor-picker]'); const n = el.querySelectorAll('button[data-floor]').length; const txt = el.innerText; return { n, txt: txt.slice(0, 200), open: g.interiors.picker.open }; });
  check('dorm floor picker', picker.open && picker.n === 10 && /resident rooms/.test(picker.txt), picker);
  await shot('dorm-floor-picker', 300);
  await page.locator('[data-testid=floor-picker] button[data-floor="7"]').click();
  await sleep(400);
  const f7 = await state();
  check('picker changes floor', f7.floor === 7 && f7.room === '#floor:6' && /Floor 7/.test(f7.indoorLabel), { f: f7.floor, r: f7.room });
  check('setFloor api on dorms', await ev(() => window.__game.setFloor(2) && window.__game.getState().floor === 2 && window.__game.setFloor(99) === false));
  const out = await ev(() => { const g = window.__game; const ok = g.exitBuilding(); const s = g.getState(); return { ok, scene: s.scene, interior: s.interior, room: s.room, floor: s.floor, pos: s.position, cam: s.camera.dist }; });
  check('exit Dykstra to its door', out.ok && out.scene === 'exterior:ucla' && out.interior === null && out.room === null && out.floor === null, out);
  const dykDoor = await ev(() => { const b = window.__game.campus.buildingById.get('way/422876544'); const s = window.__game.getState().position; return Math.min(...b.entrances.map((e) => Math.hypot(e[0] - s.x, e[1] - s.z))); });
  check('exit lands at the Dykstra entrance', dykDoor < 6, dykDoor);

  // through the real door: walk-up interact
  const viaDoor = await ev(() => {
    const g = window.__game, b = g.campus.buildingById.get('way/422876544'), e = b.entrances[0];
    g.teleport(e[0], e[1]);
    const it = [...g.game.interactions.all()].find((i) => i.kind === 'entrance' && i.data.building.id === b.id);
    if (!it) return { ok: false, why: 'no entrance interactable' };
    g.teleport(it.x, it.z); g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]);
    const focus = g.game.interactions.focus && g.game.interactions.focus.id;
    g.interact();
    return { ok: g.getState().scene === 'dorm:dykstra-hall', focus };
  });
  check('E at a dorm door opens the dorm interior', viaDoor.ok, viaDoor);
  await ev(() => window.__game.exitBuilding());

  // a room in a wing (second building) of a multi-building dorm
  const wing = await ev(() => { const g = window.__game; const d = g.sweep.dorms().find((x) => x.wings.length); const w = d.wings[0]; const ref = w.rooms[w.rooms.length - 1]; const ok = g.sweep.enterDormRoom(d.dormId, ref, w.buildingId); const s = g.getState(); g.exitBuilding(); return { ok, dorm: d.dormId, ref, interior: s.interior, want: w.buildingId, floor: s.floor, floors: w.floors }; });
  check('sweep: room in a wing of a multi-building dorm', wing.ok && wing.interior === wing.want && wing.floor === wing.floors, wing);

  // ---------------------------------------------------------------- plaza room, suite, dining hall
  const kinds = await ev(() => {
    const g = window.__game, list = g.dorms.list().filter((d) => d.inZone);
    const out = {};
    for (const type of ['plaza', 'suite', 'deluxe-hall', 'apartment']) out[type] = list.filter((d) => d.housingType === type).map((d) => d.id);
    return out;
  });
  const visitRoom = async (dormId, pred, name, yaw, pitch, dist) => {
    const r = await ev(([id, predSrc]) => {
      const g = window.__game; if (!g.dorms.enter(id)) return { ok: false, why: 'enter' };
      const alt = g.app.services.get('dorms').current(); const f = new Function('r', 'f', `return ${predSrc}`);
      let pick = null;
      for (const fl of alt.layout.floors) { pick = fl.rooms.find((r) => f(r, fl)); if (pick) break; }
      if (!pick) return { ok: false, why: 'no room', kinds: [...new Set(alt.layout.floors.flatMap((x) => x.rooms.map((r) => r.kind)))] };
      const ok = g.dorms.enterRoom(id, pick.id.includes('@') ? pick.id : `x@${pick.id}`);
      // step to the middle of the room so the screenshot shows it (the collider pushes the player off furniture)
      const yaw0 = g.getState().yaw; g.teleport((pick.rect.x0 + pick.rect.x1) / 2, (pick.rect.z0 + pick.rect.z1) / 2); g.look(yaw0);
      const s = g.getState();
      return { ok, kind: pick.kind, label: pick.label, beds: pick.beds, furniture: pick.furniture.length, where: s.indoorLabel, alt: s.indoor.alt.room };
    }, [dormId, pred]);
    await look((await state()).yaw + yaw, pitch, dist); await shot(name);
    // cut-away from above the ceiling line: shows the whole unit / hall
    await look((await state()).yaw, 1.15, 7.5); await shot(`${name}-cutaway`, 500);
    return r;
  };
  const plaza = await visitRoom(kinds.plaza[0], "r.kind === 'bedroom' && f.index >= 1", 'dorm-plaza-room', 0, 0.3, 2.4);
  check('plaza room', plaza.ok && plaza.alt && plaza.alt.kind === 'bedroom' && plaza.furniture > 3, plaza);
  const plazaBath = await ev(() => { const alt = window.__game.app.services.get('dorms').current(); const kinds2 = new Set(alt.layout.floors[1].rooms.map((r) => `${r.kind}${r.bathKind ? ':' + r.bathKind : ''}`)); return [...kinds2]; });
  check('plaza has private/shared baths', plazaBath.some((k) => k.startsWith('bath')), plazaBath);
  const suite = await visitRoom(kinds.suite[0], "r.kind === 'living'", 'dorm-suite-living', 0, 0.35, 2.8);
  check('suite living room', suite.ok && suite.alt && suite.alt.kind === 'living', suite);
  const diningDorm = await ev(() => window.__game.dorms.list().find((d) => d.inZone && d.housingType !== 'apartment' && window.__game.app.services.get('dorms').list().find((x) => x.id === d.id).dining.length)?.id);
  const dining = await visitRoom(diningDorm, "r.kind === 'dining'", 'dorm-dining-hall', 0, 0.3, 4.6);
  check('dining hall', dining.ok && dining.alt && dining.alt.kind === 'dining' && dining.furniture > 8, { diningDorm, dining });
  const classicBath = await visitRoom('dykstra-hall', "r.kind === 'communal-bath'", 'dorm-communal-bath', 0, 0.35, 2.6);
  check('communal bath (classic hall)', classicBath.ok && classicBath.alt && classicBath.alt.kind === 'communal-bath', classicBath);
  const lounge = await visitRoom('dykstra-hall', "r.kind === 'lounge'", 'dorm-lounge', 0, 0.3, 3.2);
  check('lounge', lounge.ok && lounge.alt && lounge.alt.kind === 'lounge', lounge);
  await ev(() => window.__game.exitBuilding());

  // ---------------------------------------------------------------- dorm + classrooms: Sproul / Carnesale
  const sp = await ev((id) => {
    const g = window.__game; const r = {};
    r.enter = g.enterBuilding(id); r.scene1 = g.getState().scene; r.links = g.getState().indoor.alt.links;
    r.classroomsInBuilding = g.getState().indoor.classroomsInBuilding;
    g.goTo('CARNESL-218'); g.game.loop && 0;
    r.use = g.dorms.useLink('classrooms'); const s2 = g.getState(); r.scene2 = s2.scene; r.int2 = s2.interior; r.room2 = s2.room; r.title2 = s2.indoor.title;
    r.room = g.enterRoom('CARNESL-218'); const s3 = g.getState(); r.scene3 = s3.scene; r.room3 = s3.room; r.floor3 = s3.floor;
    g.leaveRoom(); g.setFloor(1);
    const spots = g.interiors.scene ? null : null;
    return r;
  }, SPROUL);
  check('Sproul opens as a dorm with a classroom-wing link', sp.enter && sp.scene1 === 'dorm:sproul-hall' && sp.links.includes('classrooms') && sp.classroomsInBuilding === 4, sp);
  check('classroom wing keeps CARNESL rooms reachable', sp.use && sp.scene2 === `interior:${SPROUL}` && sp.int2 === SPROUL && sp.room2 === null && sp.room && sp.scene3 === 'room:CARNESL-218' && sp.room3 === 'CARNESL-218' && sp.floor3 === 2, sp);
  await look(-Math.PI / 2, 0.25, 4.6); await shot('sproul-classroom-wing');
  const back = await ev(() => {
    const g = window.__game; const it = [...g.game.interactions.all()].find((i) => i.kind === 'int:portal' && i.id.endsWith('residence'));
    if (!it) return { ok: false, portals: [...g.game.interactions.all()].map((i) => i.id) };
    g.teleport(it.x, it.z); g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]);
    const prompt = g.game.interactions.focus && g.game.interactions.focus.prompt;
    g.interact();
    return { ok: g.getState().scene === 'dorm:sproul-hall', prompt };
  });
  check('"Residence floors" door leads back into the dorm', back.ok && /Residence floors/.test(back.prompt), back);
  const direct = await ev(() => { const g = window.__game; g.exitBuilding(); const ok = g.enterRoom('CARNESL-212A'); const s = g.getState(); g.exitBuilding(); return { ok, scene: s.scene, room: s.room, after: g.getState().scene }; });
  check('enterRoom from outside for a dorm-hosted classroom', direct.ok && direct.scene === 'room:CARNESL-212A' && direct.after === 'exterior:ucla', direct);

  // ---------------------------------------------------------------- a classroom by its door: Royce Hall 362
  // THE ENTERABLE RULE (shared/importance.ts) opens only fleshed-out interiors: the walk to a room on an upper floor,
  // its door, E, the room, its info and the way back are checked in Royce Hall (a signature interior); Boelter Hall
  // with its 1969 lab (3420) and the SCI / RoMeLa lab is exterior only, and nothing may point into it (checked below)
  const wp = await ev((room) => { const g = window.__game; const ok = g.goTo(room); return { ok, w: g.getState().waypoint }; }, ROOM);
  check(`goTo(${ROOM}) waypoint`, wp.ok && wp.w.buildingId === ROYCE && wp.w.classroomId === ROOM && wp.w.floor === 3 && wp.w.room === '362', wp);
  const ro = await ev((id) => { const g = window.__game; g.enterBuilding(id); const r = { guide1: g.gameplay.guidance.compute().text, floor1: g.getState().floor }; g.setFloor(3); return r; }, ROYCE);
  await sleep(1200); // (the signature interior registers the doors of the storey the player is on, frame by frame)
  const ro3 = await ev((room) => {
    const g = window.__game, r = { guide3: g.gameplay.guidance.compute().text };
    const it = [...g.game.interactions.all()].find((i) => i.id.endsWith(`:${room}`));
    r.prompt = it && it.prompt; r.kind = it && it.kind; r.doors = g.getState().indoor.doorsOnFloor;
    if (it) { g.teleport(it.x, it.z); g.look(Math.PI, 0.15, 4.2); }
    return r;
  }, ROOM);
  info.royce = { ...ro, ...ro3 };
  check('indoor guidance to 362 (floor 3 from the entrance floor, then the room)', /Room 362/.test(ro.guide1) && /Third floor/.test(ro.guide1) && ro.floor1 !== 3 && /Room 362/.test(ro3.guide3), info.royce);
  check('362 door on floor 3', ro3.kind === 'int:door' && /362/.test(ro3.prompt || '') && ro3.doors > 0, info.royce);
  await shot('royce-362-door');
  const lab = await ev((room) => {
    const g = window.__game; const it = [...g.game.interactions.all()].find((i) => i.id.endsWith(`:${room}`));
    g.teleport(it.x, it.z); g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]); g.interact();
    const s = g.getState();
    return { scene: s.scene, room: s.room, floor: s.floor, label: s.indoorLabel, desc: s.indoor.room };
  }, ROOM);
  check('E at the door opens the room', lab.scene === `room:${ROOM}` && lab.room === ROOM && lab.floor === 3 && /362/.test(lab.label) && !!lab.desc && lab.desc.key === ROOM, lab);
  await look(0, 0.3, 3.2); await shot('royce-362-from-door', 1500);
  check('waypoint cleared on arrival', await ev(async () => { await new Promise((r) => setTimeout(r, 600)); return window.__game.getState().waypoint === null; }));
  // "Room info (P)" of a registrar room carries its classroom data, not the generic-room text
  const pInfo = await ev(() => { const g = window.__game; g.interiors.openPhoto(0); const t = g.interiors.viewer.el.innerText; g.interiors.closeOverlays(); return t; });
  check('362 room info is the classroom, not the generic-room text', /Royce Hall 362/.test(pInfo) && !/Generic room/.test(pInfo), pInfo.slice(0, 300));
  const left = await ev((room) => { const g = window.__game; g.leaveRoom(); const s = g.getState(); const ok = g.enterRoom(room); const s2 = g.getState(); g.exitBuilding(); return { scene: s.scene, floor: s.floor, again: ok && s2.scene === `room:${room}`, out: g.getState().scene }; }, ROOM);
  check('leave 362 to the corridor; enterRoom(ROYCE-362) from anywhere', left.scene === `interior:${ROYCE}` && left.floor === 3 && left.again && left.out === 'exterior:ucla', left);
  // ... and the rooms of a building that does not open are not pointed at: Boelter 3420 and the SCI / RoMeLa lab
  const shut = await ev(() => {
    const g = window.__game, r = {};
    r.goTo3420 = g.goTo('BOELTER-3420'); r.enter3420 = g.enterRoom('BOELTER-3420'); r.enterSci = g.enterRoom('BOELTER-SCI');
    r.scene = g.getState().scene; r.romela = g.gameplay.directory.query('romela', 'all').map((e) => e.id);
    r.indoorLandmarks = g.app.services.get('landmarks').filter((l) => l.indoor).map((l) => l.id);
    r.boelterEnterable = g.sweep.buildings().includes('relation/6287582');
    return r;
  });
  check('Boelter 3420 and the SCI lab: no waypoint, no way in, not listed (Boelter Hall is exterior only)', !shut.goTo3420 && !shut.enter3420 && !shut.enterSci && shut.scene === 'exterior:ucla' && shut.romela.length === 0 && !shut.indoorLandmarks.includes('boelter-3420') && !shut.indoorLandmarks.includes('boelter-sci') && !shut.boelterEnterable, shut);

  // ---------------------------------------------------------------- basements + room variants
  // (generic interiors - Perloff Hall's B and A basement levels among them - no longer open: THE ENTERABLE RULE opens only
  // fleshed-out interiors, none of which has a generic basement; the basement-floor walk is gone with them)
  const perloff = await ev(() => { const g = window.__game; const b = g.campus.zone.buildings.find((x) => x.name === 'Perloff Hall'); const ok = g.enterBuilding(b.id); const s = g.getState(); return { ok, scene: s.scene, basementLevels: b.basementLevels }; });
  check('Perloff Hall (generic interior with basements) is exterior only', perloff.ok === false && perloff.scene === 'exterior:ucla' && perloff.basementLevels === 2, perloff);
  const variants = await ev(() => {
    const g = window.__game; const kinds2 = {}; const picks = {};
    const open = new Set(g.sweep.classrooms()); // (rooms a player can walk into)
    for (const c of g.campus.classrooms) { if (c.capacity || !open.has(c.id)) continue; if (Object.keys(picks).length >= 4) break; g.enterRoom(c.id); const k = g.getState().indoor.room.kind; if (!picks[k]) picks[k] = c.id; kinds2[k] = (kinds2[k] || 0) + 1; }
    return { picks, kinds2 };
  });
  info.variants = variants;
  // (the 28 enterable rooms without a capacity cover 3 of the 4 arrangements: no enterable room gets the fourth)
  check('rooms without capacity: 3 arrangements seen in-game', Object.keys(variants.picks).length >= 3, variants);
  for (const [k, id] of Object.entries(variants.picks)) { await ev((x) => { window.__game.enterRoom(x); }, id); await look(0, 0.5, 5); await shot(`room-variant-${k}`); }
  await ev(() => window.__game.exitBuilding());

  // ---------------------------------------------------------------- Clark Library (off campus)
  // THE ENTERABLE RULE: the Clark Library's interior is a generic one, so it has no visit (6249ded); nothing opens it
  const clark = await ev(() => {
    const g = window.__game, r = {};
    r.visit = g.visitOffCampus('CLARK', 'CLARK-B10'); r.room = g.enterRoom('CLARK-B10'); r.scene = g.getState().scene;
    r.sites = g.app.services.get('offCampus').sites().map((x) => x.id);
    r.dir = g.gameplay.directory.query('clark', 'all').map((e) => `${e.badge || e.kind}|${e.id}`);
    return r;
  });
  check('Clark Library: no visit, no way into its rooms, not in the directory', clark.visit === false && clark.room === false && clark.scene === 'exterior:ucla' && !clark.sites.includes('offcampus/CLARK') && !clark.dir.some((e) => /CLARK|428582353/.test(e)), clark);

  // ---------------------------------------------------------------- tunnels
  // (basement doors: only into buildings the rule opens - 55 in the data, 8 of them in fleshed-out interiors; the
  // others are ways up to the street, so every access node is either a surface entrance or a building door)
  const t0 = await ev(() => { const g = window.__game, open = new Set(g.sweep.buildings()), keys = Object.keys(g.tunnels.buildingDoors()); return { st: g.tunnels.state(), surf: g.tunnels.surfaceEntrances(), doors: keys.length, doorsOpen: keys.every((k) => open.has(k)), royceDoor: keys.includes('way/422876632'), access: g.tunnels.listNodes().filter((n) => n.kind === 'access').length, nodes: g.tunnels.listNodes().length, stamps: g.tunnels.listStamps().length }; });
  check('tunnel data wired', t0.nodes === 164 && t0.stamps === 14 && t0.doors > 0 && t0.doorsOpen && t0.royceDoor && t0.surf.length + t0.doors === t0.access && t0.surf.length >= 24 && /imaginative approximation/i.test(t0.st.disclaimer), { nodes: t0.nodes, stamps: t0.stamps, doors: t0.doors, doorsOpen: t0.doorsOpen, royceDoor: t0.royceDoor, surf: t0.surf.length, access: t0.access });
  // surface entrance: walk up to the Bruin Plaza stair and press E
  const stair = t0.surf.find((s) => s.accessKind === 'stair');
  const down = await ev((n) => {
    const g = window.__game; g.teleport(n.x + 0.8, n.z + 0.8); g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]);
    const f = g.game.interactions.focus; const r = { focus: f && f.prompt, groundY: g.getState().groundY };
    g.look(Math.PI * 0.75, 0.3, 6);
    return r;
  }, stair);
  check('surface stair prompt names the imagined layout', /utility tunnels \(imagined layout\)/i.test(down.focus || ''), down);
  await shot('tunnel-surface-entrance');
  const tin = await ev(() => { const g = window.__game; g.interact(); const s = g.getState(); return { scene: s.scene, interior: s.interior, room: s.room, y: s.position.y, gy: s.groundY, label: s.indoorLabel, note: g.game.state.indoorNote, st: g.tunnels.state(), chip: document.querySelector('[data-testid=tunnel-chip]').innerText, focusKinds: [...new Set([...g.game.interactions.all()].map((i) => i.kind))] }; });
  check('E at the stair goes underground', tin.scene === 'tunnels:ucla' && tin.interior === 'tunnels' && tin.room === null && tin.y < -3 && Math.abs(tin.y - tin.gy) < 0.01 && /^Utility tunnels/.test(tin.label) && /imagined layout/.test(tin.note || '') && /Imagined layout/.test(tin.chip) && tin.focusKinds.includes('tunnel-notice') && tin.focusKinds.includes('tunnel-exit'), tin);
  // look at the notice on the wall of the corridor that leads away from the entrance
  await ev(() => { const g = window.__game, sc = g.app.services.get('tunnels').scene(); const s = sc.signage.all().find((x) => x.id === 'notice:tn081'); g.game.player.teleport(s.x + s.nx * 1.6, s.z + s.nz * 1.6, sc.collider, sc.groundAt(s.x + s.nx, s.z + s.nz)); g.look(Math.atan2(s.nx, s.nz), 0.05, 2.2); });
  await shot('tunnel-entrance-notice', 1500);
  const notice = await ev(() => {
    const g = window.__game; const it = [...g.game.interactions.all()].filter((i) => i.kind === 'tunnel-notice');
    if (!it.length) return { n: 0, scene: g.getState().scene, st: g.tunnels.state(), kinds: [...new Set([...g.game.interactions.all()].map((i) => i.kind))] };
    const p = g.game.state.pos; it.sort((a, b) => Math.hypot(a.x - p[0], a.z - p[2]) - Math.hypot(b.x - p[0], b.z - p[2]));
    g.teleport(it[0].x, it[0].z); g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]);
    const f = g.game.interactions.focus; g.interact(); const c = g.app.services.get('infoCard').current;
    return { n: it.length, focus: f && f.prompt, card: c && { title: c.title, body: c.body, facts: c.facts.map((x) => x.title + '|' + x.sourceUrl), note: c.note } };
  });
  check('entrance notice: disclaimer + verified six-mile fact', notice.n === 79 && notice.focus === 'Read the notice' && !!notice.card && /imagin/i.test(notice.card.title) && /imaginative approximation/i.test(notice.card.body[0]) && notice.card.facts.length === 1 && /https:\/\//.test(notice.card.facts[0]) && /invented for the game/.test(notice.card.note), notice);
  await shot('tunnel-notice-card', 300); await ev(() => window.__game.tunnels.closeCard());
  // survey map is modal: input is blocked while it is up, and Esc closes the map WITHOUT opening the main menu
  await page.locator('[data-testid=tunnel-chip] button', { hasText: 'Survey map' }).click(); await sleep(500);
  const map1 = await ev(() => ({ open: window.__game.tunnels.state().mapOpen, input: window.__game.getState().inputEnabled }));
  await page.keyboard.press('Escape'); await sleep(500);
  const map2 = await ev(() => ({ open: window.__game.tunnels.state().mapOpen, input: window.__game.getState().inputEnabled, menu: window.__game.getState().gameplay.menuOpen }));
  check('survey map blocks input; Esc closes it and not the game', map1.open && !map1.input && !map2.open && map2.input && !map2.menu, [map1, map2]);
  const nodes = await ev(() => window.__game.tunnels.listNodes());
  const junction = nodes.find((n) => n.kind === 'junction' && /Trunk/.test(n.label || '')) || nodes.find((n) => n.kind === 'junction');
  const chamber = nodes.find((n) => n.kind === 'chamber');
  const goNode = async (n, name, pitch = 0.15, dist = 3.6, yawAdd = 0) => {
    const r = await ev((id) => { const g = window.__game; const ok = g.tunnels.goToNode(id); return { ok, s: g.getState() }; }, n.id);
    await sleep(1200);
    await look(r.s.yaw + yawAdd, pitch, dist); await shot(name, 1800);
    const s = await state();
    return { ok: r.ok, y: s.position.y, gy: s.groundY, scene: s.scene, st: await ev(() => window.__game.tunnels.state()) };
  };
  const j = await goNode(junction, 'tunnel-junction');
  check('tunnel junction', j.ok && j.scene === 'tunnels:ucla' && Math.abs(j.y - j.gy) < 0.01 && j.st.stats.loaded > 0, { j, junction });
  // a trunk: midway along a long procedural trunk segment
  const trunk = await ev(() => {
    const g = window.__game, sc = g.app.services.get('tunnels').scene();
    const seg = sc.layout.segs.filter((s) => s.seg.role === 'trunk').sort((a, b) => b.seg.length - a.seg.length)[0];
    const pts = seg.seg.points, a = pts[0], b = pts[1], mx = a[0] + (b[0] - a[0]) * 0.5, mz = a[1] + (b[1] - a[1]) * 0.5;
    g.tunnels.goToNode(seg.seg.a);
    g.game.player.groundY = sc.groundAt(mx, mz); g.game.player.teleport(mx, mz, sc.collider, sc.groundAt(mx, mz)); sc.prebuildAround(mx, mz);
    const yaw = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1])); g.look(yaw, 0.1, 3.6);
    return { name: seg.seg.name, len: seg.seg.length, y: g.getState().position.y };
  });
  await shot('tunnel-trunk', 2500);
  check('tunnel trunk', trunk.len > 30 && trunk.y < -2, trunk);
  const c = await goNode(chamber, 'tunnel-chamber', 0.3, 5, 0.6);
  check('tunnel chamber', c.ok && Math.abs(c.y - c.gy) < 0.01, c);
  const mini = await ev(() => { const cv = document.getElementById('minimap'); const g2 = cv.getContext('2d'); const d = g2.getImageData(0, cv.height - 8, cv.width, 4).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 40 && d[i + 1] < 40) dark++; return { dark, w: cv.width }; });
  check('minimap shows the underground schematic', mini.dark > mini.w, mini);
  // stamps: walk to a pedestal and press E; the rest through the helper
  const stamp = await ev(() => {
    const g = window.__game, list = g.tunnels.listStamps(), s0 = list[0];
    g.tunnels.goToNode(s0.nodeId); const sc = g.app.services.get('tunnels').scene();
    g.game.player.teleport(s0.x + 0.9, s0.z + 0.4, sc.collider, sc.groundAt(s0.x, s0.z)); g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]);
    const f = g.game.interactions.focus; g.interact();
    const facts = g.app.services.get('facts');
    const r = { focus: f && f.prompt, after: g.tunnels.listStamps()[0].collected, almanac: facts ? facts.almanac.hasStamp('tunnel', s0.id) : 'no facts service' };
    for (const s of list.slice(1)) g.tunnels.collectStamp(s.id);
    r.all = g.tunnels.listStamps().filter((x) => x.collected).length;
    r.almanacAll = facts ? list.filter((s) => facts.almanac.hasStamp('tunnel', s.id)).length : 'no facts service';
    return r;
  });
  info.stamp = stamp;
  check('stamp pedestal -> facts stamp', /Stamp your sheet/.test(stamp.focus || '') && stamp.after === true && stamp.all === 14 && (stamp.almanac === true || stamp.almanac === 'no facts service') && (stamp.almanacAll === 14 || stamp.almanacAll === 'no facts service'), stamp);
  await shot('tunnel-stamp-pedestal', 1200);
  // every node can be stood on
  if (!QUICK) {
    const all = await ev(() => { const g = window.__game, bad = []; for (const n of g.tunnels.listNodes()) { if (!g.tunnels.goToNode(n.id)) { bad.push(n.id); continue; } const s = g.getState(); const sc = g.app.services.get('tunnels').scene(); if (!Number.isFinite(s.position.y) || !sc.layout.insideWalkable(s.position.x, s.position.z)) bad.push(`${n.id}:off`); } return { bad, st: g.tunnels.state().stats }; });
    check('goToNode: all 164 nodes are standable', all.bad.length === 0, all);
  }
  // up through a basement door: Royce Hall
  const boDoor = await ev((id) => { const g = window.__game; const node = g.tunnels.buildingDoors()[id]; const ok = g.tunnels.exitVia(node); const s = g.getState(); return { node, ok, scene: s.scene, interior: s.interior, floor: s.floor, floors: s.indoor.floors, focus: null, st: g.tunnels.state().inside, cam: s.camera.dist }; }, ROYCE);
  check('exit via a basement door -> that building, lowest floor', boDoor.ok && boDoor.scene === `interior:${ROYCE}` && boDoor.interior === ROYCE && boDoor.floor === boDoor.floors[0] && boDoor.st === false, boDoor);
  const hatch = await ev(() => { const g = window.__game; g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]); const f = g.game.interactions.focus; return { prompt: f && f.prompt, kind: f && f.kind }; });
  check('player stands at the tunnel hatch', hatch.kind === 'int:portal' && /Utility tunnels \(imagined layout\)/.test(hatch.prompt), hatch);
  await look(-Math.PI / 2, 0.15, 3.6); await shot('tunnel-hatch-in-royce');
  const again = await ev(() => { const g = window.__game; g.interact(); const s = g.getState(); return { scene: s.scene, interior: s.interior }; });
  check('E at the hatch goes down again', again.scene === 'tunnels:ucla' && again.interior === 'tunnels', again);
  // dorm hatch: Dykstra
  const dormHatch = await ev(() => { const g = window.__game; const node = g.tunnels.buildingDoors()['way/422876544']; const ok = g.tunnels.exitVia(node); const s = g.getState(); g.game.interactions.update(g.game.state.pos[0], g.game.state.pos[2]); const f = g.game.interactions.focus; return { ok, node, scene: s.scene, floor: s.floor, links: s.indoor.alt && s.indoor.alt.links, focus: f && f.prompt }; });
  check('exit via the Dykstra door -> dorm lobby at the hatch', dormHatch.ok && dormHatch.scene === 'dorm:dykstra-hall' && dormHatch.floor === 1 && dormHatch.links.includes(`tunnel:${dormHatch.node}`) && /Utility tunnels/.test(dormHatch.focus || ''), dormHatch);
  await look(Math.PI, 0.2, 4.2); await shot('tunnel-hatch-in-dykstra-lobby');
  const viaDorm = await ev(() => { const g = window.__game; g.interact(); const s = g.getState(); return s.scene; });
  check('dorm hatch goes down', viaDorm === 'tunnels:ucla', viaDorm);
  // up to the surface through a stair, and through a portal
  const up = await ev((n) => { const g = window.__game; const ok = g.tunnels.exitVia(n.id); const s = g.getState(); return { ok, scene: s.scene, interior: s.interior, d: Math.hypot(s.position.x - n.x, s.position.z - n.z), y: s.position.y, gy: s.groundY, world: g.app.world().groundAt(s.position.x, s.position.z) }; }, stair);
  check('exit via a stair -> surface point on the ground', up.ok && up.scene === 'exterior:ucla' && up.interior === null && up.d < 4 && Math.abs(up.y - up.world) < 0.3, up);
  const portal = t0.surf.find((s) => s.accessKind === 'portal');
  const pr = await ev((n) => { const g = window.__game; const a = g.tunnels.enter(n.id); const s1 = g.getState(); const b = g.tunnels.exitVia(n.id); const s2 = g.getState(); return { a, b, y1: s1.position.y, scene2: s2.scene, d: Math.hypot(s2.position.x - n.x, s2.position.z - n.z) }; }, portal);
  check('OSM portal: in at grade and out again', pr.a && pr.b && pr.scene2 === 'exterior:ucla' && pr.d < 6, pr);
  // zone change while underground cleans up
  if (!QUICK) {
    const zc = await ev(async () => { const g = window.__game; g.tunnels.enter(); await g.setZone('rosebowl'); const s = g.getState(); const st = g.tunnels.state(); await g.setZone('ucla'); return { interior: s.interior, inside: st.inside, cam: s.camera.dist, zone: s.zone, back: g.getState().scene }; });
    check('zone change from the tunnels resets the state', zc.interior === null && zc.inside === false && zc.zone === 'rosebowl' && zc.back === 'exterior:ucla', zc);
  }

  // ---------------------------------------------------------------- multiplayer visibility (needs the game server)
  if (!OFFLINE) {
    const ctx2 = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    const p2 = await ctx2.newPage();
    p2.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message .*ReadPixels/.test(m.text())) errors.push(`p2: [${m.type()}] ${m.text()}`); });
    p2.on('pageerror', (e) => errors.push(`p2: pageerror ${e.message}`));
    await p2.goto(`${BASE}/?q=phone&aa=0&res=0.5`);
    await p2.evaluate(() => window.__game.ready);
    await p2.evaluate(() => window.__game.start('Bob', '#3bb273'));
    // two pages share the software renderer here (about 1 fps each): connecting, and a space change reaching the
    // other client, take much longer than on a real machine
    const waitFor = async (fn, ms = 90000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(500); } return false; };
    const vis = (p) => p.evaluate(() => window.__game.getState().counts.remoteVisible);
    check('two players online', await waitFor(async () => (await state()).net.status === 'online' && (await p2.evaluate(() => window.__game.getState().net.status)) === 'online'));
    // same dorm, same floor -> visible; other floor -> hidden
    await ev(() => window.__game.dorms.enterRoom('dykstra-hall', '302'));
    await p2.evaluate(() => window.__game.dorms.enterRoom('dykstra-hall', '304'));
    check('dorm: same floor -> players see each other', await waitFor(async () => (await vis(page)) === 1 && (await vis(p2)) === 1), [await vis(page), await vis(p2)]);
    await look((await state()).yaw + Math.PI, 0.3, 3); await shot('dorm-two-players-same-floor', 1500);
    await p2.evaluate(() => window.__game.setFloor(5));
    check('dorm: different floors -> hidden', await waitFor(async () => (await vis(page)) === 0 && (await vis(p2)) === 0), [await vis(page), await vis(p2)]);
    // dorm interior vs the classroom wing of the same building are separate spaces
    await ev((id) => { window.__game.enterBuilding(id); }, SPROUL);
    await p2.evaluate(() => { window.__game.enterRoom('CARNESL-218'); window.__game.leaveRoom(); window.__game.setFloor(1); });
    await sleep(1500);
    check('dorm lobby vs classroom wing of the same building -> hidden', (await vis(page)) === 0 && (await vis(p2)) === 0, [await vis(page), await vis(p2)]);
    // the tunnels are one shared space
    await ev(() => window.__game.tunnels.enter('tn081'));
    await p2.evaluate(() => window.__game.tunnels.enter('tn081'));
    check('tunnels: players see each other', await waitFor(async () => (await vis(page)) === 1 && (await vis(p2)) === 1), [await vis(page), await vis(p2)]);
    const srv = await p2.evaluate(() => { const g = window.__game; const me = g.game.state.playerId; const other = [...g.game.state.players.values()].find((x) => x.id !== me); return other && { interior: other.interior, room: other.room, y: other.p[1] }; });
    check('server relays interior "tunnels"', !!srv && srv.interior === 'tunnels' && srv.room === null && srv.y < -3, srv);
    await shot('tunnel-two-players', 1500);
    await p2.evaluate(() => window.__game.tunnels.exitVia('tn081'));
    check('tunnels vs surface -> hidden', await waitFor(async () => (await vis(page)) === 0), { visible: await vis(page), other: await p2.evaluate(() => { const g = window.__game, me = g.game.state.playerId; const o = [...g.game.state.players.values()].find((x) => x.id !== me); return { self: { interior: g.game.state.interior, y: Math.round(g.game.state.pos[1]) }, other: o && { interior: o.interior, y: Math.round(o.p[1]) } }; }) });
    // a classroom is its own room (Royce Hall 362: Boelter 3420 no longer opens)
    await ev((room) => { window.__game.tunnels.exitVia('tn081'); window.__game.enterRoom(room); }, ROOM);
    await p2.evaluate((room) => window.__game.enterRoom(room), ROOM);
    check('Royce 362: players in the room see each other', await waitFor(async () => (await vis(page)) === 1 && (await vis(p2)) === 1), [await vis(page), await vis(p2)]);
    await p2.evaluate(() => window.__game.leaveRoom());
    check('the room vs the corridor -> hidden', await waitFor(async () => (await vis(page)) === 0), await vis(page));
    await ev(() => window.__game.exitBuilding());
    await ctx2.close();
  }

  // ---------------------------------------------------------------- leak check: enter / exit cycles
  if (CYCLES > 0) {
    // 20 different cycles (an enterable building, a classroom, a dorm room, Royce 362, tunnels down + up) are repeated: the first
    // pass fills the bounded caches (exterior streaming around each door, shared prototypes, sign atlases), every
    // later pass must leave renderer.info.memory exactly where it was. Memory is read at a fixed spot outdoors.
    const leak = await ev(async ([n, room]) => {
      const g = window.__game;
      const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
      const settle = async () => { const z = g.campus.zone.spawn; g.teleport(z[0], z[1]); for (let i = 0; i < 12; i++) await frame(); return g.sweep.memory(); };
      const blds = g.sweep.buildings(), dorms = g.sweep.dorms(), rooms = g.sweep.classrooms(), nodes = g.tunnels.listNodes().filter((x) => x.kind === 'access');
      const bad = [];
      const cycle = (i) => {
        g.enterBuilding(blds[(i * 37) % blds.length]); g.setFloor(2); g.exitBuilding();
        g.enterRoom(rooms[(i * 53) % rooms.length]); g.leaveRoom(); g.exitBuilding();
        const d = dorms[i % dorms.length]; g.sweep.enterDormRoom(d.dormId, d.rooms[(i * 7) % d.rooms.length]); g.exitBuilding();
        g.enterRoom(room); g.exitBuilding();
        const nd = nodes[i % nodes.length]; g.tunnels.enter(nd.id); g.tunnels.exitVia(nd.id); if (g.getState().interior) g.exitBuilding();
        const s = g.getState(); if (s.scene !== 'exterior:ucla' || s.interior || s.room || s.floor !== null) bad.push([i, s.scene, s.interior, s.room]);
      };
      const PASS = 20, passes = Math.max(2, Math.round(n / PASS));
      const mem = [];
      for (let p = 0; p < passes; p++) {
        for (let i = 0; i < PASS; i++) { cycle(i); if (i % 5 === 4) await frame(); }
        mem.push(await settle()); // after every pass (see the check below)
      }
      return { cycles: passes * PASS, entersAndExits: passes * PASS * 5, mem, bad: bad.slice(0, 5) };
    }, [CYCLES, ROOM]);
    info.leak = leak;
    // A leak is growth PER CYCLE: memory is read after every pass of 20 cycles, and the LOWEST reading of the last three
    // passes may not be more than WOBBLE above the lowest of passes 2-4 (passes 0-1 fill the bounded caches; the
    // exterior also finishes streaming in during them). Since only fleshed-out interiors open, the cycles pop up at
    // tunnel exits all over campus and the readings swing by +-20 from pass to pass with no trend (probe of 10 passes:
    // 903, 918, 916, 913, 894, 925, 892, 926, 892; the same on the tree before main's map-loader merge), which a
    // first-vs-last difference of 8 cannot tell from a leak. Half a leaked object per cycle is +10 per pass: the lows
    // of the late window would sit 50+ above the early ones.
    const lowest = (from, to, k) => Math.min(...leak.mem.slice(from, to).map((m) => m[k]));
    const n = leak.mem.length, early = [2, 5], late = [n - 3, n];
    const d = (k) => lowest(late[0], late[1], k) - lowest(early[0], early[1], k), WOBBLE = 8;
    const first = leak.mem[0], last = leak.mem[n - 1];
    info.leakLows = { geometries: d('geometries'), textures: d('textures') };
    check(`no leaks over ${leak.cycles} cycles = ${leak.entersAndExits} enter/exit round trips (building, classroom, dorm, Royce 362, tunnels)`, leak.bad.length === 0 && d('geometries') < WOBBLE && d('textures') < WOBBLE && last.scenes === first.scenes && last.interactables === first.interactables && last.programs - first.programs <= 1 && n >= 8, { lows: info.leakLows, leak });
  }
  // the camera pull-in of interiors / tunnels is undone on the way out (the look() calls above set it on purpose)
  const camBack = await ev(() => { const g = window.__game; g.look(0, 0.3, 7); g.dorms.enter('dykstra-hall'); const a = g.getState().camera.dist; g.exitBuilding(); const b = g.getState().camera.dist; g.tunnels.enter(); const c = g.getState().camera.dist; g.tunnels.exitVia('tn081'); return { a, b, c, d: g.getState().camera.dist }; });
  check('camera distance pulled in indoors and restored outdoors', camBack.a <= 4.6 && camBack.b === 7 && camBack.c <= 3.6 && camBack.d === 7, camBack);
  const end = await state();
  info.draw = end.counts;

  check('no console errors/warnings', errors.length === 0, errors.slice(0, 12));
  const fails = Object.entries(checks).filter(([, v]) => v !== 'ok');
  console.log(JSON.stringify({ mode: MODE, total: Object.keys(checks).length, failed: fails.length, fails, errors: errors.slice(0, 20), info }, null, 1));
  await browser.close();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('E2E CRASHED', e); process.exit(2); });
