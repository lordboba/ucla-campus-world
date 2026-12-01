// Overheard chatter: picks short lines for NPCs near the player from the line bank (data/lines), keyed by the NPC's
// academic area plus time / term / weather buckets. Rate-limited so it never gets spammy: one new snippet every
// 7-12 s at most, a 60 s cooldown per NPC, no line repeated within the last 120 picks of its bucket. Pure (no DOM).

import { ARTS_EXCHANGES, ARTS_LINES } from './data/lines/arts.ts';
import { LIFE_EXCHANGES, LIFE_LINES } from './data/lines/life.ts';
import { STEM_EXCHANGES, STEM_LINES } from './data/lines/stem.ts';
import type { AcademicArea, Exchange, LineBank, SituationBucket } from './data/lines/types.ts';
import { HURRIED, type Npc } from './crowd.ts';

export const LINES: LineBank = { ...STEM_LINES, ...ARTS_LINES, ...LIFE_LINES };
export const EXCHANGES: Partial<Record<AcademicArea, readonly Exchange[]>> = { ...STEM_EXCHANGES, ...ARTS_EXCHANGES, ...LIFE_EXCHANGES };
export type Bucket = AcademicArea | SituationBucket;

export interface ChatterContext {
  hour: number; weekday: number;
  phase: 'move-in' | 'midterms' | 'finals' | 'normal' | 'break';
  weather: { condition: string; precipMmH: number; tempC?: number | null; windSpeedMs?: number | null };
}

export interface Utterance { key: number; text: string; bucket: Bucket; follow?: string }

/** Situation buckets that apply right now (time, term, weather). */
export function situations(c: ChatterContext): SituationBucket[] {
  const out: SituationBucket[] = [];
  if (c.hour >= 6.5 && c.hour < 9.6) out.push('morning');
  if (c.hour >= 22 || c.hour < 3) out.push('lateNight');
  if (c.phase === 'midterms') out.push('midterms');
  if (c.phase === 'finals') out.push('finals');
  if (c.weekday === 0 || c.weekday === 6) out.push('weekend');
  const w = c.weather, cond = String(w.condition);
  if (w.precipMmH >= 0.1 || /rain|drizzle|thunder/.test(cond)) out.push('rain');
  else if (/fog|overcast|cloud/.test(cond)) out.push('gloom');
  if (w.tempC != null && w.tempC >= 29) out.push('hot');
  if (w.tempC != null && w.tempC <= 13) out.push('cold');
  if (w.windSpeedMs != null && w.windSpeedMs >= 8) out.push('wind');
  return out;
}

/** The bucket an NPC speaks from (rand in [0,1)). */
export function bucketFor(n: Pick<Npc, 'activity' | 'area' | 'role'>, sit: readonly SituationBucket[], rand: number): Bucket {
  if (n.activity === 'skate') return 'skate';
  if (n.activity === 'tour') return n.role === 'guide' ? 'tour' : 'general';
  if (n.activity === 'late' || n.activity === 'cart') return 'hurry';
  if (HURRIED.has(n.activity) && rand < 0.3) return 'hurry';   // most walkers on their way to class still talk shop
  if (n.activity === 'toDining' && rand < 0.5) return 'dining';
  if (n.activity === 'play' || n.activity === 'jog') return 'athletics';
  if (sit.length && rand > 0.8) return sit[Math.floor(((rand - 0.8) / 0.2) * sit.length) % sit.length];
  return LINES[n.area]?.length ? n.area : 'general';
}

export class Chatter {
  enabled = true;
  /** Seconds between snippets (min, max). */
  gap: [number, number] = [7, 12];
  radius = 8;
  private next = 3;
  private readonly spokeAt = new Map<number, number>();
  private readonly recent = new Map<Bucket, number[]>();
  private clock = 0;
  private seed: number;
  constructor(seed = 7) { this.seed = seed >>> 0 || 7; }

  private rand(): number { // xorshift: chatter is local flavour, it does not need to match other clients
    let x = this.seed; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.seed = x >>> 0; return this.seed / 4294967296;
  }

  /** Pick a line from a bucket avoiding recent repeats. */
  pick(bucket: Bucket): string | null {
    const list = LINES[bucket];
    if (!list?.length) return null;
    const rec = this.recent.get(bucket) ?? [];
    const keepN = Math.min(120, Math.floor(list.length * 0.8));
    let idx = Math.floor(this.rand() * list.length);
    for (let a = 0; a < list.length && rec.includes(idx); a++) idx = (idx + 1) % list.length;
    rec.push(idx); while (rec.length > keepN) rec.shift();
    this.recent.set(bucket, rec);
    return list[idx];
  }

  /**
   * Advance by dt; returns a new utterance when one is due and a suitable NPC is near (else null). `live` must be
   * sorted by distance (the crowd's census order is close enough).
   */
  update(dt: number, live: readonly Npc[], ctx: ChatterContext): Utterance | null {
    this.clock += dt;
    if (!this.enabled) return null;
    this.next -= dt;
    if (this.next > 0) return null;
    const sit = situations(ctx);
    let best: Npc | null = null;
    for (const n of live) {
      if (n.dist > this.radius || n.fade < 0.8) continue;
      const last = this.spokeAt.get(n.key);
      if (last !== undefined && this.clock - last < 60) continue;
      if (!best || n.dist < best.dist) best = n;
    }
    if (!best) { this.next = 1; return null; }
    const bucket = bucketFor(best, sit, this.rand());
    const text = this.pick(bucket);
    if (!text) { this.next = 1; return null; }
    this.spokeAt.set(best.key, this.clock);
    if (this.spokeAt.size > 400) for (const [k, v] of this.spokeAt) if (this.clock - v > 60) this.spokeAt.delete(k);
    this.next = this.gap[0] + this.rand() * (this.gap[1] - this.gap[0]);
    return { key: best.key, text, bucket };
  }

  /** A one-line exchange for the E key on a non-hurrying NPC (null for hurried ones). */
  exchange(n: Pick<Npc, 'activity' | 'area' | 'key'>): Utterance | null {
    if (HURRIED.has(n.activity)) return null;
    const list = EXCHANGES[n.area]?.length ? EXCHANGES[n.area]! : EXCHANGES.general ?? [];
    if (!list.length) return null;
    const e = list[Math.floor(this.rand() * list.length)];
    this.spokeAt.set(n.key, this.clock);
    this.next = Math.max(this.next, 6);
    return { key: n.key, text: e.npc, follow: e.follow, bucket: n.area };
  }

  /** Test helper: time since the last snippet was allowed. */
  get cooldown(): number { return Math.max(0, this.next); }
}
