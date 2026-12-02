// benchmark feature — the in-game benchmark (owner request: real-GPU numbers can only be measured on the
// owner's machine, so the game measures itself and produces a report that can be pasted into a chat).
//   Menu › Settings › Graphics › "Run benchmark" (current settings) / "Benchmark all 3 presets"
//   URL: ?bench=1 (current preset) | ?bench=all | ?bench=phone|laptop|desktop — starts once the player pressed Play
//   tests: window.__game.benchmark({ preset?, seconds?, warmup?, show? }) -> Promise<{ report, text }>
// One run: the player is flown along the fixed tour of perf/benchmark.ts (Bruin Plaza -> Bruin Walk -> Royce
// quad -> Janss Steps -> the Hill -> back, ~40 s) with input blocked and the sky pinned to a clear noon through
// the TEST-ONLY sky hook (restored afterwards — there is still no player-facing time / weather control: the
// pin only lasts for the run). The real player moves (so grass, tree detail, culling and the network behave
// exactly as in play); the facts and quests features look at `benchmarkService(ctx).running` and collect /
// count nothing during the fly-through. Afterwards the settings, the sky and the player's position are put back.
// The statistics and the report text are pure code in perf/benchmark.ts (unit tested).
import { ExteriorScene } from '../../world/exteriorScene.ts';
import { BENCH_SECONDS, BenchPath, BenchRecorder, formatBenchReport, parseBenchRequest, type BenchReport, type BenchRun, type PathSample } from '../../perf/benchmark.ts';
import { readHeapMB } from '../../perf/frameStats.ts';
import { applyOverrideMap, cloneSettings, diffFromPreset, isQualityPreset, parseOverrides, pixelRatioBounds, presetSettings, PRESET_LABELS, type QualityPreset, type QualitySettings } from '../../perf/settings.ts';
import { readRendererCaps } from '../../perf/system.ts';
import type { AppContext } from '../context.ts';

export interface BenchmarkOptions {
  /** One preset, a list, or 'all'. Default: the current settings as they are. */
  preset?: QualityPreset | QualityPreset[] | 'all';
  /** Length of one run (default 40). */
  seconds?: number;
  /** Settle time after switching preset before measuring (default 1.5 s; at least 3 frames are always waited). */
  warmup?: number;
  /** Show the results card when done (default true). */
  show?: boolean;
}
export interface BenchmarkResult { report: BenchReport; text: string }
export interface BenchmarkService {
  readonly running: boolean;
  readonly last: BenchmarkResult | null;
  run(opts?: BenchmarkOptions): Promise<BenchmarkResult>;
  /** Stop the run in progress (what Esc does); the report covers what was measured so far. */
  abort(): void;
}
export const benchmarkService = (ctx: AppContext): BenchmarkService | undefined => ctx.services.get('benchmark') as BenchmarkService | undefined;

const CSS = `
.ucw-bench-btns{display:flex;gap:6px;margin-top:10px}
.ucw-bench-btns button,.ucw-bench-card button{flex:1;padding:8px 6px;border-radius:7px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit;font:inherit;font-size:12px;cursor:pointer}
.ucw-bench-card button.primary{background:#2d6cdf;border-color:#5a90f0;color:#fff}
.ucw-bench-note{margin:6px 0 0;font-size:11px;color:#8fa3bd}
.ucw-bench-banner{position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:60;padding:8px 14px;border-radius:9px;background:rgba(14,20,30,.88);color:#e8edf4;
 font:13px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;border:1px solid rgba(255,255,255,.14);pointer-events:none;white-space:nowrap}
.ucw-bench-back{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45)}
.ucw-bench-card{box-sizing:border-box;width:640px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);display:flex;flex-direction:column;gap:8px;padding:14px;border-radius:10px;
 background:rgba(14,20,30,.96);color:#e8edf4;font:13px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;border:1px solid rgba(255,255,255,.14);box-shadow:0 8px 28px rgba(0,0,0,.5)}
.ucw-bench-card h2{margin:0;font-size:15px;font-weight:650}
.ucw-bench-card textarea{flex:1;min-height:260px;resize:none;background:#0b1018;color:#cfe0f5;border:1px solid rgba(255,255,255,.14);border-radius:7px;padding:8px;font:11.5px/1.4 ui-monospace,Menlo,Consolas,monospace;white-space:pre;overflow:auto}
.ucw-bench-row{display:flex;gap:6px}
`;

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const path = new BenchPath();
  const sample: PathSample = { x: 0, z: 0, yaw: 0, leg: 0 };
  let running = false, abort = false, last: BenchmarkResult | null = null;

  // ---- per-frame driver (only does anything while a run is active)
  interface Active { rec: BenchRecorder | null; t0: number; durMs: number; lastNow: number; frames: number; done: (() => void) | null; label: string; bannerAt: number; tpAt: number }
  let active: Active | null = null;
  const banner = document.createElement('div');
  banner.className = 'ucw-bench-banner';
  banner.id = 'bench-banner';

  const place = (u: number, dt: number): void => {
    path.at(u, sample);
    const p = game.player;
    p.teleport(sample.x, sample.z); // no collider: the tour is the same every time (it may clip a corner)
    p.face(sample.yaw);
    p.camPitch = 0.22; p.camDist = 9;
    p.avatar.group.position.copy(p.position);
    p.avatar.group.rotation.y = p.yaw;
    p.updateCamera(dt, null);
  };

  game.addSystem((dt) => {
    const a = active;
    if (!a) return;
    const now = performance.now();
    if (now > a.tpAt) { game.net.markTeleport(3000); a.tpAt = now + 1500; } // the tour is far faster than walking: tell the server these are teleports
    if (a.frames === 0) { a.t0 = now; a.lastNow = now; } // the phase starts with its first frame
    if (!a.rec) { // warm-up: hold the start of the tour
      place(0, dt);
      a.frames++;
      if ((now - a.t0 >= a.durMs && a.frames >= 3) || abort) { const d = a.done; a.done = null; d?.(); }
      return;
    }
    const info = game.renderer.info.render; // totals of the PREVIOUS frame (reset once per frame by the PerfSystem)
    if (a.frames > 0) a.rec.push(now - a.lastNow, info.calls, info.triangles, game.perf.pixelRatio);
    a.lastNow = now;
    a.frames++;
    const u = (now - a.t0) / a.durMs;
    place(u, dt);
    if (now > a.bannerAt) {
      a.bannerAt = now + 500;
      banner.textContent = `Benchmark · ${a.label} · ${Math.min(a.durMs, now - a.t0) / 1000 | 0} / ${Math.round(a.durMs / 1000)} s · Esc stops`;
    }
    if (u >= 1 || abort) { const d = a.done; a.done = null; d?.(); }
  });

  const phase = (rec: BenchRecorder | null, seconds: number, label: string): Promise<void> => new Promise((resolve) => {
    const now = performance.now();
    active = { rec, t0: now, durMs: Math.max(1, seconds * 1000), lastNow: now, frames: 0, done: resolve, label, bannerAt: 0, tpAt: 0 };
  });

  const onKey = (e: KeyboardEvent): void => { if (e.code === 'Escape' && running) { abort = true; e.stopPropagation(); } };

  async function run(opts: BenchmarkOptions = {}): Promise<BenchmarkResult> {
    if (running) throw new Error('a benchmark is already running');
    const seconds = Number.isFinite(opts.seconds) && (opts.seconds as number) > 0 ? (opts.seconds as number) : BENCH_SECONDS;
    const warmup = Number.isFinite(opts.warmup) && (opts.warmup as number) >= 0 ? (opts.warmup as number) : 1.5;
    const original = cloneSettings(game.perf.settings);
    // what to measure: the current settings as they are, or presets (with this page's URL overrides, e.g. ?res=0.5)
    const urlOverrides = parseOverrides(location.search);
    const list: Array<{ label: string; settings: QualitySettings }> = [];
    if (opts.preset === undefined) list.push({ label: original.preset, settings: original });
    else {
      const names = opts.preset === 'all' ? (['phone', 'laptop', 'desktop'] as QualityPreset[]) : Array.isArray(opts.preset) ? opts.preset : [opts.preset];
      for (const n of names) {
        if (!isQualityPreset(n)) throw new Error(`unknown preset "${String(n)}"`);
        list.push({ label: n, settings: applyOverrideMap(presetSettings(n), urlOverrides) });
      }
    }
    running = true; abort = false;
    const s = game.state, p = game.player;
    try {
      // ---- get to the campus exterior
      ctx.gameplay.menu.setOpen(false);
      if (s.interior || s.room) ctx.interiors.exitBuilding();
      if (s.zone !== 'ucla' || !(game.scenes.current instanceof ExteriorScene)) { game.net.markTeleport(4000); await game.setZone('ucla'); }
      if (!(game.scenes.current instanceof ExteriorScene) || s.interior) throw new Error('The benchmark runs outdoors on campus. Leave this place first.');
    } catch (err) { running = false; throw err; }
    const back = { x: p.position.x, z: p.position.z, yaw: p.yaw, camYaw: p.camYaw, camPitch: p.camPitch, camDist: p.camDist };
    game.blockInput('benchmark', true);
    window.addEventListener('keydown', onKey, true);
    document.body.appendChild(banner);
    const api = ctx.testApi as { setSkyForTest?: (i: { time: string; weather: string }) => unknown; clearSkyForTest?: () => void };
    api.setSkyForTest?.({ time: 'noon', weather: 'clear' });
    const runs: BenchRun[] = [];
    try {
      for (const item of list) {
        if (abort) break;
        banner.textContent = `Benchmark · ${PRESET_LABELS[item.settings.preset]} · preparing…`;
        if (item.settings !== original || list.length > 1) game.applyQuality(item.settings, { persist: false });
        await phase(null, warmup, item.label);
        if (abort) break;
        const rec = new BenchRecorder();
        await phase(rec, seconds, PRESET_LABELS[item.settings.preset]);
        active = null;
        const cur = game.perf.settings, rep = game.perf.getReport();
        const bounds = pixelRatioBounds(cur, window.devicePixelRatio || 1);
        const buf = game.renderer.getContext();
        runs.push({
          ...rec.stats(),
          preset: item.label, custom: Object.keys(diffFromPreset(cur)).length > 0,
          pixelRatioRange: [bounds.min, bounds.max], dynamicResolution: game.perf.monitor.dynamic,
          resolution: [buf.drawingBufferWidth, buf.drawingBufferHeight],
          geometries: rep.geometries, textures: rep.textures, heapMB: readHeapMB(),
          postPasses: rep.postPasses, aborted: abort,
        });
      }
    } finally {
      active = null;
      window.removeEventListener('keydown', onKey, true);
      banner.remove();
      api.clearSkyForTest?.();
      game.applyQuality(original, { persist: false });
      game.net.markTeleport(3000);
      p.teleport(back.x, back.z, game.scenes.current?.collider);
      p.yaw = back.yaw; p.camYaw = back.camYaw; p.camPitch = back.camPitch; p.camDist = back.camDist;
      game.blockInput('benchmark', false);
      running = false;
    }
    const report: BenchReport = {
      env: {
        gpu: readRendererCaps(game.renderer).rendererString ?? '', userAgent: navigator.userAgent,
        devicePixelRatio: window.devicePixelRatio || 1, viewport: [window.innerWidth, window.innerHeight],
        timeToFirstFrameMs: game.perf.firstFrameAt, seconds, zone: 'ucla', date: new Date().toISOString(),
      },
      runs,
    };
    last = { report, text: formatBenchReport(report) };
    if (opts.show !== false) showCard(last);
    return last;
  }

  // ---- results card
  let card: HTMLElement | null = null;
  const closeCard = (): void => { if (!card) return; card.remove(); card = null; game.blockInput('benchmark-card', false); };
  function showCard(result: BenchmarkResult): void {
    closeCard();
    const backdrop = document.createElement('div');
    backdrop.className = 'ucw-bench-back';
    backdrop.id = 'bench-card';
    const box = document.createElement('section');
    box.className = 'ucw-bench-card';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Benchmark results');
    const title = document.createElement('h2');
    title.textContent = 'Benchmark results';
    const text = document.createElement('textarea');
    text.readOnly = true; text.spellcheck = false; text.id = 'bench-report';
    text.value = result.text;
    const row = document.createElement('div');
    row.className = 'ucw-bench-row';
    const mk = (label: string, id: string, fn: () => void, primary = false): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.id = id;
      if (primary) b.className = 'primary';
      b.addEventListener('click', fn);
      row.appendChild(b);
      return b;
    };
    const copy = mk('Copy report', 'bench-copy', () => {
      const done = (ok: boolean): void => { copy.textContent = ok ? 'Copied ✓' : 'Select the text and copy it'; };
      const fallback = (): void => { text.focus(); text.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; } done(ok); };
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(result.text).then(() => done(true), fallback); else fallback();
    }, true);
    mk('Run all 3 presets', 'bench-all', () => { closeCard(); void run({ preset: 'all' }).catch(report); });
    mk('Close', 'bench-close', closeCard);
    for (const ev of ['keydown', 'keyup', 'pointerdown', 'wheel'] as const) box.addEventListener(ev, (e) => { if (!(e instanceof KeyboardEvent && e.code === 'Escape')) e.stopPropagation(); });
    backdrop.addEventListener('pointerdown', (e) => { if (e.target === backdrop) closeCard(); });
    backdrop.addEventListener('keydown', (e) => { if (e.code === 'Escape') { e.stopPropagation(); closeCard(); } });
    box.append(title, text, row);
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
    card = backdrop;
    game.blockInput('benchmark-card', true);
    game.input.releaseLock();
    copy.focus();
  }
  const report = (err: unknown): void => { game.bus.emit('ui:toast', { text: `Benchmark: ${(err as Error).message}`, ms: 4000 }); };

  // ---- menu: Settings › Graphics
  const slot = document.getElementById('set-graphics');
  if (slot) {
    const wrap = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'ucw-bench-btns';
    const one = document.createElement('button');
    one.type = 'button'; one.id = 'bench-run'; one.textContent = 'Run benchmark';
    one.title = 'A 40 second fly-through with your current graphics settings; shows a report you can copy';
    one.addEventListener('click', () => { void run().catch(report); });
    const all = document.createElement('button');
    all.type = 'button'; all.id = 'bench-run-all'; all.textContent = 'Benchmark all 3 presets';
    all.title = 'Runs Low, Medium and High one after the other (about 2 minutes)';
    all.addEventListener('click', () => { void run({ preset: 'all' }).catch(report); });
    row.append(one, all);
    const note = document.createElement('p');
    note.className = 'ucw-bench-note';
    note.textContent = 'Flies a fixed tour of campus (about 40 s per run) and shows frame-rate numbers to copy.';
    wrap.append(row, note);
    slot.append(wrap);
  } else console.warn('[benchmark] menu slot #set-graphics not found, so benchmark buttons are not mounted');

  const service: BenchmarkService = {
    get running() { return running; },
    get last() { return last; },
    run,
    abort: () => { if (running) abort = true; },
  };
  ctx.services.set('benchmark', service);

  // ---- ?bench=...: start as soon as the player is in the game
  const req = parseBenchRequest(new URLSearchParams(location.search).get('bench'), game.perf.settings.preset);
  if (req) {
    const go = (): void => { setTimeout(() => { void run(req.length > 1 ? { preset: 'all' } : new URLSearchParams(location.search).get('bench') === req[0] ? { preset: req[0] as QualityPreset } : {}).catch(report); }, 1500); };
    if (game.state.started) go(); else game.bus.on('game:started', go);
  }

  Object.assign(ctx.testApi, {
    /** Run the benchmark (see BenchmarkOptions); resolves with { report, text } — `text` is what "Copy report" copies. */
    benchmark: (opts: BenchmarkOptions = {}) => run(opts),
    benchmarkAbort: () => service.abort(),
    benchmarkStatus: () => ({ running, cardOpen: !!card, last }),
  });
}
