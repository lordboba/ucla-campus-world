// Local, versioned storage of personal bests / best medals / claimed rewards for the point games.
// (Timed runs with ghosts live in BestRunStore, shared/replay.ts.) Pure: the key/value store is injected.
import type { ActivityId, Medal } from '../../../shared/minigames.ts';
import type { KeyValueStore } from '../../../shared/replay.ts';
import { betterMedal, isBetter } from './hudModels.ts';

export const MINI_STORE_KEY = 'ucw.minigames.progress';
export const MINI_STORE_VERSION = 1;
const MEDALS: readonly Medal[] = ['gold', 'silver', 'bronze', 'finisher'];

export class MiniProgress {
  private best = new Map<string, number>();
  private medals = new Map<string, Medal>();
  private claimed = new Set<string>();
  private readonly storage: KeyValueStore | null;
  private readonly key: string;

  constructor(storage: KeyValueStore | null, key: string = MINI_STORE_KEY) {
    this.storage = storage; this.key = key;
    try {
      const raw = storage?.getItem(key);
      const p = raw ? (JSON.parse(raw) as { v?: unknown; best?: unknown; medals?: unknown; claimed?: unknown }) : null;
      if (p && p.v === MINI_STORE_VERSION) {
        if (p.best && typeof p.best === 'object') for (const [k, v] of Object.entries(p.best as Record<string, unknown>).slice(0, 200)) if (typeof v === 'number' && Number.isFinite(v) && v >= 0) this.best.set(k, v);
        if (p.medals && typeof p.medals === 'object') for (const [k, v] of Object.entries(p.medals as Record<string, unknown>).slice(0, 50)) if (MEDALS.includes(v as Medal)) this.medals.set(k, v as Medal);
        if (Array.isArray(p.claimed)) for (const id of p.claimed.slice(0, 200)) if (typeof id === 'string' && id.length <= 64) this.claimed.add(id);
      }
    } catch { /* unreadable or from another version: start fresh */ }
  }

  bestScore(boardId: string): number | null { return this.best.get(boardId) ?? null; }
  bestMedal(activity: ActivityId): Medal | null { return this.medals.get(activity) ?? null; }
  hasReward(id: string): boolean { return this.claimed.has(id); }

  /** Records a finished round. Returns the previous best and whether this one is better. */
  record(boardId: string, kind: 'points' | 'time', score: number): { previous: number | null; improved: boolean } {
    const previous = this.bestScore(boardId);
    const improved = Number.isFinite(score) && isBetter(kind, score, previous);
    if (improved) {
      this.best.delete(boardId); this.best.set(boardId, score);
      while (this.best.size > 200) this.best.delete(this.best.keys().next().value as string);
      this.save();
    }
    return { previous, improved };
  }

  /**
   * Medal earned: remembers the best one and returns the reward ids that are NEW (gold also grants the
   * silver and bronze rewards, so nothing is missed by skipping a tier).
   */
  earn(activity: ActivityId, medal: Medal | null, rewards: Partial<Record<Medal, string>>): string[] {
    if (!medal) return [];
    this.medals.set(activity, betterMedal(this.bestMedal(activity), medal)!);
    const tiers: Medal[] = medal === 'gold' ? ['bronze', 'silver', 'gold'] : medal === 'silver' ? ['bronze', 'silver'] : medal === 'bronze' ? ['bronze'] : [];
    const fresh: string[] = [];
    for (const t of tiers) { const id = rewards[t]; if (id && !this.claimed.has(id)) { this.claimed.add(id); fresh.push(id); } }
    this.save();
    return fresh;
  }

  private save(): void {
    try {
      this.storage?.setItem(this.key, JSON.stringify({ v: MINI_STORE_VERSION, best: Object.fromEntries(this.best), medals: Object.fromEntries(this.medals), claimed: [...this.claimed] }));
    } catch { /* quota / private mode: memory only */ }
  }
}
