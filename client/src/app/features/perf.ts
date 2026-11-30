// perf feature — graphics quality presets, the player-facing graphics panel and frame statistics.
// The PerfSystem itself lives in Game (core/game.ts: the renderer needs the preset at creation and the
// frame goes through perf.render()); this file keeps AppContext.quality current, mounts the quality
// panel of perf/panel.ts inside the Esc menu's Settings tab (graphics options only — no time-of-day
// or weather control exists anywhere) and exposes test helpers.
import type { QualityPreset } from '../../../../shared/protocol-ext.ts';
import { createQualityPanel } from '../../perf/panel.ts';
import type { PerfReport } from '../../perf/frameStats.ts';
import { applyOverrideMap, isQualityPreset, presetSettings, type QualityOverrides, type QualitySettings } from '../../perf/settings.ts';
import type { PerfSystem } from '../../perf/system.ts';
import type { AppContext } from '../context.ts';

export interface PerfService {
  readonly system: PerfSystem;
  readonly settings: QualitySettings;
  /** Switch preset / settings exactly like the menu panel does (rebuilds what depends on it). */
  apply(settings: QualitySettings, persist?: boolean): void;
  report(): PerfReport;
}

/** Typed accessor for other features: quality settings + frame statistics. */
export const perfService = (ctx: AppContext): PerfService | undefined => ctx.services.get('perf') as PerfService | undefined;

export function register(ctx: AppContext): void {
  const { game } = ctx;
  ctx.quality = game.perf.settings.preset;

  // ---- menu: Settings tab › Graphics
  const panel = createQualityPanel(game.perf.settings, (s) => game.applyQuality(s));
  const slot = document.getElementById('set-graphics');
  if (slot) {
    panel.element.style.width = '100%'; panel.element.style.maxHeight = 'none';
    panel.element.style.boxShadow = 'none'; panel.element.style.background = 'transparent';
    slot.append(panel.element);
  } else console.warn('[perf] menu slot #set-graphics not found — graphics panel not mounted');

  game.bus.on('quality:changed', ({ settings }) => {
    ctx.quality = settings.preset;
    panel.setSettings(settings); // no-op echo when the change came from the panel itself
  });

  const service: PerfService = {
    get system() { return game.perf; },
    get settings() { return game.perf.settings; },
    apply: (s, persist = true) => game.applyQuality(s, { persist }),
    report: () => game.perf.getReport(),
  };
  ctx.services.set('perf', service);

  // ---- window.__game test helpers
  Object.assign(ctx.testApi, {
    /** Frame statistics: fps / frame-time percentiles, draw calls, triangles, pixel ratio, post chain status. */
    perf: () => ({ ...game.perf.getReport(), preset: game.perf.settings.preset, post: game.perf.getPostStatus() }),
    getPerfReport: () => game.perf.getReport(),
    /** Current QualitySettings (copy). */
    quality: () => ({ ...game.perf.settings }),
    /**
     * Switch the graphics preset (optionally with per-feature overrides, same keys as QualitySettings) the way
     * the menu panel does; not persisted unless `persist` is true. Returns the applied settings.
     */
    setQuality: (preset: QualityPreset, overrides: QualityOverrides = {}, persist = false) => {
      if (!isQualityPreset(preset)) throw new Error(`unknown preset "${String(preset)}"`);
      // keep a URL-pinned resolution (?res=) across preset switches so software-rendered test runs stay cheap
      const cur = game.perf.settings;
      const pinned: QualityOverrides = !cur.dynamicResolution && cur.pixelRatioMin === cur.pixelRatioMax
        ? { pixelRatioMax: cur.pixelRatioMax, pixelRatioMin: cur.pixelRatioMin, dynamicResolution: false } : {};
      game.applyQuality(applyOverrideMap(presetSettings(preset), { ...pinned, ...overrides }), { persist });
      return { ...game.perf.settings };
    },
    /** Show / hide the detailed performance overlay (same as ?perf=1). */
    perfOverlay: (visible = true) => { game.perf.overlay.toggle(visible); },
  });
}
