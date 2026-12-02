// Reachability helpers (pure): the published positions of some fact places and POIs lie INSIDE a building's
// collision footprint (a cafe in a food court, a hall of fame in an athletics building), where the player can
// never walk outdoors. These helpers keep "100 %" reachable:
//   - relocatePlaces(): fact places inside a solid get their marker at that building's nearest door instead
//     (and the building id, so the lobby plaque offers their facts as well);
//   - indoorStamps(): proximity stamps (dining, libraries, sports venues, sculptures, landmarks) that are inside
//     a building, or tied to one by id, are awarded when the player ENTERS that building.

import type { Building, FactFile, FactPlace, XZ, ZoneId } from '../../../shared/types.ts';
import type { StampDef } from './types.ts';
import { canClimb } from '../player/climbRule.ts';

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

/** What the open-ground search asks of the live world, at street level (one walk layer). */
export interface StandWorld {
  /** Street-level walk surface under (x, z) (ZoneWorld.groundAt with the 'street' probe). */
  ground(x: number, z: number): number;
  /** Is a player standing at (x, z) with feet at y inside a solid? */
  blocked(x: number, z: number, y: number): boolean;
}

/** Rays of the cheap enclosure pre-test, their length and sample step (m), and how many must run free. */
const RAYS = 16, RAY_LEN = 25, RAY_STEP = 0.5, OPEN_RAYS = 3; // a step of CLIMB_RUN: the climb rule sees every cliff

/**
 * Cheap pre-test of the open-ground search: false when the plaque's own spot is free and at least OPEN_RAYS of
 * RAYS straight lines lead to it from RAY_LEN metres away without a solid or a step the climb rule refuses.
 */
export function mayBeShutIn(world: StandWorld, x: number, z: number): boolean {
  const probe = (px: number, pz: number): number => world.ground(px, pz);
  if (world.blocked(x, z, probe(x, z))) return true;
  let open = 0;
  for (let k = 0; k < RAYS && open < OPEN_RAYS; k++) {
    const a = (k / RAYS) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
    let px = x, pz = z, free = true;
    for (let d = RAY_STEP; d <= RAY_LEN && free; d += RAY_STEP) {
      const qx = x + dx * d, qz = z + dz * d, qy = probe(qx, qz);
      // walking IN (q -> p) must be allowed: no solid at q, no climb the rule refuses
      free = !world.blocked(qx, qz, qy) && canClimb(probe, qx, qz, px, pz, qy);
      px = qx; pz = qz;
    }
    if (free) open++;
  }
  return open < OPEN_RAYS;
}

/** Cells handled between two yields of openGroundSearch(). */
const SLICE = 48;

/**
 * Where a plaque at (x, z) should stand so a player can walk up to it, as a resumable search (it yields every
 * SLICE cells, so a caller can spread it over frames; openGroundSpot() runs it to the end). On 1 m cells of a
 * square `box` metres (half size) around the plaque, with the game's climb rule (player/climbRule.ts, walked in
 * 0.25 m steps like the world sweep's flood) and the solids: null when a player can walk from the edge of the
 * square to a spot within `reach` of the plaque (or when nothing in the square can be walked to: no better place
 * is known), else the nearest spot that can be walked to from the edge (rounded to 0.1 m). A plaque whose own spot
 * is inside a solid always moves. Catches a plaque inside a statue's plinth, in a walled basin (the Inverted
 * Fountain), or in a closed-off pocket between hillside buildings (Marion Anderson Hall).
 */
export function* openGroundSearch(world: StandWorld, x: number, z: number, reach: number, box = 30): Generator<void, XZ | null> {
  if (!mayBeShutIn(world, x, z)) return null;
  yield;
  const H = Math.ceil(box), N = 2 * H + 1, M = 4 * (N - 1) + 1;
  // street-level ground on a 0.25 m lattice (every point the edge walk and the climb rule sample lies on it)
  const lattice = new Float64Array(M * M).fill(NaN);
  const probe = (px: number, pz: number): number => {
    const i = Math.round((px - x + H) * 4), j = Math.round((pz - z + H) * 4);
    if (i < 0 || j < 0 || i >= M || j >= M) return world.ground(px, pz);
    const k = j * M + i;
    const v = lattice[k];
    return v === v ? v : (lattice[k] = world.ground(px, pz));
  };
  const state = new Int8Array(N * N); // 0 unknown, 1 free, 2 blocked
  const cx = (k: number): number => x + (k % N) - H, cz = (k: number): number => z + Math.floor(k / N) - H;
  const free = (k: number): boolean => {
    if (!state[k]) state[k] = world.blocked(cx(k), cz(k), probe(cx(k), cz(k))) ? 2 : 1;
    return state[k] === 1;
  };
  const walk = (a: number, b: number): boolean => {
    const ax = cx(a), az = cz(a), bx = cx(b), bz = cz(b);
    if (world.blocked((ax + bx) / 2, (az + bz) / 2, Math.max(probe(ax, az), probe(bx, bz)))) return false; // a wall thinner than a cell
    let px = ax, pz = az;
    for (let s = 1; s <= 4; s++) {
      const qx = ax + ((bx - ax) * s) / 4, qz = az + ((bz - az) * s) / 4;
      if (!canClimb(probe, px, pz, qx, qz, probe(px, pz))) return false;
      px = qx; pz = qz;
    }
    return true;
  };
  const ij = (k: number): [number, number] => [k % N, Math.floor(k / N)];
  const edge = (k: number): boolean => { const [i, j] = ij(k); return i === 0 || j === 0 || i === N - 1 || j === N - 1; };
  const d2 = (k: number): number => { const [i, j] = ij(k); return (i - H) ** 2 + (j - H) ** 2; };
  /** Breadth-first over the cells; `forward`: the walk goes from the reached cell to the next, else the other way. */
  function* flood(seeds: number[], forward: boolean, stop: (k: number) => boolean): Generator<void, { reached: Uint8Array; hit: boolean }> {
    const reached = new Uint8Array(N * N), queue: number[] = [];
    for (const k of seeds) if (!reached[k] && free(k)) { reached[k] = 1; queue.push(k); }
    for (let q = 0; q < queue.length; q++) {
      if (q % SLICE === SLICE - 1) yield;
      const k = queue[q];
      if (stop(k)) return { reached, hit: true };
      const i = k % N;
      for (const n of [i < N - 1 ? k + 1 : -1, i > 0 ? k - 1 : -1, k + N < N * N ? k + N : -1, k - N]) {
        if (n < 0 || reached[n] || !free(n) || !(forward ? walk(k, n) : walk(n, k))) continue;
        reached[n] = 1;
        queue.push(n);
      }
    }
    return { reached, hit: false };
  }
  const cells = Array.from({ length: N * N }, (_, k) => k);
  if (free(H * N + H)) {
    // 1) can somebody get from around the plaque out to the edge of the square? (ends at the first edge cell)
    if ((yield* flood(cells.filter((k) => d2(k) <= reach * reach), false, edge)).hit) return null;
  }
  // 2) no (or the plaque is inside a solid): the nearest cell that can be walked to from the edge
  const { reached } = yield* flood(cells.filter(edge), true, () => false);
  let best = -1;
  for (let k = 0; k < N * N; k++) if (reached[k] && (best < 0 || d2(k) < d2(best))) best = k;
  return best < 0 ? null : [Math.round(cx(best) * 10) / 10, Math.round(cz(best) * 10) / 10];
}

/** openGroundSearch() run to the end. */
export function openGroundSpot(world: StandWorld, x: number, z: number, reach: number, box = 30): XZ | null {
  const it = openGroundSearch(world, x, z, reach, box);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
