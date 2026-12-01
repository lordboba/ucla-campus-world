// Local persistence for the intro and the tips (pure against an injected Storage-like object).

export interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void; }

/** In-memory fallback (private browsing, tests). */
export class MemoryStore implements KeyValueStore {
  private readonly m = new Map<string, string>();
  getItem(key: string): string | null { return this.m.get(key) ?? null; }
  setItem(key: string, value: string): void { this.m.set(key, value); }
  removeItem(key: string): void { this.m.delete(key); }
}

/** window.localStorage when usable, else a MemoryStore. Never throws. */
export function defaultStore(): KeyValueStore {
  try {
    const ls = (globalThis as { localStorage?: KeyValueStore }).localStorage;
    if (ls) { ls.setItem('ucw.probe', '1'); ls.removeItem('ucw.probe'); return ls; }
  } catch { /* storage disabled */ }
  return new MemoryStore();
}

export function readJson<T>(store: KeyValueStore, key: string, fallback: T): T {
  try {
    const raw = store.getItem(key);
    if (!raw) return fallback;
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? { ...fallback, ...(v as object) } as T : fallback;
  } catch { return fallback; }
}
export function writeJson(store: KeyValueStore, key: string, value: unknown): void {
  try { store.setItem(key, JSON.stringify(value)); } catch { /* quota / disabled: the intro simply shows again */ }
}

export const INTRO_KEY = 'ucw.intro.v1';
export interface IntroRecord { seen: boolean; reason?: string; choice?: string; at?: number; }

export class IntroStore {
  constructor(private readonly store: KeyValueStore = defaultStore()) {}
  get(): IntroRecord { return readJson<IntroRecord>(this.store, INTRO_KEY, { seen: false }); }
  get seen(): boolean { return this.get().seen === true; }
  markSeen(reason: string, choice?: string, at = Date.now()): void { writeJson(this.store, INTRO_KEY, { seen: true, reason, choice, at }); }
  /** Forget (used by "Replay intro" in the menu). */
  reset(): void { try { this.store.removeItem(INTRO_KEY); } catch { /* ignore */ } }
}
