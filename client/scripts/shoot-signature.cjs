// Screenshots every space of a signature interior.
//
//   NODE_PATH=/opt/node-tools/node_modules node scripts/shoot-signature.cjs <buildingKey> [--base URL] [--space id] [--w 640 --h 400]
//
// Needs a running client (default http://127.0.0.1:5173, i.e. `npm run dev`; or the game server on :8787).
// The demo fixture is key "_demo" (the page is opened with ?sigdemo so it is registered).
// For each space: teleport to a walkable point in it, take 4 views (N, E, S, W) plus one looking up,
// and save PNGs to client/.shots/signature/<key>/<nn>-<space>-<view>.png, with index.json
// (validation report, scene stats, per-space HUD label and draw calls).

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const key = args.find((a) => !a.startsWith('--')) || '_demo';
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const BASE = opt('base', process.env.BASE || 'http://127.0.0.1:5173');
const ONLY = opt('space', null);
const W = +opt('w', 640), H = +opt('h', 400);
const VIEWS = (opt('views', 'n,e,s,w,up')).split(',');
const HUD = args.includes('--hud'); // keep the HUD / toasts in the shots
const OUT = path.join(__dirname, '..', '.shots', 'signature', key);
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: W, height: H } })).newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /signature/i.test(m.text()))) errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await page.goto(`${BASE}/?aa=0&res=1&sigdemo=1`, { timeout: 120000 });
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Shooter', '#2774ae'));
  await page.waitForFunction(() => window.__game.signature && window.__game.signature.list().length > 0, null, { timeout: 60000 });
  const ok = await page.evaluate((k) => window.__game.signature.enter(k), key);
  if (!ok) { console.error(`could not enter "${key}"; registered:`, await page.evaluate(() => window.__game.signature.list())); process.exit(1); }
  await sleep(2500);
  if (!HUD) await page.addStyleTag({ content: '#ui > *:not(.int-chip) { visibility: hidden !important } .int-chip { opacity: 0.85 }' });
  const report = await page.evaluate(() => ({ validation: window.__game.signature.validate(), describe: window.__game.signature.describe() }));
  const spaces = (await page.evaluate(() => window.__game.signature.spaces())).filter((s) => !ONLY || s.id === ONLY);
  const index = { key, base: BASE, report, spaces: [] };
  let n = 0;
  for (const sp of spaces) {
    if (ONLY && sp.id !== ONLY) continue;
    const at = await page.evaluate((id) => window.__game.signature.goSpace(id), sp.id);
    if (!at) { index.spaces.push({ ...sp, error: 'no walkable point' }); continue; }
    const shots = [];
    for (const v of VIEWS) {
      const dir = { n: 'n', e: 'e', s: 's', w: 'w' }[v];
      // first-person camera at eye height (the avatar hides itself when the boom is under 1 m)
      await page.evaluate(() => window.__game.signature.look(window.__game.game.player.camYaw, 0.1, 0.6));
      if (v === 'up') await page.evaluate(() => window.__game.signature.view(window.__game.game.player.camYaw, 70));
      else await page.evaluate((d) => window.__game.signature.view(d, 6), dir);
      await sleep(900);
      const file = `${String(n).padStart(2, '0')}-${sp.id}-${v}.png`;
      await page.screenshot({ path: path.join(OUT, file) });
      shots.push(file);
    }
    await page.evaluate(() => window.__game.signature.view(null));
    const st = await page.evaluate(() => { const s = window.__game.getState(); return { label: s.indoorLabel, floor: s.floor, drawCalls: s.counts.drawCalls, triangles: s.counts.triangles, fps: s.fps, pos: s.position }; });
    index.spaces.push({ ...sp, at, shots, state: st });
    console.log(`${sp.id.padEnd(16)} ${String(st.label).padEnd(48)} draws ${st.drawCalls} tris ${st.triangles}`);
    n++;
  }
  index.errors = errors;
  fs.writeFileSync(path.join(OUT, ONLY ? `index-${ONLY}.json` : 'index.json'), JSON.stringify(index, null, 2));
  if (report.validation) console.log(`validation: ${report.validation.errors.length} errors, ${report.validation.warnings.length} warnings`);
  if (errors.length) console.log('console errors:\n  ' + errors.slice(0, 20).join('\n  '));
  console.log(`saved ${n} spaces to ${OUT}`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
