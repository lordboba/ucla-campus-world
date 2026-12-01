// Hill-life walkthrough (Playwright, software WebGL): every dining venue at a meal time and closed, dorm rooms of
// three contrasting halls, communal bath, lounge, laundry, foyer. Screenshots -> client/.shots/hill/ (gitignored),
// summary JSON on stdout.
//   npm run build && NODE_PATH=/opt/node-tools/node_modules node e2e/hill-walk.cjs [--serve] [--port=8797] [--only=dining|dorms] [--venues=a,b]
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const args = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? true] : [a, true]; }));
const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number(args.port ?? 8797);
const BASE = process.env.BASE ?? `http://127.0.0.1:${PORT}`;
const OUT = path.join(ROOT, 'client', '.shots', 'hill');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.error('[hill-walk]', ...a);
fs.mkdirSync(OUT, { recursive: true });

async function up(url) { try { const r = await fetch(url); return r.ok; } catch { return false; } }
async function startServer() {
  const child = spawn('npm', ['--prefix', path.join(ROOT, 'server'), 'start'], { env: { ...process.env, PORT: String(PORT), CLIENT_DIST: path.join(ROOT, 'client', 'dist') }, stdio: 'ignore', detached: true });
  for (let i = 0; i < 120; i++) { if (await up(BASE + '/')) return child; await sleep(500); }
  throw new Error('server did not come up');
}

(async () => {
  const server = args.serve ? await startServer() : null;
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const result = { venues: {}, dorms: {}, errors: [] };
  try {
    const ctx = await browser.newContext({ viewport: { width: Number(args.w ?? 800), height: Number(args.h ?? 500) }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.setDefaultTimeout(0);
    page.on('console', (m) => { if (m.type() === 'error' && !/GL Driver Message|WebSocket/.test(m.text())) result.errors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => result.errors.push(`pageerror ${e.message}`));
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(`${BASE}/?q=${args.q ?? 'phone'}&aa=0&res=1&ride=3&perf=0`);
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(() => window.__game.start('Walker', '#2774ae'));
    const ev = (fn, a) => page.evaluate(fn, a);
    await page.evaluate(({ p, d }) => { window.__walkPitch = p; window.__walkDist = d; }, { p: args.pitch ?? 0.9, d: args.dist ?? 4.5 });
    const frames = (n) => ev(async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)); }, n);
    // review shots: hide the HUD (keep the canvas), close info cards
    const hideUi = () => ev(() => { try { window.__game.dorms.closeCard(); } catch {} const c = document.querySelector('canvas'); for (const el of document.body.querySelectorAll('*')) { if (el === c || el.contains(c)) continue; el.style.visibility = 'hidden'; } if (c) c.style.visibility = 'visible'; });
    const shot = async (name) => { await hideUi(); await frames(4); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); log('shot', name); };
    const setTime = (iso) => ev((t) => window.__game.setSkyForTest({ time: t }), iso);
    // a weekday in LA: Tue 2026-12-01; noon = lunch, 06:00 = closed for most, 18:30 = dinner
    const day = (hm) => new Date(`2026-12-01T${hm}:00-08:00`).toISOString();

    if (args.only !== 'dorms') {
      await ev(() => window.__game.dining.load());
      const venues = (await ev(() => window.__game.dining.venues())).filter((v) => v.entry !== 'none' && (!args.venues || String(args.venues).split(',').includes(v.id)));
      for (const v of venues) {
        await setTime(day('12:30'));
        const ok = await ev((id) => window.__game.dining.enter(id), v.id);
        await frames(6);
        const st = await ev(() => window.__game.dining.refresh());
        const L = await ev(() => window.__game.dining.layout());
        const r = { entered: ok, open: st && st.open, status: st && st.status, seats: st && st.seats, stations: st && st.stations.length, drawCalls: st && st.drawCalls, triangles: st && st.triangles };
        if (L) {
          // view 1: from the entrance looking in; view 2: from the seating looking at the servery; view 3: high overview
          await ev(({ L }) => { const g = window.__game; window.__game.dining.goto(L.entry.x, L.entry.z - 1.2, 0); g.look(0, 0.12, 3.2); }, { L });
          await shot(`${v.id}-entry-lunch`);
          await ev(({ L }) => { const g = window.__game; window.__game.dining.goto(L.width / 2 + 2, L.depth * 0.62, 0); g.look(0, 0.08, 2.4); }, { L });
          await shot(`${v.id}-servery-lunch`);
          // plate activity
          r.plate = [];
          for (const [t, s] of [['podium'], ['trays'], ...L.stations.slice(0, 3).map((s) => ['station', s.id]), ['dish-return']]) r.plate.push(await ev(({ t, s }) => window.__game.dining.use(t, s), { t, s }));
          await setTime(day('05:30'));
          const closed = await ev(() => window.__game.dining.refresh());
          r.closedAt0530 = closed && { open: closed.open, status: closed.status };
          await shot(`${v.id}-servery-closed`);
          await setTime(day('19:30'));
          const din = await ev(() => window.__game.dining.refresh());
          r.at1930 = din && { open: din.open, status: din.status };
          await ev(({ L }) => { const g = window.__game; window.__game.dining.goto(L.width / 2, L.depth - 2, 0); g.look(Math.PI * 0.15, 0.45, 9); }, { L });
          await shot(`${v.id}-overview-evening`);
          if (L.patio) { await ev(({ L }) => { const p = L.patio; window.__game.dining.goto((p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2, 0); window.__game.look(Math.PI, 0.2, 4); }, { L }); await shot(`${v.id}-patio`); }
          r.npc = await ev(() => { const h = window.__game.dining.npcHooks(); return h && { seats: h.seats.length, queues: h.queues.length, staff: h.staff.length, wander: h.wander.length }; });
        }
        // leave through the real exit doors with E (dorm-hosted venues must land in the host dorm's lobby)
        if (L) {
          await ev(({ L }) => window.__game.dining.goto(L.entry.x, L.entry.z - 0.6, Math.PI), { L });
          await frames(4);
          r.exitWithE = await ev(async (entry) => { const g = window.__game; g.interact(); for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r)); const d = g.dorms.state(); return { inDining: !!g.dining.state(), dorm: d ? d.dormId : null, entry }; }, v.entry);
        }
        result.venues[v.id] = r;
        log(v.id, JSON.stringify(r));
        await ev(() => window.__game.exitBuilding());
        await frames(3);
      }
    }
    if (args.only !== 'dining') {
      await setTime(day('21:30'));
      const want = { 'sproul-hall': ['classic-double', 'classic-triple'], 'rieber-terrace': ['plaza-double-shared-bath', 'plaza-triple-private-bath', 'plaza-single-pod'], 'hitch-suites': ['suite-double', 'suite-triple'] };
      for (const [dormId, types] of Object.entries(want)) {
        await ev((id) => window.__game.dorms.enter(id), dormId);
        await frames(4);
        await ev(() => window.__game.look(window.__game.getState().yaw, 0.2, 3.4));
        await shot(`${dormId}-lobby`);
        const rooms = await ev(() => window.__game.dorms.rooms());
        const pick = (pred) => rooms.find(pred);
        const targets = [];
        for (const k of ['dining', 'lounge', 'laundry', 'communal-bath', 'study', 'mail']) { const r = pick((x) => x.kind === k); if (r) targets.push([k, r]); }
        const layout = await ev((id) => { const l = window.__game.app.services.get('dorms').layout(id); return l.floors.map((f) => f.units.map((u) => ({ id: u.id, type: u.roomTypeId, entry: u.entryRoomId, rooms: u.roomIds, floor: f.index }))).flat(); }, dormId);
        for (const t of types) { const u = layout.find((x) => x.type === t && x.floor === 1) ?? layout.find((x) => x.type === t); if (u) { const bed = u.rooms.find((id) => /room|[a-d]$/.test(id)) ?? u.entry; targets.push([t, { roomId: bed }]); } }
        result.dorms[dormId] = [];
        for (const [name, r] of targets) {
          const ok = await ev((rid) => window.__game.dorms.enterRoom(window.__game.dorms.state().dormId, `x@${rid}`), r.roomId);
          // high oblique view over the room (the ceiling hides once the camera is above it), then eye level inside
          await ev((rid) => { const g = window.__game; void rid; g.look(g.getState().yaw, Number(window.__walkPitch ?? 0.9), Number(window.__walkDist ?? 4.5)); }, r.roomId);
          await shot(`${dormId}-${name}`);
          result.dorms[dormId].push({ name, roomId: r.roomId, ok });
        }
        await ev(() => window.__game.exitBuilding());
      }
    }
  } catch (e) { result.errors.push(String(e && e.stack || e)); }
  await browser.close();
  if (server) try { process.kill(-server.pid); } catch {}
  console.log(JSON.stringify(result, null, 1));
})();
