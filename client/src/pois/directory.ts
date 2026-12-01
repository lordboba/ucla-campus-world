// Named places (dining, cafés, shops, libraries, theatres, museums, sports venues, gardens, plazas, sights ...):
// a pure, searchable directory with waypoint targets, plus interactable descriptors for stamp-worthy POIs.
import type { Poi, PoiKind, XZ, ZoneId } from '../../../shared/types.ts';
import { classifyPoi, PLACE_CATEGORIES, type PlaceCategory } from './classify.ts';
import { normalizeText } from './util.ts';

export interface WaypointTarget { zone: ZoneId; pos: XZ; buildingId?: string; label: string }

export interface PlaceEntry {
  /** Same as the POI id ("node/1", "way/2" ...). */
  id: string;
  name: string;
  /** alt_name / official_name / brand / operator, when they differ from the name. */
  altNames: string[];
  category: PlaceCategory;
  kind: PoiKind;
  sub?: string;
  /** Short human description: "Café · coffee shop", "Library", "Tennis court". */
  detail: string;
  zone: ZoneId;
  pos: XZ;
  buildingId?: string;
  landmark: boolean;
  /** Worth a stamp; `stampKey` is set when true. */
  stamp: boolean;
  stampKey?: string;
  /** Where an outdoor name plaque should stand when `pos` is unsuitable (centre of a pool / pond / fountain). */
  signPos?: XZ;
  /** What the map / directory UI passes to game.setWaypoint(). */
  target: WaypointTarget;
  openingHours?: string;
  /** Normalised name (search key). */
  norm: string;
}

export interface PlaceHit { entry: PlaceEntry; score: number; distance?: number }
export interface PlaceQuery { zone?: ZoneId; category?: PlaceCategory; limit?: number; near?: XZ }

/** Stamp categories of shared/quests/stamps.ts (StampCategory) that a POI can earn. */
export type PoiStampCategory = 'dining' | 'library' | 'sports' | 'sculpture' | 'landmark';

/** Same table as POI_CATEGORY in shared/quests/stamps.ts: these keys are in the shared stamp book. */
const BOOK_CATEGORY: Partial<Record<PoiKind, PoiStampCategory>> = {
  cafe: 'dining', restaurant: 'dining', fast_food: 'dining', food_court: 'dining',
  library: 'library', stadium: 'sports', sports_venue: 'sports',
  artwork: 'sculpture', statue: 'sculpture', memorial: 'sculpture', fountain: 'sculpture',
};
/** Stamp-worthy kinds the shared book does not list (yet): same key format, nearest category. */
const EXTRA_CATEGORY: Partial<Record<PoiKind, PoiStampCategory>> = { bar: 'dining', pitch: 'sports', pool: 'sports', track: 'sports' };

/**
 * Stamp key of a POI in the shared/quests.ts format `stampKey(category, poi.id)` = "<category>:<POI id>":
 * the book's own category for dining / library / sports-venue / sculpture kinds (these keys ARE in
 * buildStampBook(...).all; verified by tests/pois), "landmark:<id>" for other landmark POIs, and the nearest
 * category for the remaining stamp-worthy kinds (gardens, pitches, pools, museums, theatres: not in the shared book
 * today, so collectStamps ignores them until it lists them). A POI can earn several stamps (e.g. a landmark that is
 * also a library): feed `{ t: 'reached-poi', poiId }` to stampsForEvent for the authoritative set.
 */
export function poiStampKey(poi: { id: string; kind: PoiKind; landmark?: boolean }): string {
  const cat = BOOK_CATEGORY[poi.kind] ?? (poi.landmark ? 'landmark' : EXTRA_CATEGORY[poi.kind] ?? 'landmark');
  return `${cat}:${poi.id}`;
}

const KIND_LABEL: Partial<Record<PoiKind, string>> = {
  cafe: 'Café', restaurant: 'Restaurant', fast_food: 'Quick bites', food_court: 'Food court', bar: 'Bar', shop: 'Shop',
  library: 'Library', theatre: 'Theatre', cinema: 'Cinema', museum: 'Museum', gallery: 'Gallery', garden: 'Garden',
  park: 'Park', plaza: 'Plaza', court: 'Court', quad: 'Quad', pitch: 'Sports field', pool: 'Pool', track: 'Track',
  stadium: 'Stadium', sports_venue: 'Sports venue', artwork: 'Artwork', statue: 'Statue', memorial: 'Memorial',
  historic: 'Historic site', fountain: 'Fountain', water: 'Water feature', hotel: 'Hotel', place_of_worship: 'Place of worship',
  parking: 'Parking', campus: 'Campus', service: 'Service', office: 'Office', attraction: 'Attraction',
};

function describe(p: Poi): string {
  const base = KIND_LABEL[p.kind] ?? 'Place';
  const extra = p.tags?.cuisine ?? p.tags?.sport ?? (p.sub && p.sub !== 'yes' ? p.sub : undefined);
  return extra ? `${base} · ${extra.split(';')[0].replace(/_/g, ' ')}` : base;
}

export interface PlaceDirectoryOptions {
  /** Replace the default stamp key (see poiStampKey). */
  stampKeyOf?: (poi: Poi) => string;
}

export class PlaceDirectory {
  readonly entries: PlaceEntry[] = [];
  private byId = new Map<string, PlaceEntry>();
  private words = new Map<PlaceEntry, { name: string[]; extra: string[] }>();

  constructor(pois: ReadonlyArray<Poi>, opts: PlaceDirectoryOptions = {}) {
    const keyOf = opts.stampKeyOf ?? poiStampKey;
    for (const p of pois) {
      if (!p.name || this.byId.has(p.id)) continue;
      const h = classifyPoi(p);        // no exclude: places rendered by other modules still belong in the directory
      if (!h.place) continue;
      const alt: string[] = [];
      for (const k of ['alt_name', 'official_name', 'brand', 'operator'] as const) {
        const v = p.tags?.[k];
        if (v) for (const part of v.split(';')) { const t = part.trim(); if (t && t !== p.name && !alt.includes(t)) alt.push(t); }
      }
      const e: PlaceEntry = {
        id: p.id, name: p.name, altNames: alt, category: h.place, kind: p.kind, detail: describe(p), zone: p.zone,
        pos: [p.pos[0], p.pos[1]], landmark: p.landmark === true, stamp: h.stamp,
        target: { zone: p.zone, pos: [p.pos[0], p.pos[1]], label: p.name }, norm: normalizeText(p.name),
      };
      if (p.sub) e.sub = p.sub;
      if (p.buildingId) { e.buildingId = p.buildingId; e.target.buildingId = p.buildingId; }
      if (h.stamp) e.stampKey = keyOf(p);
      if ((p.kind === 'pool' || p.kind === 'water' || p.kind === 'fountain') && p.ring && p.ring.length >= 3) {
        // just outside the outline, beyond its first vertex as seen from the centre
        const v = p.ring[0], dx = v[0] - p.pos[0], dz = v[1] - p.pos[1], l = Math.hypot(dx, dz) || 1;
        e.signPos = [v[0] + (dx / l) * 1.6, v[1] + (dz / l) * 1.6];
      }
      if (p.tags?.opening_hours) e.openingHours = p.tags.opening_hours;
      this.entries.push(e);
      this.byId.set(e.id, e);
      const extra = normalizeText([...alt, p.tags?.cuisine ?? '', p.tags?.sport ?? '', p.sub ?? '', p.kind, h.place].join(' '));
      this.words.set(e, { name: e.norm.split(' ').filter(Boolean), extra: extra.split(' ').filter(Boolean) });
    }
    this.entries.sort((a, b) => a.norm < b.norm ? -1 : a.norm > b.norm ? 1 : a.id < b.id ? -1 : 1);
  }

  get size(): number { return this.entries.length; }
  get(id: string): PlaceEntry | undefined { return this.byId.get(id); }

  /** Categories with at least one place (in `zone` when given), in display order. */
  categories(zone?: ZoneId): { id: PlaceCategory; label: string; count: number }[] {
    const counts = new Map<PlaceCategory, number>();
    for (const e of this.entries) if (!zone || e.zone === zone) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
    return PLACE_CATEGORIES.filter((c) => counts.has(c.id)).map((c) => ({ id: c.id, label: c.label, count: counts.get(c.id)! }));
  }

  /** Places of a category, alphabetical. */
  byCategory(category: PlaceCategory, zone?: ZoneId): PlaceEntry[] {
    return this.entries.filter((e) => e.category === category && (!zone || e.zone === zone));
  }

  /**
   * Ranked search, case- and diacritic-insensitive. Every query word must match a word of the name (or of the
   * alternative names / cuisine / sport / kind, at a lower score) as a prefix or substring. Ranking: exact name >
   * name prefix > all words are name-word prefixes > substring / secondary matches; landmarks and shorter names
   * first on ties, then nearer to `near`, then alphabetical. Empty query => alphabetical (or nearest-first with `near`).
   */
  search(query: string, q: PlaceQuery = {}): PlaceHit[] {
    const nq = normalizeText(query);
    const tokens = nq.split(' ').filter(Boolean);
    const hits: PlaceHit[] = [];
    for (const e of this.entries) {
      if (q.zone && e.zone !== q.zone) continue;
      if (q.category && e.category !== q.category) continue;
      let score = 0;
      if (tokens.length) {
        const w = this.words.get(e)!;
        let ok = true;
        for (const t of tokens) {
          let best = 0;
          for (const word of w.name) {
            const s = word === t ? 40 : word.startsWith(t) ? 30 : word.includes(t) ? 12 : 0;
            if (s > best) best = s;
          }
          if (best < 30) for (const word of w.extra) {
            const s = word === t ? 10 : word.startsWith(t) ? 8 : 0;
            if (s > best) best = s;
          }
          if (!best) { ok = false; break; }
          score += best;
        }
        if (!ok) continue;
        if (e.norm === nq) score += 1000;
        else if (e.norm.startsWith(nq)) score += 500;
        else if (e.norm.includes(nq)) score += 200;
        if (e.landmark) score += 15;
        score -= Math.min(10, w.name.length);      // prefer the tighter match
      }
      const hit: PlaceHit = { entry: e, score };
      if (q.near) hit.distance = Math.hypot(e.pos[0] - q.near[0], e.pos[1] - q.near[1]);
      hits.push(hit);
    }
    hits.sort((a, b) => b.score - a.score
      || (a.distance ?? 0) - (b.distance ?? 0)
      || (a.entry.norm < b.entry.norm ? -1 : a.entry.norm > b.entry.norm ? 1 : a.entry.id < b.entry.id ? -1 : 1));
    return q.limit !== undefined ? hits.slice(0, Math.max(0, q.limit)) : hits;
  }

  /** The n places nearest to (x, z) in a zone, nearest first. */
  nearest(zone: ZoneId, x: number, z: number, n: number, opts: { category?: PlaceCategory; maxDist?: number; stampOnly?: boolean } = {}): PlaceHit[] {
    const max = opts.maxDist ?? Infinity;
    const hits: PlaceHit[] = [];
    for (const e of this.entries) {
      if (e.zone !== zone) continue;
      if (opts.category && e.category !== opts.category) continue;
      if (opts.stampOnly && !e.stamp) continue;
      const d = Math.hypot(e.pos[0] - x, e.pos[1] - z);
      if (d <= max) hits.push({ entry: e, score: 0, distance: d });
    }
    hits.sort((a, b) => a.distance! - b.distance! || (a.entry.id < b.entry.id ? -1 : 1));
    return hits.slice(0, Math.max(0, n));
  }
}

/** Shape-compatible with client/src/player/interaction.ts `Interactable` (structural; no import of the core). */
export interface PoiInteractable {
  id: string;
  kind: 'poi';
  x: number; z: number;
  radius: number;
  prompt: string;
  owner: string;
  data: PoiInteractData;
}
export interface PoiInteractData { poiId: string; name: string; category: PlaceCategory; stampKey: string; zone: ZoneId; buildingId?: string; detail: string }

/**
 * Interactables for stamp-worthy places of a zone (dining, cafés, libraries, sports venues, gardens, museums,
 * theatres and every landmark). `anchorOf` lets the caller move the trigger out of a building (e.g. to the sign
 * anchor / nearest entrance); default is the POI position. owner = "pois:<zone>".
 */
export function stampInteractables(dir: PlaceDirectory, zone: ZoneId, anchorOf?: (e: PlaceEntry) => XZ | undefined): PoiInteractable[] {
  const out: PoiInteractable[] = [];
  for (const e of dir.entries) {
    if (e.zone !== zone || !e.stamp || !e.stampKey) continue;
    const a = anchorOf?.(e) ?? e.pos;
    const data: PoiInteractData = { poiId: e.id, name: e.name, category: e.category, stampKey: e.stampKey, zone, detail: e.detail };
    if (e.buildingId) data.buildingId = e.buildingId;
    out.push({ id: `poi:${e.id}`, kind: 'poi', x: a[0], z: a[1], radius: e.buildingId ? 4 : 6, prompt: `Visit ${e.name}`, owner: `pois:${zone}`, data });
  }
  return out;
}
