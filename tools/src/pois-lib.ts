// Points-of-interest layer + named-feature audit (no network; reads the raw OSM tiles cached by `npm run osm`).
//   buildPois()   -> Poi[] for one zone (shared/types.ts)
//   auditNamed()  -> one entry per OSM element carrying a `name` tag: how the game data represents it, or why not
// Both share one context (geometry, exclusion rules, zone-file lookups) so the builder and the audit cannot disagree.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Building, Poi, PoiKind, XZ, Zone, ZoneId } from '../../shared/types.ts';
import { assembleRings, type ZoneConfig } from './osm-build.ts';
import { emptyData, parseOsmXml, tileBBox, type BBox, type OsmData, type OsmNode, type OsmRelation, type OsmWay } from './osm-fetch.ts';
import {
  PATH_KINDS, ROAD_KINDS, centroid, cleanRing, clipLineToRect, clipRingToRect, dedupeLine, ensureCCW, inRect, lineLength,
  nearestOnRing, pointInRing, project, r1, roundPt, signedArea, simplifyLine, simplifyRing, type Rect, type Tags,
} from './osm-geo.ts';

export const POI_SIMPLIFY_TOL = 0.3;
/** Tile size used by tools/src/osm.ts when it calls fetchBBox (needed to find the cached tile files). */
export const TILE_STEP = 0.005;
/** Unnamed bollards kept per zone (lowest ids first); the rest are dropped and counted in the build stats. */
export const BOLLARD_CAP_PER_ZONE = 300;

// ---------------------------------------------------------------- cached raw data

const f4 = (v: number) => v.toFixed(4);

/** Files of the cached tiles covering `b` (same naming / splitting as osm-fetch.ts), or undefined when any is missing. */
export function cachedTileFiles(b: BBox, dir: string, step = TILE_STEP): string[] | undefined {
  const out: string[] = [];
  const one = (t: BBox, depth: number): boolean => {
    const key = `map_${f4(t.minLon)}_${f4(t.minLat)}_${f4(t.maxLon)}_${f4(t.maxLat)}`;
    const file = join(dir, key + '.osm');
    if (existsSync(file)) { out.push(file); return true; }
    if (!existsSync(join(dir, key + '.split')) || depth >= 3) return false;
    const midLon = +f4((t.minLon + t.maxLon) / 2), midLat = +f4((t.minLat + t.maxLat) / 2);
    return [
      { ...t, maxLon: midLon, maxLat: midLat }, { ...t, minLon: midLon, maxLat: midLat },
      { ...t, maxLon: midLon, minLat: midLat }, { ...t, minLon: midLon, minLat: midLat },
    ].every(s => one(s, depth + 1));
  };
  if (!existsSync(dir)) return undefined;
  for (const t of tileBBox(b, step)) if (!one(t, 0)) return undefined;
  return out;
}

/** Merge the cached tiles of a zone (plus cached relation/<id>/full completions). Never touches the network. */
export function loadCachedOsm(cfg: ZoneConfig, rawDir: string): OsmData | undefined {
  const files = cachedTileFiles(cfg.bbox, rawDir);
  if (!files) return undefined;
  const data = emptyData();
  for (const f of files) parseOsmXml(readFileSync(f, 'utf8'), data);
  for (const f of readdirSync(rawDir).sort()) {
    const m = /^relation_(\d+)_full\.osm$/.exec(f);
    if (!m || !data.relations.has(m[1])) continue;
    const extra = parseOsmXml(readFileSync(join(rawDir, f), 'utf8'));
    for (const [k, v] of extra.nodes) if (!data.nodes.has(k)) data.nodes.set(k, v);
    for (const [k, v] of extra.ways) if (!data.ways.has(k)) data.ways.set(k, v);
    for (const [k, v] of extra.relations) if (!data.relations.has(k)) data.relations.set(k, v);
  }
  return data;
}

// ---------------------------------------------------------------- classification

export interface PoiClass { kind: PoiKind; sub?: string; linear?: boolean }

const AMENITY_KIND: Record<string, PoiKind> = {
  fountain: 'fountain', cafe: 'cafe', restaurant: 'restaurant', fast_food: 'fast_food', food_court: 'food_court',
  library: 'library', theatre: 'theatre', cinema: 'cinema', place_of_worship: 'place_of_worship',
  bench: 'bench', bicycle_parking: 'bicycle_parking', bicycle_rental: 'bicycle_rental', bicycle_repair_station: 'bicycle_repair',
  drinking_water: 'drinking_water', toilets: 'toilets', shelter: 'shelter', post_box: 'post_box', atm: 'atm',
  vending_machine: 'vending_machine', waste_basket: 'waste_basket', recycling: 'recycling', clock: 'clock',
  parking_entrance: 'parking_entrance', parking: 'parking',
};
const AMENITY_SUB: Record<string, PoiKind> = { ice_cream: 'cafe', bar: 'bar', pub: 'bar', biergarten: 'bar', nightclub: 'bar' };
const CAMPUS_AMENITIES = new Set(['university', 'college', 'school', 'hospital', 'kindergarten']);
const LEISURE_KIND: Record<string, PoiKind> = {
  garden: 'garden', park: 'park', pitch: 'pitch', swimming_pool: 'pool', track: 'track', stadium: 'stadium',
  playground: 'playground', bleachers: 'bleachers', picnic_table: 'picnic_table', outdoor_seating: 'outdoor_seating',
};
const SPORTS_VENUE = new Set(['sports_centre', 'sports_hall', 'fitness_centre', 'fitness_station', 'golf_course', 'ice_rink', 'dance']);
const GATE_BARRIERS = new Set(['gate', 'entrance', 'lift_gate', 'swing_gate', 'sliding_gate']);

/** Kind of an OSM element by its tags; undefined when the tags describe nothing the POI layer models. */
export function classifyPoi(t: Tags, type: 'node' | 'way' | 'relation'): PoiClass | undefined {
  const a = t.amenity, l = t.leisure, to = t.tourism, h = t.historic, mm = t.man_made, b = t.barrier, hw = t.highway;
  if (hw === 'steps' && type === 'way') return { kind: 'stairs', linear: true };
  if (to === 'artwork') return { kind: /^(statue|bust)$/.test(t.artwork_type ?? '') ? 'statue' : 'artwork' };
  if (h === 'memorial' || h === 'monument') return { kind: 'memorial', sub: t.memorial };
  if (a === 'fountain') return { kind: 'fountain' };
  if (to === 'museum') return { kind: 'museum', sub: t.museum };
  if (to === 'gallery') return { kind: 'gallery' };
  if (to === 'attraction' || to === 'viewpoint' || to === 'theme_park' || to === 'zoo') return { kind: 'attraction', sub: to };
  if (to === 'information') return { kind: 'information', sub: t.information };
  if (to === 'hotel' || to === 'motel' || to === 'hostel' || to === 'guest_house') return { kind: 'hotel', sub: to };
  if (a && AMENITY_KIND[a]) return { kind: AMENITY_KIND[a] };
  if (a && AMENITY_SUB[a]) return { kind: AMENITY_SUB[a], sub: a };
  if (l && LEISURE_KIND[l]) return { kind: LEISURE_KIND[l] };
  if (l && SPORTS_VENUE.has(l)) return { kind: 'sports_venue', sub: l };
  if (t.shop && t.shop !== 'no' && t.shop !== 'vacant') return { kind: 'shop', sub: t.shop };
  if (mm === 'flagpole') return { kind: 'flagpole' };
  if (mm === 'mast') return { kind: 'mast', sub: t['tower:type'] };
  if (mm === 'tower' || mm === 'chimney' || mm === 'water_tower' || mm === 'communications_tower') return { kind: 'tower', sub: mm === 'tower' ? t['tower:type'] : mm };
  if (mm === 'bridge') return { kind: 'bridge' };
  if (mm === 'courtyard') return { kind: 'court' };
  if (b === 'wall' || b === 'retaining_wall' || b === 'city_wall') return { kind: 'wall', sub: b, linear: true };
  if (b === 'fence' || b === 'guard_rail') return { kind: 'fence', sub: b, linear: true };
  if (b === 'hedge') return { kind: 'hedge', linear: true };
  if (b === 'bollard') return { kind: 'bollard', linear: true };
  if (b && GATE_BARRIERS.has(b)) return { kind: 'gate', sub: b };
  if (t.emergency === 'fire_hydrant') return { kind: 'fire_hydrant' };
  if (t.emergency === 'phone') return { kind: 'emergency_phone' };
  if (hw === 'street_lamp') return { kind: 'street_lamp' };
  if (hw === 'elevator') return { kind: 'elevator' };
  if (t.bridge && t.bridge !== 'no' && hw && type === 'way' && t.area !== 'yes') return { kind: 'bridge', sub: hw, linear: true };
  if (t.natural === 'water') return { kind: 'water', sub: t.water };
  if (t.waterway === 'waterfall') return { kind: 'water', sub: 'waterfall' };
  if (t.waterway && type === 'way') return { kind: 'water', sub: t.waterway, linear: true };
  if (h && h !== 'no') return { kind: 'historic', sub: h };
  if (t.place === 'square' || ((hw === 'pedestrian' || hw === 'footway') && t.area === 'yes')) return { kind: 'plaza' };
  if (t.landuse === 'recreation_ground') return { kind: 'sports_venue', sub: 'recreation_ground' };
  if (l) return { kind: 'other', sub: l };
  if (mm) return { kind: 'other', sub: mm };
  if (a && CAMPUS_AMENITIES.has(a) && type !== 'node') return { kind: 'campus', sub: a };
  if (a) return { kind: 'service', sub: a };
  if (t.healthcare) return { kind: 'service', sub: t.healthcare };
  if (t.craft) return { kind: 'service', sub: t.craft };
  if (t.office) return { kind: 'office', sub: t.office };
  if (to) return { kind: 'other', sub: to };
  return undefined;
}

/** Open spaces are filed by what people call them: "Wilson Plaza" is a plaza even though OSM maps it as leisure=park. */
export function refineByName(cls: PoiClass, name: string | undefined): PoiClass {
  if (!name || !(cls.kind === 'park' || cls.kind === 'plaza' || cls.kind === 'garden' || cls.kind === 'court')) return cls;
  if (/\bquad(rangle)?\b/i.test(name)) return { kind: 'quad' };
  if (/\bcourt(yard)?\b/i.test(name)) return { kind: 'court' };
  if (/\b(plaza|square)\b/i.test(name)) return { kind: 'plaza' };
  if (/\bgarden\b/i.test(name)) return { kind: 'garden' };
  return cls;
}

/** Kinds emitted even without a name (street furniture, sports surfaces, barriers ...). Named features are always emitted. */
const UNNAMED_KINDS = new Set<PoiKind>([
  'artwork', 'statue', 'memorial', 'fountain', 'information', 'bench', 'picnic_table', 'outdoor_seating', 'bicycle_parking',
  'bicycle_rental', 'bicycle_repair', 'drinking_water', 'toilets', 'shelter', 'post_box', 'atm', 'vending_machine',
  'waste_basket', 'recycling', 'street_lamp', 'fire_hydrant', 'emergency_phone', 'elevator', 'clock', 'flagpole', 'mast',
  'tower', 'parking_entrance', 'garden', 'park', 'court', 'playground', 'pitch', 'pool', 'track', 'stadium', 'bleachers',
  'bridge', 'wall', 'fence', 'hedge', 'bollard',
]);
const UNNAMED_SUBS = new Set(['other:telescope', 'sports_venue:fitness_station', 'water:waterfall']);

/** Instanced props: only these tags survive, so most are just { id, kind, zone, pos }. */
const PROP_KINDS = new Set<PoiKind>([
  'bench', 'picnic_table', 'outdoor_seating', 'bicycle_parking', 'bicycle_rental', 'bicycle_repair', 'drinking_water',
  'toilets', 'shelter', 'post_box', 'atm', 'vending_machine', 'waste_basket', 'recycling', 'street_lamp', 'fire_hydrant',
  'emergency_phone', 'elevator', 'clock', 'flagpole', 'mast', 'parking_entrance', 'bollard', 'wall', 'fence', 'hedge', 'bridge',
]);
const PROP_TAGS = ['capacity', 'level', 'height', 'covered'];
const TAG_WHITELIST = [
  'artist_name', 'artwork_type', 'material', 'start_date', 'cuisine', 'sport', 'step_count', 'incline', 'height', 'ele',
  'wikipedia', 'wikidata', 'operator', 'opening_hours', 'level', 'alt_name', 'official_name', 'memorial', 'subject',
  'inscription', 'religion', 'brand', 'capacity', 'surface', 'handrail',
];
const SURFACE_KINDS = new Set<PoiKind>(['pitch', 'track', 'stairs', 'plaza']);

export function pickTags(t: Tags, kind: PoiKind): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const k of PROP_KINDS.has(kind) ? PROP_TAGS : TAG_WHITELIST) {
    let v = t[k];
    if (v == null || v === '') continue;
    if (k === 'surface' && !SURFACE_KINDS.has(kind)) continue;
    if (k === 'handrail' && kind !== 'stairs') continue;
    if (k === 'capacity' && kind !== 'bicycle_parking' && kind !== 'stadium' && kind !== 'sports_venue' && kind !== 'theatre') continue;
    v = v.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).trim(); // numeric entities the XML parser leaves alone
    if (v.length > 300) v = v.slice(0, 299) + '…';
    if (!v) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

// ---------------------------------------------------------------- exclusions (audit)

export const EXCLUSION_REASONS: Record<string, string> = {
  'boundary': 'administrative / political boundary (relation or way): a line on a map, not a thing on the ground',
  'route-relation': 'bus / road / bicycle route, route_master or stop_area relation: the roads and stops it strings together are represented individually',
  'grouping-relation': 'associatedStreet / site relation: a pure grouping of other elements that are audited on their own',
  'outside-zone': 'no usable geometry inside the zone bounds after clipping (the raw tiles return whole ways/relations that merely touch the bbox); buildings count by centroid, exactly like the zone builder',
  'not-current': 'only lifecycle-prefixed tags (disused:/abandoned:/was:/razed:) or proposed/planned infrastructure (e.g. the proposed Sepulveda subway): not physically there',
  'place-label': 'place=suburb/neighbourhood/... label node: a name on the map without an extent',
  'stop-position': 'public_transport=stop_position node: the point on the carriageway where a bus halts; the stop itself (platform / bus_stop) is audited separately',
  'underground-waterway': 'culverted / tunnelled stream or drain: invisible at the surface',
  'not-at-ground-level': 'road or path the zone builder skips on purpose (tunnel, underground, indoor, layer<0 or a non-zero level such as a parking deck) and that has no surface presence',
};

const LIFECYCLE = /^(disused|abandoned|was|razed|demolished|removed|proposed|planned|construction):/;
const PRIMARY_KEYS = [
  'amenity', 'shop', 'tourism', 'leisure', 'historic', 'man_made', 'barrier', 'highway', 'building', 'building:part', 'natural',
  'landuse', 'waterway', 'railway', 'aeroway', 'office', 'craft', 'healthcare', 'place', 'public_transport', 'emergency',
  'military', 'power', 'boundary', 'education', 'department', 'golf',
];
const hasPrimary = (t: Tags) => PRIMARY_KEYS.some(k => t[k] != null && t[k] !== 'no');

/** Mirror of skipHighway() in osm-build.ts minus the area=yes rule (pedestrian areas become plaza areas there). */
export function notAtGround(t: Tags): boolean {
  if (t.indoor === 'yes' || t.location === 'underground') return true;
  if (t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage') return true;
  const layer = parseFloat(t.layer ?? '0');
  if (Number.isFinite(layer) && layer < 0) return true;
  if (t.level != null) {
    const levels = t.level.split(/[;,]/).map(s => parseFloat(s));
    if (levels.length && levels.every(v => Number.isFinite(v) && v !== 0)) return true;
  }
  return false;
}

const isBusStopTags = (t: Tags): boolean => {
  if (t.highway === 'bus_stop') return true;
  if (t.public_transport === 'platform') {
    if (t.railway || t.train === 'yes' || t.subway === 'yes' || t.light_rail === 'yes' || t.tram === 'yes') return t.bus === 'yes';
    return true;
  }
  return false;
};
const stopName = (t: Tags) => (t.name ?? '').split(';').map(x => x.trim()).filter(Boolean).join(' / ');

// ---------------------------------------------------------------- landmarks

export interface LandmarkSpec { slug: string; label: string; zone: ZoneId; match: RegExp; kinds: PoiKind[] }
/**
 * Well-known spots. A POI gets landmark=true when its zone, kind and name match an entry.
 * Buildings (Royce Hall, Powell Library, Pauley Pavilion ...) are deliberately absent: they live in the zone files.
 * The individual sculptures of the Murphy Sculpture Garden are not landmarks; the garden is.
 */
export const LANDMARKS: LandmarkSpec[] = [
  { slug: 'janss-steps', label: 'Janss Steps', zone: 'ucla', match: /^janss steps$/i, kinds: ['stairs'] },
  { slug: 'bruin-bear', label: 'Bruin Bear statue', zone: 'ucla', match: /^(the )?bruin( bear| statue)?$/i, kinds: ['statue', 'artwork'] },
  { slug: 'inverted-fountain', label: 'Inverted Fountain', zone: 'ucla', match: /^inverted fountain$/i, kinds: ['fountain'] },
  { slug: 'shapiro-fountain', label: 'Shapiro Fountain', zone: 'ucla', match: /^shapiro fountain$/i, kinds: ['fountain'] },
  { slug: 'murphy-sculpture-garden', label: 'Franklin D. Murphy Sculpture Garden', zone: 'ucla', match: /murphy sculpture garden$/i, kinds: ['garden', 'park'] },
  { slug: 'wilson-plaza', label: 'Wilson Plaza', zone: 'ucla', match: /^wilson plaza$/i, kinds: ['plaza', 'park'] },
  { slug: 'dickson-court', label: 'Dickson Court / Dickson Plaza', zone: 'ucla', match: /^dickson (court|plaza)\b/i, kinds: ['court', 'plaza', 'park'] },
  { slug: 'court-of-sciences', label: 'Court of Sciences', zone: 'ucla', match: /^court of sciences$/i, kinds: ['court', 'plaza', 'park'] },
  { slug: 'mathias-botanical-garden', label: 'Mildred E. Mathias Botanical Garden', zone: 'ucla', match: /mathias botanical garden$/i, kinds: ['garden', 'park'] },
  { slug: 'founders-rock', label: "Founders' Rock", zone: 'ucla', match: /^founders['’]? rock$/i, kinds: ['historic', 'memorial', 'other'] },
  { slug: 'bruin-plaza', label: 'Bruin Plaza', zone: 'ucla', match: /^bruin plaza$/i, kinds: ['plaza'] },
  { slug: 'rose-bowl-stadium', label: 'Rose Bowl Stadium', zone: 'rosebowl', match: /^rose bowl( stadium)?$/i, kinds: ['stadium'] },
];

export interface SyntheticPoi {
  slug: string;            // id becomes "synthetic/<slug>"
  landmark: string;        // LANDMARKS slug this stands in for; used ONLY while no OSM element matches that landmark
  kind: PoiKind; name: string; zone: ZoneId;
  at: { lat: number; lon: number };
  approximate: boolean;    // true unless the coordinates are derived from OSM geometry
  justification: string;
  source: string;
}
/**
 * Documented coordinate overrides for expected landmarks that OSM lacks. With the tiles cached at the time of
 * writing every landmark above resolves to a real OSM element, so nothing here is active; the entry below only
 * takes over if the OSM node disappears (renamed / deleted upstream).
 */
export const SYNTHETIC_POIS: SyntheticPoi[] = [
  {
    slug: 'bruin-bear', landmark: 'bruin-bear', kind: 'statue', name: 'Bruin Bear', zone: 'ucla',
    at: { lat: 34.07098, lon: -118.44502 }, approximate: true,
    justification: 'The Bruin statue in Bruin Plaza is the spawn anchor of the game; if OSM loses node/566579946 the statue must still exist.',
    source: 'spawnHint of zone "ucla" in tools/src/osm.ts (hand-placed hint, hence approximate)',
  },
];

// ---------------------------------------------------------------- shared context

export type ElType = 'node' | 'way' | 'relation';
export interface El { id: string; type: ElType; tags: Tags; node?: OsmNode; way?: OsmWay; rel?: OsmRelation }
interface Geom { pos: XZ; ring?: XZ[]; line?: XZ[] }
export interface ZoneRep { cats: ('building' | 'road' | 'path' | 'area' | 'busStop')[]; via?: string }

const baseId = (id: string) => id.split('#')[0];
const numId = (id: string) => Number(id.slice(id.indexOf('/') + 1).split('#')[0]) || 0;
/** Deterministic id order: element type (node, relation, synthetic, way), then numeric id. */
export function compareIds(a: string, b: string): number {
  const ta = a.slice(0, a.indexOf('/')), tb = b.slice(0, b.indexOf('/'));
  if (ta !== tb) return ta < tb ? -1 : 1;
  return numId(a) - numId(b) || (a < b ? -1 : a > b ? 1 : 0);
}

function midAlong(line: XZ[]): XZ {
  const half = lineLength(line) / 2;
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + d >= half && d > 0) { const t = (half - acc) / d; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    acc += d;
  }
  return line[0];
}

export function makeContext(cfg: ZoneConfig, data: OsmData, zone: Zone) {
  const bounds: Rect = zone.bounds;
  const origin = cfg.origin;
  const cache = new Map<string, XZ>();
  const P = (id: string): XZ | undefined => {
    let p = cache.get(id);
    if (!p) { const n = data.nodes.get(id); if (!n) return undefined; p = project(n.lat, n.lon, origin); cache.set(id, p); }
    return p;
  };
  const pts = (ids: string[]): XZ[] => { const out: XZ[] = []; for (const id of ids) { const p = P(id); if (p) out.push(p); } return out; };

  // ---- zone-file lookups
  const buildingsByBase = new Map<string, Building[]>();
  for (const b of zone.buildings) { const k = baseId(b.id); const l = buildingsByBase.get(k); if (l) l.push(b); else buildingsByBase.set(k, [b]); }
  const idSet = (list: { id: string }[]) => new Set(list.map(x => baseId(x.id)));
  const roadIds = idSet(zone.roads), pathIds = idSet(zone.paths), areaIds = idSet(zone.areas);
  const stepIds = new Set(zone.paths.filter(p => p.kind === 'steps').map(p => baseId(p.id)));
  const stopIds = new Set(zone.busStops.map(s => s.id));
  const solids = zone.buildings.filter(b => b.kind !== 'part').map(b => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of b.footprint) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    return { b, minX, maxX, minZ, maxZ, area: Math.abs(signedArea(b.footprint)) };
  });
  /** Smallest non-part building whose footprint (minus holes) contains p. */
  const buildingAt = (p: XZ): Building | undefined => {
    let best: (typeof solids)[number] | undefined;
    for (const s of solids) {
      if (p[0] < s.minX || p[0] > s.maxX || p[1] < s.minZ || p[1] > s.maxZ) continue;
      if (!pointInRing(p, s.b.footprint) || (s.b.holes ?? []).some(h => pointInRing(p, h))) continue;
      if (!best || s.area < best.area) best = s;
    }
    return best?.b;
  };

  // outer ways of multipolygon relations -> relation ids
  const outerOf = new Map<string, string[]>();
  for (const rel of data.relations.values()) {
    if (rel.tags.type !== 'multipolygon') continue;
    for (const m of rel.members) if (m.type === 'way' && m.role !== 'inner') { const l = outerOf.get(m.ref); if (l) l.push(rel.id); else outerOf.set(m.ref, [rel.id]); }
  }

  const zoneRep = (el: El, pos?: XZ): ZoneRep => {
    const cats: ZoneRep['cats'] = [];
    if (buildingsByBase.has(el.id)) cats.push('building');
    if (roadIds.has(el.id)) cats.push('road');
    if (pathIds.has(el.id)) cats.push('path');
    if (areaIds.has(el.id)) cats.push('area');
    if (stopIds.has(el.id)) cats.push('busStop');
    if (cats.length) return { cats };
    if (isBusStopTags(el.tags) && pos) {
      // the zone builder merges a bus_stop node and the platform of the same stop (same name, < 12 m apart)
      const name = stopName(el.tags);
      const s = zone.busStops.find(o => o.name === name && Math.hypot(o.pos[0] - pos[0], o.pos[1] - pos[1]) < 12.5);
      if (s) return { cats: ['busStop'], via: s.id };
    }
    if (el.type === 'way') {
      // outer ring of a multipolygon the zone file carries under the relation id
      for (const rid of outerOf.get(el.id.slice(4)) ?? []) {
        const id = `relation/${rid}`;
        if (buildingsByBase.has(id)) return { cats: ['building'], via: id };
        if (areaIds.has(id)) return { cats: ['area'], via: id };
      }
    }
    return { cats };
  };

  // ---- geometry (clipped to the zone bounds, unrounded pos / rounded shapes)
  const finishRing = (raw: XZ[]): Geom | undefined => {
    const ring0 = cleanRing(raw);
    if (ring0.length < 3) return undefined;
    const clipped = ring0.every(p => inRect(p, bounds)) ? ring0 : clipRingToRect(ring0, bounds);
    if (clipped.length < 3) return undefined;
    const ring = cleanRing(simplifyRing(cleanRing(clipped), POI_SIMPLIFY_TOL).map(roundPt));
    if (ring.length < 3 || Math.abs(signedArea(ring)) < 0.5) {
      const c = centroid(clipped);
      return inRect(c, bounds) ? { pos: c } : undefined; // too small to outline: keep it as a point
    }
    return { pos: centroid(ring), ring: ensureCCW(ring) };
  };
  const finishLine = (raw: XZ[], simplify = true): Geom | undefined => {
    let best: XZ[] | undefined, bl = 0;
    for (const piece of clipLineToRect(raw, bounds)) { const l = lineLength(piece); if (l > bl) { bl = l; best = piece; } }
    if (!best) return undefined;
    const line = dedupeLine((simplify ? simplifyLine(best, POI_SIMPLIFY_TOL) : best).map(roundPt));
    if (line.length < 2 || lineLength(line) < 1) return undefined;
    return { pos: midAlong(line), line };
  };
  const relRings = (rel: OsmRelation): XZ[][] => {
    const lists: string[][] = [];
    for (const m of rel.members) {
      if (m.type !== 'way' || m.role === 'inner') continue;
      const w = data.ways.get(m.ref);
      if (w && w.nodes.every(n => data.nodes.has(n))) lists.push(w.nodes);
    }
    return assembleRings(lists).rings.map(pts).sort((x, y) => Math.abs(signedArea(y)) - Math.abs(signedArea(x)));
  };
  const geomOf = (el: El, linear = false): Geom | undefined => {
    if (el.node) { const p = P(el.node.id)!; return inRect(p, bounds) ? { pos: p } : undefined; }
    if (el.way) {
      const w = el.way, raw = pts(w.nodes);
      if (raw.length < 2) return undefined;
      const closed = w.nodes.length >= 4 && w.nodes[0] === w.nodes[w.nodes.length - 1];
      const isLineHighway = w.tags.highway != null && w.tags.area !== 'yes';
      if (closed && !linear && !isLineHighway) return finishRing(raw);
      return finishLine(raw);
    }
    const rel = el.rel!;
    if (rel.tags.type === 'multipolygon') {
      // rings assembled from whatever member ways the tiles hold; the largest usable one represents the relation
      for (const ring of relRings(rel)) { const g = finishRing(ring); if (g) return g; }
    }
    const inside: XZ[] = [];
    for (const m of rel.members) {
      const ids = m.type === 'node' ? [m.ref] : m.type === 'way' ? data.ways.get(m.ref)?.nodes ?? [] : [];
      for (const p of pts(ids)) if (inRect(p, bounds)) inside.push(p);
    }
    if (!inside.length) return undefined;
    return { pos: [inside.reduce((s, p) => s + p[0], 0) / inside.length, inside.reduce((s, p) => s + p[1], 0) / inside.length] };
  };

  const isBuildingEl = (t: Tags) => (t.building != null && t.building !== 'no') || (t['building:part'] != null && t['building:part'] !== 'no');

  /** Reason why a (named or unnamed) element stays out of the game, or undefined. */
  const exclusion = (el: El, cls: PoiClass | undefined): string | undefined => {
    const t = el.tags;
    if (el.type === 'relation') {
      const ty = t.type ?? '';
      if (ty === 'boundary' || t.boundary) return 'boundary';
      if (/route/.test(ty) || ty === 'network' || ty === 'public_transport') return 'route-relation';
      if (ty === 'associatedStreet' || ty === 'site' || ty === 'street' || ty === 'restriction') return 'grouping-relation';
    } else if (t.boundary && !cls && !t.highway && !isBuildingEl(t)) return 'boundary';
    const g = geomOf(el, cls?.linear);
    if (!g) return 'outside-zone';
    if (isBuildingEl(t) && !buildingsByBase.has(el.id) && el.type !== 'node') {
      // the zone builder keeps a building only when its centroid is inside the bounds
      const raw = el.way ? pts(el.way.nodes) : relRings(el.rel!)[0] ?? [];
      if (raw.length >= 3 && !inRect(centroid(cleanRing(raw)), bounds)) return 'outside-zone';
    }
    if (!hasPrimary(t) && Object.keys(t).some(k => LIFECYCLE.test(k))) return 'not-current';
    if (t.railway === 'proposed' || t.railway === 'construction' || t.highway === 'proposed' || t.highway === 'construction') return 'not-current';
    if (el.type === 'node' && t.place && t.place !== 'square' && !cls) return 'place-label';
    if (t.public_transport === 'stop_position' && !isBusStopTags(t) && !cls) return 'stop-position';
    if (t.waterway && t.waterway !== 'waterfall' && (notAtGround(t) || (t.tunnel != null && t.tunnel !== 'no'))) return 'underground-waterway';
    if (el.way && t.highway && t.area !== 'yes' && (ROAD_KINDS.has(t.highway) || PATH_KINDS.has(t.highway)) && notAtGround(t) && !zoneRep(el).cats.length) return 'not-at-ground-level';
    return undefined;
  };

  function* elements(): Generator<El> {
    for (const n of data.nodes.values()) if (n.tags) yield { id: `node/${n.id}`, type: 'node', tags: n.tags, node: n };
    for (const w of data.ways.values()) yield { id: `way/${w.id}`, type: 'way', tags: w.tags, way: w };
    for (const r of data.relations.values()) yield { id: `relation/${r.id}`, type: 'relation', tags: r.tags, rel: r };
  }

  return { bounds, P, pts, zoneRep, geomOf, finishLine, exclusion, elements, buildingAt, buildingsByBase, stepIds, isBuildingEl };
}
type Ctx = ReturnType<typeof makeContext>;

// ---------------------------------------------------------------- stairs

const STAIR_NAME = /\b(steps|stairs|stairway|staircase)\b/i;
const inclineSign = (v: string | undefined): number => {
  if (!v) return 0;
  if (v === 'up') return 1;
  if (v === 'down') return -1;
  const n = parseFloat(v);
  return Number.isFinite(n) ? Math.sign(n) : 0;
};

/** Join way node lists end to end into one chain; ways that do not fit (branches) are left out of the geometry. */
export function chainWays(ways: { id: string; nodes: string[] }[]): { nodes: string[]; reversed: Map<string, boolean> } {
  const rest = ways.slice();
  const first = rest.shift()!;
  let cur = first.nodes.slice();
  const reversed = new Map<string, boolean>([[first.id, false]]);
  let grew = true;
  while (grew && rest.length) {
    grew = false;
    for (let i = 0; i < rest.length; i++) {
      const o = rest[i].nodes, head = cur[0], tail = cur[cur.length - 1];
      let rev: boolean;
      if (o[0] === tail) { cur = cur.concat(o.slice(1)); rev = false; }
      else if (o[o.length - 1] === tail) { cur = cur.concat(o.slice(0, -1).reverse()); rev = true; }
      else if (o[o.length - 1] === head) { cur = o.concat(cur.slice(1)); rev = false; }
      else if (o[0] === head) { cur = o.slice().reverse().concat(cur.slice(1)); rev = true; }
      else continue;
      reversed.set(rest[i].id, rev);
      rest.splice(i, 1); grew = true; break;
    }
  }
  return { nodes: cur, reversed };
}

function buildStairs(ctx: Ctx, data: OsmData, zoneId: ZoneId): Poi[] {
  const usable = (w: OsmWay) => !ctx.exclusion({ id: `way/${w.id}`, type: 'way', tags: w.tags, way: w }, { kind: 'stairs', linear: true });
  const steps = [...data.ways.values()].filter(w => w.tags.highway === 'steps' && (ctx.stepIds.has(`way/${w.id}`) || w.tags.name) && usable(w));
  const byNum = (a: OsmWay, b: OsmWay) => Number(a.id) - Number(b.id);
  const groups: OsmWay[][] = [];
  const byName = new Map<string, OsmWay[]>();
  for (const w of steps) {
    if (!w.tags.name) { groups.push([w]); continue; }
    const l = byName.get(w.tags.name); if (l) l.push(w); else byName.set(w.tags.name, [w]);
  }
  for (const [name, flights] of byName) {
    // a stairway by name ("Janss Steps") also absorbs its same-named landings; a named walk ("Bruin Walk") keeps
    // each flight separate unless two flights touch directly
    const members = STAIR_NAME.test(name)
      ? [...data.ways.values()].filter(w => w.tags.name === name && w.tags.area !== 'yes' && PATH_KINDS.has(w.tags.highway ?? '') && (w.tags.highway === 'steps' ? flights.includes(w) : usable(w)))
      : flights;
    const seen = new Set<string>();
    for (const start of members.slice().sort(byNum)) {
      if (seen.has(start.id)) continue;
      const comp: OsmWay[] = [];
      const queue = [start];
      seen.add(start.id);
      while (queue.length) {
        const w = queue.pop()!;
        comp.push(w);
        for (const o of members) if (!seen.has(o.id) && o.nodes.some(n => w.nodes.includes(n))) { seen.add(o.id); queue.push(o); }
      }
      if (comp.some(w => w.tags.highway === 'steps')) groups.push(comp.sort(byNum));
    }
  }

  const out: Poi[] = [];
  for (const g of groups) {
    const flights = g.filter(w => w.tags.highway === 'steps');
    const primary = flights[0];
    const { nodes, reversed } = chainWays(g.map(w => ({ id: w.id, nodes: w.nodes })));
    // merged stairways keep every vertex, so the joints between flights and landings survive in `line`
    const geom = ctx.finishLine(ctx.pts(nodes), g.length === 1);
    if (!geom?.line) continue;
    let vote = 0;
    for (const w of g) if (reversed.has(w.id)) vote += inclineSign(w.tags.incline) * (reversed.get(w.id) ? -1 : 1);
    const line = vote < 0 ? geom.line.slice().reverse() : geom.line;
    const poi: Poi = { id: `way/${primary.id}`, kind: 'stairs', zone: zoneId, pos: roundPt(geom.pos), line };
    if (primary.tags.name) poi.name = primary.tags.name;
    const tags = pickTags(primary.tags, 'stairs') ?? {};
    delete tags.incline; delete tags.step_count;
    const counts = flights.map(w => parseInt(w.tags.step_count ?? '', 10));
    if (counts.every(c => Number.isFinite(c) && c > 0)) tags.step_count = String(counts.reduce((s, c) => s + c, 0));
    if (vote !== 0) tags.incline = 'up';
    if (Object.keys(tags).length) poi.tags = tags;
    if (g.length > 1) poi.mergedFrom = g.map(w => `way/${w.id}`);
    out.push(poi);
  }
  return out;
}

// ---------------------------------------------------------------- build

export interface PoiBuildStats { bollardsDropped: number; activeSynthetic: string[]; fallbackOther: string[] }

const FALLBACK_SUB_KEYS = ['aeroway', 'highway', 'railway', 'natural', 'landuse', 'building', 'emergency', 'military', 'education', 'department', 'power', 'place', 'golf', 'public_transport'];

export function buildPois(cfg: ZoneConfig, data: OsmData, zone: Zone): { pois: Poi[]; stats: PoiBuildStats } {
  const ctx = makeContext(cfg, data, zone);
  const stats: PoiBuildStats = { bollardsDropped: 0, activeSynthetic: [], fallbackOther: [] };
  const pois: Poi[] = buildStairs(ctx, data, zone.id);
  const taken = new Set<string>();
  for (const p of pois) for (const id of p.mergedFrom ?? [p.id]) taken.add(id);

  const linkBuilding = (el: El, g: Geom): string | undefined => {
    const own = ctx.buildingsByBase.get(el.id);
    if (own) {
      const solid = own.find(b => b.kind !== 'part');
      if (solid) return (own.find(b => b.id === el.id && b.kind !== 'part') ?? solid).id;
      return ctx.buildingAt(own[0].centroid)?.id; // a building:part: link to the building around it
    }
    if (g.line) return undefined;
    const b = ctx.buildingAt(g.pos);
    if (!b) return undefined;
    if (!g.ring || g.ring.every(p => pointInRing(p, b.footprint) || nearestOnRing(b.footprint, p).dist < 0.5)) return b.id;
    // a venue outline whose structure is mapped as a separate building covering most of it (Rose Bowl Stadium)
    if (pointInRing(b.centroid, g.ring) && Math.abs(signedArea(b.footprint)) > 0.5 * Math.abs(signedArea(g.ring))) return b.id;
    return undefined;
  };

  for (const el of ctx.elements()) {
    if (taken.has(el.id) || el.tags.highway === 'steps') continue;
    const t = el.tags;
    const name = t.name?.trim() || undefined;
    let cls = classifyPoi(t, el.type);
    if (!cls && !name) continue;
    if (cls && !name && !UNNAMED_KINDS.has(cls.kind) && !UNNAMED_SUBS.has(`${cls.kind}:${cls.sub}`)) continue;
    if (ctx.exclusion(el, cls)) continue;
    const g = ctx.geomOf(el, cls?.linear);
    if (!g) continue;
    if (!cls) {
      // named, physical, and absent from the zone file: keep it as a generic POI so nothing named is lost
      if (ctx.zoneRep(el, g.pos).cats.length) continue;
      const key = FALLBACK_SUB_KEYS.find(k => t[k] != null && t[k] !== 'no' && t[k] !== 'yes');
      cls = { kind: 'other', sub: key ? t[key] : undefined };
      stats.fallbackOther.push(el.id);
    }
    cls = refineByName(cls, name);
    const poi: Poi = { id: el.id, kind: cls.kind, zone: zone.id, pos: roundPt(g.pos) };
    if (cls.sub && cls.sub !== cls.kind) poi.sub = cls.sub;
    if (name) poi.name = name;
    if (g.ring) poi.ring = g.ring;
    if (g.line) poi.line = g.line;
    const bid = linkBuilding(el, g);
    if (bid) poi.buildingId = bid;
    const tags = pickTags(t, cls.kind);
    if (tags) poi.tags = tags;
    pois.push(poi);
  }

  // cap unnamed bollards
  const bollards = pois.filter(p => p.kind === 'bollard' && !p.name).sort((a, b) => compareIds(a.id, b.id));
  if (bollards.length > BOLLARD_CAP_PER_ZONE) {
    const drop = new Set(bollards.slice(BOLLARD_CAP_PER_ZONE).map(p => p.id));
    stats.bollardsDropped = drop.size;
    for (let i = pois.length - 1; i >= 0; i--) if (drop.has(pois[i].id)) pois.splice(i, 1);
  }

  // landmarks (+ synthetic stand-ins for the ones OSM lacks)
  for (const lm of LANDMARKS) {
    if (lm.zone !== zone.id) continue;
    let hit = false;
    for (const p of pois) if (p.name && lm.kinds.includes(p.kind) && lm.match.test(p.name)) { p.landmark = true; hit = true; }
    if (hit) continue;
    for (const s of SYNTHETIC_POIS) {
      if (s.landmark !== lm.slug || s.zone !== zone.id) continue;
      const pos = project(s.at.lat, s.at.lon, cfg.origin);
      if (!inRect(pos, ctx.bounds)) continue;
      const poi: Poi = { id: `synthetic/${s.slug}`, kind: s.kind, name: s.name, zone: zone.id, pos: roundPt(pos), landmark: true };
      if (s.approximate) poi.approximate = true;
      pois.push(poi);
      stats.activeSynthetic.push(poi.id);
    }
  }
  pois.sort((a, b) => compareIds(a.id, b.id));
  return { pois, stats };
}

export interface LandmarkStatus { slug: string; label: string; zone: ZoneId; poiIds: string[]; synthetic: boolean }
export function landmarkStatus(pois: Poi[]): LandmarkStatus[] {
  return LANDMARKS.map(lm => {
    const hits = pois.filter(p => p.zone === lm.zone && p.landmark && p.name && lm.match.test(p.name) && lm.kinds.includes(p.kind));
    return { slug: lm.slug, label: lm.label, zone: lm.zone, poiIds: hits.map(p => p.id), synthetic: hits.length > 0 && hits.every(p => p.id.startsWith('synthetic/')) };
  });
}

// ---------------------------------------------------------------- named-feature audit

export interface AuditEntry {
  id: string; name: string; zone: ZoneId;
  cls: string;                 // what the element is, by its tags
  rep?: string[];              // how the game data carries it: building | road | path | area | busStop | poi
  via?: string;                // id of the game object standing in for it (merged stairs, multipolygon relation, merged bus stop)
  excluded?: string;           // key of EXCLUSION_REASONS
}

function describe(el: El, cls: PoiClass | undefined, ctx: Ctx): string {
  const t = el.tags;
  if (el.type === 'relation' && t.type && t.type !== 'multipolygon') return `relation:${t.type}`;
  if (cls) return `poi:${cls.kind}`;
  if (ctx.isBuildingEl(t)) return 'building';
  if (isBusStopTags(t)) return 'bus_stop';
  if (t.highway && ROAD_KINDS.has(t.highway)) return 'road';
  if (t.highway && PATH_KINDS.has(t.highway)) return 'path';
  const key = PRIMARY_KEYS.find(k => t[k] != null);
  return key ? `${key}=${t[key]}` : 'untyped';
}

/** One entry per OSM element with a name tag found in the zone's raw tiles. `pois` = the published POIs of this zone. */
export function auditNamed(cfg: ZoneConfig, data: OsmData, zone: Zone, pois: Poi[]): AuditEntry[] {
  const ctx = makeContext(cfg, data, zone);
  const poiVia = new Map<string, string>();
  for (const p of pois) { poiVia.set(p.id, p.id); for (const m of p.mergedFrom ?? []) if (!poiVia.has(m)) poiVia.set(m, p.id); }
  const out: AuditEntry[] = [];
  for (const el of ctx.elements()) {
    const name = el.tags.name?.trim();
    if (!name) continue;
    const cls = classifyPoi(el.tags, el.type);
    const e: AuditEntry = { id: el.id, name, zone: zone.id, cls: describe(el, cls, ctx) };
    const ex = ctx.exclusion(el, cls);
    if (ex) { e.excluded = ex; out.push(e); continue; }
    const g = ctx.geomOf(el, cls?.linear);
    const zr = ctx.zoneRep(el, g?.pos);
    const rep: string[] = [...zr.cats];
    if (zr.via) e.via = zr.via;
    const pv = poiVia.get(el.id);
    if (pv) { rep.push('poi'); if (pv !== el.id) e.via = pv; }
    if (rep.length) e.rep = rep;
    out.push(e);
  }
  return out.sort((a, b) => compareIds(a.id, b.id));
}

export const REP_ORDER = ['building', 'road', 'path', 'area', 'busStop', 'poi'] as const;

export interface AuditCounts {
  named: number; distinctNames: number; represented: number; excluded: number; unrepresented: number;
  representedBy: Record<string, number>;   // primary category, precedence REP_ORDER
  alsoPoi: number;                         // represented in a zone file AND carried as a POI
  excludedBy: Record<string, number>;
}
export function countAudit(entries: AuditEntry[]): AuditCounts {
  const c: AuditCounts = {
    named: entries.length, distinctNames: new Set(entries.map(e => `${e.zone}|${e.cls}|${e.name}`)).size,
    represented: 0, excluded: 0, unrepresented: 0,
    representedBy: Object.fromEntries(REP_ORDER.map(k => [k, 0])), alsoPoi: 0, excludedBy: {},
  };
  for (const e of entries) {
    if (e.excluded) { c.excluded++; c.excludedBy[e.excluded] = (c.excludedBy[e.excluded] ?? 0) + 1; continue; }
    if (!e.rep?.length) { c.unrepresented++; continue; }
    c.represented++;
    c.representedBy[REP_ORDER.find(k => e.rep!.includes(k))!]++;
    if (e.rep.length > 1 && e.rep.includes('poi')) c.alsoPoi++;
  }
  return c;
}

/** Schema check of a published PoiFile entry list; returns problems (empty = ok). */
export function validatePois(pois: Poi[], zones: Record<string, Zone>, margin = 0.1): string[] {
  const errs: string[] = [];
  const tenth = (v: number) => Number.isFinite(v) && Math.abs(v * 10 - Math.round(v * 10)) < 1e-6;
  const ptOk = (p: XZ) => Array.isArray(p) && p.length === 2 && tenth(p[0]) && tenth(p[1]);
  const seen = new Set<string>();
  let prev: string | undefined;
  for (const p of pois) {
    const z = zones[p.zone];
    if (!/^(node|way|relation)\/\d+$|^synthetic\/[a-z0-9-]+$/.test(p.id)) errs.push(`${p.id}: bad id`);
    if (seen.has(p.id)) errs.push(`${p.id}: duplicate id`);
    seen.add(p.id);
    if (prev && compareIds(prev, p.id) > 0) errs.push(`${p.id}: not sorted`);
    prev = p.id;
    if (!z) { errs.push(`${p.id}: unknown zone ${p.zone}`); continue; }
    if (typeof p.kind !== 'string' || !p.kind) errs.push(`${p.id}: kind`);
    if (!ptOk(p.pos)) errs.push(`${p.id}: pos`);
    const b = z.bounds;
    const inB = (q: XZ) => q[0] >= b.minX - margin && q[0] <= b.maxX + margin && q[1] >= b.minZ - margin && q[1] <= b.maxZ + margin;
    for (const q of [p.pos, ...(p.ring ?? []), ...(p.line ?? [])]) if (!ptOk(q) || !inB(q)) { errs.push(`${p.id}: point ${q} unrounded or outside the zone bounds`); break; }
    if (p.ring && p.line) errs.push(`${p.id}: both ring and line`);
    if (p.ring && (p.ring.length < 3 || signedArea(p.ring) <= 0)) errs.push(`${p.id}: ring degenerate or not counter-clockwise`);
    if (p.line && (p.line.length < 2 || lineLength(p.line) < 1)) errs.push(`${p.id}: line too short`);
    if (p.name !== undefined && (typeof p.name !== 'string' || !p.name.trim())) errs.push(`${p.id}: empty name`);
    if (p.tags) {
      const ks = Object.keys(p.tags);
      if (!ks.length) errs.push(`${p.id}: empty tags object`);
      for (const k of ks) if (typeof p.tags[k] !== 'string' || !p.tags[k]) errs.push(`${p.id}: tag ${k}`);
    }
    if (p.buildingId) {
      const bld = z.buildings.find(x => x.id === p.buildingId);
      if (!bld) errs.push(`${p.id}: buildingId ${p.buildingId} not in zone ${p.zone}`);
      else if (bld.kind === 'part') errs.push(`${p.id}: buildingId ${p.buildingId} is a building:part`);
    }
    if (p.approximate && !p.id.startsWith('synthetic/')) errs.push(`${p.id}: approximate on a non-synthetic POI`);
  }
  return errs;
}

export { r1 };
