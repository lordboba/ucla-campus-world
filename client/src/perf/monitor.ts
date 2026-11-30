// PerfMonitor: frame statistics + dynamic resolution + downgrade suggestion behind one small object.
// No DOM and no WebGL: the renderer's `info` is passed structurally, so this is unit tested with fakes.

import { DynamicResolution, makeDrsConfig, type DrsConfig } from './dynamicResolution.ts';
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
    this.drs.enabled = settings.dynamicResolution;
    opts.onPixelRatio?.(this.drs.ratio);
  }

  get pixelRatio(): number { return this.drs.ratio; }

  private makeConfig(): DrsConfig {
    const b = pixelRatioBounds(this.settings, this.dpr);
    return makeDrsConfig(this.settings.frameBudgetMs, b.min, b.max, this.opts.drs);
  }

  /** New settings and/or devicePixelRatio. Restarts at the top of the new range and re-arms the suggestion. */
  setSettings(settings: QualitySettings, devicePixelRatio: number = this.dpr): void {
    this.settings = settings;
    this.dpr = devicePixelRatio;
    const cfg = this.makeConfig();
    this.drs.enabled = settings.dynamicResolution;
    const before = this.drs.ratio;
    this.drs.configure(cfg, cfg.maxRatio);
    if (this.drs.ratio === before) this.opts.onPixelRatio?.(before); // idempotent re-apply (e.g. new composer)
    this.stats.clear();
  }

  /** Forget history after a scene switch / loading hitch so it is not held against the new scene. */
  reset(): void { this.drs.reset(); }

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
      drs: { enabled: this.drs.enabled, load: d.lastLoad, increases: d.increases, decreases: d.decreases, suggestDowngrade: d.suggestDowngrade },
    };
  }
}
