// Proximity chat bubbles (pure model): lifetimes, per-speaker stacking, global cap, distance / time fading, text
// sanitising, wrapping and truncation. bubbleRenderer.ts draws the result as DOM elements projected over avatars.
import { SOCIAL_LIMITS, sanitizeSocialText } from '../../../shared/social.ts';

export type BubbleKind = 'quick' | 'emote';
export interface Bubble {
  id: number; owner: string; kind: BubbleKind;
  text: string; lines: string[];
  bornMs: number; dieMs: number;
}

export const BUBBLE_LIMITS = {
  maxPerOwner: 3,
  maxVisible: 10,
  lineChars: 24,
  maxLines: 3,
  minLifeMs: 4_000, maxLifeMs: 8_000, perCharMs: 65,
  fadeInMs: 140, fadeOutMs: 450,
  /** Fully opaque up to `nearM`, invisible from `farM` (quick-chats carry a little further). */
  nearM: 14, farM: 34, quickFarM: 48,
  linePx: 17, padPx: 12, gapPx: 4,
} as const;

/** Greedy word wrap by character count; over-long words are split; at most maxLines (the last one gets an ellipsis). */
export function wrapBubbleText(text: string, lineChars: number = BUBBLE_LIMITS.lineChars, maxLines: number = BUBBLE_LIMITS.maxLines): string[] {
  const lines: string[] = [];
  let cur = '';
  const flush = (): void => { if (cur) { lines.push(cur); cur = ''; } };
  for (const word of text.split(' ')) {
    let w = [...word];
    if (w.length === 0) continue;
    const curLen = [...cur].length;
    if (cur && curLen + 1 + w.length <= lineChars) { cur += ' ' + word; continue; }
    flush();
    while (w.length > lineChars) { lines.push(w.slice(0, lineChars).join('')); w = w.slice(lineChars); }
    cur = w.join('');
  }
  flush();
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    const last = [...kept[maxLines - 1]];
    kept[maxLines - 1] = (last.length >= lineChars ? last.slice(0, lineChars - 1).join('') : last.join('')).trimEnd() + '…';
    return kept;
  }
  return lines;
}

export function bubbleLifetimeMs(text: string): number {
  return Math.max(BUBBLE_LIMITS.minLifeMs, Math.min(BUBBLE_LIMITS.maxLifeMs, 3_000 + [...text].length * BUBBLE_LIMITS.perCharMs));
}

/** Opacity from age: quick fade in, hold, fade out at the end of life. */
export function bubbleTimeAlpha(b: Pick<Bubble, 'bornMs' | 'dieMs'>, nowMs: number): number {
  if (nowMs < b.bornMs || nowMs >= b.dieMs) return 0;
  const a = Math.min(1, (nowMs - b.bornMs) / BUBBLE_LIMITS.fadeInMs), z = Math.min(1, (b.dieMs - nowMs) / BUBBLE_LIMITS.fadeOutMs);
  return Math.min(a, z);
}
export function bubbleDistanceAlpha(dist: number, kind: BubbleKind = 'quick'): number {
  const far = kind === 'quick' ? BUBBLE_LIMITS.quickFarM : BUBBLE_LIMITS.farM;
  if (dist <= BUBBLE_LIMITS.nearM) return 1;
  if (!(dist < far)) return 0;         // also NaN
  return 1 - (dist - BUBBLE_LIMITS.nearM) / (far - BUBBLE_LIMITS.nearM);
}

/** Screen anchor of a speaker (the renderer projects the point above the avatar's head). */
export interface BubbleAnchor { x: number; y: number; dist: number; visible: boolean }
export interface PlacedBubble {
  bubble: Bubble;
  /** Centre-x and BOTTOM-y in CSS pixels; the bubble grows upwards from y. */
  x: number; y: number; width: number; height: number;
  alpha: number; scale: number;
  /** Distance of the speaker from the viewer (m). */
  dist: number;
}

export class BubbleModel {
  private list: Bubble[] = [];
  private nextId = 1;
  private placed: PlacedBubble[] = [];
  private owners: string[] = [];

  get count(): number { return this.list.length; }
  all(): readonly Bubble[] { return this.list; }

  /** Add a line said by `owner`. Returns null when nothing is left after sanitising. */
  add(owner: string, text: string, nowMs: number, kind: BubbleKind = 'quick', lifeMs?: number): Bubble | null {
    const clean = sanitizeSocialText(text, SOCIAL_LIMITS.bubbleMaxLen);
    if (!clean) return null;
    if (kind === 'emote') this.list = this.list.filter(b => b.owner !== owner || b.kind !== 'emote');
    const b: Bubble = { id: this.nextId++, owner, kind, text: clean, lines: wrapBubbleText(clean), bornMs: nowMs, dieMs: nowMs + (lifeMs ?? bubbleLifetimeMs(clean)) };
    this.list.push(b);
    // per-owner cap: the oldest of that speaker fades out now
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      if (this.list[i].owner !== owner) continue;
      if (++n > BUBBLE_LIMITS.maxPerOwner) this.list[i].dieMs = Math.min(this.list[i].dieMs, nowMs + BUBBLE_LIMITS.fadeOutMs);
    }
    return b;
  }

  removeOwner(owner: string): void { this.list = this.list.filter((b) => b.owner !== owner); }
  clear(): void { this.list.length = 0; }

  /** Drop expired bubbles. */
  prune(nowMs: number): void {
    let w = 0;
    for (let i = 0; i < this.list.length; i++) if (this.list[i].dieMs > nowMs) this.list[w++] = this.list[i];
    this.list.length = w;
  }

  /**
   * Screen layout for this frame. `anchorOf(owner)` returns the projected anchor or null (speaker not in view /
   * another space). Bubbles of one speaker stack upwards, newest at the bottom; when more than maxVisible bubbles
   * qualify, the speakers nearest to the viewer win. The returned array is reused between calls.
   */
  layout(nowMs: number, anchorOf: (owner: string) => BubbleAnchor | null, measure: (b: Bubble) => { width: number; height: number } = estimateBubbleSize): readonly PlacedBubble[] {
    this.prune(nowMs);
    const placed = this.placed;
    let n = 0;
    const owners = this.owners; owners.length = 0;
    for (const b of this.list) if (!owners.includes(b.owner)) owners.push(b.owner);
    for (const owner of owners) {
      const a = anchorOf(owner);
      if (!a || !a.visible) continue;
      let y = a.y;
      // near bubbles are drawn at full size, far ones shrink a little
      const scale = Math.max(0.62, Math.min(1, 9 / Math.max(a.dist, 1e-3)));
      for (let i = this.list.length - 1; i >= 0; i--) {
        const b = this.list[i];
        if (b.owner !== owner) continue;
        const alpha = bubbleTimeAlpha(b, nowMs) * bubbleDistanceAlpha(a.dist, b.kind);
        if (alpha <= 0.01) continue;
        const m = measure(b);
        let p = placed[n];
        if (!p) { p = { bubble: b, x: 0, y: 0, width: 0, height: 0, alpha: 0, scale: 1, dist: 0 }; placed[n] = p; }
        p.bubble = b; p.x = a.x; p.y = y; p.width = m.width * scale; p.height = m.height * scale; p.alpha = alpha; p.scale = scale;
        p.dist = a.dist;
        y -= p.height + BUBBLE_LIMITS.gapPx;
        n++;
      }
    }
    placed.length = n;
    if (n > BUBBLE_LIMITS.maxVisible) {
      placed.sort((p, q) => p.dist - q.dist || q.bubble.id - p.bubble.id);
      placed.length = BUBBLE_LIMITS.maxVisible;
    }
    return placed;
  }
}

/** Size estimate used when no DOM measurement is available (tests, first frame). */
export function estimateBubbleSize(b: Bubble): { width: number; height: number } {
  let longest = 0;
  for (const l of b.lines) longest = Math.max(longest, [...l].length);
  return { width: Math.round(longest * 7.6 + BUBBLE_LIMITS.padPx * 2), height: b.lines.length * BUBBLE_LIMITS.linePx + BUBBLE_LIMITS.padPx };
}
