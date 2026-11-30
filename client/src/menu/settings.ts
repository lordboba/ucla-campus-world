// Player settings: mouse sensitivity, draw distance, graphics quality.
// Persisted in localStorage ("ucw.settings"); pure helpers are unit tested.
// SettingsApplier pushes the values into the engine:
//   sensitivity  → player.sensitivity (PlayerController multiplies mouse/touch look by it)
// Graphics (preset, resolution, draw distance, shadows ...) are NOT stored here any more: they live in
// perf/settings.ts (QualitySettings, keys "ucw.quality.*") and are applied by Game.applyQuality(); the
// drawDistance / quality fields and their pure helpers below are kept only so old saved settings parse.

import type { GameplayHost } from '../game/host.ts';

export type Quality = 'low' | 'medium' | 'high';
export interface Settings { sensitivity: number; drawDistance: number; quality: Quality; }

export const SETTINGS_KEY = 'ucw.settings';
export const SENSITIVITY_RANGE = { min: 0.2, max: 3, step: 0.05 } as const;
export const DRAW_RANGE = { min: 300, max: 1700, step: 50 } as const;
export const DEFAULT_SETTINGS: Readonly<Settings> = { sensitivity: 1, drawDistance: 1700, quality: 'high' };
export const QUALITY_LABEL: Record<Quality, string> = { low: 'Low (fastest)', medium: 'Medium', high: 'High (sharpest)' };

const clampNum = (v: unknown, lo: number, hi: number, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);

/** Coerce anything (old/corrupt storage) into valid settings. */
export function sanitizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const q = r.quality;
  return {
    sensitivity: clampNum(r.sensitivity, SENSITIVITY_RANGE.min, SENSITIVITY_RANGE.max, DEFAULT_SETTINGS.sensitivity),
    drawDistance: clampNum(r.drawDistance, DRAW_RANGE.min, DRAW_RANGE.max, DEFAULT_SETTINGS.drawDistance),
    quality: q === 'low' || q === 'medium' || q === 'high' ? q : DEFAULT_SETTINGS.quality,
  };
}

/** Highest pixel ratio the renderer may use for a quality level. */
export function qualityMaxRatio(q: Quality, devicePixelRatio: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  if (q === 'low') return Math.min(dpr, 0.6);
  if (q === 'medium') return Math.min(dpr, 1);
  return Math.min(dpr, 2);
}

/** Fog range + camera far plane for a draw distance (1700 m reproduces the built-in 350 / 1700 / 2100). */
export function viewRange(drawDistance: number): { fogNear: number; fogFar: number; cameraFar: number; skyScale: number } {
  const d = Math.min(DRAW_RANGE.max, Math.max(DRAW_RANGE.min, drawDistance));
  const cameraFar = d + 400;
  // the sky dome (radius 1000, centred on the camera) must stay inside the far plane
  return { fogNear: Math.round(d * (350 / 1700)), fogFar: d, cameraFar, skyScale: Math.min(1, (cameraFar * 0.9) / 1000) };
}

export interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void; }

export class SettingsStore {
  private value: Settings;
  private listeners = new Set<(s: Settings, changed: Partial<Settings>) => void>();

  constructor(private storage: KeyValueStore | null = defaultStorage()) {
    let raw: unknown = null;
    try { raw = JSON.parse(storage?.getItem(SETTINGS_KEY) ?? 'null'); } catch { /* corrupt → defaults */ }
    this.value = sanitizeSettings(raw);
  }

  get(): Readonly<Settings> { return this.value; }

  set(patch: Partial<Settings>): void {
    const next = sanitizeSettings({ ...this.value, ...patch });
    const changed: Partial<Settings> = {};
    for (const k of Object.keys(next) as Array<keyof Settings>) if (next[k] !== this.value[k]) (changed as Record<string, unknown>)[k] = next[k];
    if (!Object.keys(changed).length) return;
    this.value = next;
    try { this.storage?.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* private mode / quota */ }
    for (const fn of [...this.listeners]) fn(next, changed);
  }

  reset(): void { this.set({ ...DEFAULT_SETTINGS }); }

  onChange(fn: (s: Settings, changed: Partial<Settings>) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
}

function defaultStorage(): KeyValueStore | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export class SettingsApplier {
  private offs: Array<() => void> = [];

  constructor(private host: GameplayHost, private store: SettingsStore) {
    this.offs.push(store.onChange((_s, changed) => this.apply(changed)));
    this.apply(store.get());
  }

  dispose(): void { for (const off of this.offs) off(); }

  apply(changed: Partial<Settings> = this.store.get()): void {
    const s = this.store.get();
    if (changed.sensitivity !== undefined) this.host.player.sensitivity = s.sensitivity;
  }
}
