// Landmarks: procedural Blender models (tools/blender/buildings/*.py built with the ucla_arch kit,
// exported by `tools/blender/arch build <spec> --export`) that replace the extruded OSM block of a
// specific building. Each export writes models/<slug>.glb plus ./landmarks/<slug>.json, which is
// picked up here automatically. The OSM footprint still provides the
// building's collision, label, entrances and interior; the landmark adds the model,
// extra solids for its grounds (hedges, stair walls) and a walkable height field
// for stairs and landings.

import { PROCEDURAL_SUPERSEDES } from '../landmarks/supersede.ts';
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ZoneId } from '../../../shared/types.ts';
import { COURTYARD_BUILDINGS } from '../courtyards/apply.ts';
import { cappedImagesPlugin } from './cappedImages.ts';
import { queuedDownload, type DownloadSpot } from './downloads.ts';
import { decodeImageAt, releaseGeometryAfterUpload, releaseImageAfterUpload } from './gpuRelease.ts';

/** Axis-aligned solid: [minX, maxX, minZ, maxZ, top]. */
export type Solid = [number, number, number, number, number];

/** Walkable height field over a rectangle: height goes h0 -> h1 as `axis` goes a0 -> a1 (clamped). */
export interface Ramp { x0: number; x1: number; z0: number; z1: number; axis: 'x' | 'z'; a0: number; a1: number; h0: number; h1: number }

/** What tools/blender/arch writes to client/src/world/landmarks/<slug>.json on export. */
export interface LandmarkManifest {
  slug: string;
  name: string;
  zone: ZoneId;
  buildingId: string;
  url: string;
  solids: Solid[];
  ramps: Ramp[];
  /** Generated buildings (tools/blender/procgen): a light model for distance; `url` is then the
   *  full-detail one, loaded only when the player comes near (see lodWantsNear). */
  farUrl?: string;
  /** Blender-free footprint centre (game x, z) and radius, for the distance test. */
  center?: [number, number];
  radius?: number;
  /** Parts of the footprint open to the sky (courtyards), rings of [x, z]. Informational: the zone's own
   *  Building.holes already open the collider there; exporters repeat them so a spec can add more. */
  holes?: [number, number][][];
  /** Walk-under boxes (bridges): inside one the footprint collider starts `under` metres above the base. */
  clearances?: Clearance[];
  // --- optional fields of exporters that describe more than boxes and one walkable height per point (written by
  // tools/blender/sitekit.py manifest_extras; first used by the Rose Bowl, documented in tools/blender/buildings/
  // rose_bowl.py). All in game zone coordinates (x east, z south), heights in metres above the manifest base. A
  // manifest without them works as before; a loader that reads `walls` should leave out the legacy `solids` they
  // stand in for (which ones is the model's business: rosebowl/collision.ts).
  /** The model's local frame and its named levels. */
  frame?: LandmarkFrame;
  /** Straight wall runs along their real lines (collision). */
  walls?: WallRun[];
  /** Solids of any outline, from `base` to `top` (collision; `base` > 0 = walk-under). */
  blocks?: LandmarkBlock[];
  /** A SECOND walkable layer lying over `ramps` (see Landmark.groundAt). */
  decks?: LandmarkDeck[];
  /** Centre lines of walk-through corridors. */
  tunnels?: LandmarkTunnel[];
  /** Open gaps of a perimeter fence. */
  gates?: LandmarkGate[];
  /** Polygon of the ground that must be level with the model's ground (the terrain is levelled under it: world/apron.ts). */
  apron?: XZ[];
  /** Rows of seats (stadium benches / chairs): world/landmarkSeats.ts turns them into seat spots. */
  seats?: SeatRow[];
  /** Door groups the model shows, on the footprint's edges (world/landmarkEntrances.ts moves / adds the building's doors). */
  entrances?: LandmarkEntrance[];
  /** Statues standing on the model's grounds (world/landmarkStatues.ts). */
  statue?: LandmarkStatue[];
  /** Named places on the model's grounds that players look for (the Rose Bowl's student section and club seats). */
  places?: LandmarkPlace[];
  /** The manifest's `blocks` ARE the building's collision (generated lidar models: tools/blender/procgen/collision.py
   *  writes the massing parts the model is built from): the OSM footprint prism is left out while the model is shown. */
  ownCollision?: boolean;
  /** Other buildings of the zone the model also draws (OSM building:parts inside it, e.g. Ackerman's Food Court): no
   *  extrusion and no footprint prism of theirs while the model is shown, like the model's own building. */
  alsoReplaces?: string[];
  /** Outline (game x, z) under which the terrain continues the ground around the model instead of the building's flat
   *  pad, for a model whose walls reach below its lowest neighbour (world/groundFill.ts): no trench along its walls. */
  groundFill?: [number, number][];
  /** The model's own walls run below its base all round its outline (a modelled plinth / lower storey): [x, z, y] samples
   *  along the model's outline, y = how far down the model's wall reaches there (above the base, so negative). The scene
   *  draws no grey foundation wall under such a model, and the world sweep (3a) checks the ground against these. */
  footing?: [number, number, number][];
}

/** [x, z] in zone coordinates. */
export type XZ = [number, number];
/** See LandmarkManifest.frame: a point is centre + u * U + v * V; the levels are whatever the exporter names (ground, field, rim, ...). */
export interface LandmarkFrame { centre: XZ; u: XZ; v: XZ; ground: number; field?: number; rim?: number; parapet?: number; crossAisle?: number; tunnelClear?: number; note?: string; zone?: string }
/** A straight wall a -> b, `thickness` centred on the line, solid from `base` to `top`; `kind` is the exporter's label ('tunnel', 'fence', ...). */
export interface WallRun { a: XZ; b: XZ; thickness: number; base: number; top: number; kind: string }
/** A solid of any outline from `base` to `top`. */
export interface LandmarkBlock { ring: XZ[]; /** Courtyards open to the sky through it. */ holes?: XZ[][]; base: number; top: number; kind: string; name?: string }
/** A sloping walkable quad: y[i] = height at ring[i] (triangles 0-1-2 and 0-2-3); `under` = clear height beneath it. */
export interface LandmarkDeck { ring: XZ[]; y: number[]; under?: number }
/** Centre line a -> b of a corridor `width` wide; `open` false = deliberately closed. */
export interface LandmarkTunnel { id: number | string; /** The number on its medallions (the Rose Bowl: id + 1). */ gate?: number; a: XZ; b: XZ; width: number; open: boolean; note?: string }
export interface LandmarkGate { name: string; a: XZ; b: XZ }
/**
 * `n` seats side by side on the line a -> b (seat k at a + (b - a)(k + 0.5) / n), facing `facing` / `face` (unit x, z).
 * Two exporter dialects: Drake Stadium writes `y` = the row's floor and `h` = the bench height above it; Wallis
 * Annenberg writes `y` = the seat surface and no `h`. Both above the manifest base (world/landmarkSeats.ts reads either).
 */
export interface SeatRow { a: XZ; b: XZ; n: number; y: number; h?: number; facing?: XZ; face?: XZ; yaw?: number; stand?: string; kind?: string; row?: number; section?: number }
/**
 * A named place on a landmark's grounds: `pos` a spot a player can stand on at height `y` (above the manifest base),
 * `ring` its outline in plan (may be empty: a spot, not an area). `kind` is the exporter's label ('section', 'club',
 * 'sideline'); rosebowl/places.ts lists them in the map directory and on the map, and names them in the HUD.
 */
export interface LandmarkPlace { id: string; name: string; kind: string; pos: XZ; y: number; ring: XZ[]; rows?: [number, number]; gates?: number[]; note?: string }
/** A door group at (x, z) on a footprint edge, facing out. */
export interface LandmarkEntrance { name: string; x: number; z: number; facing: XZ; doors?: number; basis?: string }
/** A statue: plinth centre (x, z), feet `y` above the manifest base, figure `height`; `heading` 0 = facing north (-z). */
export interface LandmarkStatue { name: string; x: number; z: number; y: number; height: number; facing: XZ; heading?: number; sculptor?: string; year?: number; basis?: string }

/** Local (u, v) <-> zone (x, z) of a manifest frame (the exporter's axis vectors are unit to 4 digits). */
export function frameAxes(f: Pick<LandmarkFrame, 'centre' | 'u' | 'v'>): { toWorld(u: number, v: number): XZ; toLocal(x: number, z: number): XZ } {
  const [cx, cz] = f.centre, [ux, uz] = f.u, [vx, vz] = f.v;
  return {
    toWorld: (u, v) => [cx + u * ux + v * vx, cz + u * uz + v * vz],
    toLocal: (x, z) => [(x - cx) * ux + (z - cz) * uz, (x - cx) * vx + (z - cz) * vz],
  };
}

/** Collision of a wall run is never thinner than this (m): a fence drawn 0.1 m thick must still stop a fast step. */
export const MIN_WALL_COLLISION = 0.4;
/** The wall run as a rectangle along its line, `over` metres longer at both ends so consecutive runs overlap at their bends. */
export function wallRunRing(w: Pick<WallRun, 'a' | 'b' | 'thickness'>, over = 0.05): XZ[] {
  const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], len = Math.hypot(dx, dz) || 1, tx = dx / len, tz = dz / len;
  const h = Math.max(w.thickness, MIN_WALL_COLLISION) / 2, nx = -tz * h, nz = tx * h;
  const ax = w.a[0] - tx * over, az = w.a[1] - tz * over, bx = w.b[0] + tx * over, bz = w.b[1] + tz * over;
  return [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]];
}

export function pointInRing(ring: ReadonlyArray<readonly [number, number]>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
  }
  return inside;
}
/**
 * Does the landmark's model draw its own floors well below its ground along this courtyard ring of its footprint?
 * Then no foundation wall goes down that ring: the model shows what is below (the Rose Bowl: the footprint's inner
 * ring is the field wall, and the rows and the field it sinks to are the model's; a wall down that ring stood 8 m
 * tall in front of the lower bowl). Most of the ring's points, wherever the model answers there at all.
 */
export function modelFillsHole(lm: Pick<Landmark, 'groundAt'>, ring: readonly XZ[]): boolean {
  let n = 0, below = 0;
  for (const [x, z] of ring) {
    const h = lm.groundAt(x, z);
    if (h === null) continue;
    n++;
    if (h < -1) below++;
  }
  return n > 0 && below * 2 > n;
}

/** Distance (m) from (x, z) to the segment a-b. */
export function segmentDistance(a: readonly [number, number], b: readonly [number, number], x: number, z: number): number {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}
/** How far (m) a point lies OUTSIDE a polygon: 0 inside it. */
export function ringOutside(ring: ReadonlyArray<readonly [number, number]>, x: number, z: number): number {
  if (pointInRing(ring, x, z)) return 0;
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) d = Math.min(d, segmentDistance(ring[j], ring[i], x, z));
  return d;
}

/**
 * Height of a deck at (x, z), or null when the point is not over it. With `margin` (m) the deck also answers that
 * far beyond its edges, on its own plane carried on.
 */
export function deckHeight(d: LandmarkDeck, x: number, z: number, margin = 0): number | null {
  const r = d.ring;
  let plane: number | null = null;
  for (let k = 1; k + 1 < r.length; k++) {
    const [ax, az] = r[0], [bx, bz] = r[k], [cx, cz] = r[k + 1];
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) < 1e-9) continue;
    const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det, wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det, wc = 1 - wa - wb;
    const h = wa * d.y[0] + wb * d.y[k] + wc * d.y[k + 1];
    if (wa >= -1e-6 && wb >= -1e-6 && wc >= -1e-6) return h;
    plane ??= h;
  }
  if (!(margin > 0) || plane === null) return null;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (segmentDistance(r[j], r[i], x, z) <= margin) return plane;
  return null;
}
/**
 * A deck carries whoever's feet are at or above it, less this (m): a step up from the surface beside it (the Rose
 * Bowl's decks meet the rows next to them within 0.5 m) — and far less than the clear height under any deck, so
 * somebody walking (or jumping) in the corridor beneath is never lifted onto it.
 */
export const DECK_REACH = 0.6;
/**
 * A deck can carry a WALKER this far (m) beyond its edges where the ramp beneath would be a drop of more than
 * DECK_REACH — a workaround for manifests whose decks stop short of the rows beside them. 0 = off: the Rose Bowl's
 * decks now reach 1.6 m over the rows on both sides, and a margin would let a neighbour's extended plane answer.
 */
export const DECK_MARGIN = 0;

/** See LandmarkManifest.clearances (game x / z, `under` above the manifest base). */
export interface Clearance { x0: number; x1: number; z0: number; z1: number; under: number }

/**
 * Height above its base at which a building's footprint collider starts, from its landmark's clearances: the
 * lowest soffit of the boxes that contain the whole footprint (a bridge part), or undefined when none does.
 */
export function clearanceLift(footprint: ReadonlyArray<readonly [number, number]>, clearances: ReadonlyArray<Clearance> | undefined, margin = 1.5): number | undefined {
  let lift: number | undefined;
  for (const c of clearances ?? []) {
    if (!(c.under > 0) || !Number.isFinite(c.under)) continue;
    if (footprint.every(([x, z]) => x >= c.x0 - margin && x <= c.x1 + margin && z >= c.z0 - margin && z <= c.z1 + margin)) lift = Math.min(lift ?? Infinity, c.under);
  }
  return lift;
}

/** A solid of any outline (a wall along its real line): ring of [x, z], solid from `bottom` (default: far below the ground) to `top`, both above the base. */
export interface LandmarkWall { ring: [number, number][]; holes?: [number, number][][]; top: number; bottom?: number; /** The manifest's label (WallRun.kind / LandmarkBlock.kind) and name, for reports. */ kind?: string; name?: string }

export interface Landmark {
  /** Manifest slug and display name. */
  slug: string; name: string;
  zone: ZoneId;
  /** OSM id of the building the model replaces. */
  buildingId: string;
  /** Model URL relative to the page (the GLB is authored in world coordinates). */
  url: string;
  solids: Solid[];
  /** Solids the boxes cannot express: the manifest's `walls` (as rectangles along their lines) and `blocks`. */
  walls?: LandmarkWall[];
  /**
   * Indices into `solids` of the legacy boxes that `walls` stand in for: listed as authored, but NOT in the scene's
   * collider. Which boxes those are is the model's business (the Rose Bowl: rosebowl/collision.ts, set on load).
   */
  replacedSolids?: ReadonlySet<number>;
  /** The manifest's optional fields as authored (see LandmarkManifest). */
  frame?: LandmarkFrame;
  decks?: readonly LandmarkDeck[];
  tunnels?: readonly LandmarkTunnel[];
  gates?: readonly LandmarkGate[];
  apron?: readonly XZ[];
  seats?: readonly SeatRow[];
  entrances?: readonly LandmarkEntrance[];
  statues?: readonly LandmarkStatue[];
  places?: readonly LandmarkPlace[];
  /** The manifest's walkable ramps (steps, landings, rows), as authored (groundAt() serves them). */
  ramps: readonly Ramp[];
  /** Walk-under boxes of the manifest (see LandmarkManifest.clearances). */
  clearances?: ReadonlyArray<Clearance>;
  /** Light model shown at a distance; when set, `url` is loaded only near the player. */
  farUrl?: string;
  center?: [number, number];
  radius?: number;
  /**
   * Floor height at (x, z) on the landmark's grounds (above its base), or null when not on them: the highest ramp
   * there — or, where a deck (the manifest's second layer: rows carried over a tunnel) lies over it, the deck when
   * `fromY` (feet height of whoever asks, above the base) is at or above it less DECK_REACH. So a player in the
   * tunnel stays in the tunnel and one on the rows walks over it. WITHOUT a height the answer is the LOWER layer
   * (the ramps: what every manifest without decks answers, and where a marker or a prop placed without a height
   * belongs — on a floor that can be reached from the ground); a probe from above (Infinity: teleports, "what is
   * on top here") gets the deck.
   */
  groundAt(x: number, z: number, fromY?: number): number | null;
  /** [x0, x1, z0, z1] outside which groundAt() is always null (the box round the ramps and decks); x0 > x1: nowhere. */
  groundBounds: readonly [number, number, number, number];
  /**
   * The model IS the place people walk in (a stadium: seating rows and aisles as ramps inside the footprint), not a
   * dressed-up building: the footprint is no collision prism (the manifest's solids are), and the model is loaded on
   * every graphics setting — without it there would be nothing to stand on. Manifests with STRUCTURAL_RAMPS or more ramps.
   */
  structural: boolean;
  /** See LandmarkManifest.ownCollision: `walls` (its blocks) stand in for the footprint prism while the model is shown. */
  ownCollision?: boolean;
  /** See LandmarkManifest.alsoReplaces. */
  alsoReplaces?: readonly string[];
  /** See LandmarkManifest.groundFill. */
  groundFill?: readonly [number, number][];
  /** See LandmarkManifest.footing. */
  footing?: readonly [number, number, number][];
}

/** See Landmark.structural (Powell and Kerckhoff have 2 ramps: their front steps; Drake Stadium 76; the Rose Bowl 13,278). */
export const STRUCTURAL_RAMPS = 8;
/** Ramp lists longer than this are looked up through a uniform grid instead of one by one. */
const INDEX_RAMPS = 24, INDEX_CELL = 4;

export function rampHeight(r: Ramp, x: number, z: number): number | null {
  if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) return null;
  const a = r.axis === 'x' ? x : z;
  const t = r.a1 === r.a0 ? 1 : Math.min(1, Math.max(0, (a - r.a0) / (r.a1 - r.a0)));
  return r.h0 + (r.h1 - r.h0) * t;
}

export function landmarkFromManifest(m: LandmarkManifest): Landmark {
  const ramps = m.ramps;
  // many ramps (a stadium's rows): a uniform grid of the ramps touching each cell, built on first use
  let grid: Map<number, Ramp[]> | null = null, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  // the box around all ramps: a ground query anywhere else on campus (the scene asks every landmark, for every
  // physics probe) is answered by four comparisons instead of a walk over the ramps
  for (const r of ramps) { minX = Math.min(minX, r.x0); maxX = Math.max(maxX, r.x1); minZ = Math.min(minZ, r.z0); maxZ = Math.max(maxZ, r.z1); }
  const cellOf = (x: number, z: number): number => (Math.floor(x / INDEX_CELL) + 32768) * 65536 + (Math.floor(z / INDEX_CELL) + 32768);
  const build = (): Map<number, Ramp[]> => {
    const g = new Map<number, Ramp[]>();
    for (const r of ramps) {
      for (let i = Math.floor(r.x0 / INDEX_CELL); i <= Math.floor(r.x1 / INDEX_CELL); i++) {
        for (let j = Math.floor(r.z0 / INDEX_CELL); j <= Math.floor(r.z1 / INDEX_CELL); j++) {
          const k = (i + 32768) * 65536 + (j + 32768), list = g.get(k);
          if (list) list.push(r); else g.set(k, [r]);
        }
      }
    }
    return g;
  };
  // oriented collision: wall runs as rectangles along their lines, blocks as they are
  const walls: LandmarkWall[] = [
    ...(m.walls ?? []).map((w): LandmarkWall => ({ ring: wallRunRing(w), top: w.top, bottom: w.base, kind: w.kind })),
    ...(m.blocks ?? []).map((b): LandmarkWall => ({ ring: b.ring, holes: b.holes, top: b.top, bottom: b.base, kind: b.kind, name: b.name })),
  ];
  // the second layer: few quads (the Rose Bowl has 112), each behind its bounding box
  const decks = (m.decks ?? []).filter((d) => d.ring.length >= 3 && d.y.length === d.ring.length).map((d) => {
    const xs = d.ring.map((p) => p[0]), zs = d.ring.map((p) => p[1]);
    return { d, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  });
  const dx0 = Math.min(...decks.map((b) => b.x0)), dx1 = Math.max(...decks.map((b) => b.x1)), dz0 = Math.min(...decks.map((b) => b.z0)), dz1 = Math.max(...decks.map((b) => b.z1));
  const deckAt = (x: number, z: number, fromY: number, low: number | null): number | null => {
    const m = Number.isFinite(fromY) ? DECK_MARGIN : 0;
    if (x < dx0 - m || x > dx1 + m || z < dz0 - m || z > dz1 + m) return null;
    let best: number | null = null;
    for (const b of decks) {
      if (x < b.x0 - m || x > b.x1 + m || z < b.z0 - m || z > b.z1 + m) continue;
      let h = deckHeight(b.d, x, z);
      // beside the deck: only over a drop (never in place of the surface the deck meets there)
      if (h === null && m > 0 && low !== null) { h = deckHeight(b.d, x, z, m); if (h !== null && h - low <= DECK_REACH) h = null; }
      if (h !== null && h <= fromY + DECK_REACH && (best === null || h > best)) best = h;
    }
    return best;
  };
  const rampAt = (x: number, z: number): number | null => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return null; // (also: no ramps at all)
    let list: Ramp[] | undefined = ramps;
    if (ramps.length > INDEX_RAMPS) {
      grid ??= build();
      list = grid.get(cellOf(x, z));
      if (!list) return null;
    }
    let best: number | null = null;
    for (let i = 0; i < list.length; i++) {
      const h = rampHeight(list[i], x, z);
      if (h !== null && (best === null || h > best)) best = h;
    }
    return best;
  };
  return {
    slug: m.slug, name: m.name,
    zone: m.zone,
    buildingId: m.buildingId,
    url: m.url,
    solids: m.solids,
    walls: walls.length ? walls : undefined,
    frame: m.frame, decks: m.decks, tunnels: m.tunnels, gates: m.gates, apron: m.apron, seats: m.seats, entrances: m.entrances, statues: m.statue, places: m.places,
    ramps,
    clearances: m.clearances,
    farUrl: m.farUrl,
    center: m.center,
    radius: m.radius,
    structural: !!m.buildingId && ramps.length >= STRUCTURAL_RAMPS,
    groundBounds: [Math.min(minX, dx0 - DECK_MARGIN), Math.max(maxX, dx1 + DECK_MARGIN), Math.min(minZ, dz0 - DECK_MARGIN), Math.max(maxZ, dz1 + DECK_MARGIN)],
    ownCollision: !!m.ownCollision && walls.length > 0,
    alsoReplaces: m.alsoReplaces,
    groundFill: m.groundFill,
    footing: m.footing,
    groundAt(x, z, fromY) {
      const low = rampAt(x, z);
      if (fromY === undefined || !decks.length) return low;
      const deck = deckAt(x, z, fromY, low);
      return deck !== null && (low === null || deck > low) ? deck : low;
    },
  };
}

// Every exported building drops a manifest next to this file; nothing to register by hand.
// In the entry chunk: the hand-built models' own manifests (0.4 MB; Drake Stadium's 160 kB is the largest). NOT in it:
//   - other zones' big models (LAZY below: megabytes of ramps that the start zone never needs);
//   - the generated models' manifests (landmarks/gen, 0.8 MB) and the hand-built models' roof-true collision
//     (landmarks/collision, 0.55 MB): one chunk each, loaded with their zone (loadZoneLandmarkData below).
const manifests = import.meta.glob<LandmarkManifest>(['./landmarks/*.json', '!./landmarks/rose_bowl.json'], { eager: true, import: 'default' });
const manifestKeys = Object.keys(manifests).sort();

/**
 * Every landmark known so far: the hand-built ones from the start — WITHOUT their roof collision until their zone's
 * data is loaded — then the zone's generated and lazily loaded ones. Read it only after `await loadZoneLandmarks(zone)`
 * (world/loader.ts loadZone and Game.setZone / preloadZone do that before anything of a zone is built).
 */
export const LANDMARKS: Landmark[] = manifestKeys.map((k) => landmarkFromManifest(manifests[k]));
const handBuilt = manifestKeys.map((k, i) => ({ manifest: manifests[k], landmark: LANDMARKS[i] }));
/**
 * OSM outlines that a hand-built model of ANOTHER building id draws: outline id -> that model's slug. The outline
 * stays in the zone (it hosts the rooms and doors) but gets no generated model, and its plain extrusion is only the
 * hand-built model's stand-in. way/30724960 is the Anderson complex outline (OSM "Parking 5", the zone's "Marion
 * Anderson Hall"); the hall itself is modelled on its building part way/1067733260.
 */
export const OUTLINES_DRAWN_BY: Readonly<Record<string, string>> = { 'way/30724960': 'anderson_marion_anderson_hall' };
// A hand-built model wins over a generated one (landmarks/gen) of the same building: one model per building id.
const handBuiltIds = new Set(handBuilt.map((h) => h.manifest.buildingId).filter(Boolean));

/**
 * Zones that have generated models (landmarks/gen) or roof collision for their hand-built models (landmarks/collision).
 * Both data sets are loaded for these zones only; tests/world/landmark-assets.test.ts fails when a file of either
 * belongs to a zone that is not listed.
 */
export const LANDMARK_DATA_ZONES: readonly ZoneId[] = ['ucla'];

const dataLoads = new Map<ZoneId, Promise<void>>();
/** Zones whose landmarks are complete (loadZoneLandmarks settled). */
const ready = new Set<ZoneId>();
/**
 * The part of a zone's landmarks that used to be bundled with the game: the roof-true collision of its hand-built
 * models and its generated models. Completes LANDMARKS in ONE synchronous step once both chunks are there, so no reader
 * ever sees half of it:
 *   - a hand-built landmark that has roof collision is rebuilt with it and written over the SAME object (walls,
 *     ownCollision): whoever holds the landmark holds the complete one, and there is one object per landmark;
 *   - the zone's generated landmarks are appended, except those of a building that has a hand-built model or that one of
 *     our procedural models supersedes (landmarks/supersede.ts PROCEDURAL_SUPERSEDES).
 * world/loader.ts loadZone awaits this before it reads the landmarks (replaced outlines, entrances, model floors,
 * passages), so everything built from a loaded zone — terrain aprons, stairs, the scene, the features — comes after.
 * Never rejects: a chunk that fails to load is reported; its buildings keep the footprint prism / the extruded block.
 */
export function loadZoneLandmarkData(zone: ZoneId): Promise<void> {
  let p = dataLoads.get(zone);
  if (!p) {
    p = !LANDMARK_DATA_ZONES.includes(zone) ? Promise.resolve() : Promise.all([
      import('./landmarksCollision.ts').then((m) => m.ROOF_COLLISION, (err) => { console.warn(`[landmarks] roof collision of zone ${zone} failed to load`, err); return null; }),
      import('./landmarksGen.ts').then((m) => m.GEN_MANIFESTS, (err) => { console.warn(`[landmarks] generated models of zone ${zone} failed to load`, err); return null; }),
    ]).then(([roofs, gen]) => {
      for (const { manifest: m, landmark } of handBuilt) {
        const c = m.zone === zone ? roofs?.get(m.slug) : undefined;
        if (!c || c.buildingId !== m.buildingId || !c.blocks.length) continue;
        Object.assign(landmark, landmarkFromManifest({ ...m, blocks: [...(m.blocks ?? []), ...c.blocks], ownCollision: true }));
      }
      for (const m of gen ?? []) if (m.zone === zone && !handBuiltIds.has(m.buildingId) && !(m.buildingId in PROCEDURAL_SUPERSEDES) && !handBuilt.some((h) => h.manifest.slug === OUTLINES_DRAWN_BY[m.buildingId])) LANDMARKS.push(landmarkFromManifest(m));
    });
    dataLoads.set(zone, p);
  }
  return p;
}

/** Manifests fetched when their zone is first loaded (loadZoneLandmarks), per zone. */
const lazyManifests = import.meta.glob<LandmarkManifest>('./landmarks/rose_bowl.json', { import: 'default' });
const LAZY: Partial<Record<ZoneId, Array<() => Promise<Landmark>>>> = {
  // the Rose Bowl's legacy boxes that its manifest's oriented walls replace: rosebowl/collision.ts (loaded with the manifest)
  rosebowl: Object.values(lazyManifests).map((load) => async () => {
    const [m, fix] = await Promise.all([load(), import('../rosebowl/collision.ts')]);
    return fix.withRoseBowlCollision(landmarkFromManifest(m));
  }),
};
const lazyLoads = new Map<ZoneId, Promise<void>>();
/**
 * Make a zone's landmarks known before its exterior scene is built (Game.setZone / preloadZone await this): the
 * zone's data chunks (loadZoneLandmarkData) and its lazily loaded manifests, added to LANDMARKS. Never rejects — a
 * manifest that fails to load is reported and its building stays an extruded block.
 */
export function loadZoneLandmarks(zone: ZoneId): Promise<void> {
  let p = lazyLoads.get(zone);
  if (!p) {
    p = Promise.all([loadZoneLandmarkData(zone), ...(LAZY[zone] ?? []).map((load) => load().then((lm) => { LANDMARKS.push(lm); })
      .catch((err) => console.warn(`[landmarks] a manifest of zone ${zone} failed to load`, err)))]).then(() => { ready.add(zone); });
    lazyLoads.set(zone, p);
  }
  return p;
}
/** Has loadZoneLandmarks(zone) finished? Until then LANDMARKS lacks the zone's lazily loaded part. */
export function zoneLandmarksReady(zone: ZoneId): boolean { return ready.has(zone); }

export function landmarkById(buildingId: string): Landmark | undefined {
  return LANDMARKS.find((l) => l.buildingId === buildingId);
}

/**
 * The building landmarks of a zone (what its exterior scene shows and collides with). Throws when the zone's landmarks
 * are not loaded yet: the answer would silently lack the generated models and the roof collision.
 */
export function landmarksFor(zone: ZoneId, buildingIds: Iterable<string>): Landmark[] {
  if (!ready.has(zone)) throw new Error(`landmarksFor('${zone}') before \`await loadZoneLandmarks('${zone}')\`: the zone's generated models and roof collision are not loaded`);
  const ids = new Set(buildingIds);
  // Generated (procgen, farUrl) forms have no courtyard voids: their part polygons cover the courts OSM maps as holes
  // (courtyard audit 2026-12). Buildings with an open court (courtyards/apply.ts) keep their holed extrusion instead.
  return LANDMARKS.filter((l) => l.zone === zone && ids.has(l.buildingId) && !(l.farUrl && COURTYARD_BUILDINGS.has(l.buildingId)));
}

/** Distance LOD with hysteresis: full detail inside NEAR_IN metres of the building's edge, back to
 *  the light model beyond NEAR_OUT, unchanged in between (so walking along the boundary doesn't
 *  reload it every frame). */
export const NEAR_IN = 180;
export const NEAR_OUT = 260;
export function lodWantsNear(lm: Pick<Landmark, 'center' | 'radius'>, x: number, z: number, isNear: boolean): boolean {
  if (!lm.center) return true;
  const d = Math.hypot(x - lm.center[0], z - lm.center[1]) - (lm.radius ?? 0);
  return isNear ? d < NEAR_OUT : d < NEAR_IN;
}

// ---------------------------------------------------------------- distance streaming of building landmark models
// The exterior scene keeps a building landmark's GLB only while the player is near it (exteriorScene.ts
// updateLandmarkStreaming); beyond that the building is its plain extrusion. Collision and walk surfaces never depend
// on it. The decisions are pure and live here: tests/world/landmark-streaming.test.ts.

/** Distances (m, from the building's bounding circle) at which a landmark model is fetched / freed. */
export interface StreamRadii {
  /** Fetch inside this, free beyond `unload`; unchanged in between (hysteresis). */
  load: number; unload: number;
  /** The same for Landmark.structural models (walked IN: they must be there well before the player arrives). */
  structuralLoad: number; structuralUnload: number;
}
/** How much further out than `load` a model is freed again. */
export const STREAM_HYSTERESIS = 120;
/** How much earlier a structural model (parking deck, stadium) is fetched than an ordinary one. */
export const STRUCTURAL_EXTRA = 150;
/** GLB downloads / decodes running at once (each decodes Draco geometry and up to 4096 px atlases). */
export const MAX_LANDMARK_LOADS = 2;
/** Wanted models whose files are downloaded ahead of their decode (prefetchLandmarkModel), nearest first. */
export const PREFETCH_AHEAD = 6;

/**
 * Radii from the preset's draw distance: half of it, never under 250 m (the phone preset's fog starts there) nor
 * over 700 m (phone 500 -> 250, laptop 1000 -> 500, desktop 2000 -> 700).
 */
export function streamRadii(drawDistance: number): StreamRadii {
  const load = Math.min(700, Math.max(250, drawDistance * 0.5));
  return { load, unload: load + STREAM_HYSTERESIS, structuralLoad: load + STRUCTURAL_EXTRA, structuralUnload: load + STRUCTURAL_EXTRA + STREAM_HYSTERESIS };
}

/** Distance from (x, z) to a bounding circle's edge (negative inside). */
export function edgeDistance(center: readonly [number, number], radius: number, x: number, z: number): number {
  return Math.hypot(x - center[0], z - center[1]) - radius;
}

/** Should the model be present? `held` = it is loaded or being loaded now (the hysteresis memory). */
export function streamWants(dist: number, structural: boolean, held: boolean, r: StreamRadii): boolean {
  return dist < (structural ? (held ? r.structuralUnload : r.structuralLoad) : (held ? r.unload : r.load));
}

export interface StreamItem<K> { key: K; dist: number; structural: boolean; state: 'unloaded' | 'loading' | 'loaded' }
/**
 * What to do this tick: `unload` every loaded model that is no longer wanted; `load` the wanted unloaded ones,
 * nearest first, but only as many as keep the number of running loads within `maxLoads`.
 */
export function planStreaming<K>(items: ReadonlyArray<StreamItem<K>>, r: StreamRadii, maxLoads = MAX_LANDMARK_LOADS): { load: K[]; unload: K[] } {
  const unload: K[] = [], want: StreamItem<K>[] = [];
  let running = 0;
  for (const it of items) {
    if (it.state === 'loading') running++;
    else if (it.state === 'loaded') { if (!streamWants(it.dist, it.structural, true, r)) unload.push(it.key); }
    else if (streamWants(it.dist, it.structural, false, r)) want.push(it);
  }
  want.sort((a, b) => a.dist - b.dist);
  return { load: want.slice(0, Math.max(0, maxLoads - running)).map((it) => it.key), unload };
}

// ---------------------------------------------------------------- texture size cap
/** Size a w x h image is drawn down to so that its longer side is at most `cap` (aspect kept); null = as it is. */
export function cappedSize(w: number, h: number, cap: number): [number, number] | null {
  const m = Math.max(w, h);
  if (!(cap > 0) || !Number.isFinite(cap) || m <= cap) return null;
  const k = cap / m;
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

const TEXTURE_SLOTS = ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'emissiveMap'] as const;
/** Every texture of a model, once each. */
export function modelTextures(root: THREE.Object3D): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const std = m as THREE.MeshStandardMaterial;
      for (const k of TEXTURE_SLOTS) { const t = std[k]; if (t) out.add(t); }
    }
  });
  return out;
}

/**
 * GPU bytes of a model's textures (RGBA8 with a full mip chain), an estimate for reports and tests.
 * Counted per IMAGE, not per THREE.Texture: GLTFLoader hands every material its own Texture object for the one
 * baked AO image (5-9 materials per building), and three.js uploads a shared image (Texture.source) once — summing
 * per Texture reported 49.5 MB for a house whose textures take 12 MB (campus at spawn: 9,089 MB instead of 1,241 MB).
 */
export function modelTextureBytes(root: THREE.Object3D): number {
  let bytes = 0;
  const seen = new Set<unknown>();
  for (const t of modelTextures(root)) {
    const img = t.image as { width?: number; height?: number } | undefined;
    const key: unknown = t.source ?? img;
    if (!img?.width || !img.height || seen.has(key)) continue;
    seen.add(key);
    bytes += img.width * img.height * 4 * (t.generateMipmaps ? 4 / 3 : 1);
  }
  return Math.round(bytes);
}

/**
 * Draw every image of the model that is larger than `cap` down to it BEFORE the texture is first uploaded (the
 * atlases are authored at up to 4096 px: 85 MB each on the GPU with mips; a phone gets 512 px = 1.3 MB).
 * The files are not touched. Returns the number of images made smaller.
 */
export async function capTextures(root: THREE.Object3D, cap: number): Promise<number> {
  if (!Number.isFinite(cap) || cap <= 0) return 0;
  const done = new Map<unknown, unknown>();
  let n = 0;
  for (const t of modelTextures(root)) {
    const img = t.image as (ImageBitmap | HTMLImageElement | HTMLCanvasElement) | undefined;
    const size = img && cappedSize(img.width, img.height, cap);
    if (!img || !size) continue;
    let small = done.get(img);
    if (!small) {
      try {
        small = await createImageBitmap(img, { resizeWidth: size[0], resizeHeight: size[1], resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      } catch {
        const canvas = document.createElement('canvas');
        canvas.width = size[0]; canvas.height = size[1];
        canvas.getContext('2d')!.drawImage(img, 0, 0, size[0], size[1]);
        small = canvas;
      }
      done.set(img, small);
      n++;
    }
    t.image = small;
    t.needsUpdate = true;
  }
  for (const img of done.keys()) (img as { close?: () => void }).close?.();
  return n;
}

/**
 * The generated landmark models each embed their own copy of the shared campus kit images (ucla_brick, ucla_stone,
 * ucla_roof and their normal maps ...: ucla_brick is in 156 of the files). Uploaded per model, a phone held ~400 MB
 * of identical textures (27 copies of ucla_brick alone). Images are matched by the bytes stored in the GLB — names
 * are not enough, some name has up to 4 different images — and every texture of an image already loaded by another
 * model is pointed at that model's THREE.Source, which three.js uploads once and reference-counts (disposing one
 * model's texture keeps the GPU copy while another model still uses it). WeakRef: a Source no model holds any more
 * is collected as before, the cache keeps nothing alive.
 */
const sharedImages = new Map<string, WeakRef<THREE.Source>>();

/** Per image index of a GLB: its encoded bytes (a view into `glb`) and MIME type, null when not stored in the binary chunk. */
function glbImages(glb: ArrayBuffer): Array<{ bytes: Uint8Array; type: string } | null> {
  const dv = new DataView(glb);
  if (glb.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) return []; // 'glTF'
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLen))) as {
    images?: Array<{ bufferView?: number; mimeType?: string }>; bufferViews?: Array<{ byteOffset?: number; byteLength: number }>;
  };
  const binStart = 20 + jsonLen + 8;
  return (json.images ?? []).map((im) => {
    const bv = im.bufferView !== undefined ? json.bufferViews?.[im.bufferView] : undefined;
    if (!bv || binStart + (bv.byteOffset ?? 0) + bv.byteLength > glb.byteLength) return null;
    return { bytes: new Uint8Array(glb, binStart + (bv.byteOffset ?? 0), bv.byteLength), type: im.mimeType ?? '' };
  });
}

/** Image `index` of a GLB as a file (a copy of its bytes), to decode again; null when not stored in the binary chunk. */
export function glbImageBlob(glb: ArrayBuffer, index: number): Blob | null {
  const im = glbImages(glb)[index];
  return im ? new Blob([im.bytes.slice()], { type: im.type }) : null;
}

/** Per image index of a GLB: a key of its encoded bytes ('' = not stored in the GLB's binary chunk). */
export function glbImageKeys(glb: ArrayBuffer): string[] {
  return glbImages(glb).map((im) => {
    if (!im) return '';
    const bytes = im.bytes;
    // two 32-bit FNV-1a lanes (even / odd bytes) + the length: no crypto.subtle (it needs a secure context)
    let a = 0x811c9dc5, b = 0x01000193 ^ bytes.byteLength;
    for (let i = 0; i < bytes.length; i += 2) {
      a = Math.imul(a ^ bytes[i], 0x01000193);
      b = Math.imul(b ^ (bytes[i + 1] ?? 0), 0x01000193);
    }
    return `${bytes.byteLength}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
  });
}

/**
 * glTF image index a parsed texture was made from (undefined: unknown). A texture read through a second UV set (the
 * baked AO maps, texCoord 1) is a clone GLTFLoader keeps no association for: it is found by the Source it shares with
 * the texture that has one.
 */
function imageIndexOf(gltf: GLTF, t: THREE.Texture): number | undefined {
  let ti = gltf.parser.associations.get(t)?.textures;
  if (ti === undefined) {
    for (const [o, a] of gltf.parser.associations) if ((o as THREE.Texture).isTexture && (o as THREE.Texture).source === t.source && a.textures !== undefined) { ti = a.textures; break; }
  }
  if (ti === undefined) return undefined;
  const def = gltf.parser.json.textures?.[ti] as { source?: number; extensions?: Record<string, { source?: number }> } | undefined;
  return def?.source ?? def?.extensions?.EXT_texture_webp?.source ?? def?.extensions?.KHR_texture_basisu?.source;
}

/**
 * Point the model's textures at images other loaded models already have (see sharedImages); `cap` is part of the
 * key (an image is shared only at the same upload size). Returns the images this model brings, to register once
 * they are capped (registerSharedImages). Call before capTextures, so a shared image is not drawn down again.
 */
function shareImages(gltf: GLTF, glb: ArrayBuffer, cap: number): Map<string, THREE.Source> {
  const keys = glbImageKeys(glb);
  const textures = modelTextures(gltf.scene);
  const swap = new Map<THREE.Source, THREE.Source>();
  const fresh = new Map<string, THREE.Source>();
  for (const t of textures) {
    const idx = imageIndexOf(gltf, t);
    const k = idx !== undefined ? keys[idx] : '';
    if (!k || swap.has(t.source)) continue;
    const key = `${k}@${cap}`;
    const have = sharedImages.get(key)?.deref();
    if (have && have !== t.source) swap.set(t.source, have);
    else if (!have) fresh.set(key, t.source);
  }
  if (swap.size === 0) return fresh;
  for (const t of textures) {
    const to = swap.get(t.source);
    if (to) { t.source = to; t.needsUpdate = true; }
  }
  // the duplicates' decoded images are not closed: a texture in a slot modelTextures does not list may still hold
  // one; unreferenced, they are collected
  return fresh;
}

/**
 * Let a parsed model's decoded images go once three.js has them on the GPU (world/gpuRelease.ts). `file` gets the
 * model's file again, for the rare image three.js needs a second time (it is decoded anew at its uploaded size).
 * Call when the images are final: after shareImages and capTextures.
 */
export function releaseModelImages(gltf: GLTF, file: () => Promise<ArrayBuffer>): void {
  for (const t of modelTextures(gltf.scene)) {
    const idx = imageIndexOf(gltf, t);
    if (idx === undefined) continue;
    // (the closure holds the index and the getter, never `gltf`: that would keep the parser and every image alive)
    releaseImageAfterUpload(t, async (w, h) => {
      const blob = glbImageBlob(await file(), idx);
      if (!blob) throw new Error(`image ${idx} is not stored in the model file`);
      return decodeImageAt(blob, w, h);
    });
  }
}

function registerSharedImages(fresh: Map<string, THREE.Source>): void {
  for (const [key, src] of fresh) if (!sharedImages.get(key)?.deref()) sharedImages.set(key, new WeakRef(src));
  if (sharedImages.size > 512) for (const [k, r] of sharedImages) if (!r.deref()) sharedImages.delete(k);
}

/**
 * Free a loaded model's GPU resources (geometry, materials, textures). The model must not be drawn again: its vertex
 * arrays went after upload (world/gpuRelease.ts), a model that comes back is parsed again from its file.
 */
export function disposeModel(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const std = m as THREE.MeshStandardMaterial;
      for (const k of TEXTURE_SLOTS) {
        const t = std[k];
        if (!t) continue;
        // GPU side only. The decoded image is not closed here (a shared Source may still be drawn by another model):
        // world/gpuRelease.ts already let it go after upload, and decodes it again if three.js ever needs it.
        t.dispose();
      }
      m.dispose();
    }
  });
}

let draco: DRACOLoader | null = null;
const loaders = new Map<number, GLTFLoader>();
/**
 * The shared GLTFLoader. With a finite `maxTextureSize` (a texture cap), one that decodes the images of every model
 * it parses straight at the capped size, off the main thread (world/cappedImages.ts); capTextures then has
 * nothing left to do (it stays the fallback for images whose size the header does not tell).
 */
export function gltfLoader(maxTextureSize = Infinity): GLTFLoader {
  const cap = Number.isFinite(maxTextureSize) && maxTextureSize > 0 ? maxTextureSize : Infinity;
  let loader = loaders.get(cap);
  if (!loader) {
    if (!draco) { draco = new DRACOLoader(); draco.setDecoderPath('draco/'); }
    loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    if (cap !== Infinity) loader.register(cappedImagesPlugin((w, h) => cappedSize(w, h, cap)));
    loaders.set(cap, loader);
  }
  return loader;
}

/** Total size of the GLB files kept in memory as downloaded (compressed; every landmark of the campus is 27 MB). */
export const MODEL_CACHE_BYTES = 32 * 1024 * 1024;
/**
 * Least-recently-used byte cache, pure (tests/world/landmark-streaming.test.ts): the streamed models are freed from
 * the GPU when the player leaves and parsed again from these bytes when they come back — walking back and forth
 * does not download a file twice.
 */
export class ByteCache<V extends { byteLength: number }> {
  private map = new Map<string, V>();
  bytes = 0;
  constructor(readonly limit: number) {}
  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v) { this.map.delete(key); this.map.set(key, v); } // newest last
    return v;
  }
  set(key: string, v: V): void {
    const old = this.map.get(key);
    if (old) { this.bytes -= old.byteLength; this.map.delete(key); }
    if (v.byteLength > this.limit) return;
    this.map.set(key, v); this.bytes += v.byteLength;
    for (const [k, o] of this.map) {
      if (this.bytes <= this.limit) break;
      this.map.delete(k); this.bytes -= o.byteLength;
    }
  }
  get size(): number { return this.map.size; }
}
const modelBytes = new ByteCache<ArrayBuffer>(MODEL_CACHE_BYTES);
const modelFetches = new Map<string, Promise<ArrayBuffer>>();
/**
 * The file of a model: from memory, from a download already running, or fetched now. With `spot` (where the model
 * stands) the download waits its turn in the world's download queue, nearest to the player first (world/downloads.ts).
 */
function fetchModel(url: string, spot?: DownloadSpot): Promise<ArrayBuffer> {
  const hit = modelBytes.get(url);
  if (hit) return Promise.resolve(hit);
  let p = modelFetches.get(url);
  if (!p) {
    p = (spot ? queuedDownload(url, spot, (r) => r.arrayBuffer())
      : fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.arrayBuffer(); }))
      .then((buf) => { modelBytes.set(url, buf); return buf; })
      .finally(() => { modelFetches.delete(url); });
    modelFetches.set(url, p);
  }
  return p;
}

/**
 * Download a landmark model's file ahead of its decode (into the model cache), nearest first in the download queue:
 * decoding runs MAX_LANDMARK_LOADS at a time, and the connection would otherwise wait for each decode to finish.
 */
export function prefetchLandmarkModel(lm: Landmark, at: { center: readonly [number, number]; radius: number }, url = lm.url): void {
  if (modelBytes.get(url) || modelFetches.has(url)) return;
  void fetchModel(url, { zone: lm.zone, x: at.center[0], z: at.center[1], r: at.radius }).catch(() => { /* the load reports it */ });
}

/**
 * Campus-wide corrections to the generated models' kit materials (by name), checked against the
 * real-photo benchmark: UCLA's flat roofs are light gravel / white membrane (the kit's warm tar read
 * brown from above), and windows read as pale reflective glass, not black holes.
 */
function retune(m: THREE.MeshStandardMaterial): void {
  if (m.name === 'ucla_flatroof') m.color.setRGB(0.72, 0.70, 0.66, THREE.SRGBColorSpace);
  else if (m.name === 'ucla_glass') { m.color.setScalar(3.2); m.roughness = 0.3; }
}

/**
 * Load a landmark model, ready to add to the scene (static, shadow casting and receiving).
 * `maxTextureSize`: longest side (px) its textures are uploaded at (WorldQuality.landmarkTextureSize); larger
 * images are drawn down at load time. `at`: the circle the model stands in (the download queue's spot).
 */
export async function loadLandmarkModel(lm: Landmark, anisotropy = 8, url = lm.url, maxTextureSize = Infinity, at?: { center: readonly [number, number]; radius: number }): Promise<THREE.Group> {
  // where it stands: its download waits behind the ones nearer the player (`at`, else the manifest's own circle)
  const c = at?.center ?? lm.center, spot = c ? { zone: lm.zone, x: c[0], z: c[1], r: at?.radius ?? lm.radius ?? 0 } : undefined;
  const glb = await fetchModel(url, spot);
  const gltf = await gltfLoader(maxTextureSize).parseAsync(glb, THREE.LoaderUtils.extractUrlBase(url));
  const fresh = shareImages(gltf, glb, maxTextureSize);
  await capTextures(gltf.scene, maxTextureSize);
  registerSharedImages(fresh);
  // on the GPU only once uploaded: the decoded images and the vertex arrays (collision comes from the manifest)
  releaseModelImages(gltf, () => fetchModel(url));
  releaseGeometryAfterUpload(gltf.scene);
  const group = new THREE.Group();
  group.name = `landmark:${lm.buildingId}`;
  group.add(gltf.scene);
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const std = m as THREE.MeshStandardMaterial;
      for (const t of [std.map, std.normalMap, std.aoMap]) if (t) t.anisotropy = anisotropy;
      retune(std);
    }
  });
  group.updateMatrixWorld(true);
  group.traverse((o) => { o.matrixAutoUpdate = false; });
  return group;
}
