// 2D collision against polygon footprints using a uniform spatial grid.
// Pure (no three.js) so it can be unit tested and reused for interiors:
// an interior scene can add its walls as thin polygons to its own CollisionGrid.

import type { XZ } from '../../../shared/types.ts';
import { cellKey, closestTOnSegment, pointInRing, segmentIntersectT } from '../core/math.ts';

/**
 * What the player controller needs from a scene to move through it.
 * Exterior scenes use CollisionGrid; interior scenes may implement this differently.
 */
export interface Collider {
  /**
   * Push a circle (centre pos.x/pos.z, radius r, feet at height y) out of all solids.
   * Mutates pos; returns true when pos was moved.
   */
  resolveCircle(pos: { x: number; z: number }, r: number, y: number): boolean;
  /**
   * First hit of the 3D segment a→b (heights ay→by) against solids, as a fraction
   * in [0,1] of the segment; 1 when nothing is hit. Used for camera collision.
   */
  segmentCast(ax: number, az: number, bx: number, bz: number, ay: number, by: number): number;
}

export interface SolidPoly {
  /** Outer ring followed by hole rings. Solid = inside rings[0] and outside the others. */
  rings: XZ[][];
  /** Solid between these heights (metres). */
  bottom: number;
  top: number;
  /** Caller-defined reference (e.g. index into Zone.buildings). */
  ref: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
}

const PLAYER_HEIGHT = 1.8;

export class CollisionGrid implements Collider {
  readonly polys: SolidPoly[] = [];
  private cells = new Map<number, number[]>();
  private stamp: number[] = [];
  private stampGen = 0;
  private candidates: number[] = [];

  constructor(readonly cellSize = 16) {}

  add(outer: XZ[], holes: XZ[][] | undefined, bottom: number, top: number, ref: number): SolidPoly | null {
    if (outer.length < 3) return null;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of outer) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1];
    }
    const poly: SolidPoly = { rings: holes && holes.length ? [outer, ...holes] : [outer], bottom, top, ref, minX, maxX, minZ, maxZ };
    const index = this.polys.push(poly) - 1;
    this.stamp.push(0);
    const cs = this.cellSize;
    for (let cx = Math.floor(minX / cs); cx <= Math.floor(maxX / cs); cx++) {
      for (let cz = Math.floor(minZ / cs); cz <= Math.floor(maxZ / cs); cz++) {
        const k = cellKey(cx, cz);
        const list = this.cells.get(k);
        if (list) list.push(index); else this.cells.set(k, [index]);
      }
    }
    return poly;
  }

  /** Collect unique poly indices whose cells overlap the box; result is reused between calls. */
  private query(minX: number, minZ: number, maxX: number, maxZ: number): number[] {
    const out = this.candidates; out.length = 0;
    const gen = ++this.stampGen, cs = this.cellSize;
    for (let cx = Math.floor(minX / cs), ex = Math.floor(maxX / cs); cx <= ex; cx++) {
      for (let cz = Math.floor(minZ / cs), ez = Math.floor(maxZ / cs); cz <= ez; cz++) {
        const list = this.cells.get(cellKey(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const pi = list[i];
          if (this.stamp[pi] !== gen) { this.stamp[pi] = gen; out.push(pi); }
        }
      }
    }
    return out;
  }

  private static inside(poly: SolidPoly, x: number, z: number): boolean {
    if (x < poly.minX || x > poly.maxX || z < poly.minZ || z > poly.maxZ) return false;
    if (!pointInRing(x, z, poly.rings[0])) return false;
    for (let i = 1; i < poly.rings.length; i++) if (pointInRing(x, z, poly.rings[i])) return false;
    return true;
  }

  /** ref of the solid containing the point (ignoring height), or -1. */
  polyAt(x: number, z: number): number {
    const c = this.query(x, z, x, z);
    for (let i = 0; i < c.length; i++) if (CollisionGrid.inside(this.polys[c[i]], x, z)) return this.polys[c[i]].ref;
    return -1;
  }

  resolveCircle(pos: { x: number; z: number }, r: number, y: number): boolean {
    let moved = false;
    for (let iter = 0; iter < 4; iter++) {
      let changed = false;
      const c = this.query(pos.x - r, pos.z - r, pos.x + r, pos.z + r);
      for (let i = 0; i < c.length; i++) {
        const poly = this.polys[c[i]];
        if (y >= poly.top || y + PLAYER_HEIGHT <= poly.bottom) continue;
        if (pos.x < poly.minX - r || pos.x > poly.maxX + r || pos.z < poly.minZ - r || pos.z > poly.maxZ + r) continue;
        // nearest point on any ring edge
        let best = Infinity, nx = 0, nz = 0, ex = 0, ez = 0;
        for (let ri = 0; ri < poly.rings.length; ri++) {
          const ring = poly.rings[ri];
          for (let k = 0, n = ring.length, j = n - 1; k < n; j = k++) {
            const ax = ring[j][0], az = ring[j][1], bx = ring[k][0], bz = ring[k][1];
            const t = closestTOnSegment(pos.x, pos.z, ax, az, bx, bz);
            const qx = ax + (bx - ax) * t, qz = az + (bz - az) * t;
            const d = (qx - pos.x) * (qx - pos.x) + (qz - pos.z) * (qz - pos.z);
            if (d < best) { best = d; nx = qx; nz = qz; ex = bx - ax; ez = bz - az; }
          }
        }
        const inside = CollisionGrid.inside(poly, pos.x, pos.z);
        if (!inside && best >= r * r) continue;
        const d = Math.sqrt(best);
        let dx: number, dz: number;
        if (d > 1e-6) {
          // outside: away from the edge; inside: through the edge
          const s = inside ? 1 : -1;
          dx = ((nx - pos.x) / d) * s; dz = ((nz - pos.z) / d) * s;
        } else {
          // exactly on the edge: use the edge normal that points out of the solid
          const el = Math.hypot(ex, ez) || 1;
          dx = ez / el; dz = -ex / el;
          if (CollisionGrid.inside(poly, nx + dx * 0.01, nz + dz * 0.01)) { dx = -dx; dz = -dz; }
        }
        pos.x = nx + dx * (r + 1e-3); pos.z = nz + dz * (r + 1e-3);
        changed = true; moved = true;
      }
      if (!changed) break;
    }
    return moved;
  }

  /** Would resolveCircle() move a circle standing here? Same answer, without working out where to. */
  blocked(x: number, z: number, r: number, y: number): boolean {
    const c = this.query(x - r, z - r, x + r, z + r);
    for (let i = 0; i < c.length; i++) {
      const poly = this.polys[c[i]];
      if (y >= poly.top || y + PLAYER_HEIGHT <= poly.bottom) continue;
      if (x < poly.minX - r || x > poly.maxX + r || z < poly.minZ - r || z > poly.maxZ + r) continue;
      if (CollisionGrid.inside(poly, x, z)) return true;
      for (let ri = 0; ri < poly.rings.length; ri++) {
        const ring = poly.rings[ri];
        for (let k = 0, n = ring.length, j = n - 1; k < n; j = k++) {
          const ax = ring[j][0], az = ring[j][1], bx = ring[k][0], bz = ring[k][1];
          // an edge wholly more than r to one side cannot touch the circle
          if ((ax < x - r && bx < x - r) || (ax > x + r && bx > x + r) || (az < z - r && bz < z - r) || (az > z + r && bz > z + r)) continue;
          const t = closestTOnSegment(x, z, ax, az, bx, bz);
          const dx = ax + (bx - ax) * t - x, dz = az + (bz - az) * t - z;
          if (dx * dx + dz * dz < r * r) return true;
        }
      }
    }
    return false;
  }

  /** `ignoreRef`: solids added with this ref are skipped (a building never hides its own label). */
  segmentCast(ax: number, az: number, bx: number, bz: number, ay: number, by: number, ignoreRef?: number): number {
    let best = 1;
    const minX = Math.min(ax, bx), maxX = Math.max(ax, bx), minZ = Math.min(az, bz), maxZ = Math.max(az, bz);
    const minY = Math.min(ay, by), maxY = Math.max(ay, by);
    const c = this.query(minX, minZ, maxX, maxZ);
    for (let i = 0; i < c.length; i++) {
      const poly = this.polys[c[i]];
      if (poly.ref === ignoreRef) continue;
      // a hit needs a height strictly between bottom and top and a point inside both bounding boxes
      if (minY >= poly.top || maxY <= poly.bottom) continue;
      if (maxX < poly.minX || minX > poly.maxX || maxZ < poly.minZ || minZ > poly.maxZ) continue;
      for (let ri = 0; ri < poly.rings.length; ri++) {
        const ring = poly.rings[ri];
        for (let k = 0, n = ring.length, j = n - 1; k < n; j = k++) {
          const t = segmentIntersectT(ax, az, bx, bz, ring[j][0], ring[j][1], ring[k][0], ring[k][1]);
          if (t < 0 || t >= best) continue;
          const y = ay + (by - ay) * t;
          if (y < poly.top && y > poly.bottom) best = t;
        }
      }
    }
    return best;
  }
}
