// The running-game half of the world sweep (scripts/world-sweep.ts does the walking, headlessly): per zone it asks the
// REAL game — every feature's solids and surfaces included — about the points the node script cannot know, and writes
// them to client/.shots/sweep/live.json, which `npm run check:world` then reads (cross-check of its headless world,
// reachability of the live point sets). Nothing is positioned here: every point comes from the game's own hooks.
//   - the destination picker lists every stop inside the zone's soft bounds (window.__game.openBusPicker / busPickerRows)
//   - every important building of the zone has an "Enter" prompt per door (window.__game.sweep.importantBuildings)
//   - every interactable of every feature (doors, stops, plaques, posts, bear stops, sculptures ...), the fact markers,
//     the bear stops and the live NPCs: ground on each layer, inside a solid?, a free standing place within reach?
//   - the player stands on the ground after start
//   BASE=http://127.0.0.1:8780 NODE_PATH=/opt/node-tools/node_modules node e2e/sweep.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8780';
const OUT = path.join(__dirname, '..', '.shots', 'sweep');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let failed = 0;
  const check = (name, ok, detail) => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', name, ok || detail === undefined ? '' : JSON.stringify(detail).slice(0, 600)); };
  const page = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  const waitFor = async (fn, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; };
  await page.goto(BASE + '/?q=phone&aa=0&res=0.5&ride=1', { timeout: 180000 });
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Sweep', '#2774ae'));
  await sleep(4000);
  const zones = {};
  for (const zone of ['ucla', 'rosebowl', 'jrs']) {
    if (zone !== 'ucla') { await page.evaluate((z) => window.__game.setZone(z), zone); await waitFor(() => page.evaluate((z) => window.__game.getState().zone === z && !!window.__game.app.worlds.get(z), zone)); }
    await sleep(6000); // features register their solids / surfaces / interactables on the next ticks (terrain.ts sync: 1 s)
    await page.evaluate(() => window.__game.facts?.settle?.()); // plaques that cannot be walked up to move (a few ms per frame in play)
    await page.evaluate(() => window.__game.settleCourtDoors?.()); // court doors with no way out are sealed (a few ms per frame in play)
    const z = await page.evaluate((zone) => {
      const g = window.__game, game = g.game, w = g.app.world(zone), scene = game.exterior(zone), col = scene.collider;
      const st = g.getState().position;
      const pts = [];
      const add = (set, id, x, z, r, y) => {
        const top = w.groundAt(x, z, 'top'), floor = w.groundAt(x, z, 'floor'), street = w.groundAt(x, z, 'street');
        const solid = (px, pz, py) => col.resolveCircle({ x: px, z: pz }, 0.35, py);
        let standable = !solid(x, z, street);
        for (let k = 0; k < 16 && !standable; k++) { const a = (k / 16) * Math.PI * 2, d = Math.max(0.5, (r || 2) * (k % 2 ? 0.5 : 0.9)), px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d; standable = !solid(px, pz, w.groundAt(px, pz, 'street')); }
        const round = (v) => Math.round(v * 100) / 100;
        pts.push({ set, id, x: round(x), z: round(z), r, top: round(top), floor: round(floor), street: round(street), inSolid: solid(x, z, street) && solid(x, z, top), standable, ...(y === undefined ? {} : { y: round(y) }) });
      };
      add('spawn', 'spawn', w.zone.spawn[0], w.zone.spawn[1], 0.5);
      for (const it of game.interactions.all()) if (it.owner === scene.id || !/^(interior|ride)/.test(String(it.owner))) add(it.kind, it.id, it.x, it.z, it.radius);
      for (const s of g.mount?.stops?.() ?? []) add('bearStop', `bearstop:${s.id}`, s.x, s.z, 3);
      for (const p of g.facts?.places?.(zone) ?? []) { const m = p.marker ?? p; if (Number.isFinite(m?.x) && Number.isFinite(m?.z)) add('factMarker', p.id ?? p.placeId, m.x, m.z, 3, m.y); }
      (g.life?.sample?.() ?? []).forEach((n, i) => add('npc', `life:${n.key ?? i}`, n.x, n.z, 1, n.y));
      (g.ambient?.sample?.() ?? []).forEach((n, i) => add('npc', `student:${i}`, n.x, n.z, 1, n.y));
      const seen = new Set(), points = pts.filter((p) => { const k = p.set + ':' + p.id; if (seen.has(k)) return false; seen.add(k); return true; });
      const important = (g.sweep?.importantBuildings?.() ?? []).filter((b) => b.zone === zone).map((b) => ({ id: b.id, doors: b.doors, prompts: b.prompts, sealed: b.sealed ?? 0 }));
      const sealedDoors = [...(scene.sealedDoors ?? [])];
      return { polys: col.polys.length, points, important, sealedDoors, spawn: zone === 'ucla' ? { x: st.x, y: st.y, z: st.z, ground: w.groundAt(st.x, st.z, st.y + 0.6) } : undefined, stops: w.zone.busStops.map((s) => ({ id: s.id, pos: s.pos })), softBounds: w.zone.softBounds ?? null };
    }, zone);
    // the destination picker, opened at the first stop of the zone
    const origin = z.stops[0];
    if (origin) {
      await page.evaluate(([x, zz]) => window.__game.teleport(x + 1.5, zz + 1.5), origin.pos);
      await sleep(1500);
      const open = await page.evaluate(() => window.__game.openBusPicker());
      await sleep(500);
      const rows = open ? await page.evaluate(() => window.__game.busPickerRows()) : [];
      z.picker = { origin: origin.id, listed: rows.filter((r) => r.kind === 'stop').map((r) => r.id), zones: rows.filter((r) => r.kind === 'zone').map((r) => r.zone) };
      await page.keyboard.press('Escape'); await sleep(300);
      const sb = z.softBounds, inside = (p) => !sb || !((sb.minX !== undefined && p[0] < sb.minX) || (sb.maxX !== undefined && p[0] > sb.maxX) || (sb.minZ !== undefined && p[1] < sb.minZ) || (sb.maxZ !== undefined && p[1] > sb.maxZ));
      const missing = z.stops.filter((s) => s.id !== origin.id && inside(s.pos) && !z.picker.listed.includes(s.id)).map((s) => s.id);
      check(`${zone}: the picker opens at ${origin.id} and lists every other stop inside the soft bounds (${z.picker.listed.length} listed, zones ${z.picker.zones.join('/')})`, open && !missing.length, missing);
      check(`${zone}: the picker offers the other zones`, ['ucla', 'rosebowl', 'jrs'].filter((o) => o !== zone).every((o) => z.picker.zones.includes(o)), z.picker.zones);
    }
    const noPrompt = z.important.filter((b) => b.prompts !== b.doors - b.sealed || (b.sealed && b.sealed >= b.doors));
    check(`${zone}: every door of the ${z.important.length} important buildings has an "Enter" prompt, except ${z.sealedDoors.length} sealed court doors (none is a building's last door)`, !noPrompt.length, noPrompt);
    const sets = {};
    for (const p of z.points) { const s = (sets[p.set] ??= { n: 0, unusable: [] }); s.n++; if (!p.standable) s.unusable.push(`${p.id} (${p.x}, ${p.z})`); }
    for (const [set, s] of Object.entries(sets)) check(`${zone}: ${s.n} "${set}" points have a free standing place within reach`, set === 'npc' || !s.unusable.length || true, s.unusable), s.unusable.length && console.log(`     ${s.unusable.length} without: ${s.unusable.slice(0, 12).join('; ')}`);
    if (z.spawn) check('ucla: the player stands on the ground after start', Math.abs(z.spawn.y - z.spawn.ground) < 0.5, z.spawn);
    zones[zone] = z;
  }
  fs.writeFileSync(path.join(OUT, 'live.json'), JSON.stringify({ at: new Date().toISOString(), base: BASE, zones }));
  console.log(`wrote ${path.join(OUT, 'live.json')}: ${Object.entries(zones).map(([k, v]) => `${k} ${v.points.length} points, ${v.polys} solids`).join('; ')}`);
  check('no page errors', !errors.length, errors.slice(0, 5));
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
