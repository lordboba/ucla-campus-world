// campus-life playtest: phone preset, small viewport, software WebGL (slow). Teleports to five places at four
// pinned times of day (test-only clock hook __game.life.setClockForTest), takes screenshots, records NPC counts,
// draw calls and checks that every NPC stands on the ground and outside building footprints.
// Usage: npm start (server on :8787, built client) then NODE_PATH=/opt/node-tools/node_modules node e2e/life.cjs [q] [places] [hours]
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const Q = process.argv[2] || 'phone';
const SHOTS = path.join(__dirname, '..', '.shots', 'life'); fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PLACES = { bruinwalk: [-60, 8, Math.PI / 2], cos: [150, 262, 0.6], royce: [168, -150, 0], hill: [-575, 40, Math.PI / 2], med: [-112, 575, Math.PI / 2], booths: [-71, 5, 0], drake: [-394, -175, 0], kaufman: [-9, -170, 0] };
const HOURS = [8.85, 12.5, 18.2, 23];
(async () => {
  const want = (process.argv[3] || Object.keys(PLACES).join(',')).split(',');
  const hours = process.argv[4] ? process.argv[4].split(',').map(Number) : HOURS;
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 800, height: 500 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await page.goto(`${BASE}/?q=${Q}&aa=0&res=0.6&perf=0`);
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Tester', '#2774ae'));
  await sleep(4000);
  const out = [];
  for (const name of want) {
    const [x, z, yaw] = PLACES[name];
    for (const hr of hours) {
      await page.evaluate(([x, z, yaw, hr]) => { window.__game.teleport(x, z); window.__game.look && window.__game.look(yaw); window.__game.life.setClockForTest(hr, 3); window.__game.setSkyForTest && window.__game.setSkyForTest({ time: Date.UTC(2026, 11, 2, 8) + hr * 3600e3, weather: 'clear' }); window.__game.ambient && window.__game.ambient.setClockForTest(hr); }, [x, z, yaw, hr]);
      let st = null;
      for (let i = 0; i < 40; i++) { await sleep(500); st = await page.evaluate(() => window.__game.life.stats()); if (st && st.live > 0 && i > 6) break; }
      await page.evaluate(() => window.__game.life.say());
      await sleep(2500);
      const sample = await page.evaluate(() => window.__game.life.sample());
      const gs = await page.evaluate(() => window.__game.getState());
      const bad = sample.filter((n) => n.inside || Math.abs(n.y - n.ground) > 0.2 && n.activity !== 'skate');
      const bubbles = await page.evaluate(() => window.__game.life.bubbles());
      const file = `${Q}-${name}-${String(hr).replace('.', '_')}.png`;
      await page.screenshot({ path: path.join(SHOTS, file), timeout: 180000 });
      const rec = { place: name, hour: hr, live: st && st.live, simulated: st && st.simulated, drawn: st && st.drawn, lifeCalls: st && st.drawCalls, frameCalls: gs.counts.drawCalls, fps: gs.fps, frameMs: gs.frameMs, census: st && st.censusMs, pose: st && st.frameMs, activities: st && st.activities, bad: bad.length, bubbles, file };
      console.log(JSON.stringify(rec));
      out.push(rec);
    }
  }
  console.log('CLUBS', JSON.stringify(await page.evaluate(() => window.__game.life.clubs())));
  console.log('ERRORS', JSON.stringify(errors.slice(0, 20)));
  fs.writeFileSync(path.join(SHOTS, `report-${Q}.json`), JSON.stringify({ out, errors }, null, 1));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
