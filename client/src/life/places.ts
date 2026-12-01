// Activity anchors derived from the real data: building doors with their academic area (classrooms.json codes ->
// buildings), dorms + dining on the Hill (dorms.json), benches / tables / cafes / courts / tracks (pois.json), lawns
// (zone grass areas), bus stops, Bruin Walk and the tour stops. Pure (no three.js); deterministic for given data.

import type { Building, Poi, XZ, Zone } from '../../../shared/types.ts';
import type { WalkGraph } from '../ambient/walkGraph.ts';
import { hash01 } from '../ambient/rng.ts';
import { areaOfBuilding, type AcademicArea } from './areas.ts';

export type AnchorKind =
  | 'door'      // building entrance (doorstep, outside the footprint)
  | 'dorm'      // residence hall entrance (the Hill)
  | 'dining'    // dining hall / residential cafe entrance
  | 'cafe' | 'bench' | 'table' | 'lawn' | 'stop' | 'court' | 'track' | 'plaza' | 'walk'
  | 'stage';    // an activity spot beside a named building (dancers, film crew, musicians, portfolios)

export interface Anchor {
  id: number;
  kind: AnchorKind;
  name: string;
  area: AcademicArea;
  /** Where people stand / sit (never inside a building footprint). */
  x: number; z: number;
  /** Walk-graph node the anchor hangs off (-1 none). */
  node: number;
  /** Building has general-assignment / listed classrooms (classrooms.json). */
  teaching?: boolean;
  /** Sport for courts. */
  sport?: string;
  /** Stop id for bus stops. */
  stopId?: string;
  /** Facing (three.js yaw) for seated / queueing people, when meaningful. */
  yaw?: number;
  /** Activity of a 'stage' anchor. */
  act?: 'dance' | 'film' | 'music' | 'portfolio';
}

export interface PlaceData {
  zone: Pick<Zone, 'buildings' | 'areas' | 'paths' | 'busStops'>;
  pois: readonly Poi[];
  /** classrooms.json classrooms (osmBuildingId + buildingCode). */
  classrooms: ReadonlyArray<{ buildingCode: string; osmBuildingId?: string }>;
  /** dorms.json dorms. */
  dorms: ReadonlyArray<{ id: string; name: string; onHill?: boolean; dining?: string[]; primaryOsmBuildingId?: string; osmBuildingIds?: string[] }>;
}

export interface Places {
  anchors: Anchor[];
  /** Index of anchors by kind. */
  byKind: Map<AnchorKind, Anchor[]>;
  /** Area of the place around (x, z): the area of the nearest mapped building within 160 m, else 'general'. */
  areaAt(x: number, z: number): AcademicArea;
  /** Anchors within r of (x, z) (grid query; reuses `out`). */
  near(x: number, z: number, r: number, out: Anchor[]): Anchor[];
  /** Named spots used by the activities (tour stops, Bruin Walk tabling line, IM field, Janss Steps ...). */
  spots: Record<string, XZ>;
  /** The Bruin Walk centre line (pedestrian polyline) for tabling and skaters. */
  bruinWalk: XZ[];
}

const DINING_BUILDINGS = /covel commons|de neve commons|carnesale|rieber hall|bruin plate|feast|epicuria/i;
const GRID = 64;

export function buildPlaces(d: PlaceData, walk: WalkGraph): Places {
  const anchors: Anchor[] = [];
  const g = walk.graph, inside = (x: number, z: number): boolean => walk.buildings.inside(x, z);
  const add = (a: Omit<Anchor, 'id' | 'node'> & { node?: number }, snap = 25, needNode = true): Anchor | null => {
    const node = a.node ?? g.nearest(a.x, a.z, snap, walk.minComp);
    if (node < 0 && needNode) return null;
    const out: Anchor = { ...a, id: anchors.length, node };
    anchors.push(out);
    return out;
  };

  // ---- doors: buildings by OSM id; teaching = listed in classrooms.json; dorms/dining from dorms.json
  const teachingIds = new Set<string>(), codeOfId = new Map<string, string>();
  for (const c of d.classrooms) if (c.osmBuildingId) { teachingIds.add(c.osmBuildingId); codeOfId.set(c.osmBuildingId, c.buildingCode); }
  const dormIds = new Map<string, { dining: boolean; name: string }>();
  for (const dm of d.dorms) {
    if (!dm.onHill) continue;
    for (const id of dm.osmBuildingIds ?? (dm.primaryOsmBuildingId ? [dm.primaryOsmBuildingId] : [])) {
      const prev = dormIds.get(id);
      dormIds.set(id, { dining: (prev?.dining ?? false) || !!dm.dining?.length, name: prev?.name ?? dm.name });
    }
  }
  const doorOf = (b: Building): XZ | null => {
    const e = b.entrances[0] ?? null;
    if (!e) return null;
    let dx = e[0] - b.centroid[0], dz = e[1] - b.centroid[1];
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    for (const off of [1.6, 2.6, 4]) { const x = e[0] + dx * off, z = e[1] + dz * off; if (!inside(x, z)) return [x, z]; }
    return null;
  };
  const mapped: Array<{ x: number; z: number; area: AcademicArea }> = [];
  for (const b of d.zone.buildings) {
    if (b.kind === 'part' || !(b.name || b.code)) continue;
    const dorm = dormIds.get(b.id);
    const code = b.code ?? codeOfId.get(b.id);
    const area = dorm ? 'hill' : areaOfBuilding({ code, name: b.name, kind: b.kind });
    const academic = !!code || b.kind === 'university' || b.kind === 'college' || b.kind === 'school' || b.kind === 'hospital' || !!dorm || b.kind === 'dormitory';
    if (academic) mapped.push({ x: b.centroid[0], z: b.centroid[1], area });
    const door = doorOf(b);
    if (!door) continue;
    const name = b.name ?? code ?? 'building';
    if (dorm || b.kind === 'dormitory') {
      add({ kind: 'dorm', name, area: 'hill', x: door[0], z: door[1] });
      if (dorm?.dining || DINING_BUILDINGS.test(name)) add({ kind: 'dining', name, area: 'hill', x: door[0], z: door[1] });
    } else if (DINING_BUILDINGS.test(name) && area === 'hill') {
      add({ kind: 'dining', name, area: 'hill', x: door[0], z: door[1] });
    } else if (academic) {
      add({ kind: 'door', name, area, x: door[0], z: door[1], teaching: teachingIds.has(b.id) || !!b.code });
    }
  }

  // area lookup grid over the mapped buildings
  const areaAt = (x: number, z: number): AcademicArea => {
    let best = 160 * 160, a: AcademicArea = 'general';
    for (const m of mapped) { const dx = m.x - x, dz = m.z - z, d2 = dx * dx + dz * dz; if (d2 < best) { best = d2; a = m.area; } }
    return a;
  };

  // ---- POIs
  const named: Record<string, XZ> = {};
  for (const p of d.pois) {
    const [x, z] = p.pos, n = p.name ?? p.kind;
    if (p.name && !named[p.name]) named[p.name] = [x, z];
    switch (p.kind) {
      case 'bench': if (!inside(x, z)) add({ kind: 'bench', name: n, area: areaAt(x, z), x, z }, 12); break;
      case 'picnic_table': case 'outdoor_seating': if (!inside(x, z)) add({ kind: 'table', name: n, area: areaAt(x, z), x, z }, 15); break;
      case 'cafe': case 'fast_food': case 'food_court': case 'restaurant': {
        // one queue per food spot: POIs within 15 m of a previous one (food courts list many) are merged
        if (anchors.some((b) => b.kind === 'cafe' && Math.abs(b.x - x) < 15 && Math.abs(b.z - z) < 15)) break;
        const a = add({ kind: 'cafe', name: n, area: areaAt(x, z), x, z }, 25);
        if (a && inside(x, z)) { a.x = g.x[a.node]; a.z = g.z[a.node]; }   // queue outside on the path
        break;
      }
      case 'pitch': case 'court': {
        const sport = (p.tags as Record<string, string> | undefined)?.sport;
        if (sport && /basketball|volleyball|soccer|kickball|american_football/.test(sport) && !inside(x, z)) add({ kind: 'court', name: n, area: 'athletics', x, z, sport }, 60);
        break;
      }
      case 'plaza': if (!inside(x, z)) add({ kind: 'plaza', name: n, area: areaAt(x, z), x, z }, 30); break;
      default: break;
    }
  }
  for (const s of d.zone.busStops) add({ kind: 'stop', name: s.name, area: areaAt(s.pos[0], s.pos[1]), x: s.pos[0], z: s.pos[1], stopId: s.id }, 20);

  // ---- lawns: points on a lattice inside named / large grass areas (a few metres in from the edge)
  for (const ar of d.zone.areas) {
    if (ar.kind !== 'grass' || ar.ring.length < 3) continue;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of ar.ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    const w = maxX - minX, h = maxZ - minZ;
    if (w < 14 || h < 14 || w * h > 400 * 400) continue;   // tiny verges and huge golf course / cemetery out
    let n = 0;
    const step = 26;
    for (let z = minZ + 8; z < maxZ - 6 && n < 6; z += step) for (let x = minX + 8; x < maxX - 6 && n < 6; x += step) {
      const jx = x + (hash01(Math.round(x * 13 + z)) - 0.5) * 8, jz = z + (hash01(Math.round(z * 7 - x)) - 0.5) * 8;
      if (!inRing(jx, jz, ar.ring) || inside(jx, jz)) continue;
      let ok = true;
      for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) if (!inRing(jx + dx, jz + dz, ar.ring)) ok = false;
      if (!ok) continue;
      if (add({ kind: 'lawn', name: (ar as { name?: string }).name ?? 'lawn', area: areaAt(jx, jz), x: jx, z: jz }, 45)) n++;
    }
  }

  // ---- Bruin Walk (pedestrian) polyline + named spots
  const bw = d.zone.paths.filter((p) => (p as { name?: string }).name === 'Bruin Walk' && p.points.length > 4).sort((a, b) => b.points.length - a.points.length)[0];
  const bruinWalk: XZ[] = bw ? bw.points.map((p) => [p[0], p[1]] as XZ) : [];
  for (let i = 1; i < bruinWalk.length; i += 3) add({ kind: 'walk', name: 'Bruin Walk', area: areaAt(bruinWalk[i][0], bruinWalk[i][1]), x: bruinWalk[i][0], z: bruinWalk[i][1] }, 10);
  const track = d.pois.find((p) => p.kind === 'track' && p.name?.includes('Track'));
  // the track and the IM field are not on the path network: they need no walk node (people are there, not going there)
  if (track) add({ kind: 'track', name: track.name ?? 'track', area: 'athletics', x: track.pos[0], z: track.pos[1] }, 80, false);

  const spots: Record<string, XZ> = {};
  const pick = (key: string, ...names: string[]): void => { for (const n of names) if (named[n]) { spots[key] = named[n]; return; } };
  pick('bear', 'Bruin Bear'); pick('janss', 'Janss Steps'); pick('powell', 'Powell Library'); pick('imField', 'Intramural Field');
  pick('drake', 'Drake Stadium'); pick('bruinPlaza', 'Bruin Plaza'); pick('deNevePlaza', 'De Neve Plaza'); pick('courtOfSciences', 'Court of Sciences');
  for (const b of d.zone.buildings) {
    if (b.code === 'ROYCE') spots.royce = doorOf(b) ?? b.centroid;
    if (b.code === 'BOELTER') spots.boelter = doorOf(b) ?? b.centroid;
    if (b.code === 'ENGR IV') spots.engr4 = doorOf(b) ?? b.centroid;
    if (b.code === 'KAUFMAN') spots.kaufman = b.centroid;
    if (b.code === 'MELNITZ') spots.melnitz = b.centroid;
  }

  // ---- stages beside named buildings (clear ground found by a spiral search out from the footprint)
  const clearAt = (x: number, z: number, r: number): boolean => {
    for (let k = 0; k < 8; k++) if (inside(x + Math.cos(k * 0.785) * r, z + Math.sin(k * 0.785) * r)) return false;
    return !inside(x, z);
  };
  const outsideNear = (x: number, z: number, clearance: number): XZ | null => {
    for (let r = 4; r <= 90; r += 3) for (let k = 0; k < 16; k++) {
      const px = x + Math.cos((k / 16) * Math.PI * 2) * r, pz = z + Math.sin((k / 16) * Math.PI * 2) * r;
      if (clearAt(px, pz, clearance)) return [px, pz];
    }
    return null;
  };
  const stage = (code: string, act: NonNullable<Anchor['act']>, clearance: number): void => {
    const b = d.zone.buildings.find((q) => q.code === code);
    if (!b) return;
    const p = outsideNear(b.centroid[0], b.centroid[1], clearance);
    if (p) add({ kind: 'stage', name: b.name ?? code, area: areaOfBuilding(b), x: p[0], z: p[1], act }, 60, false);
  };
  stage('KAUFMAN', 'dance', 5.5); stage('MELNITZ', 'film', 4.5); stage('SMB', 'music', 4); stage('OSTIN', 'music', 4); stage('BROAD', 'portfolio', 4);
  const im = named['Intramural Field'];
  if (im && !inside(im[0], im[1])) add({ kind: 'court', name: 'Intramural Field', area: 'athletics', x: im[0], z: im[1], sport: 'soccer' }, 80, false);

  // ---- grid
  const byKind = new Map<AnchorKind, Anchor[]>();
  for (const a of anchors) { let l = byKind.get(a.kind); if (!l) byKind.set(a.kind, (l = [])); l.push(a); }
  const cells = new Map<number, Anchor[]>();
  const key = (cx: number, cz: number): number => (cx + 4096) * 8192 + (cz + 4096);
  for (const a of anchors) { const k = key(Math.floor(a.x / GRID), Math.floor(a.z / GRID)); let l = cells.get(k); if (!l) cells.set(k, (l = [])); l.push(a); }
  const near = (x: number, z: number, r: number, out: Anchor[]): Anchor[] => {
    out.length = 0;
    const r2 = r * r;
    for (let cz = Math.floor((z - r) / GRID); cz <= Math.floor((z + r) / GRID); cz++)
      for (let cx = Math.floor((x - r) / GRID); cx <= Math.floor((x + r) / GRID); cx++) {
        const l = cells.get(key(cx, cz)); if (!l) continue;
        for (const a of l) { const dx = a.x - x, dz = a.z - z; if (dx * dx + dz * dz <= r2) out.push(a); }
      }
    out.sort((a, b) => a.id - b.id);   // deterministic order whatever the cell order
    return out;
  };
  return { anchors, byKind, areaAt, near, spots, bruinWalk };
}

export function inRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let ins = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins;
  }
  return ins;
}
