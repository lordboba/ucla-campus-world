// CardQueue: timing/queueing model behind the fact card popup. Pure (time is passed in), so the "several
// facts discovered at once" behaviour is unit-testable without a DOM.

import type { Fact, FactPlace } from '../../../shared/types.ts';

export interface CardItem {
  fact: Fact;
  place?: FactPlace;
  /** False when the player is re-reading a known fact (no "Added to your Bruin Almanac" line). */
  isNew: boolean;
  /** Position among the place's facts, when known ("2 of 3"). */
  position?: number;
  count?: number;
}

export interface CardQueueOptions {
  minMs?: number;        // default 6000
  maxMs?: number;        // default 14000
  msPerChar?: number;    // default 45
  /** Pending cards beyond this are dropped (they are in the Almanac anyway); `dropped` counts them. Default 6. */
  maxPending?: number;
  /** When at least this many cards wait, each card is shown for `hurryFactor` of its time. Default 2 / 0.6. */
  hurryAt?: number;
  hurryFactor?: number;
}

export class CardQueue {
  current: CardItem | null = null;
  /** Milliseconds the current card has been visible (not counting held time). */
  elapsed = 0;
  /** Pause the countdown (pointer over the card, card focused ...). */
  held = false;
  dropped = 0;
  private readonly pending: CardItem[] = [];
  private readonly o: Required<CardQueueOptions>;
  /** Bumped whenever `current` changes; the view re-renders when it differs from what it last drew. */
  revision = 0;

  constructor(opts: CardQueueOptions = {}) {
    this.o = {
      minMs: opts.minMs ?? 6000, maxMs: opts.maxMs ?? 14000, msPerChar: opts.msPerChar ?? 45,
      maxPending: opts.maxPending ?? 6, hurryAt: opts.hurryAt ?? 2, hurryFactor: opts.hurryFactor ?? 0.6,
    };
  }

  get pendingCount(): number { return this.pending.length; }

  /** Reading time for a card, before any hurry factor. */
  baseDuration(item: CardItem): number {
    const chars = item.fact.title.length + item.fact.text.length;
    return Math.max(this.o.minMs, Math.min(this.o.maxMs, 3000 + chars * this.o.msPerChar));
  }

  /** Time the current card stays up given the present backlog. */
  get duration(): number {
    if (!this.current) return 0;
    const base = this.baseDuration(this.current);
    return this.pending.length >= this.o.hurryAt ? base * this.o.hurryFactor : base;
  }

  /** 0..1 share of the current card's time that has passed. */
  get progress(): number {
    const d = this.duration;
    return d > 0 ? Math.min(1, this.elapsed / d) : 0;
  }

  /** Queue cards. A fact that is already showing or waiting is not queued twice. Returns how many were accepted. */
  push(items: readonly CardItem[]): number {
    let n = 0;
    for (const it of items) {
      if (this.current?.fact.id === it.fact.id || this.pending.some((p) => p.fact.id === it.fact.id)) continue;
      if (!this.current) { this.setCurrent(it); n++; continue; }
      if (this.pending.length >= this.o.maxPending) { this.dropped++; continue; }
      this.pending.push(it);
      n++;
    }
    return n;
  }

  /** Show a card right now (explicit interaction): replaces the current card, keeps the backlog. */
  showNow(item: CardItem): void {
    const i = this.pending.findIndex((p) => p.fact.id === item.fact.id);
    if (i >= 0) this.pending.splice(i, 1);
    this.setCurrent(item);
  }

  /** Advance time. Returns true when `current` changed (next card, or the queue ran empty). */
  tick(dtMs: number): boolean {
    if (!this.current || this.held || !(dtMs > 0)) return false;
    this.elapsed += dtMs;
    if (this.elapsed < this.duration) return false;
    this.advance();
    return true;
  }

  /** Close the current card (tap / Esc); the next one, if any, appears. */
  dismiss(): void {
    if (this.current) this.advance();
  }

  clear(): void {
    this.pending.length = 0;
    if (this.current) this.setCurrent(null);
  }

  private advance(): void {
    this.setCurrent(this.pending.shift() ?? null);
  }

  private setCurrent(item: CardItem | null): void {
    this.current = item;
    this.elapsed = 0;
    this.held = false;
    this.revision++;
  }
}
