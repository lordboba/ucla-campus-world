const { chromium } = require('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ids = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: 480, height: 300 } })).newPage();
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await page.goto('http://127.0.0.1:8787/?aa=0&res=0.5', { timeout: 300000 });
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Walker', '#2774ae'));
  await page.evaluate(() => window.__game.setQuality('phone'));
  for (const id of ids) {
    const r = await page.evaluate((id) => {
      const g = window.__game, d = g.stairSpec(id), s = d.spec, a = s.run[0], b = s.run[1];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l;
      g.teleport(a[0] - tx * 1.5, a[1] - tz * 1.5);
      g.look(Math.atan2(-tx, -tz), 0.3, 4);   // yaw 0 = north (-z), PI/2 = west (-x)
      const e = s.run[s.run.length - 1];
      return { start: g.getState().position, top: [e[0], s.y1, e[1]], y0: s.y0, len: s.length, rail: s.railing };
    }, id);
    await page.keyboard.down('KeyW');
    let maxY = -1e9; const t0 = Date.now(); const trace = [];
    while (Date.now() - t0 < Math.max(8000, r.len * 900)) {
      await sleep(400);
      const p = (await page.evaluate(() => window.__game.getState().position));
      maxY = Math.max(maxY, p.y); trace.push([+p.x.toFixed(1), +p.y.toFixed(2), +p.z.toFixed(1)]);
      if (Math.hypot(p.x - r.top[0], p.z - r.top[2]) < 1.2) break;
    }
    await page.keyboard.up('KeyW');
    const end = trace[trace.length - 1];
    console.log(id, 'len', r.len.toFixed(1), 'y0', r.y0.toFixed(2), 'top', r.top.map((n) => +n.toFixed(2)).join(','), '-> end', end.join(','), 'dTop', Math.hypot(end[0] - r.top[0], end[2] - r.top[2]).toFixed(2), 'trace', JSON.stringify(trace.filter((_, i) => i % 3 === 0)));
    // rail push: stand mid-flight, walk sideways into the railed side
    if (r.rail.left || r.rail.right) {
      const side = await page.evaluate((id) => {
        const g = window.__game, s = g.stairSpec(id).spec, c = s.cum[s.cum.length - 1] / 2;
        let i = 1; while (s.cum[i] < c) i++;
        const a = s.run[i - 1], b = s.run[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), f = (c - s.cum[i - 1]) / l;
        const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f, tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l;
        const sgn = s.railing.right ? 1 : -1, rx = -tz * sgn, rz = tx * sgn;   // toward the railed side
        g.teleport(x, z); g.look(Math.atan2(-rx, -rz), 0.3, 4);
        return { x, z, rx, rz, hw: s.width / 2 };
      }, id);
      await page.keyboard.down('KeyW'); await sleep(2500); await page.keyboard.up('KeyW');
      const p = await page.evaluate(() => window.__game.getState().position);
      const lat = (p.x - side.x) * side.rx + (p.z - side.z) * side.rz;
      console.log('   rail push: lateral', lat.toFixed(2), 'half width', side.hw, lat < side.hw ? 'BLOCKED by rail (ok)' : 'NOT BLOCKED');
    }
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
