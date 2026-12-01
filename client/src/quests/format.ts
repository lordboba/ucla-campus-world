// Small pure text helpers shared by the quest models and the DOM views.
import type { CosmeticSlot, Medal } from '../../../shared/quests.ts';

/** "m:ss" (rounded up so a countdown never shows 0:00 while time is left). Non-finite => "-:--". */
export function fmtClock(ms: number): string {
  if (!Number.isFinite(ms)) return '-:--';
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "m:ss.t" for results and best times. */
export function fmtPrecise(ms: number): string {
  if (!Number.isFinite(ms)) return '-:--';
  const t = Math.max(0, Math.round(ms / 100));
  const s = Math.floor(t / 10);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${t % 10}`;
}

export const SLOT_LABEL: Record<CosmeticSlot, string> = {
  title: 'Title', trail: 'Trail', accessory: 'Accessory', 'stamp-page': 'Stamp page', 'line-color': 'Line colour',
};
export const SLOT_ORDER: readonly CosmeticSlot[] = ['title', 'trail', 'line-color', 'accessory', 'stamp-page'];

export const MEDAL_LABEL: Record<Medal, string> = { gold: 'Gold medal', silver: 'Silver medal', bronze: 'Bronze medal', finisher: 'Finisher' };
export const MEDAL_RANK: Record<Medal, number> = { gold: 3, silver: 2, bronze: 1, finisher: 0 };
export const MEDAL_COLOR: Record<Medal, string> = { gold: '#ffd100', silver: '#cfd8e3', bronze: '#d08a4c', finisher: '#8bb8e8' };

export function betterMedal(a: Medal | undefined, b: Medal | undefined): Medal | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return MEDAL_RANK[b] > MEDAL_RANK[a] ? b : a;
}

/** Only #rgb / #rrggbb survive; anything else becomes the fallback (values end up in style attributes). */
export function safeColor(c: string | undefined, fallback = '#ffd100'): string {
  return typeof c === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(c) ? c : fallback;
}
