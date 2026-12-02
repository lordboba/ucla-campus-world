// Reachability helpers (pure): the published positions of some fact places and POIs lie INSIDE a building's
// collision footprint (a cafe in a food court, a hall of fame in an athletics building), where the player can
// never walk outdoors. These helpers keep "100 %" reachable:
//   - relocatePlaces(): fact places inside a solid get their marker at that building's nearest door instead
//     (and the building id, so the lobby plaque offers their facts as well);
//   - indoorStamps(): proximity stamps (dining, libraries, sports venues, sculptures, landmarks) that are inside
//     a building, or tied to one by id, are awarded when the player ENTERS that building.

import type { Building, FactFile, FactPlace, XZ, ZoneId } from '../../../shared/types.ts';
import type { StampDef } from './types.ts';

export type ReachBuilding = Pick<Building, 'id' | 'footprint' | 'centroid' | 'entrances'> & Partial<Pick<Building, 'holes' | 'minHeight' | 'name' | 'kind'>>;
export interface ReachZone { id: ZoneId; buildings: ReadonlyArray<ReachBuilding>; /** Where players appear (Zone.spawn). */ spawn?: XZ; }

export function pointInRing(x: number, z: number, ring: ReadonlyArray<XZ>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function edgeDistance(x: number, z: number, ring: ReadonlyArray<XZ>): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz));
  }
  return best;
}

/** How deep (metres, > 0) the point lies inside the building's solid; 0 when outside or in a courtyard hole. */
export function depthInside(b: ReachBuilding, x: number, z: number): number {
  if (!b.footprint || b.footprint.length < 3 || (b.minHeight ?? 0) > 2.5) return 0;
  if (!pointInRing(x, z, b.footprint)) return 0;
  let d = edgeDistance(x, z, b.footprint);
  for (const h of b.holes ?? []) {
    if (pointInRing(x, z, h)) return 0;
    d = Math.min(d, edgeDistance(x, z, h));
  }
  return d;
}

/** The building whose solid contains the point deepest, if any. */
export function containingBuilding(zone: ReachZone | undefined, x: number, z: number, usable: (b: ReachBuilding) => boolean = () => true): { building: ReachBuilding; depth: number } | null {
  let best: { building: ReachBuilding; depth: number } | null = null;
  for (const b of zone?.buildings ?? []) {
    if (!usable(b)) continue;
    const c = b.centroid;
    if (c && (Math.abs(c[0] - x) > 400 || Math.abs(c[1] - z) > 400)) continue;
    const depth = depthInside(b, x, z);
    if (depth > 0 && (!best || depth > best.depth)) best = { building: b, depth };
  }
  return best;
}

/** A spot ~`push` metres outside the given entrance (away from the centroid). */
export function outsideDoor(b: ReachBuilding, entrance: XZ, push = 2): XZ {
  const dx = entrance[0] - b.centroid[0], dz = entrance[1] - b.centroid[1], len = Math.hypot(dx, dz) || 1;
  return [Math.round((entrance[0] + (dx / len) * push) * 10) / 10, Math.round((entrance[1] + (dz / len) * push) * 10) / 10];
}

/** A plaque closer than this to the spawn point is moved SPAWN_STEP metres away from it. */
const SPAWN_CLEAR = 1.6, SPAWN_STEP = 2.2;

export interface RelocateResult { file: FactFile; moved: Array<{ placeId: string; buildingId: string; from: XZ; to: XZ }>; }

/**
 * Returns a FactFile whose places are all reachable on foot: a place deeper than `minDepth` inside an enterable
 * building moves to that building's nearest door (pushed outside) and gains `buildingId`; a place on the zone's
 * spawn point steps aside (moved entry with buildingId ''). The input is not
 * modified; when nothing moves the same file object is returned.
 */
export function relocatePlaces(file: FactFile, zones: ReadonlyArray<ReachZone>, enterable: (b: ReachBuilding) => boolean, minDepth = 1.5): RelocateResult {
  const moved: RelocateResult['moved'] = [];
  const places: FactPlace[] = file.places.map((p) => {
    if (!p || !Array.isArray(p.pos)) return p;
    const zone = zones.find((z) => z.id === p.zone);
    // a plaque published exactly on the spawn point would stand inside every arriving player: step it aside
    // (still within the discovery radius, so it stays the first find of a new player)
    const sp = zone?.spawn;
    if (sp && Math.hypot(p.pos[0] - sp[0], p.pos[1] - sp[1]) < SPAWN_CLEAR) {
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        const to: XZ = [Math.round((sp[0] + Math.cos(a) * SPAWN_STEP) * 10) / 10, Math.round((sp[1] + Math.sin(a) * SPAWN_STEP) * 10) / 10];
        if (containingBuilding(zone, to[0], to[1])) continue;
        moved.push({ placeId: p.id, buildingId: '', from: p.pos, to });
        return { ...p, pos: to };
      }
    }
    const hit = containingBuilding(zone, p.pos[0], p.pos[1], enterable);
    if (!hit || hit.depth < minDepth || !hit.building.entrances?.length) return p;
    let door = hit.building.entrances[0], best = Infinity;
    for (const e of hit.building.entrances) { const d = Math.hypot(e[0] - p.pos[0], e[1] - p.pos[1]); if (d < best) { best = d; door = e; } }
    const to = outsideDoor(hit.building, door);
    moved.push({ placeId: p.id, buildingId: hit.building.id, from: p.pos, to });
    return { ...p, pos: to, buildingId: p.buildingId ?? hit.building.id };
  });
  return moved.length ? { file: { ...file, places }, moved } : { file, moved };
}

/**
 * Building.id -> stamps awarded on entering it: every def with a position inside the building's solid, plus the
 * defs `linked` ties to a building by id (Poi.buildingId, LandmarkDef.buildingId).
 */
export function indoorStamps(defs: Iterable<StampDef>, zones: ReadonlyArray<ReachZone>, enterable: (b: ReachBuilding) => boolean,
  linked: (def: StampDef) => string | undefined = () => undefined): Map<string, StampDef[]> {
  const out = new Map<string, StampDef[]>();
  const add = (id: string, def: StampDef): void => { const l = out.get(id); if (l) { if (!l.includes(def)) l.push(def); } else out.set(id, [def]); };
  for (const def of defs) {
    const link = linked(def);
    if (link) add(link, def);
    if (!def.pos || !def.zone) continue;
    const hit = containingBuilding(zones.find((z) => z.id === def.zone), def.pos[0], def.pos[1], enterable);
    if (hit) add(hit.building.id, def);
  }
  return out;
}

export interface StreetSideStamp { def: StampDef; /** where it is awarded from outside (zone coordinates) */ pos: XZ; buildingId: string; }

/**
 * Proximity stamps whose published position lies inside the solid of a building the player can NOT enter (the
 * enterable rule: an exterior-only shop, restaurant, stadium outline ...) get a second award point on the street:
 * 2 m outside that building's nearest door (the nearest wall when it has none). The caller awards the stamp when
 * the player comes within STREET_SIDE_RADIUS of it. Defs deeper than `minDepth` only: the others are within the
 * ordinary proximity radius of the pavement anyway.
 */
export function streetSideStamps(defs: Iterable<StampDef>, zones: ReadonlyArray<ReachZone>, enterable: (b: ReachBuilding) => boolean, minDepth = 2): StreetSideStamp[] {
  const out: StreetSideStamp[] = [];
  for (const def of defs) {
    if (!def.pos || !def.zone) continue;
    const [x, z] = def.pos;
    const hit = containingBuilding(zones.find((zn) => zn.id === def.zone), x, z);
    if (!hit || hit.depth < minDepth || enterable(hit.building)) continue;
    const b = hit.building;
    let pos: XZ;
    if (b.entrances?.length) {
      let door = b.entrances[0], best = Infinity;
      for (const e of b.entrances) { const d = Math.hypot(e[0] - x, e[1] - z); if (d < best) { best = d; door = e; } }
      pos = outsideDoor(b, door);
    } else {
      // nearest point of the outline, pushed 2 m further out along the way from the published position
      let px = x, pz = z, best = Infinity;
      for (let i = 0; i < b.footprint.length; i++) {
        const a = b.footprint[i], c = b.footprint[(i + 1) % b.footprint.length];
        const dx = c[0] - a[0], dz = c[1] - a[1];
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
        const qx = a[0] + t * dx, qz = a[1] + t * dz, d = Math.hypot(qx - x, qz - z);
        if (d < best) { best = d; px = qx; pz = qz; }
      }
      const len = best || 1;
      pos = [Math.round((px + ((px - x) / len) * 2) * 10) / 10, Math.round((pz + ((pz - z) / len) * 2) * 10) / 10];
    }
    out.push({ def, pos, buildingId: b.id });
  }
  return out;
}
/** Reach (m) of a street-side award point. */
export const STREET_SIDE_RADIUS = 6;

/** Something a plaque belongs to that occupies its own spot (a statue on its plinth): places published ON it read from `to`. */
export interface PlaceAnchor { zone: ZoneId; /** centre of the thing (zone coordinates) */ at: XZ; /** where its plaque stands */ to: XZ; }

/**
 * Fact places published within `radius` of an anchor (the map's statue node is the middle of the plinth, where
 * nobody can stand and a plaque post would be buried in the stone) get their marker at the anchor's reading spot
 * instead. The input is not modified; when nothing moves the same file object is returned.
 */
export function anchorPlaces(file: FactFile, anchors: ReadonlyArray<PlaceAnchor>, radius = 1.5): RelocateResult {
  const moved: RelocateResult['moved'] = [];
  if (!anchors.length) return { file, moved };
  const places = file.places.map((p) => {
    if (!p || !Array.isArray(p.pos)) return p;
    const a = anchors.find((x) => x.zone === p.zone && Math.hypot(x.at[0] - p.pos[0], x.at[1] - p.pos[1]) <= radius);
    if (!a) return p;
    const to: XZ = [Math.round(a.to[0] * 10) / 10, Math.round(a.to[1] * 10) / 10];
    moved.push({ placeId: p.id, buildingId: '', from: p.pos, to });
    return { ...p, pos: to };
  });
  return moved.length ? { file: { ...file, places }, moved } : { file, moved };
}
