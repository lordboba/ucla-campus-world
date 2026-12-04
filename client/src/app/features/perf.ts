// perf feature — graphics quality presets, the player-facing graphics panel and frame statistics.
// ONE quality system: perf/settings.ts QualitySettings (?q=phone|laptop|desktop, ?aa, ?res, ?shadows, ?post,
// ?draw, ?perf=1, the saved choice, this panel). The knobs of the lit exterior layer (formerly core/quality.ts
// plus constants in world/*.ts) are fields of it and are applied by Game.applyQuality -> world/worldQuality.ts.
// The PerfSystem itself lives in Game (core/game.ts: the renderer needs the preset at creation and the
// frame goes through perf.render()); this file keeps AppContext.quality current, mounts the quality
// panel of perf/panel.ts inside the Esc menu's Settings tab (graphics options only — no time-of-day
// or weather control exists anywhere) and exposes test helpers.
import type { QualityPreset } from '../../../../shared/protocol-ext.ts';
import { createQualityPanel } from '../../perf/panel.ts';
import type { PerfReport } from '../../perf/frameStats.ts';
import { applyOverrideMap, isQualityPreset, presetSettings, type FeatureKey, type QualityOverrides, type QualitySettings } from '../../perf/settings.ts';
import type { PerfSystem } from '../../perf/system.ts';
import type { AppContext } from '../context.ts';

export interface PerfService {
  readonly system: PerfSystem;
  readonly settings: QualitySettings;
  /** Switch preset / settings exactly like the menu panel does (rebuilds what depends on it). */
  apply(settings: QualitySettings, persist?: boolean): void;
  report(): PerfReport;
  /**
   * Show panel rows for settings a feature has started to honour (e.g. the stream feature: 'buildingLod0',
   * 'treeImpostorDistance'). Rows of settings nothing reads yet stay hidden so the menu has no dead controls.
   */
  enableControls(keys: FeatureKey[]): void;
}

/**
 * Settings that are consumed today: renderer, post chain, dynamic resolution, camera / fog range, and the
 * lit exterior layer through world/worldQuality.ts (sun shadows + map size, HDR sky light, lawn grass,
 * tree detail distance + density, ground image size, landmark models, rain streaks).
 */
const WIRED_CONTROLS: FeatureKey[] = [
  'dynamicResolution', 'pixelRatioMax', 'pixelRatioMin', 'frameBudgetMs', 'msaa', 'shadows', 'shadowMapSize',
  'post', 'toneMapping', 'ao', 'bloom', 'bloomStrength', 'aa', 'drawDistance', 'fogStart',
  'envLighting', 'grassDensity', 'treeImpostorDistance', 'treeDensity', 'groundTextureSize', 'landmarkModels', 'terrainLodBias',
];

/**
 * The preset as `data-quality` on the page root, for CSS that differs by preset (ui/styles.css: no backdrop blur on
 * phone). Exported for the unit test.
 */
export function markPreset(root: { dataset: Record<string, string | undefined> }, preset: QualityPreset): void {
  if (root.dataset.quality !== preset) root.dataset.quality = preset;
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
    const badge = panel.element.querySelector<HTMLElement>('.ucw-q-badge');
    if (badge) { badge.style.flex = '0 0 auto'; badge.style.marginLeft = 'auto'; } // the menu's own h2 rule stretches flex children
    slot.append(panel.element);
  } else console.warn('[perf] menu slot #set-graphics not found, so the graphics panel is not mounted');

  const enabled = new Set<FeatureKey>(WIRED_CONTROLS);
  const syncRows = (): void => {
    for (const row of panel.element.querySelectorAll<HTMLElement>('.ucw-q-row')) row.style.display = enabled.has(row.dataset.key as FeatureKey) ? '' : 'none';
    // group headings whose rows are all hidden
    for (const h3 of panel.element.querySelectorAll<HTMLElement>('h3')) {
      let any = false;
      for (let el = h3.nextElementSibling as HTMLElement | null; el && el.tagName !== 'H3'; el = el.nextElementSibling as HTMLElement | null) {
        if (el.classList.contains('ucw-q-row') && el.style.display !== 'none') any = true;
      }
      h3.style.display = any ? '' : 'none';
    }
  };
  syncRows();

  markPreset(document.documentElement, game.perf.settings.preset);
  game.bus.on('quality:changed', ({ settings }) => {
    ctx.quality = settings.preset;
    markPreset(document.documentElement, settings.preset);
    panel.setSettings(settings); // no-op echo when the change came from the panel itself
  });

  const service: PerfService = {
    get system() { return game.perf; },
    get settings() { return game.perf.settings; },
    apply: (s, persist = true) => game.applyQuality(s, { persist }),
    report: () => game.perf.getReport(),
    enableControls: (keys) => { for (const k of keys) enabled.add(k); syncRows(); },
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
