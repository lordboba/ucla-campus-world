// StampCatalog: everything that CAN be collected, computed from the loaded data files. Pure.
// Totals in the Almanac are always derived from here, never hard-coded.

import type {
  Building, ClassroomFile, DormFile, FactFile, Poi, PoiFile, PoiKind, TunnelFile, ZoneId,
} from '../../../shared/types.ts';
import { FactIndex } from './factIndex.ts';
import { STAMP_CATEGORIES, stampKey, type LandmarkDef, type StampCategory, type StampDef } from './types.ts';

/** The few Zone / Building fields the catalog reads (a full Zone from shared/types.ts fits). */
export type CatalogBuilding = Pick<Building, 'id'> & Partial<Pick<Building, 'name' | 'code' | 'kind' | 'centroid' | 'entrances'>>;
export interface CatalogZone {
  id: ZoneId;
  bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
  buildings: ReadonlyArray<CatalogBuilding>;
}

export interface CatalogSources {
  facts?: FactFile | null;
  /** Zone files (or just their id + buildings). */
  zones?: ReadonlyArray<CatalogZone> | null;
  classrooms?: ClassroomFile | null;
  dorms?: DormFile | null;
  pois?: PoiFile | null;
  tunnels?: TunnelFile | null;
  landmarks?: readonly LandmarkDef[] | null;
  /** Override which buildings count (default: named and not a building part — the shared/quests rule). */
  isEnterable?: (b: CatalogBuilding) => boolean;
  /**
   * Whether a classroom's host building can be entered (THE ENTERABLE RULE, shared/importance.ts): a room in a
   * building without a door has no stamp (= shared/quests/data.ts indexQuestData). Default: every host.
   */
  roomHostEnterable?: (b: CatalogBuilding) => boolean;
  /**
   * Reachability filter applied to EVERY candidate stamp (after the rules above): return false to leave a stamp
   * out of the book because the game cannot award it (a building without a door, a place in a zone that is not
   * published ...). Keeps "100 %" reachable; with the published files nothing is filtered out.
   */
  include?: (def: StampDef) => boolean;
}

// The collectible rules below deliberately mirror shared/quests/stamps.ts (buildStampBook), so the Almanac and
// the quest stamp book agree key for key; tests/facts/review.test.ts compares the two on the real files.
const DINING: ReadonlySet<PoiKind> = new Set<PoiKind>(['cafe', 'restaurant', 'fast_food', 'food_court']);
const SPORTS: ReadonlySet<PoiKind> = new Set<PoiKind>(['stadium', 'sports_venue']);
const SCULPTURE: ReadonlySet<PoiKind> = new Set<PoiKind>(['artwork', 'statue', 'memorial', 'fountain']);

/** Stamp category of a POI, or null when the POI is not collectible (unnamed, street furniture ...). */
export function poiStampCategory(poi: Pick<Poi, 'kind' | 'name'>): StampCategory | null {
  if (typeof poi.name !== 'string' || !poi.name.trim()) return null;
  if (DINING.has(poi.kind)) return 'dining';
  if (poi.kind === 'library') return 'library';
  if (SPORTS.has(poi.kind)) return 'sports';
  if (SCULPTURE.has(poi.kind)) return 'sculpture';
  return null;
}

function defaultIsEnterable(b: CatalogBuilding): boolean {
  return !!b.name && b.kind !== 'part';
}

function inBounds(z: CatalogZone, p: readonly number[] | undefined): boolean {
  if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false;
  const b = z.bounds;
  return !b || (p[0] >= b.minX && p[0] <= b.maxX && p[1] >= b.minZ && p[1] <= b.maxZ);
}

export class StampCatalog {
  private readonly defs = new Map<string, StampDef>();
  private readonly lists: Record<StampCategory, StampDef[]>;

  constructor(src: CatalogSources = {}) {
    this.include = src.include;
    this.lists = {} as Record<StampCategory, StampDef[]>;
    for (const c of STAMP_CATEGORIES) this.lists[c] = [];

    if (src.facts) {
      // through FactIndex, so the total only counts facts that can actually be found in the world
      // (bad shapes, duplicates and facts whose place is missing are dropped exactly as the markers drop them)
      const index = new FactIndex(src.facts);
      for (const f of index.facts) {
        const p = index.placeOf(f);
        this.add({ category: 'fact', id: f.id, name: f.title, zone: p?.zone, pos: p?.pos });
      }
    }
    for (const lm of src.landmarks ?? []) {
      this.add({ category: 'landmark', id: lm.id, name: lm.name, zone: lm.zone, pos: lm.pos });
    }
    const enterable = src.isEnterable ?? defaultIsEnterable;
    const zones = (src.zones ?? []).filter((z) => !!z);
    const ucla = zones.find((z) => z.id === 'ucla');
    const uclaBuildings = new Map<string, CatalogBuilding>();
    for (const b of ucla?.buildings ?? []) if (b && typeof b.id === 'string') uclaBuildings.set(b.id, b);
    for (const z of zones) {
      for (const b of z?.buildings ?? []) {
        if (!b || typeof b.id !== 'string' || !enterable(b)) continue;
        this.add({ category: 'building', id: b.id, name: b.name ?? b.code ?? b.id, zone: z.id, pos: b.centroid });
      }
    }
    for (const c of src.classrooms?.classrooms ?? []) {
      // only rooms that can be walked into: on campus, in a building of the zone that has a reachable entrance
      if (!c || typeof c.id !== 'string' || c.offCampusId !== undefined || c.osmBuildingId === undefined) continue;
      if (ucla) {
        const b = uclaBuildings.get(c.osmBuildingId);
        if (!b) continue;
        if (src.roomHostEnterable && !src.roomHostEnterable(b)) continue;
        if (b.entrances) {
          const e = b.entrances[c.door?.entrance ?? 0] ?? b.entrances[0];
          if (!e || !inBounds(ucla, e)) continue;
        }
      }
      this.add({ category: 'classroom', id: c.id, name: `${c.buildingName} ${c.room}`, zone: 'ucla' });
    }
    for (const d of src.dorms?.dorms ?? []) {
      if (!d || typeof d.id !== 'string' || !d.inZone) continue;
      if (ucla && !(Array.isArray(d.osmBuildingIds) && d.osmBuildingIds.length > 0 && d.osmBuildingIds.every((id) => uclaBuildings.has(id)))) continue;
      this.add({ category: 'dorm', id: d.id, name: d.shortName ?? d.name, zone: 'ucla' });
    }
    for (const p of src.pois?.pois ?? []) {
      if (!p || typeof p.id !== 'string' || (zones.length > 0 && !zones.some((z) => z.id === p.zone))) continue;
      const cat = poiStampCategory(p);
      if (cat) this.add({ category: cat, id: p.id, name: p.name as string, zone: p.zone, pos: p.pos });
    }
    for (const s of src.tunnels?.stamps ?? []) {
      if (!s || typeof s.id !== 'string') continue;
      const node = src.tunnels?.nodes?.find((n) => n.id === s.nodeId);
      this.add({ category: 'tunnel', id: s.id, name: s.name, zone: src.tunnels?.zone, pos: node?.pos });
    }
  }

  private readonly include: ((def: StampDef) => boolean) | undefined;
  /** Stamps the `include` filter left out (for diagnostics / the test API). */
  readonly excluded: StampDef[] = [];

  private add(d: Omit<StampDef, 'key'>): void {
    const key = stampKey(d.category, d.id);
    if (this.defs.has(key)) return;
    const def: StampDef = { key, ...d };
    if (this.include && !this.include(def)) { if (!this.excluded.some((e) => e.key === key)) this.excluded.push(def); return; }
    this.defs.set(key, def);
    this.lists[d.category].push(def);
  }

  has(key: string): boolean { return this.defs.has(key); }
  get(key: string): StampDef | undefined { return this.defs.get(key); }
  list(category: StampCategory): readonly StampDef[] { return this.lists[category]; }
  total(category: StampCategory): number { return this.lists[category].length; }
  get totalAll(): number { return this.defs.size; }
  /** Categories that have at least one collectible entry, in display order. */
  categories(): StampCategory[] { return STAMP_CATEGORIES.filter((c) => this.lists[c].length > 0); }
}
