// Collision world for the tunnels (pure): every wall edge of the layout becomes a thin vertical prism in a
// CollisionGrid (client/src/world/collision.ts), so the player controller's resolveCircle / segmentCast work
// unchanged. Walls carry their real vertical extent, which keeps tunnels that pass over each other independent.

import { CollisionGrid, type Collider } from '../world/collision.ts';
import type { XZ } from '../../../shared/types.ts';
import type { TunnelLayout, Wall } from './layout.ts';

const THICKNESSES = [0.6, 0.4, 0.25, 0.15];
/** Extra solid below the floor / above the ceiling so jumps and ramps cannot slip past a wall. */
const PAD = 0.75;

function chooseThickness(layout: TunnelLayout, w: Wall): number {
  const y0 = Math.min(w.ay, w.by), y1 = Math.max(w.ay, w.by) + w.h;
  for (const t of THICKNESSES) {
    let free = true;
    for (let i = 0; i <= 4 && free; i++) {
      const f = i / 4;
      const x = w.ax + (w.bx - w.ax) * f, z = w.az + (w.bz - w.az) * f;
      // the far face and the middle of the slab must not stick into another tunnel at the same level
      if (layout.insideWalkable(x + w.nx * t, z + w.nz * t, y0, y1) || layout.insideWalkable(x + w.nx * t * 0.5, z + w.nz * t * 0.5, y0, y1)) free = false;
    }
    if (free) return t;
  }
  return 0.08;
}

export class TunnelCollider implements Collider {
  readonly grid: CollisionGrid;
  private lastY = 0;

  constructor(readonly layout: TunnelLayout, cellSize = 8) {
    this.grid = new CollisionGrid(cellSize);
    layout.walls.forEach((w, i) => {
      const t = chooseThickness(layout, w);
      w.thickness = t;
      const ring: XZ[] = [[w.ax, w.az], [w.bx, w.bz], [w.bx + w.nx * t, w.bz + w.nz * t], [w.ax + w.nx * t, w.az + w.nz * t]];
      this.grid.add(ring, undefined, Math.min(w.ay, w.by) - PAD, Math.max(w.ay, w.by) + w.h + PAD, i);
    });
  }

  /** Extra solid: an upright octagonal pillar (stamp pedestals). ref is negative so it cannot be mistaken for a wall. */
  addPillar(x: number, z: number, r: number, y0: number, y1: number): void {
    const ring: XZ[] = [];
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; ring.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); }
    this.grid.add(ring, undefined, y0, y1, -1 - this.pillars++);
  }
  private pillars = 0;

  resolveCircle(pos: { x: number; z: number }, r: number, y: number): boolean {
    this.lastY = y;
    return this.grid.resolveCircle(pos, r, y);
  }

  /** Walls (CollisionGrid) plus ceilings / the void, so an orbit camera stays inside the bore. */
  segmentCast(ax: number, az: number, bx: number, bz: number, ay: number, by: number): number {
    let best = this.grid.segmentCast(ax, az, bx, bz, ay, by);
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      const t = (i / steps) * best;
      if (t >= best && i < steps) break;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = ay + (by - ay) * t;
      const p = this.layout.pieceAt(x, z, ay - 1.5);
      if (!p) continue; // inside a wall slab: the wall cast already limits the boom
      const floor = this.layout.floorAt(x, z, ay - 1.5);
      if (y > floor + p.h - 0.15 || y < floor + 0.05) {
        best = Math.max(0, ((i - 1) / steps) * best);
        break;
      }
    }
    return best;
  }

  /** Floor height under (x, z); NaN in the void. nearY defaults to the last height passed to resolveCircle. */
  floorAt(x: number, z: number, nearY: number = this.lastY): number {
    return this.layout.floorAt(x, z, nearY);
  }
}

export function buildTunnelCollision(layout: TunnelLayout): TunnelCollider {
  return new TunnelCollider(layout);
}
