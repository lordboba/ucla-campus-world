// Walk-in landmark models (Landmark.structural: parking structures, stadiums) have no footprint prism — the
// manifest's solids and ramps are the collision. This module checks, once per building when the exterior scene is
// built, that such a model can actually be walked: pure (no three.js), on the scene's own collider and ground
// probe, with the controller's climb rule (player/climbRule.ts).
//
//   * `walkable`: somebody on foot outside the footprint can get onto one of the model's ramps and back out. When
//     that is false (a deck model without a ramp down to grade) the building is NOT opened: it keeps its solid
//     footprint prism (capped at the model's own top) and its decks are simply not walkable.
//   * `seals`: the cells inside the footprint where a player could stand but never walk out again (a strip of
//     bare ground between ramp edges and walls, a deck closed by its parapets), merged into rectangles. The scene
//     adds a solid column over each, as tall as the model (the traversal mover stands on the top of low solids,
//     so a low lid would only be a new floor at the bottom of the same pit): whoever lands in one is pushed out.
//
// Method: 0.5 m grid over the footprint's bounding box (+ margin); a cell is free when a player circle standing
// on the ground there touches no solid; 4-neighbour edges obey canClimb in 0.25 m steps (drops always allowed).
// "Escapes" = reverse flood from the free cells outside the footprint; "entered" = forward flood from them.
import { pointInRing } from '../core/math.ts';
import { canClimb, type GroundProbe } from '../player/climbRule.ts';
import { PLAYER_RADIUS } from '../player/playerConst.ts';
import type { Zone } from '../../../shared/types.ts';
import { formsOf } from '../passages/forms.ts';
import type { Collider, CollisionGrid } from './collision.ts';
import { NO_COLLIDE } from './entranceRules.ts';
import type { Landmark } from './landmarks.ts';
import { buildingSolidRange } from './solids.ts';
import type { Terrain } from './terrain.ts';

export interface StructuralAccess {
  /** A ramp of the model can be reached on foot from outside the footprint, and left again. */
  walkable: boolean;
  /** Free cells inside the footprint / of those, the ones that cannot walk out / cells on a ramp that are entered and left on foot. */
  cells: number; trapped: number; rampCellsWalked: number;
  /** Rectangles [x0, x1, z0, z1] covering the trapped cells and the walls round them. */
  seals: [number, number, number, number][];
}

export const ACCESS_STEP = 0.5;
const MARGIN = 3;

export function structuralAccess(
  footprint: ReadonlyArray<readonly [number, number]>, collider: Collider, probe: GroundProbe,
  onRamp: (x: number, z: number) => boolean, step = ACCESS_STEP,
): StructuralAccess {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of footprint) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  const x0 = Math.floor((minX - MARGIN) / step) * step, z0 = Math.floor((minZ - MARGIN) / step) * step;
  const cols = Math.ceil((maxX + MARGIN - x0) / step) + 1, rows = Math.ceil((maxZ + MARGIN - z0) / step) + 1, n = cols * rows;
  const ring = footprint as [number, number][];
  const free = new Uint8Array(n), inside = new Uint8Array(n), h = new Float32Array(n);
  const tmp = { x: 0, z: 0 };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c, x = x0 + c * step, z = z0 + r * step, y = probe(x, z, Infinity);
    h[i] = y; tmp.x = x; tmp.z = z;
    free[i] = collider.resolveCircle(tmp, PLAYER_RADIUS, y) ? 0 : 1;
    inside[i] = pointInRing(x, z, ring) ? 1 : 0;
  }
  const sub = Math.max(1, Math.round(step / 0.25));
  /** May a walker standing on cell a step onto its neighbour b? */
  const edge = (a: number, b: number): boolean => {
    if (!free[a] || !free[b]) return false;
    const ax = x0 + (a % cols) * step, az = z0 + Math.floor(a / cols) * step, bx = x0 + (b % cols) * step, bz = z0 + Math.floor(b / cols) * step;
    let px = ax, pz = az, feet = h[a];
    for (let k = 1; k <= sub; k++) {
      const x = ax + ((bx - ax) * k) / sub, z = az + ((bz - az) * k) / sub;
      if (!canClimb(probe, px, pz, x, z, feet)) return false;
      px = x; pz = z; feet = probe(x, z, feet);
    }
    return true;
  };
  const flood = (reverse: boolean): Uint8Array => {
    const seen = new Uint8Array(n), q = new Int32Array(n);
    let head = 0, tail = 0;
    for (let i = 0; i < n; i++) if (free[i] && !inside[i]) { seen[i] = 1; q[tail++] = i; }
    while (head < tail) {
      const i = q[head++], c = i % cols, r = (i - c) / cols;
      for (let k = 0; k < 4; k++) {
        const nc = c + (k === 0 ? 1 : k === 1 ? -1 : 0), nr = r + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const j = nr * cols + nc;
        if (seen[j] || !(reverse ? edge(j, i) : edge(i, j))) continue;
        seen[j] = 1; q[tail++] = j;
      }
    }
    return seen;
  };
  const escapes = flood(true), entered = flood(false);
  let cells = 0, trapped = 0, rampCellsWalked = 0;
  const bad = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!free[i] || !inside[i]) continue;
    cells++;
    if (!escapes[i]) { trapped++; bad[i] = 1; }
    else if (entered[i] && onRamp(x0 + (i % cols) * step, z0 + Math.floor(i / cols) * step)) rampCellsWalked++;
  }
  // the solids that close a pocket belong to its seal (4 rings of blocked cells: walls up to ~1.2 m thick), so
  // whoever is pushed out of the seal comes out beyond the wall, not between seal and wall
  for (let pass = 0; pass < 4 && trapped; pass++) {
    const add: number[] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (free[i] || bad[i]) continue;
      if ((c > 0 && bad[i - 1] === 1) || (c + 1 < cols && bad[i + 1] === 1) || (r > 0 && bad[i - cols] === 1) || (r + 1 < rows && bad[i + cols] === 1)) add.push(i);
    }
    for (const i of add) bad[i] = 1;
  }
  // greedy rectangles (row runs grown downwards), each half a cell wider all round
  const seals: StructuralAccess['seals'] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (!bad[r * cols + c]) continue;
    let c1 = c;
    while (c1 + 1 < cols && bad[r * cols + c1 + 1]) c1++;
    let r1 = r;
    grow: while (r1 + 1 < rows) {
      for (let k = c; k <= c1; k++) if (!bad[(r1 + 1) * cols + k]) break grow;
      r1++;
    }
    for (let rr = r; rr <= r1; rr++) for (let k = c; k <= c1; k++) bad[rr * cols + k] = 0;
    const e = step * 0.5 + 0.01;
    seals.push([x0 + c * step - e, x0 + c1 * step + e, z0 + r * step - e, z0 + r1 * step + e]);
  }
  return { walkable: rampCellsWalked > 0, cells, trapped, rampCellsWalked, seals };
}

/** What the exterior scene (and the node checks) did with one walk-in landmark. */
export interface StructuralDecision extends StructuralAccess { buildingId: string; /** false: the footprint prism was restored. */ open: boolean; /** Time the check took. */ ms: number }

type AccessLandmark = Pick<Landmark, 'buildingId' | 'solids' | 'ramps' | 'structural' | 'groundAt'>;

/** Highest point of a model above its base: its tallest solid, or head height over its highest ramp. */
export function modelTop(lm: Pick<Landmark, 'solids' | 'ramps'>): number {
  let top = 3;
  for (const q of lm.solids) top = Math.max(top, q[4]);
  for (const r of lm.ramps) top = Math.max(top, Math.max(r.h0, r.h1) + 0.5);
  return top;
}

/**
 * Finish the collision of a zone's walk-in landmarks. `grid` already holds the zone's building prisms WITHOUT the
 * structural landmarks' own (addTerrainBuildingSolids `open`) and every landmark's solids. Per structural landmark:
 * not walkable from outside -> its footprint prism after all (top: the model's, not the OSM height); walkable -> a
 * solid column over every pocket nobody could walk out of. Refs: the building's index (like its other solids).
 */
export function applyStructuralAccess(grid: CollisionGrid, zone: Pick<Zone, 'buildings'>, terrain: Terrain, landmarks: ReadonlyArray<AccessLandmark>): StructuralDecision[] {
  const out: StructuralDecision[] = [];
  for (const lm of landmarks) {
    const i = lm.structural ? zone.buildings.findIndex((b) => b.id === lm.buildingId) : -1;
    if (i < 0) continue;
    const b = zone.buildings[i], base = terrain.baseOf(b.id, b.centroid);
    if (NO_COLLIDE.has(b.kind) || b.footprint.length < 3) continue;
    const probe = (x: number, z: number): number => { const t = terrain.heightAt(x, z), s = lm.groundAt(x, z); return s !== null && s + base > t ? s + base : t; };
    const t0 = Date.now(), top = base + modelTop(lm);
    const a = structuralAccess(b.footprint, grid, probe, (x, z) => lm.groundAt(x, z) !== null);
    if (!a.walkable) {
      for (const f of formsOf(b)) grid.add(f.footprint, f.holes, buildingSolidRange(f, base).bottom, top, i);
      a.seals = [];
    } else for (const [sx0, sx1, sz0, sz1] of a.seals) grid.add([[sx0, sz0], [sx1, sz0], [sx1, sz1], [sx0, sz1]], undefined, base - 60, top, i);
    out.push({ ...a, buildingId: b.id, open: a.walkable, ms: Date.now() - t0 });
  }
  return out;
}
