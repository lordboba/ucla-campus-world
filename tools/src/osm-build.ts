// Turns merged raw OSM data into a Zone (shared/types.ts).
import type { Area, Building, BusStop, Polyline, XZ, Zone, ZoneId } from '../../shared/types.ts';
import type { BBox, OsmData, OsmRelation } from './osm-fetch.ts';
import {
  PATH_KINDS, ROAD_KINDS, buildingColour, centroid, cleanRing, clipLineToRect, clipRingToRect, dedupeLine,
  deriveHeight, distToRings, ensureCCW, ensureCW, entranceFrame, highwayWidth, inRect, levelsFromHeight, lineLength, nearestOnRing,
  plausibleTagHeight, pointInRing, project, r1, roundPt, signedArea, simplifyLine, simplifyRing, LEVEL_HEIGHT, defaultHeight,
  type LatLon, type LevelsSource, type Rect, type Tags,
} from './osm-geo.ts';
import type { BuildingOverride } from './overrides.ts';

const SIMPLIFY_TOL = 0.3;
export const ATTRIBUTION = '© OpenStreetMap contributors (ODbL)';

export interface ZoneConfig {
  id: ZoneId;
  name: string;
  bbox: BBox;
  origin: LatLon;
  /** Named OSM features (first match wins) that anchor the spawn; falls back to spawnHint. */
  spawnNames: RegExp[];
  spawnHint: LatLon;
  /** Added only when the zone has no real OSM bus stop within `radius` metres of `at`. */
  fallbackStop?: { id: string; name: string; at: LatLon; radius: number; routes: string[] };
  /** Soft world boundary (zone-local metres, only the listed sides), copied to Zone.softBounds. */
  softBounds?: Zone['softBounds'];
}

/**
 * One matchable building for the classroom matcher (data/buildings-index.json).
 *  - name/altNames: OSM name tags (name, alt_name, short_name, old_name, ref, official_name, ...)
 *  - poiNames: names of research/department POI nodes lying inside the footprint (how OSM maps e.g.
 *    "Geology", "Slichter Hall" and "Molecular Sciences": nodes inside one unnamed shared footprint)
 *  - addr: "<housenumber> <street>" from addr:* tags (registrar code "700 WWP" is an address); exact match only
 *  - part: a named building:part (e.g. "Marion Anderson Hall" on top of "Parking 5"). A part is never
 *    enterable in the game (no door, see the entrance rules below), so `partOf` names the outline that
 *    contains it: rooms matched by the part's name are placed in that outline.
 */
export interface IndexEntry {
  id: string; name: string; altNames: string[]; centroid: XZ;
  /** base storey data (OSM tags + data/building-overrides.json), BEFORE registrar room evidence */
  levels: number; height: number; levelsSource?: LevelsSource; basementLevels?: number;
  poiNames?: string[]; addr?: string[]; part?: boolean; partOf?: string;
}
export interface BuildOptions {
  /** data/building-overrides.json rows keyed by Building.id (documented corrections of levels / names). */
  buildingOverrides?: Record<string, BuildingOverride>;
}
/** POI nodes whose name identifies (part of) the building they sit in. */
export function isBuildingPoi(t: Tags | undefined): boolean {
  if (!t || !t.name) return false;
  if (t.shop || t.highway || t.public_transport || t.tourism) return false;
  return t.office === 'research' || t.office === 'university' || t.office === 'educational_institution'
    || t.department != null || t.amenity === 'university' || t.amenity === 'college';
}

// ---- entrance rules: keep in sync with client/src/world/entranceRules.ts and player/playerConst.ts ----
/** Building kinds the game never collides with. */
const NO_COLLIDE_KINDS = new Set(['roof', 'carport']);
/** The "Enter" interaction point sits this far in front of the door along the wall normal. */
export const ENTRANCE_STANDOFF = 1.2;
/** Where the player is put when leaving a building. */
export const EXIT_STANDOFF = 1.8;
const PLAYER_HEIGHT = 1.8;
/** Player radius 0.4 plus a little slack. */
const CLEARANCE = 0.45;
export interface BuildStats {
  buildings: number; namedBuildings: number; parts: number; synthesizedEntrances: number; osmEntrances: number;
  /** OSM entrance nodes dropped because the spot in front of them is inside another solid. */
  blockedOsmEntrances: number;
  /** Buildings left without a door: no wall has a walkable spot in front of it (enclosed by other outlines). */
  noEntrance: string[];
  /** Tagged heights ignored as implausible (< 2 m). */
  implausibleHeights: number;
  /** Unnamed outlines named after the departments mapped inside them. */
  namedFromPois: string[];
  roads: number; paths: number; areas: Record<string, number>; trees: number; busStops: number;
  incompleteRelations: string[]; spawnSource: string; syntheticStops: string[];
  /** how many non-part buildings got their storey count from each source */
  levelsSources: Record<string, number>;
  namedParts: number; poiNamedBuildings: string[]; overridesApplied: string[]; overridesUnused: string[];
}

interface PolyFeature { id: string; tags: Tags; outers: string[][]; inners: string[][] }

/** Join way node lists end-to-end into closed rings (node ids, without the repeated closing node). */
export function assembleRings(ways: string[][]): { rings: string[][]; incomplete: boolean } {
  const rings: string[][] = [];
  const open: string[][] = [];
  for (const w of ways) {
    if (w.length >= 4 && w[0] === w[w.length - 1]) rings.push(w.slice(0, -1));
    else if (w.length >= 2) open.push(w.slice());
  }
  let incomplete = false;
  while (open.length) {
    let cur = open.pop()!;
    let grew = true;
    while (cur[0] !== cur[cur.length - 1] && grew) {
      grew = false;
      for (let i = 0; i < open.length; i++) {
        const o = open[i];
        const tail = cur[cur.length - 1];
        if (o[0] === tail) cur = cur.concat(o.slice(1));
        else if (o[o.length - 1] === tail) cur = cur.concat(o.slice(0, -1).reverse());
        else if (o[o.length - 1] === cur[0]) cur = o.concat(cur.slice(1));
        else if (o[0] === cur[0]) cur = o.slice().reverse().concat(cur.slice(1));
        else continue;
        open.splice(i, 1); grew = true; break;
      }
    }
    if (cur.length >= 4 && cur[0] === cur[cur.length - 1]) rings.push(cur.slice(0, -1));
    else incomplete = true;
  }
  return { rings, incomplete };
}

export function areaKind(t: Tags): Area['kind'] | undefined {
  if (isBuilding(t) || isPart(t)) return undefined;
  if (t.indoor === 'yes' || t.location === 'underground' || t.parking === 'underground' || t.parking === 'multi-storey') return undefined;
  const n = t.natural, l = t.leisure, lu = t.landuse, a = t.amenity, g = t.golf;
  if (n === 'water' || l === 'swimming_pool' || lu === 'reservoir' || lu === 'basin' || a === 'fountain' || t.waterway === 'riverbank' || g === 'water_hazard' || g === 'lateral_water_hazard') return 'water';
  if (l === 'pitch') return 'pitch';
  if (l === 'track') return 'track';
  if (g === 'bunker' || n === 'sand' || n === 'beach') return 'sand';
  if (a === 'parking') return 'parking';
  if (((t.highway === 'pedestrian' || t.highway === 'footway') && t.area === 'yes') || t.place === 'square') return 'plaza';
  if (n === 'wood' || lu === 'forest' || n === 'scrub') return 'forest';
  if (lu === 'grass' || lu === 'meadow' || lu === 'village_green' || lu === 'recreation_ground' || lu === 'cemetery' || lu === 'greenfield'
    || l === 'park' || l === 'garden' || l === 'golf_course' || l === 'dog_park' || l === 'common'
    || n === 'grassland' || g === 'fairway' || g === 'green' || g === 'tee' || g === 'rough' || g === 'driving_range') return 'grass';
  return undefined;
}

const isBuilding = (t: Tags) => t.building != null && t.building !== 'no';
const isPart = (t: Tags) => !isBuilding(t) && t['building:part'] != null && t['building:part'] !== 'no';

function skipHighway(t: Tags): boolean {
  if (t.area === 'yes') return true;
  if (t.indoor === 'yes' || t.location === 'underground') return true;
  if (t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage') return true;
  const layer = parseFloat(t.layer ?? '0');
  if (Number.isFinite(layer) && layer < 0) return true;
  if (t.level != null) {
    const levels = t.level.split(/[;,]/).map(s => parseFloat(s));
    if (levels.length && levels.every(v => Number.isFinite(v) && v !== 0)) return true; // not at ground level (parking decks, basements)
  }
  return false;
}

function routeLabel(t: Tags): string | undefined {
  const ref = t.ref?.trim();
  const net = (t.network ?? t.operator ?? '').trim();
  if (ref) return net && net.length <= 24 && !ref.toLowerCase().includes(net.toLowerCase()) ? `${net} ${ref}` : ref;
  return t.name?.trim() || undefined;
}

export class Grid {
  private cells = new Map<string, XZ[]>();
  constructor(private size: number) {}
  add(p: XZ) {
    const k = `${Math.floor(p[0] / this.size)},${Math.floor(p[1] / this.size)}`;
    const c = this.cells.get(k);
    if (c) c.push(p); else this.cells.set(k, [p]);
  }
  query(minX: number, maxX: number, minZ: number, maxZ: number): XZ[] {
    const out: XZ[] = [];
    for (let i = Math.floor(minX / this.size); i <= Math.floor(maxX / this.size); i++)
      for (let j = Math.floor(minZ / this.size); j <= Math.floor(maxZ / this.size); j++) {
        const c = this.cells.get(`${i},${j}`);
        if (c) for (const p of c) out.push(p);
      }
    return out;
  }
  /**
   * Distance from p to the nearest of the points query() returns for the same rectangle (Infinity when
   * there is none). Visits the cells in rings around p and stops once no farther ring can hold a closer point.
   */
  nearestDist(p: XZ, minX: number, maxX: number, minZ: number, maxZ: number): number {
    const s = this.size;
    const i0 = Math.floor(minX / s), i1 = Math.floor(maxX / s), j0 = Math.floor(minZ / s), j1 = Math.floor(maxZ / s);
    const ci = Math.floor(p[0] / s), cj = Math.floor(p[1] / s);
    const rings = Math.max(ci - i0, i1 - ci, cj - j0, j1 - cj);
    let best = Infinity;
    // a point in ring k (cells at Chebyshev distance k from p's cell) is at least (k - 1) * size away
    for (let k = 0; k <= rings && best > (k - 1) * s; k++) {
      for (let i = Math.max(i0, ci - k); i <= Math.min(i1, ci + k); i++) {
        const step = k === 0 || i === ci - k || i === ci + k ? 1 : 2 * k; // inner columns: only the two end cells
        for (let j = cj - k; j <= cj + k; j += step) {
          if (j < j0 || j > j1) continue;
          const c = this.cells.get(`${i},${j}`);
          if (c) for (const q of c) { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < best) best = d; }
        }
      }
    }
    return best;
  }
}

function ringBBox(ring: XZ[]): Rect {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  return { minX, maxX, minZ, maxZ };
}

function samplePolylines(lines: Polyline[], step: number, grid: Grid) {
  for (const l of lines) {
    for (let i = 0; i < l.points.length; i++) {
      const a = l.points[i];
      grid.add(a);
      if (i + 1 < l.points.length) {
        const b = l.points[i + 1];
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.floor(d / step);
        for (let k = 1; k < n; k++) grid.add([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
      }
    }
  }
}

export function buildZone(cfg: ZoneConfig, data: OsmData, opts: BuildOptions = {}): { zone: Zone; index: IndexEntry[]; stats: BuildStats } {
  const { origin } = cfg;
  const projCache = new Map<string, XZ>();
  const P = (id: string): XZ | undefined => {
    let p = projCache.get(id);
    if (!p) {
      const n = data.nodes.get(id);
      if (!n) return undefined;
      p = project(n.lat, n.lon, origin);
      projCache.set(id, p);
    }
    return p;
  };
  const ringXZ = (ids: string[]): XZ[] | undefined => {
    const out: XZ[] = [];
    for (const id of ids) { const p = P(id); if (!p) return undefined; out.push(p); }
    return out;
  };
  const c0 = project(cfg.bbox.maxLat, cfg.bbox.minLon, origin), c1 = project(cfg.bbox.minLat, cfg.bbox.maxLon, origin);
  const bounds: Rect = { minX: r1(c0[0]), maxX: r1(c1[0]), minZ: r1(c0[1]), maxZ: r1(c1[1]) };

  const stats: BuildStats = {
    buildings: 0, namedBuildings: 0, parts: 0, synthesizedEntrances: 0, osmEntrances: 0, blockedOsmEntrances: 0,
    noEntrance: [], implausibleHeights: 0, namedFromPois: [], roads: 0, paths: 0,
    areas: {}, trees: 0, busStops: 0, incompleteRelations: [], spawnSource: '', syntheticStops: [],
    levelsSources: {}, namedParts: 0, poiNamedBuildings: [], overridesApplied: [], overridesUnused: [],
  };

  // ------------------------------------------------------------ polygon features
  const features: PolyFeature[] = [];
  const consumedWays = new Set<string>(); // outer ways of building multipolygons (avoid double emission)
  for (const rel of data.relations.values()) {
    if (rel.tags.type !== 'multipolygon') continue;
    const t = rel.tags;
    const relevant = isBuilding(t) || isPart(t) || t.leisure === 'stadium' || areaKind(t) != null;
    if (!relevant) continue;
    const collect = (pred: (m: OsmRelation['members'][number]) => boolean) => {
      const lists: string[][] = [];
      let missing = false;
      for (const m of rel.members) {
        if (m.type !== 'way' || !pred(m)) continue;
        const w = data.ways.get(m.ref);
        if (!w || w.nodes.some(n => !data.nodes.has(n))) { missing = true; continue; }
        lists.push(w.nodes);
      }
      const { rings, incomplete } = assembleRings(lists);
      return { rings, incomplete: incomplete || missing };
    };
    const outer = collect(m => m.role !== 'inner');
    const inner = collect(m => m.role === 'inner');
    if (outer.incomplete) stats.incompleteRelations.push(`relation/${rel.id}`);
    if (!outer.rings.length) continue;
    if (isBuilding(t)) for (const m of rel.members) if (m.type === 'way' && m.role !== 'inner') consumedWays.add(m.ref);
    features.push({ id: `relation/${rel.id}`, tags: t, outers: outer.rings, inners: inner.rings });
  }
  for (const w of data.ways.values()) {
    if (w.nodes.length < 4 || w.nodes[0] !== w.nodes[w.nodes.length - 1]) continue;
    const t = w.tags;
    if (!(isBuilding(t) || isPart(t) || t.leisure === 'stadium' || areaKind(t) != null)) continue;
    if (isBuilding(t) && consumedWays.has(w.id)) continue;
    features.push({ id: `way/${w.id}`, tags: t, outers: [w.nodes.slice(0, -1)], inners: [] });
  }

  // ------------------------------------------------------------ highways
  const roads: Polyline[] = [];
  const paths: Polyline[] = [];
  for (const w of data.ways.values()) {
    const kind = w.tags.highway;
    if (!kind) continue;
    const isRoad = ROAD_KINDS.has(kind), isPath = PATH_KINDS.has(kind);
    if ((!isRoad && !isPath) || skipHighway(w.tags)) continue;
    const pts = ringXZ(w.nodes);
    if (!pts || pts.length < 2) continue;
    const width = highwayWidth(w.tags);
    const name = w.tags.name;
    let part = 0;
    for (const piece of clipLineToRect(pts, bounds)) {
      const line = dedupeLine(simplifyLine(piece, SIMPLIFY_TOL).map(roundPt));
      if (line.length < 2 || lineLength(line) < 1) continue;
      const pl: Polyline = { id: part === 0 ? `way/${w.id}` : `way/${w.id}#${part}`, kind, width, points: line };
      if (name) pl.name = name;
      part++;
      (isRoad ? roads : paths).push(pl);
    }
  }
  const pathGrid = new Grid(25), roadGrid = new Grid(25);
  samplePolylines(paths, 4, pathGrid);
  samplePolylines(roads, 4, roadGrid);

  // ------------------------------------------------------------ rings helper
  const finishRing = (raw: XZ[], minArea: number): XZ[] | undefined => {
    const ring = cleanRing(simplifyRing(cleanRing(raw), SIMPLIFY_TOL).map(roundPt));
    if (ring.length < 3 || Math.abs(signedArea(ring)) < minArea) return undefined;
    return ring;
  };

  // ------------------------------------------------------------ areas
  const areas: (Area & { _area: number })[] = [];
  for (const f of features) {
    const kind = areaKind(f.tags);
    if (!kind) continue;
    let n = 0;
    for (const ids of f.outers) {
      const raw = ringXZ(ids);
      if (!raw) continue;
      const clipped = raw.every(p => inRect(p, bounds)) ? raw : clipRingToRect(raw, bounds);
      if (clipped.length < 3) continue;
      const ring = finishRing(clipped, 3);
      if (!ring) continue;
      const a: Area & { _area: number } = { id: n === 0 ? f.id : `${f.id}#${n}`, kind, ring: ensureCCW(ring), _area: Math.abs(signedArea(ring)) };
      if (f.tags.name) a.name = f.tags.name;
      n++;
      areas.push(a);
    }
  }
  areas.sort((a, b) => b._area - a._area); // big first, so small features can be drawn on top

  // ------------------------------------------------------------ buildings
  const buildings: Building[] = [];
  const explicitHeight = new Set<string>();
  const tagsById = new Map<string, Tags>();
  const usedIds = new Set<string>();
  const osmEntranceCandidates = new Map<string, XZ[]>();

  const addBuilding = (id: string, tags: Tags, kind: string, rawOuter: XZ[], rawHoles: XZ[][], nodeIds: string[] | undefined, part: boolean): Building | undefined => {
    const c = centroid(rawOuter);
    if (!inRect(c, bounds)) return undefined;
    const outer = finishRing(rawOuter, 2);
    if (!outer) return undefined;
    const footprint = ensureCCW(outer);
    const holes: XZ[][] = [];
    for (const h of rawHoles) {
      const hr = finishRing(h, 1);
      if (hr && hr.every(p => pointInRing(p, footprint) || nearestOnRing(footprint, p).dist < 0.2)) holes.push(ensureCW(hr));
    }
    const h = deriveHeight(tags, kind);
    const b: Building = {
      id, kind, footprint, height: h.height, levels: h.levels,
      centroid: roundPt(centroid(footprint)), entrances: [],
    };
    if (h.levelsSource) b.levelsSource = h.levelsSource;
    // a building:part normally has no identity of its own; a NAMED part does (e.g. "Marion Anderson Hall"
    // on top of the Parking 5 outline, "Korn Convocation Hall" inside Entrepreneurs Hall) and stays addressable
    const name = tags.name ?? tags['name:en'] ?? tags.official_name;
    // (it is still not enterable: rooms matched to it are placed in the outline that contains it, see IndexEntry.partOf)
    if (name) b.name = name;
    if (holes.length) b.holes = holes;
    if (part) b.minHeight = h.minHeight ?? 0;
    else if (h.minHeight != null) b.minHeight = h.minHeight;
    b.color = buildingColour(tags, kind);
    if (tags['roof:shape']) b.roofShape = tags['roof:shape'];
    if (!part && nodeIds) {
      const seen = new Set<string>();
      for (const nid of nodeIds) {
        const n = data.nodes.get(nid);
        if (!n?.tags || !n.tags.entrance || n.tags.entrance === 'no') continue;
        const e = roundPt(nearestOnRing(footprint, P(nid)!).point);
        const k = e.join(',');
        if (!seen.has(k)) { seen.add(k); (osmEntranceCandidates.get(id) ?? osmEntranceCandidates.set(id, []).get(id)!).push(e); }
      }
    }
    const rawH = tags.height ?? tags['building:height'];
    const okH = plausibleTagHeight(tags, kind) != null;
    if (rawH && !okH && !part) stats.implausibleHeights++;
    if (okH || tags['building:levels']) explicitHeight.add(id);
    tagsById.set(id, tags);
    usedIds.add(id);
    buildings.push(b);
    return b;
  };

  const assignHoles = (outersRaw: XZ[][], innersRaw: XZ[][]): XZ[][][] => {
    const res: XZ[][][] = outersRaw.map(() => []);
    for (const h of innersRaw) {
      const c = h[0];
      const i = outersRaw.findIndex(o => pointInRing(centroid(h), o) || pointInRing(c, o));
      if (i >= 0) res[i].push(h);
    }
    return res;
  };

  for (const f of features) {
    const bld = isBuilding(f.tags), part = isPart(f.tags);
    if (!bld && !part) continue;
    const kind = bld ? f.tags.building : 'part';
    const outersRaw: XZ[][] = [], outerIds: string[][] = [];
    for (const ids of f.outers) { const r = ringXZ(ids); if (r) { outersRaw.push(r); outerIds.push(ids); } }
    const innersRaw = f.inners.map(ringXZ).filter((r): r is XZ[] => !!r);
    const holes = assignHoles(outersRaw, innersRaw);
    // biggest outer keeps the plain id
    const order = outersRaw.map((_, i) => i).sort((a, b) => Math.abs(signedArea(outersRaw[b])) - Math.abs(signedArea(outersRaw[a])));
    let n = 0;
    for (const i of order) {
      const b = addBuilding(n === 0 ? f.id : `${f.id}#${n}`, f.tags, kind, outersRaw[i], holes[i], outerIds[i], part);
      if (b) n++;
    }
  }

  // leisure=stadium outlines that carry no building tag (e.g. the Rose Bowl) become 'stadium' buildings
  // with the playing field / running track cut out as holes.
  for (const f of features) {
    if (f.tags.leisure !== 'stadium' || isBuilding(f.tags) || isPart(f.tags)) continue;
    for (const ids of f.outers) {
      const raw = ringXZ(ids);
      if (!raw || usedIds.has(f.id)) continue;
      const stadiumArea = Math.abs(signedArea(raw));
      if (stadiumArea < 200) continue;
      const cover = buildings.find(b => b.kind !== 'part' && pointInRing(b.centroid, raw) && Math.abs(signedArea(b.footprint)) > 0.5 * stadiumArea);
      if (cover) {
        // the structure is mapped separately (building=stadium); it inherits the venue's name tags when it has none
        const name = f.tags.name ?? f.tags['name:en'];
        if (!cover.name && name) { cover.name = name; tagsById.set(cover.id, { ...f.tags, ...tagsById.get(cover.id) }); }
        continue;
      }
      const inside = areas.filter(a => (a.kind === 'track' || a.kind === 'pitch') && a.ring.every(p => pointInRing(p, raw)));
      const tracks = inside.filter(a => a.kind === 'track');
      const holes = [...tracks, ...inside.filter(a => a.kind === 'pitch' && !tracks.some(t => pointInRing(centroid(a.ring), t.ring)))];
      const holeArea = holes.reduce((s, a) => s + a._area, 0);
      if (holeArea > 0.85 * stadiumArea) continue; // an open field with a fence, not a structure
      addBuilding(f.id, f.tags, 'stadium', raw, holes.map(a => a.ring), ids, false);
    }
  }

  // outlines without explicit height take the height of their tallest building:part
  const partsList = buildings.filter(b => b.kind === 'part');
  if (partsList.length) {
    for (const b of buildings) {
      if (b.kind === 'part' || explicitHeight.has(b.id)) continue;
      let maxH = 0;
      for (const p of partsList) if (pointInRing(p.centroid, b.footprint)) maxH = Math.max(maxH, p.height);
      if (maxH > 0) { b.height = maxH; b.levels = levelsFromHeight(maxH); b.levelsSource = 'parts'; } // estimate, like a height tag
    }
  }

  // ------------------------------------------------------------ names from features inside an outline
  const outlines = buildings.filter(b => b.kind !== 'part');
  const inOutline = (b: Building, p: XZ) => pointInRing(p, b.footprint) && !(b.holes ?? []).some(h => pointInRing(p, h));
  const smallestOutlineAt = (p: XZ): Building | undefined => {
    let best: Building | undefined, bestA = Infinity;
    for (const b of outlines) {
      if (!inOutline(b, p)) continue;
      const a = Math.abs(signedArea(b.footprint));
      if (a < bestA) { bestA = a; best = b; }
    }
    return best;
  };
  // a named building:part ("Marion Anderson Hall" on top of "Parking 5") belongs to the outline around its centroid
  const partHost = new Map<string, string>();
  for (const b of buildings) {
    if (b.kind !== 'part' || !b.name) continue;
    const host = smallestOutlineAt(b.centroid);
    if (host) partHost.set(b.id, host.id);
  }

  // research / department POI nodes name the building they sit in (index poiNames); an otherwise unnamed
  // outline takes those names, e.g. the shared Geology / Slichter / Molecular Sciences footprint. A name that
  // already belongs to another outline is not used for display (that building is mapped separately; the node
  // merely sits on the shared outline) but stays in poiNames as matching evidence.
  const poiNames = new Map<string, string[]>();
  for (const n of data.nodes.values()) {
    if (!isBuildingPoi(n.tags)) continue;
    const p = P(n.id)!;
    if (!inRect(p, bounds)) continue;
    for (const b of outlines) {
      const hit = inOutline(b, p) || nearestOnRing(b.footprint, p).dist < 3;
      if (!hit) continue;
      const list = poiNames.get(b.id) ?? [];
      if (!list.includes(n.tags!.name)) list.push(n.tags!.name);
      poiNames.set(b.id, list);
    }
  }
  for (const list of poiNames.values()) list.sort((a, b) => a.localeCompare(b, 'en'));
  {
    const existing = new Set(outlines.map(b => b.name).filter(Boolean));
    for (const b of outlines) {
      if (b.name) continue;
      const list = (poiNames.get(b.id) ?? []).filter(nm => !existing.has(nm));
      if (!list.length) continue;
      b.name = list.join(' / ');
      stats.poiNamedBuildings.push(b.id);
      stats.namedFromPois.push(`${b.id} "${b.name}"`);
    }
  }

  // documented corrections (data/building-overrides.json) - applied BEFORE the entrances are placed, so that a
  // corrected min height takes part in the door rules below
  const ov = opts.buildingOverrides ?? {};
  for (const b of buildings) {
    const o = ov[b.id];
    if (!o) continue;
    if (o.name) b.name = o.name;
    if (o.minHeight != null) {
      // the OSM min_height / building:min_level is documented as wrong (e.g. CNSI): the building stands on the ground
      if (o.minHeight > 0 || b.kind === 'part') b.minHeight = o.minHeight; else delete b.minHeight;
    }
    if (o.ignoreOsmHeight && b.levelsSource !== 'default') {
      // the height tag is documented as wrong: fall back to the rules for a building without one
      // (building:levels * 3.6 + 1 when tagged, else the kind default with levelsSource 'default')
      const minH = b.minHeight ?? 0;
      if (b.levelsSource === 'osm') b.height = r1(b.levels * LEVEL_HEIGHT + 1 + minH);
      else {
        const h = defaultHeight(b.kind);
        b.height = r1(h + minH); b.levels = Math.max(1, Math.round((h - 1) / LEVEL_HEIGHT)); b.levelsSource = 'default';
      }
    }
    if (o.levels != null) {
      // a height that was only a default follows the corrected storey count; a tagged height is kept
      if (b.levelsSource === 'default') b.height = r1(o.levels * LEVEL_HEIGHT + 1 + (b.minHeight ?? 0));
      b.levels = o.levels; b.levelsSource = 'override';
    }
    if (o.basementLevels != null && o.basementLevels > 0) b.basementLevels = o.basementLevels;
    stats.overridesApplied.push(b.id);
  }
  stats.overridesUnused = Object.keys(ov).filter(id => !usedIds.has(id)).sort();

  // ------------------------------------------------------------ entrances
  // A door is only useful when the player can stand in front of it: the game puts the "Enter"
  // interaction ENTRANCE_STANDOFF metres out along the wall normal and drops the player
  // EXIT_STANDOFF metres out when leaving. Both spots must be clear of every solid (this and
  // other outlines, building:parts at ground level), and two buildings must not share a spot.
  // building:parts never get a door, named or not: they lie inside their outline.
  const solids = buildings.filter(b => !NO_COLLIDE_KINDS.has(b.kind) && (b.minHeight ?? 0) < PLAYER_HEIGHT);
  const SOLID_CELL = 32;
  const solidCells = new Map<string, Building[]>();
  const bboxOf = new Map<Building, Rect>();
  for (const b of solids) {
    const bb = ringBBox(b.footprint);
    bboxOf.set(b, bb);
    for (let i = Math.floor(bb.minX / SOLID_CELL); i <= Math.floor(bb.maxX / SOLID_CELL); i++)
      for (let j = Math.floor(bb.minZ / SOLID_CELL); j <= Math.floor(bb.maxZ / SOLID_CELL); j++) {
        const k = `${i},${j}`;
        const c = solidCells.get(k);
        if (c) c.push(b); else solidCells.set(k, [b]);
      }
  }
  /** True when a circle of radius r at p touches no solid. */
  const clear = (p: XZ, r: number): boolean => {
    // a solid spanning several cells may be tested more than once; the answer is the same
    for (let i = Math.floor((p[0] - r) / SOLID_CELL); i <= Math.floor((p[0] + r) / SOLID_CELL); i++)
      for (let j = Math.floor((p[1] - r) / SOLID_CELL); j <= Math.floor((p[1] + r) / SOLID_CELL); j++)
        for (const b of solidCells.get(`${i},${j}`) ?? []) {
          const bb = bboxOf.get(b)!;
          if (p[0] < bb.minX - r || p[0] > bb.maxX + r || p[1] < bb.minZ - r || p[1] > bb.maxZ + r) continue;
          if (inOutline(b, p)) return false;
          if (distToRings(p, b.holes ? [b.footprint, ...b.holes] : [b.footprint]) < r) return false;
        }
    return true;
  };
  // doorsteps already handed out, bucketed so the spacing check only looks at the ones nearby
  const TAKEN_CELL = 4;
  const taken = new Map<string, { id: string; p: XZ }[]>();
  const take = (id: string, p: XZ) => {
    const k = `${Math.floor(p[0] / TAKEN_CELL)},${Math.floor(p[1] / TAKEN_CELL)}`;
    const c = taken.get(k);
    if (c) c.push({ id, p }); else taken.set(k, [{ id, p }]);
  };
  /** True when no other building has a doorstep closer than `min` metres to p. */
  const spacingOk = (id: string, p: XZ, min: number): boolean => {
    for (let i = Math.floor((p[0] - min) / TAKEN_CELL); i <= Math.floor((p[0] + min) / TAKEN_CELL); i++)
      for (let j = Math.floor((p[1] - min) / TAKEN_CELL); j <= Math.floor((p[1] + min) / TAKEN_CELL); j++) {
        const c = taken.get(`${i},${j}`);
        if (c) for (const t of c) if (t.id !== id && Math.hypot(t.p[0] - p[0], t.p[1] - p[1]) < min) return false;
      }
    return true;
  };
  /** 2 = comfortable (clear from the wall to the exit spot), 1 = usable, 0 = blocked. */
  const doorQuality = (b: Building, e: XZ): { q: 0 | 1 | 2; spot: XZ } => {
    const f = entranceFrame(b.footprint, b.holes, e);
    const at = (d: number): XZ => [f.x + f.nx * d, f.z + f.nz * d];
    const spot = at(ENTRANCE_STANDOFF);
    if (!clear(spot, CLEARANCE) || !clear(at(EXIT_STANDOFF), CLEARANCE) || !spacingOk(b.id, spot, 0.8)) return { q: 0, spot };
    const comfy = clear(at(0.6), CLEARANCE) && clear(at(2.6), CLEARANCE) && spacingOk(b.id, spot, 2.5);
    return { q: comfy ? 2 : 1, spot };
  };
  for (const b of outlines) {
    for (const e of osmEntranceCandidates.get(b.id) ?? []) {
      const { q, spot } = doorQuality(b, e);
      if (q === 0) { stats.blockedOsmEntrances++; continue; }
      b.entrances.push(e); take(b.id, spot); stats.osmEntrances++;
    }
  }

  // synthesize one entrance where OSM has none (or none that works): the usable wall point whose
  // doorstep is nearest to a footpath (else a road)
  const synth = (b: Building): XZ | undefined => {
    const bb = bboxOf.get(b) ?? ringBBox(b.footprint);
    const near = (grid: Grid, p: XZ, R: number) => grid.nearestDist(p, bb.minX - R, bb.maxX + R, bb.minZ - R, bb.maxZ + R);
    const score = (p: XZ): number => {
      let d = near(pathGrid, p, 90);
      if (d <= 90) return d;
      d = Math.min(d, near(roadGrid, p, 150));
      return d <= 150 ? 1000 + d : 5000;
    };
    // candidate wall points: along every outer edge, away from the corners
    const cands: XZ[] = [];
    const seen = new Set<string>();
    for (let i = 0, n = b.footprint.length; i < n; i++) {
      const a = b.footprint[i], c = b.footprint[(i + 1) % n];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < 1) continue;
      const margin = Math.min(0.9, len / 2);
      const steps = Math.max(1, Math.round((len - 2 * margin) / 1.5));
      for (let k = 0; k <= steps; k++) {
        const t = (margin + ((len - 2 * margin) * k) / steps) / len;
        const p = roundPt([a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t]);
        const key = p.join(',');
        if (seen.has(key) || nearestOnRing(b.footprint, p).dist > 0.2) continue;
        seen.add(key); cands.push(p);
      }
    }
    let best: XZ | undefined, bestS = Infinity, bestQ = 0, bestSpot: XZ | undefined;
    for (const e of cands) {
      const { q, spot } = doorQuality(b, e);
      if (q === 0 || q < bestQ) continue;
      const sc = score(spot);
      if (q > bestQ || sc < bestS) { best = e; bestS = sc; bestQ = q; bestSpot = spot; }
    }
    if (best && bestSpot) take(b.id, bestSpot);
    return best;
  };
  for (const b of outlines) {
    if (b.entrances.length) continue;
    const e = synth(b);
    if (e) { b.entrances.push(e); stats.synthesizedEntrances++; }
    else stats.noEntrance.push(b.id);
  }

  // ------------------------------------------------------------ trees
  const trees: XZ[] = [];
  const treeSeen = new Set<string>();
  const addTree = (p: XZ) => {
    if (!inRect(p, bounds)) return;
    const q = roundPt(p), k = q.join(',');
    if (!treeSeen.has(k)) { treeSeen.add(k); trees.push(q); }
  };
  for (const n of data.nodes.values()) if (n.tags?.natural === 'tree') addTree(P(n.id)!);
  for (const w of data.ways.values()) {
    if (w.tags.natural !== 'tree_row') continue;
    const pts = ringXZ(w.nodes);
    if (!pts) continue;
    let carry = 0;
    addTree(pts[0]);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let t = 8 - carry;
      while (t <= d) { addTree([a[0] + ((b[0] - a[0]) * t) / d, a[1] + ((b[1] - a[1]) * t) / d]); t += 8; }
      carry = (carry + d) % 8;
    }
  }

  // ------------------------------------------------------------ bus stops
  const stops: (BusStop & { _routes: Set<string> })[] = [];
  const stopById = new Map<string, (typeof stops)[number]>();
  const isBusStop = (t: Tags | undefined): boolean => {
    if (!t) return false;
    if (t.highway === 'bus_stop') return true;
    if (t.public_transport === 'platform') {
      if (t.railway || t.train === 'yes' || t.subway === 'yes' || t.light_rail === 'yes' || t.tram === 'yes') return t.bus === 'yes';
      return true;
    }
    return false;
  };
  const addStop = (id: string, t: Tags, pos: XZ) => {
    if (!inRect(pos, bounds)) return;
    const name = (t.name ?? t['name:en'] ?? (t.ref ? `Stop ${t.ref}` : '')).split(';').map(x => x.trim()).filter(Boolean).join(' / ');
    const s = { id, name, pos: roundPt(pos), routes: [], _routes: new Set<string>() };
    for (const r of (t.route_ref ?? '').split(/[;,]/).map(x => x.trim()).filter(Boolean)) s._routes.add(r);
    stops.push(s); stopById.set(id, s);
  };
  for (const n of data.nodes.values()) if (isBusStop(n.tags)) addStop(`node/${n.id}`, n.tags!, P(n.id)!);
  for (const w of data.ways.values()) {
    if (!isBusStop(w.tags) && !(w.tags.highway === 'platform' && w.tags.bus !== 'no')) continue;
    const pts = ringXZ(w.nodes);
    if (!pts) continue;
    const m = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length] as XZ, [0, 0] as XZ);
    addStop(`way/${w.id}`, w.tags, m);
  }
  const nearestStop = (p: XZ, maxD: number) => {
    let best: (typeof stops)[number] | undefined, bd = maxD;
    for (const s of stops) { const d = Math.hypot(s.pos[0] - p[0], s.pos[1] - p[1]); if (d < bd) { bd = d; best = s; } }
    return best;
  };
  for (const rel of data.relations.values()) {
    const t = rel.tags;
    if (t.type !== 'route' || !(t.route === 'bus' || t.route === 'trolleybus')) continue;
    const label = routeLabel(t);
    if (!label) continue;
    for (const m of rel.members) {
      if (m.type === 'relation') continue;
      const direct = stopById.get(`${m.type}/${m.ref}`);
      if (direct) { direct._routes.add(label); continue; }
      if (m.type === 'node' && /stop|platform/.test(m.role)) {
        const p = P(m.ref);
        const s = p && nearestStop(p, 35);
        if (s) s._routes.add(label);
      }
    }
  }
  // merge duplicates (bus_stop node + platform way of the same stop)
  const busStops: BusStop[] = [];
  const merged: (typeof stops)[number][] = [];
  for (const s of stops) {
    const dup = merged.find(o => o.name === s.name && s.name !== '' && Math.hypot(o.pos[0] - s.pos[0], o.pos[1] - s.pos[1]) < 12);
    if (dup) { for (const r of s._routes) dup._routes.add(r); continue; }
    merged.push(s);
  }
  const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  const namedBuildings = buildings.filter(b => b.name && b.kind !== 'part');
  for (const s of merged) {
    let name = s.name;
    if (!name) {
      // unnamed in OSM: label by the nearest named building / street so players can tell stops apart
      let best: string | undefined, bd = 120;
      for (const b of namedBuildings) { const d = nearestOnRing(b.footprint, s.pos).dist; if (d < bd) { bd = d; best = b.name; } }
      if (!best) for (const l of roads) if (l.name) for (const p of l.points) { const d = Math.hypot(p[0] - s.pos[0], p[1] - s.pos[1]); if (d < bd) { bd = d; best = l.name; } }
      name = best ? `Bus stop (${best})` : 'Bus stop';
    }
    // drop bare refs ("761") that duplicate a network-qualified label ("Metro Rapid 761")
    const all = [...s._routes];
    const routes = all.filter(r => !all.some(o => o !== r && o.endsWith(' ' + r))).sort(natural);
    busStops.push({ id: s.id, name, pos: s.pos, routes });
  }
  if (cfg.fallbackStop) {
    const at = project(cfg.fallbackStop.at.lat, cfg.fallbackStop.at.lon, origin);
    if (!busStops.some(s => Math.hypot(s.pos[0] - at[0], s.pos[1] - at[1]) < cfg.fallbackStop!.radius)) {
      busStops.push({ id: cfg.fallbackStop.id, name: cfg.fallbackStop.name, pos: roundPt(at), routes: cfg.fallbackStop.routes });
      stats.syntheticStops.push(cfg.fallbackStop.id);
    }
  }
  busStops.sort((a, b) => natural(a.name, b.name) || natural(a.id, b.id));

  // ------------------------------------------------------------ spawn
  let spawn = project(cfg.spawnHint.lat, cfg.spawnHint.lon, origin);
  stats.spawnSource = 'configured hint';
  outer: for (const re of cfg.spawnNames) {
    for (const n of data.nodes.values()) {
      if (n.tags?.name && re.test(n.tags.name)) {
        const p = P(n.id)!;
        if (inRect(p, bounds)) { spawn = p; stats.spawnSource = `node/${n.id} "${n.tags.name}"`; break outer; }
      }
    }
    for (const w of data.ways.values()) {
      if (w.tags.name && re.test(w.tags.name) && !w.tags.highway) {
        const pts = ringXZ(w.nodes);
        if (!pts) continue;
        const c = centroid(cleanRing(pts));
        if (inRect(c, bounds)) { spawn = c; stats.spawnSource = `way/${w.id} "${w.tags.name}"`; break outer; }
      }
    }
  }
  const solid = buildings.filter(b => b.kind !== 'part');
  const insideBuilding = (p: XZ) => solid.some(b => pointInRing(p, b.footprint) && !(b.holes ?? []).some(h => pointInRing(p, h)));
  {
    // stand on the nearest footpath point that is outside every building (2..60 m away from the anchor)
    let best: XZ | undefined, bd = Infinity;
    for (const s of pathGrid.query(spawn[0] - 60, spawn[0] + 60, spawn[1] - 60, spawn[1] + 60)) {
      const d = Math.hypot(s[0] - spawn[0], s[1] - spawn[1]);
      if (d >= 2 && d < bd && !insideBuilding(s)) { bd = d; best = s; }
    }
    if (best && (insideBuilding(spawn) || bd <= 60)) { spawn = best; stats.spawnSource += ` -> nearest footpath point (${bd.toFixed(1)} m)`; }
  }

  // ------------------------------------------------------------ assemble
  buildings.sort((a, b) => natural(a.id, b.id));
  const zone: Zone = {
    id: cfg.id, name: cfg.name, origin: { lat: origin.lat, lon: origin.lon }, bounds,
    spawn: roundPt(spawn),
    buildings, roads, paths,
    areas: areas.map(({ _area, ...a }) => a),
    trees, busStops, attribution: ATTRIBUTION,
  };
  if (cfg.softBounds) zone.softBounds = { ...cfg.softBounds };

  const index: IndexEntry[] = [];
  for (const b of buildings) {
    if (!b.name) continue;
    const t = tagsById.get(b.id) ?? {};
    const alt = new Set<string>();
    const tagName = t.name ?? t['name:en'] ?? t.official_name;
    if (tagName && tagName !== b.name) alt.add(tagName); // the OSM name stays matchable when an override renames
    for (const k of ['alt_name', 'short_name', 'old_name', 'ref', 'official_name', 'loc_name', 'name:en', 'alt_name:en'])
      for (const v of (t[k] ?? '').split(';').map(s => s.trim()).filter(Boolean)) if (v !== b.name) alt.add(v);
    const e: IndexEntry = { id: b.id, name: b.name, altNames: [...alt], centroid: b.centroid, levels: b.levels, height: b.height };
    if (b.levelsSource) e.levelsSource = b.levelsSource;
    if (b.basementLevels) e.basementLevels = b.basementLevels;
    const pn = poiNames.get(b.id);
    if (pn && b.kind !== 'part') e.poiNames = pn;
    const hn = t['addr:housenumber'], st = t['addr:street'];
    if (hn && st) e.addr = [`${hn} ${st}`];
    if (b.kind === 'part') {
      e.part = true; stats.namedParts++;
      const host = partHost.get(b.id);
      if (host) e.partOf = host;
    }
    index.push(e);
  }
  for (const b of buildings) if (b.kind !== 'part') stats.levelsSources[b.levelsSource ?? '?'] = (stats.levelsSources[b.levelsSource ?? '?'] ?? 0) + 1;

  stats.buildings = buildings.filter(b => b.kind !== 'part').length;
  stats.parts = partsList.length;
  stats.namedBuildings = index.filter(e => !e.part).length;
  stats.roads = roads.length; stats.paths = paths.length; stats.trees = trees.length; stats.busStops = busStops.length;
  for (const a of zone.areas) stats.areas[a.kind] = (stats.areas[a.kind] ?? 0) + 1;
  return { zone, index, stats };
}

/** Structural validation of an emitted zone; returns a list of problems (empty = ok). */
export function validateZone(z: Zone): string[] {
  const errs: string[] = [];
  const tenth = (v: number) => Number.isFinite(v) && Math.abs(v * 10 - Math.round(v * 10)) < 1e-6;
  const ptOk = (p: XZ) => Array.isArray(p) && p.length === 2 && tenth(p[0]) && tenth(p[1]);
  const ringOk = (r: XZ[], what: string, wantCCW: boolean) => {
    if (r.length < 3) return errs.push(`${what}: <3 points`);
    if (!r.every(ptOk)) errs.push(`${what}: unrounded point`);
    for (let i = 0; i < r.length; i++) { const q = r[(i + 1) % r.length]; if (r[i][0] === q[0] && r[i][1] === q[1]) { errs.push(`${what}: duplicate consecutive point`); break; } }
    const a = signedArea(r);
    if (Math.abs(a) < 0.5) errs.push(`${what}: degenerate area ${a}`);
    else if ((a > 0) !== wantCCW) errs.push(`${what}: wrong orientation`);
  };
  const ids = new Set<string>();
  for (const b of z.buildings) {
    if (ids.has(b.id)) errs.push(`duplicate building id ${b.id}`);
    ids.add(b.id);
    ringOk(b.footprint, `${b.id} footprint`, true);
    for (const h of b.holes ?? []) ringOk(h, `${b.id} hole`, false);
    if (!(b.height > 0)) errs.push(`${b.id}: height`);
    if (!(Number.isInteger(b.levels) && b.levels >= 1)) errs.push(`${b.id}: levels`);
    if (b.basementLevels != null && !(Number.isInteger(b.basementLevels) && b.basementLevels >= 1)) errs.push(`${b.id}: basementLevels`);
    if (b.kind === 'part' && b.entrances.length) errs.push(`${b.id}: building:part with an entrance`);
    if (!ptOk(b.centroid)) errs.push(`${b.id}: centroid`);
    // a non-part building normally has >= 1 entrance; it has none only when no wall has a walkable doorstep
    for (const e of b.entrances) {
      if (!ptOk(e)) errs.push(`${b.id}: entrance unrounded`);
      else if (nearestOnRing(b.footprint, e).dist > 0.25) errs.push(`${b.id}: entrance off the footprint edge`);
    }
  }
  for (const l of [...z.roads, ...z.paths]) {
    if (l.points.length < 2 || !l.points.every(ptOk)) errs.push(`${l.id}: bad polyline`);
    if (!(l.width > 0)) errs.push(`${l.id}: width`);
  }
  for (const a of z.areas) ringOk(a.ring, `area ${a.id}`, true);
  for (const t of z.trees) if (!ptOk(t)) errs.push('tree unrounded');
  for (const s of z.busStops) if (!ptOk(s.pos) || !s.name) errs.push(`${s.id}: bad stop`);
  if (!ptOk(z.spawn)) errs.push('spawn');
  if (z.softBounds) {
    const s = z.softBounds, b = z.bounds;
    for (const k of ['minX', 'maxX', 'minZ', 'maxZ'] as const) if (s[k] != null && !Number.isFinite(s[k])) errs.push(`softBounds.${k}`);
    const lo = (v: number | undefined, d: number) => v ?? d;
    if (lo(s.minX, b.minX) < b.minX || lo(s.maxX, b.maxX) > b.maxX || lo(s.minZ, b.minZ) < b.minZ || lo(s.maxZ, b.maxZ) > b.maxZ) errs.push('softBounds outside bounds');
    const inSoft = (p: XZ) => p[0] >= lo(s.minX, -Infinity) && p[0] <= lo(s.maxX, Infinity) && p[1] >= lo(s.minZ, -Infinity) && p[1] <= lo(s.maxZ, Infinity);
    if (!inSoft(z.spawn)) errs.push('spawn outside softBounds');
  }
  return errs;
}
