// Versioned, guarded persistence for quest progress: unlocked cosmetics, equipped cosmetics, best times,
// the running solo quest and the Class Rush opt-in. Everything read back is sanitised field by field, so a
// save written by an older / newer / broken build can never crash the manager; at worst the run is dropped.
import { COSMETIC_REWARDS, getReward, isQuestId, reviveQuestInstance } from '../../../shared/quests.ts';
import type { CosmeticSlot, Medal, QuestId, QuestInstance } from '../../../shared/quests.ts';
import { MEDAL_RANK } from './format.ts';
import { usableInstance } from './validate.ts';

export const QUEST_SAVE_VERSION = 1;
export const QUEST_SAVE_KEY = 'ucla-campus-world:quests';

/** The slice of Web Storage the manager needs (localStorage satisfies it; tests pass a Map-backed fake). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface QuestRecord {
  completions: number;
  bestMs?: number;
  bestScore?: number;
  bestMedal?: Medal;
  lastAt?: number;
}
export type EquippedCosmetics = Partial<Record<CosmeticSlot, string>>;

export interface QuestSave {
  v: typeof QUEST_SAVE_VERSION;
  rewards: string[];
  equipped: EquippedCosmetics;
  records: Partial<Record<QuestId, QuestRecord>>;
  /** The running solo quest (plain JSON), or null. Multiplayer activities are never persisted. */
  active: QuestInstance | null;
  rushOptIn: boolean;
  trackerMinimized: boolean;
}

export function defaultSave(): QuestSave {
  return { v: QUEST_SAVE_VERSION, rewards: [], equipped: {}, records: {}, active: null, rushOptIn: false, trackerMinimized: false };
}

export type SaveStatus = 'empty' | 'ok' | 'reset';

const SLOTS: readonly CosmeticSlot[] = ['title', 'trail', 'accessory', 'stamp-page', 'line-color'];
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function cleanRewards(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const id of v) if (typeof id === 'string' && getReward(id) !== undefined && !out.includes(id)) out.push(id);
  return out;
}
function cleanEquipped(v: unknown, owned: readonly string[]): EquippedCosmetics {
  const out: EquippedCosmetics = {};
  if (!isObj(v)) return out;
  for (const slot of SLOTS) {
    const id = v[slot];
    if (typeof id !== 'string' || !owned.includes(id)) continue;
    if (getReward(id)?.slot === slot) out[slot] = id;
  }
  return out;
}
function cleanRecords(v: unknown): Partial<Record<QuestId, QuestRecord>> {
  const out: Partial<Record<QuestId, QuestRecord>> = {};
  if (!isObj(v)) return out;
  for (const [id, raw] of Object.entries(v)) {
    if (!isQuestId(id) || !isObj(raw)) continue;
    const rec: QuestRecord = { completions: fin(raw.completions) && raw.completions >= 0 ? Math.floor(raw.completions) : 0 };
    if (fin(raw.bestMs) && raw.bestMs >= 0) rec.bestMs = raw.bestMs;
    if (fin(raw.bestScore) && raw.bestScore >= 0) rec.bestScore = raw.bestScore;
    if (typeof raw.bestMedal === 'string' && raw.bestMedal in MEDAL_RANK) rec.bestMedal = raw.bestMedal as Medal;
    if (fin(raw.lastAt)) rec.lastAt = raw.lastAt;
    out[id] = rec;
  }
  return out;
}
function cleanActive(v: unknown): QuestInstance | null {
  // reviveQuestInstance checks the top level; usableInstance checks every objective field the reducer reads,
  // so a damaged or hand-edited save can never throw inside the game loop: the run is simply dropped
  const inst = reviveQuestInstance(v);
  return inst !== null && inst.status === 'active' && usableInstance(inst) ? inst : null;
}

/**
 * Turns whatever was stored into a valid QuestSave.
 *   v === QUEST_SAVE_VERSION -> 'ok' (still sanitised field by field)
 *   any other shape / version -> 'reset': known reward ids are salvaged when a `rewards` (or legacy `unlocked`)
 *                                array is present - cosmetics are the only thing a player would miss - and
 *                                everything else starts fresh. Add explicit migrations here when the version is bumped.
 */
export function parseSave(raw: unknown): { save: QuestSave; status: SaveStatus } {
  const save = defaultSave();
  if (raw === null || raw === undefined) return { save, status: 'empty' };
  if (!isObj(raw)) return { save, status: 'reset' };
  if (raw.v === QUEST_SAVE_VERSION) {
    save.rewards = cleanRewards(raw.rewards);
    save.equipped = cleanEquipped(raw.equipped, save.rewards);
    save.records = cleanRecords(raw.records);
    save.active = cleanActive(raw.active);
    save.rushOptIn = raw.rushOptIn === true;
    save.trackerMinimized = raw.trackerMinimized === true;
    return { save, status: 'ok' };
  }
  save.rewards = cleanRewards(Array.isArray(raw.rewards) ? raw.rewards : raw.unlocked);
  return { save, status: 'reset' };
}

export function loadSave(store: KeyValueStore | null, key = QUEST_SAVE_KEY): { save: QuestSave; status: SaveStatus } {
  if (!store) return { save: defaultSave(), status: 'empty' };
  let text: string | null;
  try { text = store.getItem(key); } catch { return { save: defaultSave(), status: 'empty' }; }
  if (text === null) return { save: defaultSave(), status: 'empty' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { save: defaultSave(), status: 'reset' }; }
  return parseSave(raw);
}

/** Returns false when the write failed (private mode, quota, disabled storage); the game simply carries on. */
export function writeSave(store: KeyValueStore | null, save: QuestSave, key = QUEST_SAVE_KEY): boolean {
  if (!store) return false;
  try { store.setItem(key, JSON.stringify(save)); return true; } catch { return false; }
}

/** window.localStorage when it exists and works, else null. Never throws. */
export function safeLocalStorage(): KeyValueStore | null {
  try {
    const ls = (globalThis as { localStorage?: KeyValueStore }).localStorage;
    if (!ls) return null;
    const probe = `${QUEST_SAVE_KEY}:probe`;
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch { return null; }
}

/** In-memory store for tests and for sessions where localStorage is unavailable. */
export function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { dump(): Record<string, string> } {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    dump: () => Object.fromEntries(m),
  };
}

export const ALL_REWARD_IDS: readonly string[] = COSMETIC_REWARDS.map((r) => r.id);
