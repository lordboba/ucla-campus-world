// Shared vocabulary of the facts module: stamp categories, stamp keys and small helpers.
//
// NOTE: the stamp vocabulary is defined locally (the module stays free of runtime imports from shared/quests),
// but it is IDENTICAL to shared/quests/stamps.ts — same categories, same `${category}:${id}` keys — and
// client/tests/facts/review.test.ts fails if the two ever drift apart. Should the key format change, edit
// `stampKey` / `parseStampKey` below and migrate stored keys through `Almanac.remapKeys`.

import type { Fact, FactPlace, XZ, ZoneId } from '../../../shared/types.ts';

export type StampCategory =
  | 'building'    // buildings entered
  | 'classroom'   // classrooms entered
  | 'dorm'        // dorms visited
  | 'fact'        // facts discovered (derived from the fact log, never stored twice)
  | 'landmark'    // landmarks visited (list supplied by the integrator)
  | 'dining'      // POIs: cafes, restaurants, food courts
  | 'library'     // POIs: libraries
  | 'sports'      // POIs: stadiums and sports venues
  | 'sculpture'   // POIs: artworks, statues, memorials, fountains
  | 'tunnel';     // tunnel stamps (world/tunnels.json)

export const STAMP_CATEGORIES: readonly StampCategory[] = [
  'fact', 'landmark', 'building', 'classroom', 'dorm', 'dining', 'library', 'sports', 'sculpture', 'tunnel',
];

export const CATEGORY_LABEL: Record<StampCategory, string> = {
  fact: 'Facts discovered',
  landmark: 'Landmarks',
  building: 'Buildings entered',
  classroom: 'Classrooms entered',
  dorm: 'Dorms visited',
  dining: 'Dining spots',
  library: 'Libraries',
  sports: 'Sports venues',
  sculpture: 'Sculptures & fountains',
  tunnel: 'Tunnel stamps',
};

export function isStampCategory(s: string): s is StampCategory {
  return (STAMP_CATEGORIES as readonly string[]).includes(s);
}

/** Key under which a stamp is stored: `${category}:${id}`. Ids may themselves contain ':' or '/'. */
export function stampKey(category: StampCategory, id: string): string {
  return `${category}:${id}`;
}

export function parseStampKey(key: string): { category: StampCategory; id: string } | null {
  const i = key.indexOf(':');
  if (i <= 0) return null;
  const category = key.slice(0, i);
  if (!isStampCategory(category)) return null;
  return { category, id: key.slice(i + 1) };
}

/** One collectible entry of the stamp book (what a tile shows). */
export interface StampDef {
  key: string;
  category: StampCategory;
  id: string;
  name: string;
  zone?: ZoneId;
  pos?: XZ;
}

/** A landmark the integrator wants in the Landmarks tab. `id` is free-form but must be stable. */
export interface LandmarkDef {
  id: string;
  name: string;
  zone: ZoneId;
  pos?: XZ;
  /** Optional links so that fact counts and auto-stamping can be derived. */
  buildingId?: string;
  classroomId?: string;
  poiId?: string;
  /** Accepted for compatibility with shared/quests' LandmarkRef but never displayed (unsourced free text). */
  blurb?: string;
}

export type FactCategory = Fact['category'];

export const FACT_CATEGORY_LABEL: Record<FactCategory, string> = {
  history: 'History',
  architecture: 'Architecture',
  sports: 'Sports',
  science: 'Science',
  culture: 'Culture',
  legend: 'Legend',
  housing: 'Housing',
  olympics: 'Olympics',
};

/** Chip colours per fact category (background, text). */
export const FACT_CATEGORY_COLOR: Record<FactCategory, [string, string]> = {
  history: ['#8a5a2b', '#fff3df'],
  architecture: ['#5b6b8c', '#eef3ff'],
  sports: ['#1f7a4d', '#e6fff2'],
  science: ['#0f6f86', '#e2fbff'],
  culture: ['#8b3f7c', '#ffeafb'],
  legend: ['#6a4bb3', '#f1eaff'],
  housing: ['#a0522d', '#fff0e6'],
  olympics: ['#b07a00', '#fff8dc'],
};

/** FNV-1a 32-bit hash; the single source of determinism for marker yaw, stamp art, etc. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small deterministic PRNG (mulberry32) seeded from a string. */
export function seededRandom(seed: string): () => number {
  let a = hash32(seed) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Up to three initials of a place name, skipping filler words: "Edwin W. Pauley Pavilion" -> "EWP". */
export function initialsOf(name: string, max = 3): string {
  const words = name.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter(Boolean);
  const skip = new Set(['of', 'the', 'and', 'for', 'at', 'de', 'la', 'a', 'an', 'in']);
  const strong = words.filter((w) => !skip.has(w.toLowerCase()));
  const use = strong.length ? strong : words;
  if (use.length === 1) {
    const w = use[0];
    return /^\d/.test(w) ? w.slice(0, 4).toUpperCase() : w.slice(0, 2).toUpperCase();
  }
  let out = '';
  for (const w of use) {
    if (out.length >= max) break;
    out += /^\d/.test(w) ? w.slice(0, Math.max(1, max - out.length)) : w[0].toUpperCase();
  }
  return out.slice(0, 4) || '?';
}

/**
 * Coarse, spoiler-free description of where a place is ("North Campus", "The Hill" ...), used as the teaser
 * for undiscovered facts. Purely positional; boundaries are approximate by design.
 */
export function areaOf(place: Pick<FactPlace, 'zone' | 'pos'>): string {
  const [x, z] = place.pos;
  if (place.zone === 'rosebowl') {
    if (Math.hypot(x, z) < 260) return 'the Rose Bowl';
    return z < 0 ? 'north of the Rose Bowl' : 'the Arroyo Seco';
  }
  // the Jackie Robinson Stadium zone is off campus (West LA): never label it with a UCLA-campus region
  if (place.zone === 'jrs') return 'the Jackie Robinson Stadium grounds';
  if (z > 800) return 'Westwood Village';
  if (x < -420) return z < 420 ? 'the Hill' : 'the southwest edge of campus';
  if (z > 380) return 'the Health Sciences end of campus';
  if (z > 150) return 'South Campus';
  if (z < -330) return 'the far north of campus';
  if (z < -120) return 'North Campus';
  if (x < -120) return 'the athletics corridor';
  return 'the heart of campus';
}
