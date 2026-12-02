// Film the shots of promo/shots.json in the real game (window.__game.film, client/src/debug/film.ts).
//
//   BASE=http://127.0.0.1:<port> NODE_PATH=<playwright> node promo/film.cjs [--only a,b] [--preview] [--headed]
//
// Full run: promo/out/frames/<shot id>/00001.jpg ... at 30 fps, 1920x1080.
// --preview: render every frame but save only the first, middle and last ones to promo/out/preview/<id>-{0,1,2}.jpg.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const BASE = process.env.BASE;
if (!BASE) { console.error('set BASE to a running game server (.claude/skills/verify-ucla-campus-world/bin/launch)'); process.exit(64); }
const args = process.argv.slice(2);
const flag = (k) => args.includes(k);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const preview = flag('--preview');
const only = opt('--only')?.split(',');
const FPS = 30, W = 1920, H = 1080;
const OUT = path.join(__dirname, 'out');

const spec = JSON.parse(fs.readFileSync(path.join(__dirname, 'shots.json'), 'utf8'));
const shots = spec.shots.filter((s) => !s.skip && (!only || only.includes(s.id)));
// one zone change per group: film the shots zone by zone, keeping the file's order inside a zone
const order = ['ucla', 'rosebowl', 'jrs'];
shots.sort((a, b) => order.indexOf(a.zone) - order.indexOf(b.zone));

const saveJpeg = (file, dataUrl) => fs.writeFileSync(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));

(async () => {
  // full Chromium in new headless mode renders on the Mac's GPU through ANGLE/Metal (the headless shell is software only)
  const browser = await chromium.launch({ channel: 'chromium', headless: !flag('--headed'), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  page.on('crash', () => console.error('page crashed'));
  await page.goto(`${BASE}/?q=desktop&ao=0&dynres=0&res=1&students=220&crowd=14000&draw=${spec.drawDistance ?? 1600}${process.env.EXTRA ?? ""}`);
  await page.evaluate(() => window.__game.ready);
  await page.evaluate(() => window.__game.start('Film'));
  await page.waitForTimeout(3000);
  console.log('renderer:', await page.evaluate(() => {
    const gl = window.__game.game.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
  }));
  await page.evaluate((fps) => window.__game.film.begin(fps), FPS);

  for (const s of shots) {
    const t0 = Date.now();
    const len = s.ref[1] - s.ref[0];
    await page.evaluate(async ({ s, sky }) => {
      const g = window.__game;
      if (g.getState().zone !== s.zone) await g.setZone(s.zone);
      g.setSkyForTest({ time: s.time ?? sky.time, weather: 'clear' });
      g.ambient.setClockForTest(s.hour ?? sky.hour);
      g.ambient.setGameDayForTest(!!s.gameDay);
    }, { s, sky: spec.sky });
    await page.evaluate((s) => {
      // "field": true -> keys in Rose Bowl field metres: x across the field, z along it, y above the grass, origin midfield
      if (s.field) {
        const st = window.__game.roseBowl.stadium, f = st.model.f;
        s = { ...s, origin: [f.cx, st.baseY, f.cz], basis: { x: [f.wx, f.wz], z: [f.lx, f.lz] } };
      }
      return window.__game.film.shot(s);
    }, s);
    if (s.scrimmageAt !== undefined) await page.evaluate((t) => window.__game.scrimmage.setTime(t), s.scrimmageAt);
    const n = Math.round(len * FPS);
    const keep = preview ? new Set([0, Math.floor(n / 2), n - 1]) : null;
    const dir = path.join(OUT, preview ? 'preview' : `frames/${s.id}`);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0, k = 0; i < n; i++) {
      const save = !keep || keep.has(i);
      const url = await page.evaluate((q) => window.__game.film.frame(q), save ? 0.92 : 0);
      if (!save) continue;
      saveJpeg(path.join(dir, preview ? `${s.id}-${k++}.jpg` : `${String(i + 1).padStart(5, '0')}.jpg`), url);
    }
    console.log(`${s.id}: ${n} frames in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  await page.evaluate(() => window.__game.film.end());
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
