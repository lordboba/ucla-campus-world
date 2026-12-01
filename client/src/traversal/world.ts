// buildAnchorIndex(): derive the TraversalWorld (solid prisms + grapple anchors + spatial grids) from a Zone.
// Pure: no three.js / DOM. Runs once per zone load (~1.5k buildings: a few milliseconds).
import type { Building, BuildingGround, XZ, Zone } from '../../../shared/types.ts';
import { insidePrismXZ, pointInRing } from './geom.ts';
import type { Anchor, AnchorKind, Prism, TraversalBounds, TraversalWorld } from './types.ts';

export interface AnchorIndexOptions {
  /** Terrain height at a zone position (Heightfield.heightAt). Default: flat at 0. */
  groundAt?: (x: number, z: number, fromY?: number) => number;
  /** Per-building seating from world/terrain-<zone>.json (TerrainFile.buildingGround[id]). Default: groundAt(centroid). */
  buildingGround?: (id: string) => BuildingGround | undefined;
  /** Base height (game y) of a building; default: BuildingGround.y (lowest terrain under the footprint). Match the renderer. */
  baseOf?: (b: Building, g: BuildingGround | undefined) => number;
  /** Buildings to leave out (e.g. replaced by a landmark model whose solids are passed in extraSolids). */
  skipBuilding?: (b: Building) => boolean;
  /** Extra solids in absolute game coordinates (landmark solids, already offset by their base height). */
  extraSolids?: ReadonlyArray<{ ring: XZ[]; holes?: XZ[][]; bottom: number; top: number }>;
  /** Extra grapple points in absolute game coordinates (LandmarkModel.grapplePoints offset by the landmark base). */
  landmarkPoints?: ReadonlyArray<readonly [number, number, number]>;
  /** Tree positions to use instead of zone.trees (e.g. the scattered set the renderer actually draws). */
  trees?: ReadonlyArray<readonly [number, number]>;
  /** Height of a tree-top anchor above the ground (default 7.5 m). */
  treeHeight?: number;
  /** Roofs lower than this above the surrounding ground get no anchors (default 4.5 m). */
  minAnchorHeight?: number;
  /** Spacing of anchors along long roof edges (default 12 m). */
  edgeSpacing?: number;
  bounds?: TraversalBounds;
}

const CELL = 24;

class Grid {
  private cells = new Map<number, number[]>();
  private key(cx: number, cz: number): number { return (cx + 32768) * 65536 + (cz + 32768); }
  insertBox(i: number, minX: number, minZ: number, maxX: number, maxZ: number): void {
    for (let cx = Math.floor(minX / CELL), ex = Math.floor(maxX / CELL); cx <= ex; cx++) {
      for (let cz = Math.floor(minZ / CELL), ez = Math.floor(maxZ / CELL); cz <= ez; cz++) {
        const k = this.key(cx, cz);
        const list = this.cells.get(k);
        if (list) list.push(i); else this.cells.set(k, [i]);
      }
    }
  }
  cell(cx: number, cz: number): number[] | undefined { return this.cells.get(this.key(cx, cz)); }
}

/** TraversalWorld backed by uniform grids. Create with buildAnchorIndex(). */
export class TraversalWorldIndex implements TraversalWorld {
  readonly prisms: Prism[] = [];
  readonly anchors: Anchor[] = [];
  private prismGrid = new Grid();
  private anchorGrid = new Grid();
  private stamp: number[] = [];
  private gen = 0;

  constructor(readonly bounds: TraversalBounds, private ground: (x: number, z: number, fromY?: number) => number) {}

  groundAt(x: number, z: number, fromY?: number): number {
    const y = this.ground(x, z, fromY);
    return y === y ? y : 0; // NaN guard
  }

  addPrism(ring: XZ[], holes: XZ[][] | undefined, bottom: number, top: number, ref: number): number {
    if (ring.length < 3 || !(top > bottom)) return -1;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of ring) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1];
    }
    if (!(maxX - minX < 1e5) || !(maxZ - minZ < 1e5)) return -1;
    const index = this.prisms.push({ ring, holes: holes && holes.length ? holes : undefined, bottom, top, minX, maxX, minZ, maxZ, ref }) - 1;
    this.stamp.push(0);
    this.prismGrid.insertBox(index, minX, minZ, maxX, maxZ);
    return index;
  }

  addAnchor(x: number, y: number, z: number, kind: AnchorKind, prism = -1): number {
    if (!(isFinite(x) && isFinite(y) && isFinite(z))) return -1; // broken source data: no anchor
    const index = this.anchors.push({ x, y, z, kind, prism }) - 1;
    this.anchorGrid.insertBox(index, x, z, x, z);
    return index;
  }

  queryPrisms(minX: number, minZ: number, maxX: number, maxZ: number, out: number[]): number {
    let n = 0;
    const gen = ++this.gen, stamp = this.stamp, prisms = this.prisms;
    for (let cx = Math.floor(minX / CELL), ex = Math.floor(maxX / CELL); cx <= ex; cx++) {
      for (let cz = Math.floor(minZ / CELL), ez = Math.floor(maxZ / CELL); cz <= ez; cz++) {
        const list = this.prismGrid.cell(cx, cz);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const pi = list[i];
          if (stamp[pi] === gen) continue;
          stamp[pi] = gen;
          const p = prisms[pi];
          if (p.minX > maxX || p.maxX < minX || p.minZ > maxZ || p.maxZ < minZ) continue;
          out[n++] = pi;
        }
      }
    }
    return n;
  }

  queryAnchors(x: number, z: number, r: number, out: number[]): number {
    let n = 0;
    const anchors = this.anchors;
    for (let cx = Math.floor((x - r) / CELL), ex = Math.floor((x + r) / CELL); cx <= ex; cx++) {
      for (let cz = Math.floor((z - r) / CELL), ez = Math.floor((z + r) / CELL); cz <= ez; cz++) {
        const list = this.anchorGrid.cell(cx, cz);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const a = anchors[list[i]];
          if (a.x < x - r || a.x > x + r || a.z < z - r || a.z > z + r) continue;
          out[n++] = list[i];
        }
      }
    }
    return n;
  }

  /** True when the point lies inside the solid volume of any prism other than `except`. */
  insideSolid(x: number, y: number, z: number, except = -1): boolean {
    const list = this.prismGrid.cell(Math.floor(x / CELL), Math.floor(z / CELL));
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      if (list[i] === except) continue;
      const p = this.prisms[list[i]];
      if (y < p.top - 0.01 && y > p.bottom && insidePrismXZ(p, x, z)) return true;
    }
    return false;
  }
}

/** Distance the anchors sit outside the roof edge so the line and the player hang clear of the wall. */
const EDGE_OFFSET = 0.35;

function roofAnchors(world: TraversalWorldIndex, pi: number, minHeight: number, spacing: number, out: Array<[number, number, number, AnchorKind, number]>): void {
  const p = world.prisms[pi];
  ringAnchors(world, pi, p.ring, false, minHeight, spacing, out);
  // courtyards: the roof edge around a hole is just as good to hang from
  if (p.holes) for (const h of p.holes) ringAnchors(world, pi, h, true, minHeight, spacing, out);
}

function ringAnchors(world: TraversalWorldIndex, pi: number, ring: XZ[], hole: boolean, minHeight: number, spacing: number, out: Array<[number, number, number, AnchorKind, number]>): void {
  const p = world.prisms[pi], n = ring.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const a = ring[i], b = ring[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  if (Math.abs(area) < 8) return; // < 4 m²
  // normal of edge (dx, dz) pointing away from the solid: for a positive shoelace area in (x, z) it is
  // (dz, -dx) on the outer ring and the opposite on a hole
  const sign = (area > 0 ? 1 : -1) * (hole ? -1 : 1);
  const y = p.top;
  const tryAdd = (x: number, z: number, kind: AnchorKind): void => {
    if (y - world.groundAt(x, z) < minHeight) return;
    if (pointInRing(x, z, ring) !== hole) return;
    out.push([x, y, z, kind, pi]);
  };
  let lastX = Infinity, lastZ = Infinity;
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n], b = ring[i], c = ring[(i + 1) % n];
    let e1x = b[0] - a[0], e1z = b[1] - a[1], e2x = c[0] - b[0], e2z = c[1] - b[1];
    const l1 = Math.hypot(e1x, e1z), l2 = Math.hypot(e2x, e2z);
    if (l1 < 1e-6 || l2 < 1e-6) continue;
    e1x /= l1; e1z /= l1; e2x /= l2; e2z /= l2;
    // convex corner (turning with the ring orientation) of at least ~25 degrees
    const cross = (e1x * e2z - e1z * e2x) * sign;
    if (cross > 0.42 && Math.hypot(b[0] - lastX, b[1] - lastZ) >= 2.5) {
      let nx = (e1z + e2z) * sign, nz = -(e1x + e2x) * sign;
      const nl = Math.hypot(nx, nz);
      if (nl > 1e-6) {
        nx /= nl; nz /= nl;
        tryAdd(b[0] + nx * EDGE_OFFSET * 1.3, b[1] + nz * EDGE_OFFSET * 1.3, 'corner');
        lastX = b[0]; lastZ = b[1];
      }
    }
    // points along the edge b -> c
    // (every edge of some length gets at least its midpoint, so nooks and courtyards are always covered)
    if (l2 >= 6) {
      const count = Math.max(1, Math.floor(l2 / spacing));
      const nx = e2z * sign, nz = -e2x * sign;
      for (let k = 1; k <= count; k++) {
        const t = k / (count + 1);
        tryAdd(b[0] + (c[0] - b[0]) * t + nx * EDGE_OFFSET, b[1] + (c[1] - b[1]) * t + nz * EDGE_OFFSET, 'edge');
      }
    }
  }
}

/**
 * Derive solids and grapple anchors from a zone:
 *  - one prism per building: [base + minHeight, base + height] (ground-level buildings extend below the terrain),
 *  - roof-corner and roof-edge anchors on every roof at least minAnchorHeight above the ground beside it,
 *  - tree-top anchors, and the landmark grapple points passed in.
 */
export function buildAnchorIndex(zone: Zone, opts: AnchorIndexOptions = {}): TraversalWorldIndex {
  const ground = opts.groundAt ?? (() => 0);
  const bounds = opts.bounds ?? zone.bounds;
  const world = new TraversalWorldIndex(bounds, ground);
  const minHeight = opts.minAnchorHeight ?? 4.5, spacing = opts.edgeSpacing ?? 12;
  const buildingCount: number[] = [];

  for (let i = 0; i < zone.buildings.length; i++) {
    const b = zone.buildings[i];
    if (opts.skipBuilding?.(b)) continue;
    const g = opts.buildingGround?.(b.id);
    const base = opts.baseOf ? opts.baseOf(b, g) : g ? g.y : world.groundAt(b.centroid[0], b.centroid[1]);
    if (!(base === base)) continue;
    const y0 = b.minHeight ?? 0;
    const top = base + Math.max(b.height, y0 + 0.5);
    const bottom = y0 > 0.01 ? base + y0 : base - 200;
    const pi = world.addPrism(b.footprint, b.holes, bottom, top, i);
    if (pi >= 0) buildingCount.push(pi);
  }
  if (opts.extraSolids) for (const s of opts.extraSolids) {
    const pi = world.addPrism(s.ring, s.holes, s.bottom, s.top, -1);
    if (pi >= 0) buildingCount.push(pi);
  }

  addRoofAnchors(world, buildingCount, minHeight, spacing);

  const treeH = opts.treeHeight ?? 7.5;
  for (const t of opts.trees ?? zone.trees) {
    const gy = world.groundAt(t[0], t[1]);
    if (world.insideSolid(t[0], gy + treeH, t[1]) || world.insideSolid(t[0], gy + 1, t[1])) continue;
    world.addAnchor(t[0], gy + treeH, t[1], 'tree');
  }
  if (opts.landmarkPoints) for (const p of opts.landmarkPoints) {
    if (p[0] === p[0] && p[1] === p[1] && p[2] === p[2]) world.addAnchor(p[0], p[1], p[2], 'landmark');
  }
  return world;
}

/** Roof-corner / roof-edge anchors for the given prisms (anchors buried in a taller neighbour or outside the zone are dropped). */
function addRoofAnchors(world: TraversalWorldIndex, prismIds: readonly number[], minHeight: number, spacing: number): void {
  const bounds = world.bounds;
  const pending: Array<[number, number, number, AnchorKind, number]> = [];
  for (const pi of prismIds) roofAnchors(world, pi, minHeight, spacing, pending);
  for (const [x, y, z, kind, pi] of pending) {
    // an anchor buried in a taller neighbour is unreachable
    if (world.insideSolid(x, y, z, pi) || world.insideSolid(x, y - 1, z, pi)) continue;
    if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue;
    world.addAnchor(x, y, z, kind, pi);
  }

}

/** One solid for buildAnchorIndexFromSolids(): absolute heights, as a scene's collision grid holds it. */
export interface SolidInput {
  ring: XZ[]; holes?: XZ[][]; bottom: number; top: number;
  /** Caller reference kept on the prism (index into Zone.buildings, or negative). */
  ref?: number;
  /** false = collide only, no roof anchors (tree trunks, kerbs). Default true. */
  anchors?: boolean;
}

export interface SolidIndexOptions {
  groundAt?: (x: number, z: number, fromY?: number) => number;
  /** Extra grapple points in absolute game coordinates (landmark points, tree tops); kind per list. */
  landmarkPoints?: ReadonlyArray<readonly [number, number, number]>;
  treeTops?: ReadonlyArray<readonly [number, number, number]>;
  minAnchorHeight?: number;
  edgeSpacing?: number;
}

/**
 * The integrator's variant of buildAnchorIndex(): the TraversalWorld is derived from the EXACT solids the scene
 * collides with (its collision grid: seated buildings, landmark solids, POI walls, tree trunks), so the swing
 * simulation, the on-foot collision and the camera can never disagree about where a wall is.
 */
export function buildAnchorIndexFromSolids(bounds: TraversalBounds, solids: ReadonlyArray<SolidInput>, opts: SolidIndexOptions = {}): TraversalWorldIndex {
  const world = new TraversalWorldIndex(bounds, opts.groundAt ?? (() => 0));
  const roofs: number[] = [];
  for (const s of solids) {
    const pi = world.addPrism(s.ring, s.holes, s.bottom, s.top, s.ref ?? -1);
    if (pi >= 0 && s.anchors !== false) roofs.push(pi);
  }
  addRoofAnchors(world, roofs, opts.minAnchorHeight ?? 4.5, opts.edgeSpacing ?? 12);
  if (opts.treeTops) for (const p of opts.treeTops) {
    if (world.insideSolid(p[0], p[1], p[2]) || p[0] < bounds.minX || p[0] > bounds.maxX || p[2] < bounds.minZ || p[2] > bounds.maxZ) continue;
    world.addAnchor(p[0], p[1], p[2], 'tree');
  }
  if (opts.landmarkPoints) for (const p of opts.landmarkPoints) world.addAnchor(p[0], p[1], p[2], 'landmark');
  return world;
}
