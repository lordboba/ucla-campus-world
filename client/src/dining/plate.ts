// "Build a plate" (pure): grab a tray, collect up to five dishes from the stations that are serving, return the
// tray. Cosmetic only — no hunger, nothing forced. A finished plate gets a light-hearted style name and an emote
// the scene plays (thumbs-up / cheer). Deterministic: the dish a station hands out rotates per visit.

import type { DiningStationKind } from '../../../shared/dining.ts';

export const PLATE_MAX = 5;

export interface PlateItem { stationId: string; kind: DiningStationKind; dish: string; }
export interface PlateState { tray: boolean; items: PlateItem[]; visits: Record<string, number>; }

export const newPlate = (): PlateState => ({ tray: false, items: [], visits: {} });

export type PlateResult =
  | { ok: true; text: string; item?: PlateItem }
  | { ok: false; text: string };

export function grabTray(p: PlateState): PlateResult {
  if (p.tray) return { ok: false, text: 'You already have a tray.' };
  p.tray = true; p.items = [];
  return { ok: true, text: 'Tray and plate in hand — visit the stations to build a plate.' };
}

export function takeDish(p: PlateState, station: { id: string; kind: DiningStationKind; name: string; dishes: string[] }, open: boolean): PlateResult {
  if (!open) return { ok: false, text: `${station.name} is not serving right now.` };
  if (!p.tray) return { ok: false, text: 'Grab a tray first (next to the host stand).' };
  if (p.items.length >= PLATE_MAX) return { ok: false, text: 'Your tray is full — find a seat, or return the tray.' };
  const n = p.visits[station.id] ?? 0;
  p.visits[station.id] = n + 1;
  const dish = station.dishes.length ? station.dishes[n % station.dishes.length] : station.name.toLowerCase();
  const item: PlateItem = { stationId: station.id, kind: station.kind, dish };
  p.items.push(item);
  return { ok: true, text: `+ ${dish} (${p.items.length}/${PLATE_MAX})`, item };
}

/** Name of a plate (needs at least one item). */
export function plateStyle(items: readonly PlateItem[]): { name: string; emote: 'thumbs-up' | 'cheer' } {
  const kinds = new Set(items.map((i) => i.kind));
  const sweet = items.filter((i) => i.kind === 'dessert' || i.kind === 'soft-serve' || i.kind === 'bakery').length;
  if (!items.length) return { name: 'Empty tray', emote: 'thumbs-up' };
  if (sweet === items.length) return { name: 'Dessert first', emote: 'cheer' };
  if (kinds.has('salad') && kinds.size >= 3) return { name: 'Balanced plate', emote: 'thumbs-up' };
  if (kinds.size >= 4) return { name: 'Grand tour', emote: 'cheer' };
  if (kinds.has('pizza') && kinds.has('grill')) return { name: 'Comfort classic', emote: 'thumbs-up' };
  if (items.length >= PLATE_MAX) return { name: 'Stacked tray', emote: 'cheer' };
  return { name: 'Quick bite', emote: 'thumbs-up' };
}

export function returnTray(p: PlateState): PlateResult & { style?: ReturnType<typeof plateStyle> } {
  if (!p.tray) return { ok: false, text: 'Nothing to return.' };
  const style = plateStyle(p.items);
  const n = p.items.length;
  p.tray = false; p.items = [];
  return { ok: true, text: n ? `Tray returned — ${style.name}! Thanks for bussing your dishes.` : 'Tray returned.', style };
}
