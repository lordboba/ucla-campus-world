// StampCatalog: everything that CAN be collected, computed from the loaded data files. Pure.
// Totals in the Almanac are always derived from here, never hard-coded.

import type {
  Building, ClassroomFile, DormFile, FactFile, Poi, PoiFile, PoiKind, TunnelFile, ZoneId,
} from '../../../shared/types.ts';
import { FactIndex } from './factIndex.ts';
import { STAMP_CATEGORIES, stampKey, type LandmarkDef, type StampCategory, type StampDef } from './types.ts';

export interface CatalogSources {
  facts?: FactFile | null;
  /** Zone files (or just their id + buildings). Buildings with a name or registrar code count as enterable. */
  zones?: ReadonlyArray<{ id: ZoneId; buildings: ReadonlyArray<Pick<Building, 'id' | 'name' | 'code' | 'centroid'>> }> | null;
  classrooms?: ClassroomFile | null;
  dorms?: DormFile | null;
  pois?: PoiFile | null;
  tunnels?: TunnelFile | null;
  landmarks?: readonly LandmarkDef[] | null;
  /** Override which buildings count (default: has a name or code, and is not a "#n" building part). */
  isEnterable?: (b: Pick<Building, 'id' | 'name' | 'code'>) => boolean;
}

const DINING: ReadonlySet<PoiKind> = new Set<PoiKind>(['cafe', 'restaurant', 'fast_food', 'food_court', 'bar']);
const SPORTS_ALWAYS: ReadonlySet<PoiKind> = new Set<PoiKind>(['stadium', 'sports_venue']);
const SPORTS_NAMED: ReadonlySet<PoiKind> = new Set<PoiKind>(['pitch', 'pool', 'track']);
const SCULPTURE: ReadonlySet<PoiKind> = new Set<PoiKind>(['artwork', 'statue', 'memorial', 'fountain']);

/** Stamp category of a POI, or null when the POI is not collectible (unnamed, street furniture ...). */
export function poiStampCategory(poi: Pick<Poi, 'kind' | 'name'>): StampCategory | null {
  if (typeof poi.name !== 'string' || !poi.name.trim()) return null;
  if (DINING.has(poi.kind)) return 'dining';
  if (poi.kind === 'library') return 'library';
  if (SPORTS_ALWAYS.has(poi.kind) || SPORTS_NAMED.has(poi.kind)) return 'sports';
  if (SCULPTURE.has(poi.kind)) return 'sculpture';
  return null;
}

export function defaultIsEnterable(b: Pick<Building, 'id' | 'name' | 'code'>): boolean {
  return !!(b.name || b.code) && !b.id.includes('#');
}

export class StampCatalog {
  private readonly defs = new Map<string, StampDef>();
  private readonly lists: Record<StampCategory, StampDef[]>;

  constructor(src: CatalogSources = {}) {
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
    for (const z of src.zones ?? []) {
      for (const b of z?.buildings ?? []) {
        if (!b || typeof b.id !== 'string' || !enterable(b)) continue;
        this.add({ category: 'building', id: b.id, name: b.name ?? b.code ?? b.id, zone: z.id, pos: b.centroid });
      }
    }
    for (const c of src.classrooms?.classrooms ?? []) {
      if (!c || typeof c.id !== 'string') continue;
      this.add({ category: 'classroom', id: c.id, name: `${c.buildingName} ${c.room}`, zone: c.osmBuildingId ? 'ucla' : undefined });
    }
    for (const d of src.dorms?.dorms ?? []) {
      if (!d || typeof d.id !== 'string' || !d.inZone) continue;
      this.add({ category: 'dorm', id: d.id, name: d.shortName ?? d.name, zone: 'ucla' });
    }
    for (const p of src.pois?.pois ?? []) {
      if (!p || typeof p.id !== 'string') continue;
      const cat = poiStampCategory(p);
      if (cat) this.add({ category: cat, id: p.id, name: p.name as string, zone: p.zone, pos: p.pos });
    }
    for (const s of src.tunnels?.stamps ?? []) {
      if (!s || typeof s.id !== 'string') continue;
      const node = src.tunnels?.nodes?.find((n) => n.id === s.nodeId);
      this.add({ category: 'tunnel', id: s.id, name: s.name, zone: src.tunnels?.zone, pos: node?.pos });
    }
  }

  private add(d: Omit<StampDef, 'key'>): void {
    const key = stampKey(d.category, d.id);
    if (this.defs.has(key)) return;
    const def: StampDef = { key, ...d };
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
