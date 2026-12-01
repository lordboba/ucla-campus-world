// Contextual one-time tips with a strict rate limit (pure; the toast lives in view.ts).
// Rules: each tip shows at most once ever (persisted); never more than one tip per `minGapS`
// (default 45 s); never during a quest or while the intro is running; fully disableable.

import { defaultStore, readJson, writeJson, type KeyValueStore } from './storage.ts';

export const TIPS_KEY = 'ucw.tips.v1';

export const TIP_TEXT = {
  'quest-board': 'Quest boards list things to do nearby. Walk up and interact to pick one.',
  'fact-plaque': 'Plaques like this hold real campus history. Read one to add a stamp to your Almanac.',
  'indoors': 'You are inside. Follow the door signs to find a room, or open the map to pick a floor.',
  'rain': 'Real LA weather: it is raining in Westwood right now.',
} as const;
export type TipId = keyof typeof TIP_TEXT;

export interface TipContext {
  /** Monotonic seconds (e.g. performance.now() / 1000). */
  nowS: number;
  /** A quest / Class Rush round is in progress: stay quiet. */
  inQuest?: boolean;
  /** Something else owns the player's attention (intro running, modal open). */
  busy?: boolean;
}
export interface TipMessage { id: string; text: string; }

interface TipsRecord { enabled: boolean; seen: Record<string, true>; }

export class Tips {
  readonly minGapS: number;
  private rec: TipsRecord;
  private lastShownS = -Infinity;

  constructor(private readonly store: KeyValueStore = defaultStore(), minGapS = 45) {
    this.minGapS = minGapS;
    this.rec = readJson<TipsRecord>(store, TIPS_KEY, { enabled: true, seen: {} });
    if (!this.rec.seen || typeof this.rec.seen !== 'object') this.rec.seen = {};
  }

  get enabled(): boolean { return this.rec.enabled !== false; }
  /** Settings toggle ("Show tips"). Persisted. */
  setEnabled(on: boolean): void { this.rec.enabled = on; this.save(); }
  hasSeen(id: string): boolean { return this.rec.seen[id] === true; }

  /**
   * The game reports "this situation just happened" (first time near a quest board, first rain...).
   * Returns the tip to show now, or null (disabled / seen / rate-limited / in a quest). A tip that
   * was only held back by the rate limit or a quest is NOT used up: it can show the next time.
   * `text` overrides / supplies the wording for ids outside TIP_TEXT.
   */
  offer(id: TipId | (string & {}), ctx: TipContext, text?: string): TipMessage | null {
    if (!this.enabled || this.hasSeen(id) || ctx.inQuest || ctx.busy || !Number.isFinite(ctx.nowS) || id === '__proto__') return null;
    if (ctx.nowS - this.lastShownS < this.minGapS) return null;
    const body = text ?? (TIP_TEXT as Record<string, string>)[id];
    if (!body) return null;
    this.lastShownS = ctx.nowS;
    this.rec.seen[id] = true; this.save();
    return { id, text: body };
  }

  /** Seconds until another tip may show (0 = now). */
  cooldown(nowS: number): number { return Math.max(0, this.minGapS - (nowS - this.lastShownS)); }
  /** Forget which tips were seen (menu: "Reset tips"). */
  reset(): void { this.rec.seen = {}; this.lastShownS = -Infinity; this.save(); }
  private save(): void { writeJson(this.store, TIPS_KEY, this.rec); }
}
