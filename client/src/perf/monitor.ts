// PerfMonitor: frame statistics + dynamic resolution + downgrade suggestion behind one small object.
// No DOM and no WebGL: the renderer's `info` is passed structurally, so this is unit tested with fakes.

import { DynamicResolution, makeDrsConfig, type DrsConfig, type DrsSnapshot } from './dynamicResolution.ts';
import { FrameStats, readHeapMB, type FrameSummary, type PerfReport, type RendererInfoLike } from './frameStats.ts';
import { lowerPreset, pixelRatioBounds, type QualityPreset, type QualitySettings } from './settings.ts';

export interface PerfMonitorOptions {
  /** window.devicePixelRatio (caps the preset's maximum pixel ratio). Default 1. */
  devicePixelRatio?: number;
  /** renderer.info. When given, autoReset is switched off and the monitor resets it once per frame so draw
   *  calls / triangles are totals over all post-processing passes. */
  info?: RendererInfoLike & { autoReset?: boolean; reset?: () => void };
  /** Apply a new pixel ratio (renderer + post pipeline). Also called once from the constructor. */
  onPixelRatio?: (ratio: number) => void;
  /** Sustained overload at minimum resolution. `lower` is the preset to offer, null when already on the lowest.
   *  Fired at most once per preset / reset(); the integrator shows a toast and (if accepted) switches preset. */
  onSuggestDowngrade?: (current: QualityPreset, lower: QualityPreset | null) => void;
  /** Reports the live post chain for the perf report. */
  getPostStatus?: () => { active: string[]; failed: string[] };
  /** Frame-time ring size. Default 300. */
  historyFrames?: number;
  /** Extra controller tuning. */
  drs?: Partial<DrsConfig>;
}

export class PerfMonitor {
  readonly stats: FrameStats;
  readonly drs: DynamicResolution;
  private settings: QualitySettings;
  private dpr: number;
  /** setScene(): the scene shown now and the controller's state in each scene left since. */
  private sceneKey: object | null = null;
  private readonly sceneStates = new WeakMap<object, DrsSnapshot>();
  private readonly summary: FrameSummary = { frames: 0, avgMs: 0, minMs: 0, maxMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, fps: 0 };

  constructor(settings: QualitySettings, private readonly opts: PerfMonitorOptions = {}) {
    this.settings = settings;
    this.dpr = opts.devicePixelRatio ?? 1;
    this.stats = new FrameStats(opts.historyFrames ?? 300);
    if (opts.info && 'autoReset' in opts.info) opts.info.autoReset = false;
    this.drs = new DynamicResolution(this.makeConfig(), {
      onRatio: (r) => this.opts.onPixelRatio?.(r),
      onSuggestDowngrade: () => this.opts.onSuggestDowngrade?.(this.settings.preset, lowerPreset(this.settings.preset)),
    });
    opts.onPixelRatio?.(this.drs.ratio);
  }

  get pixelRatio(): number { return this.drs.ratio; }

  private makeConfig(): DrsConfig {
    const b = pixelRatioBounds(this.settings, this.dpr);
    return makeDrsConfig(this.settings.frameBudgetMs, b.min, b.max, this.opts.drs);
  }

  /** True while the controller may actually move the ratio (dynamic resolution on and min < max). With a
   *  fixed ratio the controller still watches the frame time so the downgrade suggestion keeps working. */
  get dynamic(): boolean {
    const c = this.drs.config;
    return this.settings.dynamicResolution && c.maxRatio > c.minRatio + 1e-6;
  }

  /**
   * New settings and/or devicePixelRatio. A preset switch (or a changed resolution range / budget) restarts at
   * the top of the new range; any other tweak (e.g. dragging the bloom slider) keeps the pixel ratio the
   * controller had already found, so the image does not pop to full resolution and re-descend. Always
   * re-arms the downgrade suggestion.
   */
  setSettings(settings: QualitySettings, devicePixelRatio: number = this.dpr): void {
    const prev = this.settings, prevCfg = this.drs.config;
    this.settings = settings;
    this.dpr = devicePixelRatio;
    const cfg = this.makeConfig();
    const restart = prev.preset !== settings.preset || prev.dynamicResolution !== settings.dynamicResolution
      || prevCfg.minRatio !== cfg.minRatio || prevCfg.maxRatio !== cfg.maxRatio || prevCfg.budgetMs !== cfg.budgetMs;
    const before = this.drs.ratio;
    this.drs.configure(cfg, restart ? cfg.maxRatio : before);
    if (this.drs.ratio === before) this.opts.onPixelRatio?.(before); // idempotent re-apply (e.g. new composer)
    if (restart) this.stats.clear();
  }

  /** Forget history after a scene switch / loading hitch so it is not held against the new scene. */
  reset(): void { this.drs.reset(); }

  /**
   * Scene switch (`key` = the scene object). The resolution controller is kept per scene: back in a scene shown
   * before (the campus after a building), it resumes at the ratio it had settled on there. Carrying the
   * interior's over made every exit slow: a room is cheap, so the ratio climbs while inside (up to 2 on a Retina
   * display), and the whole campus was then drawn at several times its settled pixel count for seconds while the
   * controller warmed up and stepped down. A scene not seen before starts at the current ratio. Either way the
   * frame history is forgotten (reset), so the switch's own hitch is not held against the new scene.
   */
  setScene(key: object): void {
    if (key !== this.sceneKey) {
      if (this.sceneKey) this.sceneStates.set(this.sceneKey, this.drs.save());
      this.sceneKey = key;
      const snap = this.sceneStates.get(key);
      if (snap) { this.drs.resume(snap); return; }
    }
    this.drs.reset();
  }

  /** Call before the frame's first render call. */
  beginFrame(): void { this.opts.info?.reset?.(); }

  /** Call after the frame's last render call with the frame duration (ms, requestAnimationFrame interval). */
  endFrame(frameMs: number): void {
    this.stats.push(frameMs);
    if (this.opts.info) this.stats.sampleRenderer(this.opts.info);
    this.drs.update(frameMs);
  }

  /** Snapshot for the overlay / Playwright. Allocates; call at overlay rate. */
  getReport(): PerfReport {
    const s = this.stats.summary(this.summary);
    const c = this.stats.counters;
    const post = this.opts.getPostStatus?.();
    const d = this.drs.state;
    return {
      ...s, ...c,
      preset: this.settings.preset, pixelRatio: this.drs.ratio, budgetMs: this.settings.frameBudgetMs,
      totalFrames: this.stats.total, heapMB: readHeapMB(),
      postPasses: post ? post.active.slice() : [], postFailed: post ? post.failed.slice() : [],
      drs: { enabled: this.dynamic, load: d.lastLoad, increases: d.increases, decreases: d.decreases, suggestDowngrade: d.suggestDowngrade },
    };
  }
}
