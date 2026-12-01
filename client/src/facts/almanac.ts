// Almanac: the player's collection — discovered facts and Campus Explorer stamps. Pure model (no DOM);
// persistence goes through an injected StorageLike (localStorage in the browser) and is fully guarded:
// a missing, full, disabled or corrupt storage never throws and never loses the in-memory state.

import type { FactPlace, ZoneId } from '../../../shared/types.ts';
import type { StampCatalog } from './catalog.ts';
import type { FactIndex } from './factIndex.ts';
import { CATEGORY_LABEL, parseStampKey, stampKey, type StampCategory } from './types.ts';

export const ALMANAC_VERSION = 2;
export const ALMANAC_STORAGE_KEY = 'ucla-campus-world:almanac';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

/** Serialised form (version 2). Timestamps are epoch milliseconds of the FIRST discovery. */
export interface AlmanacData {
  v: 2;
  facts: Record<string, number>;
  /** stampKey -> timestamp. Never contains 'fact:*' keys (facts live in `facts`). */
  stamps: Record<string, number>;
  updatedAt: number;
}

export interface CategoryProgress {
  category: StampCategory;
  label: string;
  have: number;
  total: number;
  /** 0..1 (0 when total is 0). */
  ratio: number;
}
export interface AlmanacProgress {
  categories: CategoryProgress[];
  have: number;
  total: number;
  ratio: number;
  /** Whole percent, floored so 100 only shows when everything is collected. */
  percent: number;
}

export interface NearestHint {
  place: FactPlace;
  /** Horizontal distance in metres. */
  distance: number;
  /** Compass bearing in degrees clockwise from north (0 = north = -z, 90 = east = +x). */
  bearing: number;
  /** Eight-point compass word for the bearing. */
  compass: string;
  /** Undiscovered facts waiting there. */
  remaining: number;
}

export type AlmanacChange =
  | { type: 'fact'; id: string; at: number }
  | { type: 'stamp'; key: string; category: StampCategory; id: string; at: number }
  | { type: 'bulk' };

export type LoadResult = 'empty' | 'loaded' | 'migrated' | 'corrupt' | 'unavailable';

export interface AlmanacOptions {
  storage?: StorageLike | null;
  storageKey?: string;
  now?: () => number;
  /** Save after every change (default true when a storage is given). */
  autosave?: boolean;
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

function validTime(t: unknown): t is number {
  return typeof t === 'number' && Number.isFinite(t) && t >= 0;
}

function cleanRecord(raw: unknown, fallbackTime: number, accept: (key: string) => boolean): Record<string, number> {
  const out: Record<string, number> = Object.create(null) as Record<string, number>;
  if (Array.isArray(raw)) {
    for (const k of raw) if (typeof k === 'string' && k && k.length <= 200 && accept(k)) out[k] = fallbackTime;
  } else if (raw && typeof raw === 'object') {
    for (const [k, t] of Object.entries(raw as Record<string, unknown>)) {
      if (!k || k.length > 200 || !accept(k)) continue;
      out[k] = validTime(t) ? t : fallbackTime;
    }
  }
  return out;
}

/**
 * Normalises any known serialised shape to version 2, or returns null when the value is not an almanac.
 *   v2: { v: 2, facts: {id: ts}, stamps: {key: ts}, updatedAt }
 *   v1: { version: 1, discovered: string[], stamps: string[], savedAt? }   (no per-item timestamps)
 *   v0: string[] of fact ids
 * Newer versions are read on a best-effort basis when they still carry v2-shaped `facts` / `stamps`.
 */
export function migrateAlmanacData(raw: unknown, now = 0): { data: AlmanacData; from: number } | null {
  const isStamp = (k: string): boolean => { const p = parseStampKey(k); return !!p && p.category !== 'fact'; };
  const any = (): boolean => true;
  if (Array.isArray(raw)) {
    return { data: { v: 2, facts: cleanRecord(raw, now, any), stamps: Object.create(null) as Record<string, number>, updatedAt: now }, from: 0 };
  }
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.version === 1 || (o.v === undefined && Array.isArray(o.discovered))) {
    const t = validTime(o.savedAt) ? o.savedAt : now;
    return { data: { v: 2, facts: cleanRecord(o.discovered, t, any), stamps: cleanRecord(o.stamps, t, isStamp), updatedAt: t }, from: 1 };
  }
  if (typeof o.v === 'number' && o.v >= 2 && o.facts && typeof o.facts === 'object') {
    const data: AlmanacData = {
      v: 2,
      facts: cleanRecord(o.facts, now, any),
      stamps: cleanRecord(o.stamps, now, isStamp),
      updatedAt: validTime(o.updatedAt) ? o.updatedAt : now,
    };
    return { data, from: o.v };
  }
  return null;
}

export class Almanac {
  private facts = new Map<string, number>();
  private stamps = new Map<string, number>();
  private counts = new Map<StampCategory, number>();
  private listeners = new Set<(c: AlmanacChange) => void>();
  private readonly storage: StorageLike | null;
  private readonly storageKey: string;
  private readonly now: () => number;
  autosave: boolean;
  /** Result of the last load() (constructor does not load; call load() explicitly). */
  lastLoad: LoadResult = 'empty';
  /** Message of the last storage failure, if any (quota, privacy mode ...). */
  lastStorageError: string | null = null;

  constructor(opts: AlmanacOptions = {}) {
    this.storage = opts.storage ?? null;
    this.storageKey = opts.storageKey ?? ALMANAC_STORAGE_KEY;
    this.now = opts.now ?? Date.now;
    this.autosave = opts.autosave ?? !!this.storage;
  }

  // ---------- facts ----------

  /** Records a fact. Idempotent: returns true only the first time. */
  discoverFact(id: string, at: number = this.now()): boolean {
    if (!id || this.facts.has(id)) return false;
    this.facts.set(id, at);
    this.changed({ type: 'fact', id, at });
    return true;
  }
  hasFact(id: string): boolean { return this.facts.has(id); }
  factTime(id: string): number | undefined { return this.facts.get(id); }
  get factCount(): number { return this.facts.size; }
  factIds(): string[] { return [...this.facts.keys()]; }

  // ---------- stamps ----------

  /** Records a stamp. Idempotent. Category 'fact' is routed to discoverFact. */
  stamp(category: StampCategory, id: string, at: number = this.now()): boolean {
    if (category === 'fact') return this.discoverFact(id, at);
    if (!id) return false;
    const key = stampKey(category, id);
    if (this.stamps.has(key)) return false;
    this.stamps.set(key, at);
    this.counts.set(category, (this.counts.get(category) ?? 0) + 1);
    this.changed({ type: 'stamp', key, category, id, at });
    return true;
  }
  hasStamp(category: StampCategory, id: string): boolean {
    return category === 'fact' ? this.facts.has(id) : this.stamps.has(stampKey(category, id));
  }
  hasKey(key: string): boolean {
    const p = parseStampKey(key);
    return !!p && this.hasStamp(p.category, p.id);
  }
  stampTime(category: StampCategory, id: string): number | undefined {
    return category === 'fact' ? this.facts.get(id) : this.stamps.get(stampKey(category, id));
  }
  /** Number of stamps held in a category (including ids the current data no longer knows). */
  count(category: StampCategory): number {
    return category === 'fact' ? this.facts.size : this.counts.get(category) ?? 0;
  }
  stampKeys(): string[] { return [...this.stamps.keys()]; }

  /** Most recent collected entries (facts and stamps), newest first. */
  recent(limit = 10): Array<{ key: string; at: number }> {
    const all: Array<{ key: string; at: number }> = [];
    for (const [id, at] of this.facts) all.push({ key: stampKey('fact', id), at });
    for (const [key, at] of this.stamps) all.push({ key, at });
    all.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
    return all.slice(0, limit);
  }

  // ---------- summaries ----------

  /** Progress against the catalog. Only entries the catalog knows are counted, so it can never exceed 100 %. */
  progress(catalog: StampCatalog): AlmanacProgress {
    const categories: CategoryProgress[] = [];
    let have = 0, total = 0;
    for (const category of catalog.categories()) {
      const defs = catalog.list(category);
      let n = 0;
      for (const d of defs) if (this.hasStamp(category, d.id)) n++;
      categories.push({ category, label: CATEGORY_LABEL[category], have: n, total: defs.length, ratio: defs.length ? n / defs.length : 0 });
      have += n; total += defs.length;
    }
    const ratio = total ? have / total : 0;
    return { categories, have, total, ratio, percent: total && have === total ? 100 : Math.min(99, Math.floor(ratio * 100)) };
  }

  /** How many facts of a place are discovered. */
  placeProgress(index: FactIndex, placeId: string): { have: number; total: number } {
    const list = index.factsAt(placeId);
    let have = 0;
    for (const f of list) if (this.facts.has(f.id)) have++;
    return { have, total: list.length };
  }

  /**
   * Nearest place in `zone` that still has an undiscovered fact — for an optional, gentle hint.
   * Returns null when everything in the zone is found or nothing lies within maxDistance.
   */
  nearestUndiscovered(index: FactIndex, zone: ZoneId, x: number, z: number, opts: { maxDistance?: number; minDistance?: number } = {}): NearestHint | null {
    const maxD = opts.maxDistance ?? Infinity, minD = opts.minDistance ?? 0;
    let best: FactPlace | null = null, bestD = Infinity, bestRemaining = 0;
    for (const p of index.places) {
      if (p.zone !== zone) continue;
      let remaining = 0;
      for (const f of index.factsAt(p.id)) if (!this.facts.has(f.id)) remaining++;
      if (!remaining) continue;
      const d = Math.hypot(p.pos[0] - x, p.pos[1] - z);
      if (d < minD || d > maxD) continue;
      if (d < bestD || (d === bestD && best !== null && p.id < best.id)) { best = p; bestD = d; bestRemaining = remaining; }
    }
    if (!best) return null;
    const bearing = (Math.atan2(best.pos[0] - x, -(best.pos[1] - z)) * 180 / Math.PI + 360) % 360;
    return { place: best, distance: bestD, bearing, compass: COMPASS[Math.round(bearing / 45) % 8], remaining: bestRemaining };
  }

  // ---------- change notification ----------

  onChange(fn: (c: AlmanacChange) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private changed(c: AlmanacChange): void {
    if (this.autosave) this.save();
    for (const fn of [...this.listeners]) fn(c);
  }

  // ---------- serialisation ----------

  toJSON(): AlmanacData {
    const facts: Record<string, number> = {}, stamps: Record<string, number> = {};
    for (const [k, t] of this.facts) facts[k] = t;
    for (const [k, t] of this.stamps) stamps[k] = t;
    return { v: 2, facts, stamps, updatedAt: this.now() };
  }
  exportJSON(): string { return JSON.stringify(this.toJSON()); }

  /**
   * Imports an exported string. mode 'merge' (default) keeps everything already collected; 'replace' swaps the
   * collection. Returns the number of newly added entries, or -1 when the string is not a valid almanac
   * (in which case nothing changes).
   */
  importJSON(json: string, mode: 'merge' | 'replace' = 'merge'): number {
    let raw: unknown;
    try { raw = JSON.parse(json); } catch { return -1; }
    const m = migrateAlmanacData(raw, this.now());
    if (!m) return -1;
    if (mode === 'replace') { this.facts.clear(); this.stamps.clear(); this.counts.clear(); }
    const added = this.mergeData(m.data);
    if (mode === 'replace' || added > 0) this.changed({ type: 'bulk' });
    return added;
  }

  /** Union with another almanac (or its data); the EARLIEST timestamp wins. Returns the number of new entries. */
  merge(other: Almanac | AlmanacData): number {
    const added = this.mergeData(other instanceof Almanac ? other.toJSON() : other);
    if (added > 0) this.changed({ type: 'bulk' });
    return added;
  }

  private mergeData(data: AlmanacData): number {
    let added = 0;
    for (const [id, t] of Object.entries(data.facts)) {
      const cur = this.facts.get(id);
      if (cur === undefined) { this.facts.set(id, t); added++; } else if (t < cur) this.facts.set(id, t);
    }
    for (const [key, t] of Object.entries(data.stamps)) {
      const p = parseStampKey(key);
      if (!p || p.category === 'fact') continue;
      const cur = this.stamps.get(key);
      if (cur === undefined) {
        this.stamps.set(key, t); added++;
        this.counts.set(p.category, (this.counts.get(p.category) ?? 0) + 1);
      } else if (t < cur) this.stamps.set(key, t);
    }
    return added;
  }

  /** Rewrites stamp keys (e.g. after ids changed in the data). Return null from fn to drop a key. */
  remapKeys(fn: (key: string) => string | null): void {
    const next = new Map<string, number>();
    for (const [key, t] of this.stamps) {
      const k = fn(key);
      if (!k || !parseStampKey(k)) continue;
      const cur = next.get(k);
      next.set(k, cur === undefined ? t : Math.min(cur, t));
    }
    this.stamps = next;
    this.counts.clear();
    for (const key of next.keys()) {
      const p = parseStampKey(key);
      if (p) this.counts.set(p.category, (this.counts.get(p.category) ?? 0) + 1);
    }
    this.changed({ type: 'bulk' });
  }

  reset(): void {
    this.facts.clear(); this.stamps.clear(); this.counts.clear();
    this.changed({ type: 'bulk' });
  }

  // ---------- persistence ----------

  /**
   * Loads from storage, MERGING into whatever is already in memory. Never throws.
   * Corrupt content is moved aside to `<key>:corrupt` (so nothing is silently destroyed) and ignored;
   * data written by a newer version is backed up to `<key>:backup-v<N>` before this version overwrites it.
   */
  load(): LoadResult {
    if (!this.storage) return (this.lastLoad = 'unavailable');
    let text: string | null;
    try { text = this.storage.getItem(this.storageKey); } catch (e) {
      this.lastStorageError = String((e as Error)?.message ?? e);
      return (this.lastLoad = 'unavailable');
    }
    if (text === null || text === '') return (this.lastLoad = 'empty');
    let raw: unknown, ok = true;
    try { raw = JSON.parse(text); } catch { ok = false; }
    const m = ok ? migrateAlmanacData(raw, this.now()) : null;
    if (!m) {
      this.trySet(`${this.storageKey}:corrupt`, text);
      return (this.lastLoad = 'corrupt');
    }
    if (m.from > ALMANAC_VERSION) this.trySet(`${this.storageKey}:backup-v${m.from}`, text);
    this.mergeData(m.data);
    const result: LoadResult = m.from === ALMANAC_VERSION ? 'loaded' : 'migrated';
    if (result === 'migrated') this.save();
    for (const fn of [...this.listeners]) fn({ type: 'bulk' });
    return (this.lastLoad = result);
  }

  /** Writes to storage. Returns false (and remembers the error) when storage is unavailable or full. */
  save(): boolean {
    if (!this.storage) return false;
    return this.trySet(this.storageKey, this.exportJSON());
  }

  private trySet(key: string, value: string): boolean {
    try { this.storage?.setItem(key, value); this.lastStorageError = null; return true; } catch (e) {
      this.lastStorageError = String((e as Error)?.message ?? e);
      return false;
    }
  }
}

/** window.localStorage when it exists and works, else null (private mode, SSR, sandboxed iframes ...). */
export function safeLocalStorage(): StorageLike | null {
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    if (!ls) return null;
    const probe = '__almanac_probe__';
    ls.setItem(probe, '1');
    ls.removeItem?.(probe);
    return ls;
  } catch { return null; }
}

/**
 * Rate limiter for the optional "something interesting is nearby" hint, so it can never become a nag:
 * silent until the player has gone `idleMs` without discovering anything, then at most one hint per
 * `cooldownMs`, never the same place twice in a row, and permanently silent once `enabled` is false.
 */
export class GentleHint {
  enabled = true;
  private lastDiscovery = -Infinity;
  private lastHint = -Infinity;
  private lastPlace: string | null = null;
  private started: number | null = null;

  constructor(private readonly opts: { idleMs?: number; cooldownMs?: number; maxDistance?: number; minDistance?: number } = {}) {}

  noteDiscovery(now: number): void { this.lastDiscovery = now; }

  /** Returns a hint when one is due, else null. */
  poll(almanac: Almanac, index: FactIndex, zone: ZoneId, x: number, z: number, now: number): NearestHint | null {
    if (!this.enabled) return null;
    if (this.started === null) this.started = now;
    const idle = this.opts.idleMs ?? 4 * 60_000, cooldown = this.opts.cooldownMs ?? 8 * 60_000;
    if (now - Math.max(this.lastDiscovery, this.started) < idle || now - this.lastHint < cooldown) return null;
    const hint = almanac.nearestUndiscovered(index, zone, x, z, { maxDistance: this.opts.maxDistance ?? 250, minDistance: this.opts.minDistance ?? 12 });
    if (!hint || hint.place.id === this.lastPlace) { this.lastHint = now; this.lastPlace = null; return null; }
    this.lastHint = now;
    this.lastPlace = hint.place.id;
    return hint;
  }

  static text(h: NearestHint): string {
    const d = h.distance < 95 ? `${Math.max(10, Math.round(h.distance / 10) * 10)} m` : `${Math.round(h.distance / 50) * 50} m`;
    return `A plaque is glinting about ${d} to the ${h.compass}.`;
  }
}
