// Quality settings: three presets, pure device heuristic, URL / saved overrides and the
// settings-panel model. Everything in this file is pure (no DOM, no WebGL) and unit tested;
// browser globals are only touched through the injected "navigator-like" / "storage-like" objects.

import type { QualityPreset } from '../../../shared/protocol-ext.ts';

export type { QualityPreset };
export const QUALITY_PRESETS: readonly QualityPreset[] = ['phone', 'laptop', 'desktop'];

export type PostAA = 'none' | 'fxaa' | 'smaa';
export type PlayerDetail = 'low' | 'medium' | 'high';

/** Every layered feature of the renderer, individually switchable. Plain JSON-serialisable data. */
export interface QualitySettings {
  /** Preset these settings were derived from (individual fields may have been overridden since). */
  preset: QualityPreset;
  /** Frame-time budget the dynamic-resolution controller targets (ms). */
  frameBudgetMs: number;
  /** Lower / upper bound of the renderer pixel ratio. The upper bound is further capped by devicePixelRatio. */
  pixelRatioMin: number;
  pixelRatioMax: number;
  /** Dynamic resolution scaling between the two bounds; off = fixed at pixelRatioMax. */
  dynamicResolution: boolean;
  /** MSAA sample count (0 = off). Applies to the post-processing target, or to the canvas when post is off
   *  (canvas MSAA is fixed at context creation: `antialias: settings.msaa > 0`). */
  msaa: 0 | 2 | 4;
  /** Sun shadow cascades: 0 = shadows off, 1 = single map, 2 = near + far cascade. */
  shadows: 0 | 1 | 2;
  shadowMapSize: 512 | 1024 | 2048 | 4096;
  /** Master switch of the post-processing chain. Off = direct render (renderer tone mapping only). */
  post: boolean;
  /** ACES filmic tone mapping (in the OutputPass when post is on, on the renderer otherwise). */
  toneMapping: boolean;
  /** Half-resolution ambient occlusion (needs post). */
  ao: boolean;
  /** Low-strength bloom for emissive signs / lights (needs post). */
  bloom: boolean;
  bloomStrength: number;
  /** Post-process anti-aliasing (needs post). */
  aa: PostAA;
  /** Terrain LOD bias: 0 = full detail, each +1 drops one LOD level earlier. */
  terrainLodBias: number;
  /** Building LOD switch distances in metres: [LOD0 -> LOD1, LOD1 -> LOD2, LOD2 -> culled]. Ascending. */
  buildingLodDistances: [number, number, number];
  /** Camera far plane / fog end (m) and where the fog starts (m). */
  drawDistance: number;
  fogStart: number;
  /** Distance beyond which trees are drawn as impostors (m). */
  treeImpostorDistance: number;
  /** Instanced prop density multiplier, 0..1. */
  propDensity: number;
  /** Interior-mapping (fake rooms) window shader on/off. */
  interiorWindows: boolean;
  /** Rain particle budget (weather itself always comes from the server; this is only the particle count). */
  rainParticles: number;
  /** Max simultaneously active dynamic lights. */
  maxDynamicLights: number;
  /** Remote player avatar detail. */
  remotePlayerDetail: PlayerDetail;
  // ---- the lit exterior layer (world/sky.ts, ground.ts, grass.ts, greenery.ts, landmarks.ts); mapped by world/worldQuality.ts
  /** Lawn grass blades near the player: share of lawn cells planted, 0 = no grass. */
  grassDensity: number;
  /** Share of the lidar trees that are drawn (the rest are skipped, far ones first to go are never the near ones). */
  treeDensity: number;
  /** Longest side (px) of the aerial ground image as uploaded to the GPU (the file is 4096 px). */
  groundTextureSize: 1024 | 2048 | 4096;
  /** Image-based sky light from env/sky.hdr (prefiltered); off = hemisphere light stand-in, no HDR load. */
  envLighting: boolean;
  /** Detailed landmark models (GLB, loaded after the first frames); off = the extruded building. */
  landmarkModels: boolean;
}

const PRESET_TABLE: Record<QualityPreset, QualitySettings> = {
  phone: {
    preset: 'phone', frameBudgetMs: 1000 / 30,
    pixelRatioMin: 0.5, pixelRatioMax: 1.25, dynamicResolution: true,
    msaa: 0, shadows: 0, shadowMapSize: 1024,
    post: false, toneMapping: true, ao: false, bloom: false, bloomStrength: 0.2, aa: 'none',
    terrainLodBias: 2, buildingLodDistances: [60, 180, 450],
    drawDistance: 500, fogStart: 250, treeImpostorDistance: 40, propDensity: 0.35,
    interiorWindows: false, rainParticles: 1500, maxDynamicLights: 2, remotePlayerDetail: 'low',
    grassDensity: 0, treeDensity: 0.5, groundTextureSize: 2048, envLighting: false, landmarkModels: true,
  },
  laptop: {
    preset: 'laptop', frameBudgetMs: 1000 / 60,
    pixelRatioMin: 0.6, pixelRatioMax: 1.5, dynamicResolution: true,
    msaa: 0, shadows: 1, shadowMapSize: 1024,
    post: true, toneMapping: true, ao: false, bloom: true, bloomStrength: 0.22, aa: 'fxaa',
    terrainLodBias: 1, buildingLodDistances: [120, 350, 900],
    drawDistance: 1000, fogStart: 550, treeImpostorDistance: 90, propDensity: 0.7,
    interiorWindows: true, rainParticles: 5000, maxDynamicLights: 6, remotePlayerDetail: 'medium',
    grassDensity: 0.5, treeDensity: 1, groundTextureSize: 4096, envLighting: true, landmarkModels: true,
  },
  desktop: {
    preset: 'desktop', frameBudgetMs: 1000 / 60,
    pixelRatioMin: 0.75, pixelRatioMax: 2, dynamicResolution: true,
    msaa: 4, shadows: 2, shadowMapSize: 2048,
    post: true, toneMapping: true, ao: true, bloom: true, bloomStrength: 0.3, aa: 'smaa',
    terrainLodBias: 0, buildingLodDistances: [220, 600, 1800],
    drawDistance: 2000, fogStart: 1100, treeImpostorDistance: 160, propDensity: 1,
    interiorWindows: true, rainParticles: 12000, maxDynamicLights: 12, remotePlayerDetail: 'high',
    grassDensity: 1, treeDensity: 1, groundTextureSize: 4096, envLighting: true, landmarkModels: true,
  },
};

/** Fresh (mutable) copy of a preset's settings. */
export function presetSettings(preset: QualityPreset): QualitySettings {
  const p = PRESET_TABLE[preset];
  return { ...p, buildingLodDistances: [p.buildingLodDistances[0], p.buildingLodDistances[1], p.buildingLodDistances[2]] };
}

export function cloneSettings(s: QualitySettings): QualitySettings {
  return { ...s, buildingLodDistances: [s.buildingLodDistances[0], s.buildingLodDistances[1], s.buildingLodDistances[2]] };
}

export function isQualityPreset(v: unknown): v is QualityPreset {
  return v === 'phone' || v === 'laptop' || v === 'desktop';
}

/** Next lower preset, or null at the bottom. Used by the automatic downgrade suggestion. */
export function lowerPreset(p: QualityPreset): QualityPreset | null {
  return p === 'desktop' ? 'laptop' : p === 'laptop' ? 'phone' : null;
}

// ---------------------------------------------------------------------------------------------
// Feature table: one descriptor per switchable field. Drives URL overrides, sanitising of saved
// overrides and the settings-panel model, so the three can never drift apart.
// ---------------------------------------------------------------------------------------------

export type FeatureKey = Exclude<keyof QualitySettings, 'preset' | 'buildingLodDistances'> | 'buildingLod0' | 'buildingLod1' | 'buildingLod2';
export type FeatureValue = boolean | number | string;

interface FeatureBase { key: FeatureKey; label: string; /** URL parameter name. */ param: string; group: 'Resolution' | 'Lighting' | 'Effects' | 'World'; /** Shown only under "Advanced" in the panel. */ advanced?: boolean; }
export interface ToggleFeature extends FeatureBase { kind: 'toggle'; }
export interface SelectFeature extends FeatureBase { kind: 'select'; options: readonly { value: number | string; label: string }[]; }
export interface RangeFeature extends FeatureBase { kind: 'range'; min: number; max: number; step: number; unit?: string; }
export type Feature = ToggleFeature | SelectFeature | RangeFeature;

export const FEATURES: readonly Feature[] = [
  { key: 'dynamicResolution', label: 'Dynamic resolution', param: 'dynres', group: 'Resolution', kind: 'toggle' },
  { key: 'pixelRatioMax', label: 'Max render scale', param: 'resmax', group: 'Resolution', kind: 'range', min: 0.5, max: 3, step: 0.05, unit: 'x' },
  { key: 'pixelRatioMin', label: 'Min render scale', param: 'resmin', group: 'Resolution', kind: 'range', min: 0.25, max: 2, step: 0.05, unit: 'x', advanced: true },
  { key: 'frameBudgetMs', label: 'Frame budget', param: 'budget', group: 'Resolution', kind: 'range', min: 8, max: 50, step: 0.1, unit: 'ms', advanced: true },
  { key: 'msaa', label: 'MSAA', param: 'msaa', group: 'Resolution', kind: 'select', options: [{ value: 0, label: 'Off' }, { value: 2, label: '2x' }, { value: 4, label: '4x' }] },
  { key: 'shadows', label: 'Shadows', param: 'shadows', group: 'Lighting', kind: 'select', options: [{ value: 0, label: 'Off' }, { value: 1, label: 'Standard' }, { value: 2, label: 'Far + near' }] },
  { key: 'shadowMapSize', label: 'Shadow resolution', param: 'shadowmap', group: 'Lighting', kind: 'select', options: [{ value: 512, label: '512' }, { value: 1024, label: '1024' }, { value: 2048, label: '2048' }, { value: 4096, label: '4096' }] },
  { key: 'maxDynamicLights', label: 'Dynamic lights', param: 'lights', group: 'Lighting', kind: 'range', min: 0, max: 16, step: 1 },
  { key: 'post', label: 'Post-processing', param: 'post', group: 'Effects', kind: 'toggle' },
  { key: 'toneMapping', label: 'Filmic tone mapping', param: 'tone', group: 'Effects', kind: 'toggle' },
  { key: 'ao', label: 'Ambient occlusion', param: 'ao', group: 'Effects', kind: 'toggle' },
  { key: 'bloom', label: 'Bloom', param: 'bloom', group: 'Effects', kind: 'toggle' },
  { key: 'bloomStrength', label: 'Bloom strength', param: 'bloomk', group: 'Effects', kind: 'range', min: 0, max: 1, step: 0.01, advanced: true },
  { key: 'aa', label: 'Anti-aliasing', param: 'aa', group: 'Effects', kind: 'select', options: [{ value: 'none', label: 'Off' }, { value: 'fxaa', label: 'FXAA' }, { value: 'smaa', label: 'SMAA' }] },
  { key: 'interiorWindows', label: 'Window interiors', param: 'windows', group: 'Effects', kind: 'toggle' },
  { key: 'rainParticles', label: 'Rain particles', param: 'rain', group: 'Effects', kind: 'range', min: 0, max: 20000, step: 500 },
  { key: 'drawDistance', label: 'Draw distance', param: 'draw', group: 'World', kind: 'range', min: 200, max: 3000, step: 50, unit: 'm' },
  { key: 'fogStart', label: 'Fog start', param: 'fog', group: 'World', kind: 'range', min: 50, max: 3000, step: 50, unit: 'm', advanced: true },
  { key: 'terrainLodBias', label: 'Terrain detail reduction', param: 'lod', group: 'World', kind: 'range', min: 0, max: 3, step: 1, advanced: true },
  { key: 'buildingLod0', label: 'Building detail distance', param: 'blod0', group: 'World', kind: 'range', min: 20, max: 1000, step: 10, unit: 'm' },
  { key: 'buildingLod1', label: 'Building mid distance', param: 'blod1', group: 'World', kind: 'range', min: 50, max: 2000, step: 10, unit: 'm', advanced: true },
  { key: 'buildingLod2', label: 'Building far distance', param: 'blod2', group: 'World', kind: 'range', min: 100, max: 3000, step: 50, unit: 'm', advanced: true },
  { key: 'treeImpostorDistance', label: 'Tree detail distance', param: 'trees', group: 'World', kind: 'range', min: 10, max: 400, step: 10, unit: 'm' },
  { key: 'propDensity', label: 'Prop density', param: 'props', group: 'World', kind: 'range', min: 0, max: 1, step: 0.05 },
  { key: 'grassDensity', label: 'Lawn grass', param: 'grass', group: 'World', kind: 'range', min: 0, max: 1, step: 0.05 },
  { key: 'treeDensity', label: 'Tree density', param: 'treedensity', group: 'World', kind: 'range', min: 0.1, max: 1, step: 0.05 },
  { key: 'groundTextureSize', label: 'Ground image', param: 'groundtex', group: 'World', kind: 'select', options: [{ value: 1024, label: '1024' }, { value: 2048, label: '2048' }, { value: 4096, label: '4096' }] },
  { key: 'envLighting', label: 'HDR sky light', param: 'env', group: 'Lighting', kind: 'toggle' },
  { key: 'landmarkModels', label: 'Landmark models', param: 'landmarks', group: 'World', kind: 'toggle' },
  { key: 'remotePlayerDetail', label: 'Other players', param: 'players', group: 'World', kind: 'select', options: [{ value: 'low', label: 'Simple' }, { value: 'medium', label: 'Standard' }, { value: 'high', label: 'Detailed' }] },
];

const FEATURE_BY_KEY = new Map<FeatureKey, Feature>(FEATURES.map((f) => [f.key, f]));
const LOD_INDEX: Partial<Record<FeatureKey, 0 | 1 | 2>> = { buildingLod0: 0, buildingLod1: 1, buildingLod2: 2 };

export function getFeature(s: QualitySettings, key: FeatureKey): FeatureValue {
  const li = LOD_INDEX[key];
  if (li !== undefined) return s.buildingLodDistances[li];
  return s[key as Exclude<FeatureKey, 'buildingLod0' | 'buildingLod1' | 'buildingLod2'>];
}

const TRUE_WORDS = new Set(['1', 'true', 'on', 'yes']);
const FALSE_WORDS = new Set(['0', 'false', 'off', 'no', 'none']);

/** Coerce an untrusted value (URL string, saved JSON, UI input) to a valid value for the feature, or undefined. */
export function coerceFeatureValue(f: Feature, raw: unknown): FeatureValue | undefined {
  if (f.kind === 'toggle') {
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'number') return raw !== 0;
    if (typeof raw === 'string') {
      const w = raw.trim().toLowerCase();
      if (TRUE_WORDS.has(w)) return true;
      if (FALSE_WORDS.has(w)) return false;
    }
    return undefined;
  }
  if (f.kind === 'select') {
    const text = String(raw).trim().toLowerCase();
    for (const o of f.options) if (String(o.value) === text) return o.value;
    // "0" / "off" selects the first (off-like) option of string selects: ?aa=0
    if (FALSE_WORDS.has(text)) return f.options[0].value;
    if (text === '1' || text === 'on' || text === 'true') {
      // "on" without a level: the second option (first non-off level)
      return f.options[Math.min(1, f.options.length - 1)].value;
    }
    return undefined;
  }
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return undefined;
  const clamped = Math.min(f.max, Math.max(f.min, n));
  return f.step >= 1 ? Math.round(clamped) : clamped;
}

/** Enforce cross-field invariants in place (min <= max, ascending LOD distances, fog inside draw distance). */
export function normalizeSettings(s: QualitySettings): QualitySettings {
  if (s.pixelRatioMin > s.pixelRatioMax) s.pixelRatioMin = s.pixelRatioMax;
  const d = s.buildingLodDistances;
  if (d[1] < d[0]) d[1] = d[0];
  if (d[2] < d[1]) d[2] = d[1];
  if (s.fogStart > s.drawDistance) s.fogStart = s.drawDistance;
  return s;
}

/** Returns a NEW settings object with one feature changed (invalid values leave it unchanged). */
export function setFeature(s: QualitySettings, key: FeatureKey, raw: unknown): QualitySettings {
  const out = cloneSettings(s);
  const f = FEATURE_BY_KEY.get(key);
  if (!f) return out;
  const v = coerceFeatureValue(f, raw);
  if (v === undefined) return out;
  const li = LOD_INDEX[key];
  if (li !== undefined) out.buildingLodDistances[li] = v as number;
  else (out as unknown as Record<string, FeatureValue>)[key] = v;
  // keep the pair consistent in the direction the user moved it
  if (key === 'pixelRatioMin' && out.pixelRatioMin > out.pixelRatioMax) out.pixelRatioMax = out.pixelRatioMin;
  if (key === 'drawDistance' && out.fogStart > out.drawDistance) out.fogStart = out.drawDistance * 0.55;
  return normalizeSettings(out);
}

export type QualityOverrides = Partial<Record<FeatureKey, FeatureValue>>;

function toParams(search: string | URLSearchParams): URLSearchParams {
  return typeof search === 'string' ? new URLSearchParams(search) : search;
}

/**
 * Parse per-feature URL overrides, e.g. `?shadows=0&post=0&bloom=1&draw=800&res=1`.
 * Parameters are listed in FEATURES[].param; additionally
 *   `res=<n>`  fixes the pixel ratio (min = max = n, dynamic resolution off) — same meaning as core/quality.ts,
 *   `aa=0`     also disables MSAA (legacy meaning of `?aa=0` in core/quality.ts).
 */
export function parseOverrides(search: string | URLSearchParams): QualityOverrides {
  const q = toParams(search);
  const out: QualityOverrides = {};
  for (const f of FEATURES) {
    const raw = q.get(f.param);
    if (raw === null) continue;
    const v = coerceFeatureValue(f, raw);
    if (v !== undefined) out[f.key] = v;
  }
  if (q.get('aa') === '0' && !q.has('msaa')) out.msaa = 0;
  const res = Number(q.get('res') ?? '');
  if (q.get('res') !== null && Number.isFinite(res) && res > 0) {
    const r = Math.min(3, Math.max(0.25, res));
    out.pixelRatioMin = r; out.pixelRatioMax = r; out.dynamicResolution = false;
  }
  return out;
}

/** Apply an overrides map (already parsed, or untrusted saved JSON) and return NEW settings. */
export function applyOverrideMap(s: QualitySettings, overrides: unknown): QualitySettings {
  let out = cloneSettings(s);
  if (!overrides || typeof overrides !== 'object') return out;
  const rec = overrides as Record<string, unknown>;
  // max before min so a fixed `res` below the preset minimum is not pushed back up
  const keys = Object.keys(rec).sort((a, b) => (a === 'pixelRatioMin' ? 1 : 0) - (b === 'pixelRatioMin' ? 1 : 0));
  for (const k of keys) {
    if (!FEATURE_BY_KEY.has(k as FeatureKey)) continue;
    if (k === 'pixelRatioMax') {
      const f = FEATURE_BY_KEY.get('pixelRatioMax')!;
      const v = coerceFeatureValue(f, rec[k]);
      if (typeof v === 'number') { out.pixelRatioMax = v; if (out.pixelRatioMin > v) out.pixelRatioMin = v; }
      continue;
    }
    out = setFeature(out, k as FeatureKey, rec[k]);
  }
  return normalizeSettings(out);
}

/** Per-feature toggles from the URL (`?shadows=0&post=0&...`) applied on top of `s`. Returns NEW settings. */
export function applyOverrides(s: QualitySettings, search: string | URLSearchParams): QualitySettings {
  return applyOverrideMap(s, parseOverrides(search));
}

/** The fields in which `s` differs from its preset's defaults (what gets persisted as the user's tweaks). */
export function diffFromPreset(s: QualitySettings): QualityOverrides {
  const base = presetSettings(s.preset);
  const out: QualityOverrides = {};
  for (const f of FEATURES) {
    const v = getFeature(s, f.key);
    if (v !== getFeature(base, f.key)) out[f.key] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Preset detection
// ---------------------------------------------------------------------------------------------

/** The subset of `navigator` (+ a media-query result) the heuristic looks at. All optional. */
export interface NavigatorLike {
  userAgent?: string;
  maxTouchPoints?: number;
  /** GB, Chromium only (capped at 8 by the browser). */
  deviceMemory?: number;
  hardwareConcurrency?: number;
  userAgentData?: { mobile?: boolean };
  /** Result of `matchMedia('(pointer: coarse)').matches`; see `readNavigator()`. */
  coarsePointer?: boolean;
}

/** Renderer capabilities the heuristic looks at; see `readRendererCaps()`. */
export interface RendererCapsLike {
  maxTextureSize?: number;
  /** Unmasked renderer string (WEBGL_debug_renderer_info) or gl.RENDERER. */
  rendererString?: string;
  isWebGL2?: boolean;
}

export interface PresetDetection { preset: QualityPreset; reasons: string[]; }

const MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile|Windows Phone|Opera Mini|Silk\//i;
const SOFTWARE_GL = /SwiftShader|llvmpipe|Software|softpipe|Microsoft Basic Render|Mesa OffScreen/i;
const INTEGRATED_GPU = /Intel|UHD|Iris|HD Graphics|Mali|Adreno|PowerVR|Radeon\(TM\) Graphics|Radeon Vega|Radeon R[2-7] /i;

/** Pure heuristic: which preset should this device start with. Anything doubtful resolves downwards. */
export function detectPreset(nav: NavigatorLike = {}, caps: RendererCapsLike = {}): PresetDetection {
  const reasons: string[] = [];
  const ua = nav.userAgent ?? '';
  const touch = (nav.maxTouchPoints ?? 0) > 0;
  const gpu = caps.rendererString ?? '';
  const mem = nav.deviceMemory;
  const cores = nav.hardwareConcurrency;
  const maxTex = caps.maxTextureSize;

  if (SOFTWARE_GL.test(gpu)) reasons.push(`software renderer (${gpu.slice(0, 48)})`);
  if (nav.userAgentData?.mobile === true || MOBILE_UA.test(ua)) reasons.push('mobile user agent');
  else if (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1) reasons.push('touch Mac user agent (tablet)');
  if (nav.coarsePointer === true && touch) reasons.push('coarse pointer + touch');
  if (mem !== undefined && mem <= 2) reasons.push(`deviceMemory ${mem} GB`);
  if (cores !== undefined && cores <= 2) reasons.push(`${cores} CPU cores`);
  if (maxTex !== undefined && maxTex < 8192) reasons.push(`max texture size ${maxTex}`);
  if (caps.isWebGL2 === false) reasons.push('no WebGL2');
  if (reasons.length > 0) return { preset: 'phone', reasons };

  // desktop needs positive evidence on every axis we can see
  const against: string[] = [];
  if (cores === undefined || cores < 8) against.push(`${cores ?? 'unknown'} CPU cores`);
  if (mem !== undefined && mem < 8) against.push(`deviceMemory ${mem} GB`);
  if (maxTex === undefined || maxTex < 16384) against.push(`max texture size ${maxTex ?? 'unknown'}`);
  if (gpu === '' || INTEGRATED_GPU.test(gpu)) against.push(gpu === '' ? 'unknown GPU' : 'integrated GPU');
  if (against.length > 0) return { preset: 'laptop', reasons: against };
  return { preset: 'desktop', reasons: [`${cores} cores, discrete GPU (${gpu.slice(0, 48)})`] };
}

// ---------------------------------------------------------------------------------------------
// Persistence (guarded: localStorage can throw in private mode / sandboxed iframes)
// ---------------------------------------------------------------------------------------------

export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void; }

export const STORAGE_KEY_PRESET = 'ucw.quality.preset';
export const STORAGE_KEY_OVERRIDES = 'ucw.quality.overrides';

export function loadSavedPreset(storage: StorageLike | null | undefined): QualityPreset | null {
  try { const v = storage?.getItem(STORAGE_KEY_PRESET); return isQualityPreset(v) ? v : null; } catch { return null; }
}
/** Persist (or with null: forget) the player's preset choice. Returns false when storage is unavailable. */
export function savePreset(storage: StorageLike | null | undefined, preset: QualityPreset | null): boolean {
  try {
    if (!storage) return false;
    if (preset === null) storage.removeItem(STORAGE_KEY_PRESET); else storage.setItem(STORAGE_KEY_PRESET, preset);
    return true;
  } catch { return false; }
}
export function loadSavedOverrides(storage: StorageLike | null | undefined): QualityOverrides {
  try {
    const raw = storage?.getItem(STORAGE_KEY_OVERRIDES);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as QualityOverrides) : {};
  } catch { return {}; }
}
export function saveOverrides(storage: StorageLike | null | undefined, overrides: QualityOverrides | null): boolean {
  try {
    if (!storage) return false;
    if (overrides === null || Object.keys(overrides).length === 0) storage.removeItem(STORAGE_KEY_OVERRIDES);
    else storage.setItem(STORAGE_KEY_OVERRIDES, JSON.stringify(overrides));
    return true;
  } catch { return false; }
}
/** Persist the preset choice and the per-feature tweaks relative to it. */
export function saveSettings(storage: StorageLike | null | undefined, s: QualitySettings): boolean {
  return savePreset(storage, s.preset) && saveOverrides(storage, diffFromPreset(s));
}

export type PresetSource = 'url' | 'saved' | 'auto';
export interface ResolveInput {
  search?: string | URLSearchParams;
  storage?: StorageLike | null;
  nav?: NavigatorLike;
  caps?: RendererCapsLike;
}
export interface ResolvedQuality { settings: QualitySettings; preset: QualityPreset; source: PresetSource; reasons: string[]; }

/** Preset choice: `?q=phone|laptop|desktop` beats the saved user choice beats the heuristic. */
export function resolvePreset(input: ResolveInput = {}): { preset: QualityPreset; source: PresetSource; reasons: string[] } {
  const q = toParams(input.search ?? '').get('q')?.toLowerCase();
  if (isQualityPreset(q)) return { preset: q, source: 'url', reasons: [`?q=${q}`] };
  const saved = loadSavedPreset(input.storage);
  if (saved) return { preset: saved, source: 'saved', reasons: ['saved choice'] };
  const d = detectPreset(input.nav, input.caps);
  return { preset: d.preset, source: 'auto', reasons: d.reasons };
}

/**
 * Full start-up resolution: preset (URL > saved > heuristic), then saved per-feature tweaks (only when the
 * preset is the saved one — tweaks are relative to it), then URL per-feature overrides (always win).
 */
export function resolveQuality(input: ResolveInput = {}): ResolvedQuality {
  const r = resolvePreset(input);
  let settings = presetSettings(r.preset);
  if (loadSavedPreset(input.storage) === r.preset) settings = applyOverrideMap(settings, loadSavedOverrides(input.storage));
  settings = applyOverrides(settings, input.search ?? '');
  return { settings, preset: r.preset, source: r.source, reasons: r.reasons };
}

// ---------------------------------------------------------------------------------------------
// Settings-panel model (labels + getters/setters). The DOM widget lives in panel.ts.
// ---------------------------------------------------------------------------------------------

export interface PanelItem {
  feature: Feature;
  key: FeatureKey;
  label: string;
  group: Feature['group'];
  advanced: boolean;
  /** False when the control has no effect with the current settings (e.g. bloom while post is off). */
  enabled(): boolean;
  get(): FeatureValue;
  /** Human-readable current value, e.g. "1.5x", "On", "FXAA". */
  format(): string;
  /** Coerces + stores the value; returns true when the settings changed. */
  set(value: unknown): boolean;
}

export interface PanelModel {
  /** Current settings (replaced, never mutated, on every change). */
  settings: QualitySettings;
  readonly presets: readonly { value: QualityPreset; label: string }[];
  readonly items: readonly PanelItem[];
  /** True when any feature differs from the preset defaults ("Custom"). */
  isCustom(): boolean;
  /** Switch preset: resets every feature to that preset's defaults. */
  setPreset(preset: QualityPreset): void;
  /** Reset to the current preset's defaults. */
  reset(): void;
  /** Replace the settings from outside (e.g. after an automatic downgrade) without firing onChange. */
  load(settings: QualitySettings): void;
}

export const PRESET_LABELS: Record<QualityPreset, string> = { phone: 'Low (phone)', laptop: 'Medium (laptop)', desktop: 'High (desktop)' };

const NEEDS_POST: ReadonlySet<FeatureKey> = new Set<FeatureKey>(['ao', 'bloom', 'bloomStrength', 'aa']);

function featureEnabled(s: QualitySettings, key: FeatureKey): boolean {
  if (NEEDS_POST.has(key) && !s.post) return false;
  if (key === 'bloomStrength') return s.bloom;
  if (key === 'shadowMapSize') return s.shadows > 0;
  if (key === 'pixelRatioMin') return s.dynamicResolution;
  return true;
}

export function formatFeatureValue(f: Feature, v: FeatureValue): string {
  if (f.kind === 'toggle') return v ? 'On' : 'Off';
  if (f.kind === 'select') return f.options.find((o) => o.value === v)?.label ?? String(v);
  const n = v as number;
  const text = f.step >= 1 ? String(Math.round(n)) : n.toFixed(2).replace(/\.?0+$/, '');
  return f.unit ? (f.unit === 'x' ? `${text}x` : `${text} ${f.unit}`) : text;
}

/**
 * Model behind the quality panel. `onChange(settings, key)` fires after every effective change with the new
 * settings object and the feature key that changed ('preset' for preset switches / resets).
 * Deliberately contains graphics features only: no time-of-day and no weather controls.
 */
export function createPanelModel(initial: QualitySettings, onChange: (settings: QualitySettings, key: FeatureKey | 'preset') => void): PanelModel {
  const model: PanelModel = {
    settings: cloneSettings(initial),
    presets: QUALITY_PRESETS.map((p) => ({ value: p, label: PRESET_LABELS[p] })),
    items: [],
    isCustom: () => Object.keys(diffFromPreset(model.settings)).length > 0,
    setPreset(preset) {
      if (!isQualityPreset(preset)) return;
      model.settings = presetSettings(preset);
      onChange(model.settings, 'preset');
    },
    reset() { model.setPreset(model.settings.preset); },
    load(settings) { model.settings = cloneSettings(settings); },
  };
  (model as unknown as { items: PanelItem[] }).items = FEATURES.map((f): PanelItem => ({
    feature: f, key: f.key, label: f.label, group: f.group, advanced: f.advanced === true,
    enabled: () => featureEnabled(model.settings, f.key),
    get: () => getFeature(model.settings, f.key),
    format: () => formatFeatureValue(f, getFeature(model.settings, f.key)),
    set(value) {
      const next = setFeature(model.settings, f.key, value);
      if (getFeature(next, f.key) === getFeature(model.settings, f.key)) return false;
      model.settings = next;
      onChange(next, f.key);
      return true;
    },
  }));
  return model;
}

// ---------------------------------------------------------------------------------------------
// Derived values
// ---------------------------------------------------------------------------------------------

/**
 * Effective pixel-ratio bounds on a display with the given devicePixelRatio. Rendering above the native
 * ratio is wasted work, so the preset maximum is capped by it — except for an explicitly fixed ratio
 * (`?res=`, min == max), which is honoured as given.
 */
export function pixelRatioBounds(s: Pick<QualitySettings, 'pixelRatioMin' | 'pixelRatioMax' | 'dynamicResolution'>, devicePixelRatio: number): { min: number; max: number } {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  if (s.pixelRatioMin === s.pixelRatioMax) return { min: s.pixelRatioMax, max: s.pixelRatioMax };
  const max = Math.min(s.pixelRatioMax, Math.max(1, dpr));
  if (!s.dynamicResolution) return { min: max, max };
  return { min: Math.min(s.pixelRatioMin, max), max };
}
