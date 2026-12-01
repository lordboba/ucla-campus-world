const { chromium } = require('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: 480, height: 300 } })).newPage();
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  await page.goto('http://127.0.0.1:8787/?aa=0&res=0.5', { timeout: 300000 });
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Geo', '#2774ae'));
  await page.evaluate(() => window.__game.setQuality('laptop'));
  console.log('groundAt', await page.evaluate(() => [186, 188, 190, 191, 192, 194, 200, 204, 208, 209, 210, 212].map((x) => `${x}:${window.__game.groundAt(x, 233.6).toFixed(2)}`).join(' ')));
  for (const [from, to, yaw, name] of [[184, 216, -Math.PI / 2, 'W->E'], [216, 184, Math.PI / 2, 'E->W']]) {
    await page.evaluate(([x, yw]) => { window.__game.teleport(x, 233.6); window.__game.look(yw, 0.25, 5); }, [from, yaw]);
    await sleep(1500);
    await page.keyboard.down('KeyW');
    const t0 = Date.now(); const tr = []; let anims = new Set();
    while (Date.now() - t0 < 16000) { await sleep(300); const s = await page.evaluate(() => { const g = window.__game.getState(); return [g.position.x, g.position.y, g.position.z, g.anim || '']; }); tr.push(s); anims.add(s[3]); if ((to > from && s[0] >= to - 1) || (to < from && s[0] <= to + 1)) break; }
    await page.keyboard.up('KeyW');
    const e = tr[tr.length - 1];
    console.log(name, 'end', e.slice(0, 3).map((v) => +v.toFixed(2)), 'anims', [...anims].join(','), 'minY', Math.min(...tr.map((q) => q[1])).toFixed(2), 'trace', JSON.stringify(tr.filter((_, i) => i % 4 === 0).map((q) => [+q[0].toFixed(1), +q[1].toFixed(2)])));
  }
  await browser.close();
})();
