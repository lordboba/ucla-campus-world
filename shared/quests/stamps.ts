// Campus Explorer Stamps: the always-on, untimed collection. This module only computes keys, totals and
// progress; the client persists the collected set (localStorage) and decides when a stamp is earned.
// Key format and categories match client/src/facts/types.ts: `${category}:${id}`.
import type { Poi } from '../types.ts';
import { buildingImportance } from '../importance.ts';
import { importanceOfQuestData, indexQuestData, resolveLandmarks } from './data.ts';
import type { QuestData } from './data.ts';
import type { QuestEffect, QuestEvent } from './types.ts';

export type StampCategory = 'building' | 'classroom' | 'dorm' | 'fact' | 'landmark' | 'dining' | 'library' | 'sports' | 'sculpture' | 'tunnel';
export const STAMP_CATEGORIES: readonly StampCategory[] = ['fact', 'landmark', 'building', 'classroom', 'dorm', 'dining', 'library', 'sports', 'sculpture', 'tunnel'];
export const STAMP_CATEGORY_LABEL: Record<StampCategory, string> = {
  fact: 'Facts discovered', landmark: 'Landmarks', building: 'Buildings entered', classroom: 'Classrooms entered', dorm: 'Dorms visited',
  dining: 'Dining spots', library: 'Libraries', sports: 'Sports venues', sculpture: 'Sculptures & fountains', tunnel: 'Tunnel stamps',
};
/** Stamp-book page (cosmetic) earned by finishing a category. */
export const STAMP_CATEGORY_REWARD: Record<StampCategory, string> = {
  fact: 'page-facts', landmark: 'page-landmarks', building: 'page-buildings', classroom: 'page-classrooms', dorm: 'page-dorms',
  dining: 'page-dining', library: 'page-libraries', sports: 'page-sports', sculpture: 'page-sculptures', tunnel: 'page-tunnels',
};
/** Cosmetics for total stamp counts (the first stamp earns the cover page). */
export const STAMP_MILESTONES: readonly { count: number; rewardId: string }[] = [
  { count: 1, rewardId: 'page-explorer-cover' }, { count: 10, rewardId: 'title-wanderer' }, { count: 50, rewardId: 'trail-ink-drops' },
  { count: 150, rewardId: 'line-postmark' }, { count: 400, rewardId: 'acc-compass-beanie' }, { count: 1000, rewardId: 'title-knows-every-door' },
];

export function isStampCategory(s: string): s is StampCategory { return (STAMP_CATEGORIES as readonly string[]).includes(s); }
/** `${category}:${id}`; ids may themselves contain ':' or '/'. */
export function stampKey(category: StampCategory, id: string): string { return `${category}:${id}`; }
export function parseStampKey(key: string): { category: StampCategory; id: string } | null {
  const i = key.indexOf(':');
  if (i <= 0) return null;
  const category = key.slice(0, i);
  return isStampCategory(category) ? { category, id: key.slice(i + 1) } : null;
}

const POI_CATEGORY: Partial<Record<Poi['kind'], StampCategory>> = {
  cafe: 'dining', restaurant: 'dining', fast_food: 'dining', food_court: 'dining',
  library: 'library', stadium: 'sports', sports_venue: 'sports',
  artwork: 'sculpture', statue: 'sculpture', memorial: 'sculpture', fountain: 'sculpture',
};
/** Tour-relevant landmark ids that get a stamp (time-trial-only anchors do not). */
const STAMPED_LANDMARKS = new Set(['royce-hall', 'powell-library', 'janss-steps', 'bruin-bear', 'inverted-fountain', 'pauley-pavilion', 'wooden-statue', 'boelter-3420', 'fox-theater', 'rose-bowl', 'jackie-robinson-stadium', 'jackie-robinson-field', 'founders-rock', 'sculpture-garden']);

export interface StampBook {
  /** Every collectible key per category (totals are the array lengths). */
  keys: Record<StampCategory, string[]>;
  all: ReadonlySet<string>;
  total: number;
  /** Lookups used by `stampsForEvent`. */
  byBuilding: ReadonlyMap<string, string[]>;   // Building.id -> keys earned by entering it (building, dorm)
  byPoi: ReadonlyMap<string, string[]>;        // Poi.id -> keys earned by reaching it
  byLandmark: ReadonlyMap<string, string>;     // landmark id -> key
}

/** Computes the full stamp list from whatever data is loaded. Missing files just give empty categories. */
export function buildStampBook(data: QuestData): StampBook {
  const keys: Record<StampCategory, string[]> = { fact: [], landmark: [], building: [], classroom: [], dorm: [], dining: [], library: [], sports: [], sculpture: [], tunnel: [] };
  const all = new Set<string>();
  const byBuilding = new Map<string, string[]>();
  const byPoi = new Map<string, string[]>();
  const byLandmark = new Map<string, string>();
  const add = (cat: StampCategory, id: string): string | null => {
    const k = stampKey(cat, id);
    if (all.has(k)) return null;
    all.add(k);
    keys[cat].push(k);
    return k;
  };
  const link = (m: Map<string, string[]>, id: string, k: string): void => { const l = m.get(id); if (l) { if (!l.includes(k)) l.push(k); } else m.set(id, [k]); };

  // every published zone that is loaded (ucla, rosebowl, jrs): same rule as client/src/facts/catalog.ts
  const importance = importanceOfQuestData(data);
  for (const zone of [data.zones.ucla, data.zones.rosebowl, data.zones.jrs]) {
    for (const b of zone?.buildings ?? []) {
      // "Buildings entered": only buildings the game lets you enter (THE ENTERABLE RULE, shared/importance.ts), so
      // 100 % stays reachable; named ones only (an unnamed housing block is covered by its dorm stamp)
      if (!b.name || b.kind === 'part' || !buildingImportance(b, importance).enterable) continue;
      const k = add('building', b.id);
      if (k) link(byBuilding, b.id, k);
    }
  }
  const idx = indexQuestData(data);
  for (const c of idx.rooms) add('classroom', c.id);
  for (const d of data.dorms ?? []) {
    if (!d || !d.inZone || !Array.isArray(d.osmBuildingIds) || d.osmBuildingIds.length === 0 || !d.osmBuildingIds.every((id) => idx.buildings.has(id))) continue;
    const k = add('dorm', d.id);
    if (k) for (const id of d.osmBuildingIds) link(byBuilding, id, k);
  }
  for (const f of data.facts ?? []) if (f && typeof f.id === 'string') add('fact', f.id);
  const landmarkPois = new Set<string>();
  for (const m of resolveLandmarks(data).values()) {
    if (!STAMPED_LANDMARKS.has(m.id) && !(data.landmarks ?? []).includes(m)) continue;
    const k = add('landmark', m.id);
    if (!k) continue;
    byLandmark.set(m.id, k);
    if (m.poiId !== undefined) { link(byPoi, m.poiId, k); landmarkPois.add(m.poiId); }
  }
  for (const p of data.pois ?? []) {
    if (!p || !data.zones[p.zone]) continue;
    if (p.landmark === true && p.name && !landmarkPois.has(p.id)) {
      const k = add('landmark', p.id);
      if (k) { byLandmark.set(p.id, k); link(byPoi, p.id, k); }
    }
    const cat = POI_CATEGORY[p.kind];
    if (cat === undefined || !p.name) continue;
    const k = add(cat, p.id);
    if (k) link(byPoi, p.id, k);
  }
  const seenTunnel = new Set<string>();
  for (const s of data.tunnelStamps ?? []) {
    if (!s || typeof s.id !== 'string' || seenTunnel.has(s.id)) continue;
    seenTunnel.add(s.id);
    add('tunnel', s.id);
  }
  return { keys, all, total: all.size, byBuilding, byPoi, byLandmark };
}

/** Which stamps does this (ordinary free-roam) event earn? Works with or without an active quest. */
export function stampsForEvent(book: StampBook, ev: QuestEvent): string[] {
  const only = (k: string): string[] => (book.all.has(k) ? [k] : []);
  switch (ev.t) {
    case 'entered-building': return book.byBuilding.get(ev.buildingId)?.slice() ?? [];
    case 'entered-room': return only(stampKey('classroom', ev.classroomId));
    case 'entered-dorm-room': return only(stampKey('dorm', ev.dormId));
    case 'reached-poi': return book.byPoi.get(ev.poiId)?.slice() ?? [];
    case 'interacted': {
      const k = book.byLandmark.get(ev.targetId);
      return k !== undefined ? [k] : book.byPoi.get(ev.targetId)?.slice() ?? [];
    }
    case 'collected': return only(ev.stampKey);
    default: return [];
  }
}

export interface StampProgress {
  total: number;
  collected: number;
  fraction: number;                 // 0..1
  categories: { category: StampCategory; label: string; total: number; collected: number; complete: boolean }[];
  /** Cosmetics earned so far (milestones + finished categories). */
  rewardIds: string[];
  nextMilestone: { count: number; rewardId: string } | null;
}

export function stampProgress(book: StampBook, collected: Iterable<string>): StampProgress {
  const have = new Set<string>();
  for (const k of collected) if (book.all.has(k)) have.add(k);
  const rewardIds: string[] = [];
  for (const m of STAMP_MILESTONES) if (have.size >= m.count) rewardIds.push(m.rewardId);
  const categories = STAMP_CATEGORIES.map((category) => {
    const list = book.keys[category];
    let n = 0;
    for (const k of list) if (have.has(k)) n++;
    const complete = list.length > 0 && n === list.length;
    if (complete) rewardIds.push(STAMP_CATEGORY_REWARD[category]);
    return { category, label: STAMP_CATEGORY_LABEL[category], total: list.length, collected: n, complete };
  });
  return {
    total: book.total, collected: have.size, fraction: book.total > 0 ? have.size / book.total : 0, categories, rewardIds,
    nextMilestone: STAMP_MILESTONES.find((m) => have.size < m.count && m.count <= book.total) ?? null,
  };
}

/**
 * Adds stamps to the collected set (returns a new set; unknown or already-held keys are ignored) and
 * reports the presentation effects: one toast per new stamp and a reward for each newly reached
 * milestone / finished category.
 */
export function collectStamps(book: StampBook, collected: ReadonlySet<string>, keys: readonly string[]): { collected: Set<string>; added: string[]; effects: QuestEffect[] } {
  const next = new Set(collected);
  const added: string[] = [];
  for (const k of keys) if (book.all.has(k) && !next.has(k)) { next.add(k); added.push(k); }
  const effects: QuestEffect[] = [];
  if (added.length === 0) return { collected: next, added, effects };
  const before = new Set(stampProgress(book, collected).rewardIds);
  const after = stampProgress(book, next);
  for (const k of added) {
    const cat = parseStampKey(k)!.category;
    const c = after.categories.find((x) => x.category === cat)!;
    effects.push({ t: 'toast', text: `New stamp - ${c.label} ${c.collected}/${c.total}`, tone: 'good' });
  }
  for (const id of after.rewardIds) if (!before.has(id)) effects.push({ t: 'reward', rewardId: id });
  return { collected: next, added, effects };
}
