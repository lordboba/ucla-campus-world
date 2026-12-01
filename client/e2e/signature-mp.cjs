// Two players in signature interiors against the real game server (default http://127.0.0.1:8787):
// same space -> see each other (position agrees); other spaces of the same building follow the existing
// rule (net/remotePlayers.ts: same interior + same classroom room + |dy| < 3 m); classroom rooms are private.
//   NODE_PATH=/opt/node-tools/node_modules node e2e/signature-mp.cjs
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const OUT = path.join(__dirname, '..', '.shots', 'signature', 'mp');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const results = []; const errors = [];
  const open = async (name, color) => {
    const page = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    // no pointer lock in automated runs (see e2e/full.cjs: headless Chromium + pointer lock = a mouse-move storm)
    await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
    await page.goto(BASE + '/?aa=0&res=0.75');
    await page.evaluate(() => window.__game.ready);
    await page.evaluate(([n, c]) => window.__game.start(n, c), [name, color]);
    return page;
  };
  const st = (p) => p.evaluate(() => window.__game.getState());
  const waitFor = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(200); } return false; };
  const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(ok ? 'ok  ' : 'FAIL', name, detail ? JSON.stringify(detail) : ''); };
  const visible = async (p, want) => waitFor(async () => (await st(p)).counts.remoteVisible === want, 8000);
  const go = (p, id) => p.evaluate((s) => window.__game.signature.goSpace(s), id);

  const a = await open('Alice', '#e4572e');
  const b = await open('Bob', '#3bb273');
  check('both online', await waitFor(async () => (await st(a)).net.status === 'online' && (await st(b)).net.status === 'online', 15000));

  const cases = [
    // [building key, A space, B space, expected visible, why]
    ['powell', 'crossing', 'crossing', 1, 'same space (Main Reading Room)'],
    ['powell', 'crossing', 'reading_e', 1, 'adjoining wing of the same hall, same storey'],
    ['powell', 'crossing', 'rotunda', 1, 'different room, same storey (rule: storeys only)'],
    ['powell', 'crossing', 'stairhall', 0, 'stair hall 6 m below'],
    ['powell', 'crossing', 'hall3', 0, 'third floor'],
    ['royce', 'house', 'house', 1, 'same space (auditorium)'],
    ['royce', 'house', 'stage', 1, 'stage 1-2 m above the raked floor'],
    ['royce', 'house', 'balcony', 0, 'balcony 5+ m above'],
    ['kerckhoff', 'salon', 'salon', 1, 'same space (Grand Salon)'],
    ['kerckhoff', 'salon', 'lounge', 0, 'third floor above'],
  ];
  for (const [key, sa, sb, want, why] of cases) {
    for (const p of [a, b]) {
      const cur = (await st(p)).indoor?.signature?.key;
      if (cur !== key) await p.evaluate((k) => window.__game.signature.enter(k), key);
    }
    await waitFor(async () => (await st(a)).indoor?.signature?.key === key && (await st(b)).indoor?.signature?.key === key, 15000);
    const pa = await go(a, sa), pb = await go(b, sb);
    if (sa === sb && pa) await b.evaluate(([x, y, z]) => { const g = window.__game.game; g.player.teleport(x + 2, z, g.scenes.current.collider, y); }, [pa.x, pa.y, pa.z]);
    const okA = await visible(a, want), okB = await visible(b, want);
    let detail = { a: sa, b: sb, aSees: (await st(a)).counts.remoteVisible, bSees: (await st(b)).counts.remoteVisible };
    if (want === 1 && okA) {
      // goSpace() is a jump inside one interior: the server (relocation rules) ignores it until enough time has passed
      // to have walked it, and a standing client re-sends its state only once a second - so the remote avatar
      // arrives a moment later. Poll instead of sampling once.
      let bp = (await st(b)).position;
      await waitFor(async () => {
        const rp = await a.evaluate(() => { const g = window.__game.game.remotes.group.children.find((c) => c.visible); return g ? [g.position.x, g.position.y, g.position.z] : null; });
        bp = (await st(b)).position;
        detail.posError = rp ? +Math.hypot(rp[0] - bp.x, rp[1] - bp.y, rp[2] - bp.z).toFixed(2) : null;
        return detail.posError !== null && detail.posError < 1.5;
      }, 8000);
      if (sa === sb) {
        await a.evaluate(([x, z]) => { const p = window.__game.game.state.pos; window.__game.look(Math.atan2(-(x - p[0]), -(z - p[2])), 0.1, 5); }, [bp.x, bp.z]);
        await sleep(900);
        await a.screenshot({ path: path.join(OUT, `${key}-${sa}-sees-${sb}.png`) });
      }
    }
    check(`${key}: A in ${sa}, B in ${sb} -> ${want ? 'visible' : 'hidden'} (${why})`, okA && okB && (detail.posError ?? 0) < 1.5, detail);
  }
  // classroom rooms are private to their occupants
  await a.evaluate(() => window.__game.signature.enter('powell'));
  await b.evaluate(() => window.__game.signature.enter('powell'));
  await sleep(1000);
  await a.evaluate(() => window.__game.enterRoom('POWELL-270'));
  await waitFor(async () => (await st(a)).room === 'POWELL-270');
  await go(b, 'circ');
  check('powell: A in classroom 270, B in the circulation hall -> hidden', await visible(a, 0) && await visible(b, 0));
  await b.evaluate(() => window.__game.enterRoom('POWELL-270'));
  check('powell: both in classroom 270 -> visible', await visible(a, 1) && await visible(b, 1));
  await a.screenshot({ path: path.join(OUT, 'powell-270-together.png') });
  // one inside, one outside
  await b.evaluate(() => window.__game.exitBuilding());
  await waitFor(async () => (await st(b)).interior === null);
  await a.evaluate(() => window.__game.leaveRoom());
  check('powell: A inside, B outside -> hidden', await visible(a, 0) && await visible(b, 0));
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ results, errors }, null, 1));
  const bad = results.filter((r) => !r.ok);
  console.log(bad.length ? `${bad.length} FAILED` : 'ALL OK', errors.length ? errors : '');
  await browser.close();
  process.exitCode = bad.length ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(2); });
