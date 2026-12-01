// Pure view-models for the Bruin Almanac panel. The DOM layer (ui/almanacPanel.ts) only renders these.
// IMPORTANT: undiscovered facts are masked HERE — their title, text, source and category never leave this
// module, so the panel cannot leak them (and search cannot be used to fish for them).

import type { Fact, FactPlace } from '../../../shared/types.ts';
import type { Almanac } from './almanac.ts';
import type { StampCatalog } from './catalog.ts';
import type { FactIndex } from './factIndex.ts';
import { isLegend, normaliseText, safeLink, type SafeLink } from './sanitize.ts';
import {
  areaOf, FACT_CATEGORY_LABEL, type FactCategory, type LandmarkDef, type StampCategory, type StampDef,
} from './types.ts';

export interface FactRow {
  id: string;
  known: boolean;
  /** '???' when unknown. */
  title: string;
  /** '' when unknown. */
  text: string;
  /** Spoiler-free hint, e.g. "Somewhere around North Campus". Present on unknown rows. */
  teaser: string;
  placeName: string;
  category: FactCategory | null;
  categoryLabel: string;
  legend: boolean;
  link: SafeLink | null;
  discoveredAt: number | null;
}

export interface FactGroup {
  id: string;
  title: string;
  subtitle: string;
  have: number;
  total: number;
  rows: FactRow[];
}

export type FactGrouping = 'place' | 'category';

export function factRow(fact: Fact, place: FactPlace | undefined, almanac: Almanac): FactRow {
  const known = almanac.hasFact(fact.id);
  const area = place ? areaOf(place) : 'campus';
  if (!known) {
    return {
      id: fact.id, known: false, title: '???', text: '', teaser: `Somewhere around ${area}`,
      placeName: place?.name ?? '', category: null, categoryLabel: '', legend: false, link: null, discoveredAt: null,
    };
  }
  return {
    id: fact.id, known: true, title: fact.title, text: fact.text, teaser: '', placeName: place?.name ?? '',
    category: fact.category, categoryLabel: FACT_CATEGORY_LABEL[fact.category] ?? String(fact.category),
    legend: isLegend(fact), link: safeLink(fact.sourceUrl), discoveredAt: almanac.factTime(fact.id) ?? null,
  };
}

function rowMatches(row: FactRow, q: string): boolean {
  if (!q) return true;
  const hay = row.known
    ? `${row.title} ${row.text} ${row.placeName} ${row.categoryLabel}${row.legend ? ' campus legend' : ''}`
    : `${row.placeName} ${row.teaser}`;
  return normaliseText(hay).includes(q);
}

/**
 * Facts tab. Grouped by place (default; undiscovered rows show '???' + the area teaser under the place name)
 * or by category (undiscovered facts are pooled in one final "Still out there" group so their category
 * stays secret).
 */
export function buildFactsView(index: FactIndex, almanac: Almanac, opts: { groupBy?: FactGrouping; query?: string } = {}): FactGroup[] {
  const q = normaliseText(opts.query ?? '');
  const groups: FactGroup[] = [];
  if ((opts.groupBy ?? 'place') === 'place') {
    for (const place of index.places) {
      const facts = index.factsAt(place.id);
      if (!facts.length) continue;
      const all = facts.map((f) => factRow(f, place, almanac));
      const rows = all.filter((r) => rowMatches(r, q));
      if (!rows.length) continue;
      groups.push({
        id: place.id, title: place.name, subtitle: capitalise(areaOf(place)),
        have: all.filter((r) => r.known).length, total: all.length, rows,
      });
    }
    return groups;
  }
  const byCat = new Map<FactCategory, FactRow[]>();
  const unknown: FactRow[] = [];
  let unknownTotal = 0;
  for (const f of index.facts) {
    const row = factRow(f, index.placeOf(f), almanac);
    if (!row.known) { unknownTotal++; if (rowMatches(row, q)) unknown.push(row); continue; }
    if (!rowMatches(row, q)) continue;
    const list = byCat.get(f.category);
    if (list) list.push(row); else byCat.set(f.category, [row]);
  }
  for (const cat of Object.keys(FACT_CATEGORY_LABEL) as FactCategory[]) {
    const rows = byCat.get(cat);
    if (!rows) continue;
    groups.push({ id: `cat:${cat}`, title: FACT_CATEGORY_LABEL[cat], subtitle: '', have: rows.length, total: rows.length, rows });
  }
  if (unknown.length) {
    groups.push({ id: 'cat:?', title: 'Still out there', subtitle: 'Walk up to a glowing plaque to add it', have: 0, total: unknownTotal, rows: unknown });
  }
  return groups;
}

function capitalise(s: string): string { return s ? s[0].toUpperCase() + s.slice(1) : s; }

export interface StampTile {
  def: StampDef;
  have: boolean;
  at: number | null;
}
export interface StampPage {
  category: StampCategory;
  have: number;
  total: number;
  /** Matching tiles before paging. */
  matched: number;
  tiles: StampTile[];
}

/** Stamps tab grid: collected first (newest first), then the rest in catalog order; filtered and paged. */
export function buildStampPage(catalog: StampCatalog, almanac: Almanac, category: StampCategory, opts: { query?: string; limit?: number } = {}): StampPage {
  const q = normaliseText(opts.query ?? '');
  const got: StampTile[] = [], rest: StampTile[] = [];
  let have = 0;
  for (const def of catalog.list(category)) {
    const at = almanac.stampTime(category, def.id);
    if (at !== undefined) have++;
    // locked fact stamps keep their title secret, so they only match an empty query
    const searchable = category === 'fact' && at === undefined ? '' : def.name;
    if (q && !normaliseText(searchable).includes(q)) continue;
    (at !== undefined ? got : rest).push({ def, have: at !== undefined, at: at ?? null });
  }
  got.sort((a, b) => (b.at as number) - (a.at as number) || (a.def.key < b.def.key ? -1 : 1));
  const all = got.concat(rest);
  return { category, have, total: catalog.total(category), matched: all.length, tiles: all.slice(0, opts.limit ?? 48) };
}

/** Name to print under a tile: locked fact stamps stay '???'. */
export function tileLabel(tile: StampTile): string {
  return !tile.have && tile.def.category === 'fact' ? '???' : tile.def.name;
}

export interface LandmarkRow {
  def: LandmarkDef;
  visited: boolean;
  at: number | null;
  factsHave: number;
  factsTotal: number;
  area: string;
  /**
   * The line under the name: the title of a verified fact the player has already discovered at this landmark
   * (facts.json wording), or — while nothing is discovered there — just the part of campus it is in.
   * LandmarkDef.blurb is deliberately NOT shown: free-text blurbs are not sourced.
   */
  line: string;
}

/** Landmarks tab: visited first is NOT applied — the integrator's order is the tour order. */
export function buildLandmarkView(landmarks: readonly LandmarkDef[], almanac: Almanac, index: FactIndex, query = ''): LandmarkRow[] {
  const q = normaliseText(query);
  const rows: LandmarkRow[] = [];
  for (const def of landmarks) {
    if (q && !normaliseText(def.name).includes(q)) continue;
    let have = 0, total = 0, known = '';
    const count = (byPosition: boolean): void => {
      for (const p of index.places) {
        const hit = byPosition
          ? !!def.pos && p.zone === def.zone && Math.hypot(p.pos[0] - def.pos[0], p.pos[1] - def.pos[1]) < 8
          : (!!def.buildingId && p.buildingId === def.buildingId) || (!!def.classroomId && p.classroomId === def.classroomId) ||
            (!!def.poiId && p.id === def.poiId) || p.id === def.id;
        if (!hit) continue;
        for (const f of index.factsAt(p.id)) {
          total++;
          if (!almanac.hasFact(f.id)) continue;
          have++;
          if (!known && !f.legend && f.category !== 'legend') known = f.title;
        }
      }
    };
    count(false);
    if (total === 0) count(true); // no explicit link: fall back to "a fact place right here"
    const at = almanac.stampTime('landmark', def.id);
    const area = def.pos ? capitalise(areaOf({ zone: def.zone, pos: def.pos })) : def.zone === 'rosebowl' ? 'Pasadena' : def.zone === 'jrs' ? 'Jackie Robinson Stadium' : 'UCLA';
    rows.push({ def, visited: at !== undefined, at: at ?? null, factsHave: have, factsTotal: total, area, line: known || area });
  }
  return rows;
}
