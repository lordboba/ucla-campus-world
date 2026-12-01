// Pure: collision boxes and walkability checks of a dining layout.

import type { DRect, DiningLayout, DiningWallOpening } from './types.ts';
import { isSolidItem, itemRect } from './layout.ts';

export const DINING_WALL_T = 0.2;

export interface DiningBox extends DRect { bottom: number; top: number; kind: 'wall' | 'item'; }

/** Wall pieces of one side with the given openings cut out (entry doors stay closed = solid). */
export function wallPieces(l: DiningLayout, side: DiningWallOpening['side'], cutEntry = false): [number, number][] {
  const len = side === 'N' || side === 'S' ? l.width : l.depth;
  const holes = l.openings.filter((o) => o.side === side && (o.kind === 'patio' || o.kind === 'pass' || (cutEntry && o.kind === 'entry'))).map((o) => [o.a, o.b] as [number, number]).sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let a = -DINING_WALL_T;
  for (const [h0, h1] of holes) { if (h0 > a) out.push([a, h0]); a = Math.max(a, h1); }
  if (len + DINING_WALL_T > a) out.push([a, len + DINING_WALL_T]);
  return out;
}

export function diningColliders(l: DiningLayout): DiningBox[] {
  const t = DINING_WALL_T / 2, H = l.ceiling;
  const out: DiningBox[] = [];
  for (const side of ['N', 'S', 'W', 'E'] as const) {
    for (const [a, b] of wallPieces(l, side)) {
      if (side === 'N') out.push({ x0: a, x1: b, z0: -t, z1: t, bottom: 0, top: H, kind: 'wall' });
      else if (side === 'S') out.push({ x0: a, x1: b, z0: l.depth - t, z1: l.depth + t, bottom: 0, top: H, kind: 'wall' });
      else if (side === 'W') out.push({ x0: -t, x1: t, z0: a, z1: b, bottom: 0, top: H, kind: 'wall' });
      else out.push({ x0: l.width - t, x1: l.width + t, z0: a, z1: b, bottom: 0, top: H, kind: 'wall' });
    }
  }
  for (const it of l.items) {
    if (it.kind === 'booth') {
      // the booth table between its benches; benches are walk-in (seats)
      const r = itemRect(it), q = (Math.round(it.rot / (Math.PI / 2)) & 1) === 1;
      const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
      const tr: DRect = q ? { x0: r.x0 + 0.05, x1: r.x1 - 0.1, z0: cz - 0.35, z1: cz + 0.35 } : { x0: cx - 0.35, x1: cx + 0.35, z0: r.z0 + 0.05, z1: r.z1 - 0.1 };
      out.push({ ...tr, bottom: 0, top: 0.76, kind: 'item' });
      continue;
    }
    if (!isSolidItem(it.kind)) continue;
    const r = itemRect(it);
    out.push({ ...r, bottom: it.y ?? 0, top: (it.y ?? 0) + it.h, kind: 'item' });
  }
  return out;
}

/** Occupancy grid of the walkable area for a player of radius `radius` (feet on the floor). */
export class WalkGrid {
  readonly cell = 0.2;
  readonly nx: number; readonly nz: number;
  readonly x0: number; readonly z0: number;
  readonly blocked: Uint8Array;
  constructor(readonly layout: DiningLayout, readonly radius = 0.32, boxes: DiningBox[] = diningColliders(layout)) {
    const bnd = layout.bounds;
    this.x0 = bnd.x0; this.z0 = bnd.z0;
    this.nx = Math.ceil((bnd.x1 - bnd.x0) / this.cell) + 1; this.nz = Math.ceil((bnd.z1 - bnd.z0) / this.cell) + 1;
    this.blocked = new Uint8Array(this.nx * this.nz);
    const inside = (x: number, z: number): boolean => {
      const l = layout, r = radius;
      if (x > r && x < l.width - r && z > r && z < l.depth - r) return true;
      const p = l.patio;
      return !!p && x > p.x0 + r && x < p.x1 - r && z > p.z0 + r && z < p.z1 - r;
    };
    for (let i = 0; i < this.nx; i++) for (let j = 0; j < this.nz; j++) {
      const x = this.x0 + i * this.cell, z = this.z0 + j * this.cell;
      let bad = !inside(x, z);
      // the patio doorway: a corridor through the wall
      if (bad && layout.patio) for (const o of layout.openings) if (o.kind === 'patio' && this.inDoorway(o, x, z)) { bad = false; break; }
      if (!bad) for (const b of boxes) if (b.bottom < 1.0 && x > b.x0 - radius && x < b.x1 + radius && z > b.z0 - radius && z < b.z1 + radius) { bad = true; break; }
      this.blocked[i + j * this.nx] = bad ? 1 : 0;
    }
  }
  private inDoorway(o: { side: string; a: number; b: number }, x: number, z: number): boolean {
    const l = this.layout, r = this.radius, d = 0.6;
    if (o.side === 'N') return x > o.a + r && x < o.b - r && z > -d && z < d;
    if (o.side === 'S') return x > o.a + r && x < o.b - r && z > l.depth - d && z < l.depth + d;
    if (o.side === 'W') return z > o.a + r && z < o.b - r && x > -d && x < d;
    return z > o.a + r && z < o.b - r && x > l.width - d && x < l.width + d;
  }
  index(x: number, z: number): number {
    const i = Math.round((x - this.x0) / this.cell), j = Math.round((z - this.z0) / this.cell);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : i + j * this.nx;
  }
  free(x: number, z: number): boolean { const k = this.index(x, z); return k >= 0 && !this.blocked[k]; }
  /** Flood fill from a point; returns the reached mask. */
  flood(x: number, z: number): Uint8Array {
    const seen = new Uint8Array(this.blocked.length);
    const start = this.index(x, z);
    if (start < 0 || this.blocked[start]) return seen;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const k = stack.pop()!, i = k % this.nx, j = (k - i) / this.nx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, c = j + dj;
        if (a < 0 || c < 0 || a >= this.nx || c >= this.nz) continue;
        const n = a + c * this.nx;
        if (seen[n] || this.blocked[n]) continue;
        seen[n] = 1; stack.push(n);
      }
    }
    return seen;
  }
  /** Is there a reached cell within `dist` of (x, z)? */
  near(mask: Uint8Array, x: number, z: number, dist: number): boolean {
    const n = Math.ceil(dist / this.cell);
    const ci = Math.round((x - this.x0) / this.cell), cj = Math.round((z - this.z0) / this.cell);
    for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) {
      if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) continue;
      if (!mask[i + j * this.nx]) continue;
      const px = this.x0 + i * this.cell, pz = this.z0 + j * this.cell;
      if (Math.hypot(px - x, pz - z) <= dist) return true;
    }
    return false;
  }
}

/** Layout invariants (empty = OK): spots reachable, nothing solid overlapping, seats inside. */
export function validateDiningLayout(l: DiningLayout): string[] {
  const errs: string[] = [];
  const g = new WalkGrid(l);
  if (!g.free(l.spawn.x, l.spawn.z)) errs.push(`spawn (${l.spawn.x}, ${l.spawn.z}) is blocked`);
  const mask = g.flood(l.spawn.x, l.spawn.z);
  const need = (what: string, x: number, z: number, d = 0.25): void => { if (!g.near(mask, x, z, d)) errs.push(`${what} at (${x}, ${z}) is not reachable`); };
  need('podium', l.podium.x, l.podium.z);
  need('trays', l.trays.x, l.trays.z, 0.4);
  need('dish return', l.dishReturn.x, l.dishReturn.z, 0.4);
  if (l.sideDoor) need('side door', l.sideDoor.x, l.sideDoor.z, 0.3);
  for (const s of l.stations) need(`station ${s.id}`, s.serve.x, s.serve.z, 0.35);
  // a seat is usable when a walkable spot is within sitting reach (social SEAT_REACH 2.2; we ask for 1.5)
  for (const s of l.seats) need(`seat ${s.id} (${s.zone})`, s.x, s.z, 1.5);
  for (const q of l.queues) { const [x, z] = q.points[0]; need(`queue ${q.id} head`, x, z, 0.4); }
  if (l.patio) {
    const p = l.patio;
    if (![...Array(mask.length).keys()].some((k) => { if (!mask[k]) return false; const i = k % g.nx, j = (k - i) / g.nx; const x = g.x0 + i * g.cell, z = g.z0 + j * g.cell; return x > p.x0 + 0.5 && x < p.x1 - 0.5 && z > p.z0 + 0.5 && z < p.z1 - 0.5; })) errs.push('patio is not reachable');
  }
  // solid items never overlap each other (furniture never interpenetrates)
  const solids = l.items.filter((i) => isSolidItem(i.kind) && !i.y).map((i) => ({ i, r: itemRect(i) }));
  for (let a = 0; a < solids.length; a++) for (let b = a + 1; b < solids.length; b++) {
    const A = solids[a].r, B = solids[b].r;
    if (A.x0 < B.x1 - 1e-3 && A.x1 > B.x0 + 1e-3 && A.z0 < B.z1 - 1e-3 && A.z1 > B.z0 + 1e-3) errs.push(`${solids[a].i.kind} overlaps ${solids[b].i.kind} at (${solids[a].i.x}, ${solids[a].i.z})`);
  }
  for (const s of l.seats) if (!(s.x >= l.bounds.x0 && s.x <= l.bounds.x1 && s.z >= l.bounds.z0 && s.z <= l.bounds.z1)) errs.push(`seat ${s.id} outside`);
  if (!l.seats.length) errs.push('no seats');
  if (!l.stations.length) errs.push('no stations');
  return errs;
}

/** Drop seats (and their chairs) that no walkable spot can reach; deterministic post-pass of the generator. */
export function pruneUnreachableSeats(l: DiningLayout): number {
  const g = new WalkGrid(l);
  const mask = g.flood(l.spawn.x, l.spawn.z);
  const bad = new Set(l.seats.filter((s) => !g.near(mask, s.x, s.z, 1.5)));
  if (!bad.size) return 0;
  l.seats = l.seats.filter((s) => !bad.has(s));
  const at = new Set([...bad].map((s) => `${s.x},${s.z}`));
  l.items = l.items.filter((i) => !((i.kind === 'chair' || i.kind === 'stool') && at.has(`${i.x},${i.z}`)));
  return bad.size;
}
