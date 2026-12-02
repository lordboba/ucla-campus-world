// Drive harness for UCLA Campus World journeys. Used by journeys/*.cjs via bin/drive (sets BASE, OUT, NODE_PATH).
// Rule: ACT through what a player touches (keyboard, DOM controls). READ state through window.__game.getState()
// and the DOM. Never use __game travel shortcuts (enterBuilding, teleport, rideBus, quests.start...) to act.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE, OUT = process.env.OUT;
if (!BASE || !OUT) { console.error('run through bin/drive <run-id> <journey>'); process.exit(64); }
fs.mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, 'transcript.log');
fs.writeFileSync(LOG, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (s) => { const line = `${new Date().toISOString()} ${s}`; fs.appendFileSync(LOG, line + '\n'); console.log(s); };
// Software WebGL (swiftshader) in headless Chromium: slow (5-15 fps) but deterministic and needs no GPU.
const IGNORE = /GL Driver Message|GPU stall|AudioContext|WebGL: too many errors/;

async function open({ query = '?q=phone&aa=0&res=0.75', viewport = { width: 960, height: 540 } } = {}) {
  const browser = await chromium.launch({ headless: process.env.HEADED !== '1', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });   // fresh profile: empty localStorage
  const page = await ctx.newPage();
  const checks = [], errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !IGNORE.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  // headless Chromium refuses pointer lock; the game only needs the call to resolve
  await page.addInitScript(() => { HTMLCanvasElement.prototype.requestPointerLock = function () { return Promise.resolve(); }; });
  log(`open ${BASE}/${query}`);
  await page.goto(`${BASE}/${query}`);

  const t = {
    page, browser, checks, errors, log, sleep,
    state: () => page.evaluate(() => window.__game.getState()),
    async waitFor(fn, ms = 30000, step = 300) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch { /* page busy */ } await sleep(step); }
      return false;
    },
    async shot(name) {
      const file = path.join(OUT, `${name}.png`);
      await page.screenshot({ path: file, timeout: 180000 }).catch((e) => log(`shot ${name} failed: ${e.message}`));
      log(`shot ${file}`);
    },
    check(name, ok, detail) {
      checks.push({ name, ok: !!ok, detail: ok ? undefined : detail });
      log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ' ' + JSON.stringify(detail)}`);
      return !!ok;
    },
    /** Keyboard as the player: focus the canvas first so keys reach the game, not a DOM field. */
    async press(code) { log(`press ${code}`); await page.keyboard.press(code); },
    async hold(code, ms) { log(`hold ${code} ${ms}ms`); await page.keyboard.down(code); await sleep(ms); await page.keyboard.up(code); },
    async focusGame() { await page.evaluate(() => { document.activeElement?.blur?.(); }); await page.mouse.click(480, 300); },
    visible: (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].some((el) => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('.hidden'); }), sel),
    /**
     * Map teleport the way a player does it: with the M map open, drag the map until world point (x, z) is under
     * the canvas centre, then Shift+click it (the game's "teleport here"; a click near a named building teleports to
     * that building's viewpoint). Reading the map transform is observation; the drag and the click are real input.
     */
    async mapTeleport(x, z) {
      const canvas = page.locator('#fullmap canvas').first();
      const box = await canvas.boundingBox();
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      const tr = await page.evaluate(() => window.__game.game.ui.fullmap.t);
      const sx = box.x + x * tr.scale + tr.offX, sy = box.y + z * tr.scale + tr.offY;
      log(`map drag (${Math.round(sx)},${Math.round(sy)}) -> centre, then Shift+click world (${x}, ${z})`);
      // drag so the target moves to the centre: grab the centre and move it by (centre - target)
      await page.mouse.move(cx, cy); await page.mouse.down();
      await page.mouse.move(cx + (cx - sx) / 2, cy + (cy - sy) / 2, { steps: 5 });
      await page.mouse.move(cx + (cx - sx), cy + (cy - sy), { steps: 5 });
      await page.mouse.up(); await sleep(300);
      const t2 = await page.evaluate(() => window.__game.game.ui.fullmap.t);
      const px = box.x + x * t2.scale + t2.offX, py = box.y + z * t2.scale + t2.offY;
      await page.keyboard.down('Shift'); await page.mouse.click(px, py); await page.keyboard.up('Shift');
    },
    /** Start screen -> in game, the way a player does it: type a name, click Play. */
    async join(name = 'Verifier') {
      await page.evaluate(() => window.__game.ready);   // assets loaded, Play enabled
      await page.fill('#player-name', name);
      await page.click('#play');
      log(`join as ${name}`);
      return t.waitFor(async () => (await t.state()).started === true, 60000);
    },
    async finish() {
      t.check('no console errors', errors.length === 0, errors.slice(0, 8));
      const failed = checks.filter((c) => !c.ok).length;
      fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ base: BASE, at: new Date().toISOString(), failed, checks, errors, finalState: await t.state().catch(() => null) }, null, 1));
      log(`${failed ? 'FAILED' : 'OK'}: ${checks.length - failed}/${checks.length} checks; evidence in ${OUT}`);
      await browser.close();
      process.exit(failed ? 1 : 0);
    },
  };
  return t;
}

/** Wrap a journey: crashes still write result.json and close the browser. */
function journey(fn) {
  let t = null;
  (async () => { t = await open(fn.options); await fn(t); await t.finish(); })().catch(async (e) => {
    log(`CRASH ${e.stack || e}`);
    if (t) { await t.shot('crash'); t.check('journey ran to the end', false, String(e.message || e)); await t.finish().catch(() => process.exit(2)); }
    else process.exit(2);
  });
}

module.exports = { journey, sleep };
