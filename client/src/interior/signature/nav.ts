// Walkable surfaces, collision and the navigation grid of a signature interior
// (pure: node scripts and unit tests use the same code as the game).
//
//   surfaces   every space floor (flat or tiered) and every stair / ramp, as a
//              polygon + height function. Where several overlap (a stair inside a
//              hall, a gallery over an aisle) the player stands on the highest one
//              not more than SIG_MAX_CLIMB above the feet — exactly the rule of
//              core/game.ts (steps up to MAX_CLIMB, any drop down).
//   collider   walls (outline edges minus doorways), rails, stair balustrades,
//              floor slabs of raised spaces seen from below, and every part solid.
//   NavGrid    cells of CELL metres × the surfaces present in each cell; a node is
//              free when a player circle fits there at that height. Used by the
//              validator (reachability) and by in-game guidance (distance fields).

import { PLAYER_RADIUS } from '../../player/playerConst.ts';
import { CollisionGrid } from '../../world/collision.ts';
import { SIG_MAX_CLIMB } from './author.ts';
import { boundsOf, inPoly, inPolyTol, inwardNormal, segDist, type Bounds, type Vec2 } from './geom.ts';
import type { SignatureLayout, SpaceRec, StairRec } from './types.ts';

export interface Surface {
  kind: 'space' | 'stair';
  index: number;
  id: string;
  pts: Vec2[];
  bounds: Bounds;
  /** Storey (stairs: the `from` space's floor on the lower half, `to`'s on the upper half). */
  floorAt(x: number, z: number): number;
  height(x: number, z: number): number;
  /** Space id shown in the HUD for a point on this surface. */
  spaceAt(x: number, z: number): string;
}

export function stairPolygon(s: StairRec): Vec2[] {
  const nx = -s.dir[1], nz = s.dir[0], hw = s.width / 2, ex = s.start[0] + s.dir[0] * s.length, ez = s.start[1] + s.dir[1] * s.length;
  const p: Vec2[] = [[s.start[0] + nx * hw, s.start[1] + nz * hw], [s.start[0] - nx * hw, s.start[1] - nz * hw], [ex - nx * hw, ez - nz * hw], [ex + nx * hw, ez + nz * hw]];
  // counter-clockwise
  let a = 0;
  for (let i = 0, j = 3; i < 4; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return a < 0 ? p.reverse() : p;
}

/** Height of a stair surface at distance u along it. */
export function stairHeightAt(s: StairRec, u: number): number {
  const dy = s.topY - s.baseY;
  if (s.kind === 'ramp') return s.baseY + dy * Math.max(0, Math.min(1, u / s.length));
  const run = s.length / s.steps;
  const i = Math.max(0, Math.min(s.steps - 1, Math.floor(u / run)));
  return s.baseY + (dy * (i + 1)) / s.steps;
}

/** Height of a space's floor (tiers included). */
export function spaceHeightAt(s: SpaceRec, x: number, z: number): number {
  const t = s.tiers;
  if (!t) return s.y;
  let d: number;
  if (t.kind === 'radial') d = Math.hypot(x - t.center[0], z - t.center[1]) - t.r0;
  else {
    const dv = typeof t.dir === 'string' || typeof t.dir === 'number' ? dirOf(t.dir) : t.dir;
    const l = Math.hypot(dv[0], dv[1]) || 1;
    d = ((x - t.origin[0]) * dv[0] + (z - t.origin[1]) * dv[1]) / l;
  }
  if (d < 0) return s.y;
  return s.y + Math.min(t.rows, Math.floor(d / t.rowDepth) + 1) * t.rise;
}
function dirOf(d: string | number): Vec2 {
  if (typeof d === 'number') return [-Math.sin(d), -Math.cos(d)];
  const s = Math.SQRT1_2;
  return ({ n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0], ne: [s, -s], nw: [-s, -s], se: [s, s], sw: [-s, s] } as Record<string, Vec2>)[d] ?? [0, -1];
}

export function buildSurfaces(L: SignatureLayout): Surface[] {
  const out: Surface[] = [];
  L.spaces.forEach((s, index) => {
    out.push({ kind: 'space', index, id: s.id, pts: s.pts, bounds: boundsOf(s.pts), floorAt: () => s.floor, height: (x, z) => spaceHeightAt(s, x, z), spaceAt: () => s.id });
  });
  const byId = new Map(L.spaces.map((s) => [s.id, s]));
  L.stairs.forEach((st, index) => {
    const pts = stairPolygon(st);
    const upper = (x: number, z: number): boolean => (x - st.start[0]) * st.dir[0] + (z - st.start[1]) * st.dir[1] > st.length / 2;
    out.push({
      kind: 'stair', index, id: st.id, pts, bounds: boundsOf(pts),
      floorAt: (x, z) => (upper(x, z) ? byId.get(st.to)?.floor : byId.get(st.from)?.floor) ?? 1,
      height: (x, z) => stairHeightAt(st, (x - st.start[0]) * st.dir[0] + (z - st.start[1]) * st.dir[1]),
      spaceAt: (x, z) => (upper(x, z) ? st.to : st.from),
    });
  });
  return out;
}

/** Spatial index over surfaces + the ground rule. */
export class SurfaceIndex {
  constructor(readonly surfaces: Surface[]) {}

  /** Every surface containing the point (with a 2 cm tolerance so touching outlines connect). */
  at(x: number, z: number, out: Surface[] = []): Surface[] {
    out.length = 0;
    for (const s of this.surfaces) {
      const b = s.bounds;
      if (x < b.minX - 0.02 || x > b.maxX + 0.02 || z < b.minZ - 0.02 || z > b.maxZ + 0.02) continue;
      if (inPolyTol(x, z, s.pts, 0.02)) out.push(s);
    }
    return out;
  }

  /** The surface the player stands on at (x, z) with feet at y (highest one reachable by a step), or null. */
  ground(x: number, z: number, y: number): { surface: Surface; h: number } | null {
    let best: { surface: Surface; h: number } | null = null;
    for (const s of this.at(x, z, this.tmp)) {
      const h = s.height(x, z);
      if (h <= y + SIG_MAX_CLIMB + 1e-6 && (!best || h > best.h)) best = { surface: s, h };
    }
    return best;
  }
  private tmp: Surface[] = [];
}

// ------------------------------------------------------------------ collision
/** CollisionGrid with a camera ceiling (set per frame from the space the player is in). */
export class SignatureCollider extends CollisionGrid {
  ceilY = Infinity;
  /** What each solid is (index = SolidPoly.ref): 'wall:<space>', 'rail:<space>', 'part:<tag>' ... */
  readonly tags: string[] = [];
  constructor() { super(4); }
  override segmentCast(ax: number, az: number, bx: number, bz: number, ay: number, by: number): number {
    let t = super.segmentCast(ax, az, bx, bz, ay, by);
    const lim = this.ceilY - 0.3;
    if (by > lim && by > ay) t = Math.min(t, Math.max(0, (lim - ay) / (by - ay)));
    return t;
  }
  addSolid(pts: Vec2[], bottom: number, top: number, tag: string): void {
    this.add(pts as [number, number][], undefined, bottom, top, this.tags.push(tag) - 1);
  }
}

/**
 * Solid pieces of one edge's wall, as [s0, s1] along the edge × [y0, y1] above the space floor:
 * the wall minus every door / arch cut (windows stay solid). A cut with a sill leaves the wall below it.
 */
export function edgeSolidPieces(s: SpaceRec, edge: number, len: number, height: number): { s0: number; s1: number; y0: number; y1: number }[] {
  const holes = s.cuts.filter((c) => c.edge === edge && c.kind !== 'window');
  const bps = [...new Set([0, len, ...holes.flatMap((c) => [Math.max(0, Math.min(len, c.s0)), Math.max(0, Math.min(len, c.s1))])])].sort((a, b) => a - b);
  const out: { s0: number; s1: number; y0: number; y1: number }[] = [];
  for (let i = 0; i + 1 < bps.length; i++) {
    const p = bps[i], q = bps[i + 1];
    if (q - p < 0.02) continue;
    const mid = (p + q) / 2;
    let ranges: [number, number][] = [[-0.1, height]];
    for (const c of holes) {
      if (mid < c.s0 || mid > c.s1) continue;
      const lo = c.bottom <= 0.3 ? -0.1 : c.bottom, hi = c.top, next: [number, number][] = [];
      for (const [a, b] of ranges) {
        if (hi <= a || lo >= b) { next.push([a, b]); continue; }
        if (lo > a) next.push([a, lo]);
        if (hi < b) next.push([hi, b]);
      }
      ranges = next;
    }
    for (const [a, b] of ranges) if (b - a > 0.02) out.push({ s0: p, s1: q, y0: a, y1: b });
  }
  return out;
}

/**
 * True when a low wall piece p0→p1 (top at `top`) is the sill under the end of a stair / ramp:
 * a doorway from a lower space onto a flight that reaches the door's height. The flight covers it.
 */
function sillUnderFlight(L: SignatureLayout, p0: Vec2, p1: Vec2, top: number): boolean {
  for (const st of L.stairs) {
    for (const u of [0, st.length]) {
      const h = u === 0 ? st.baseY : st.topY;
      if (h < top - 0.06 || h > top + SIG_MAX_CLIMB) continue;
      const ex = st.start[0] + st.dir[0] * u, ez = st.start[1] + st.dir[1] * u;
      const d = segDist(ex, ez, p0[0], p0[1], p1[0], p1[1]).d;
      if (d < 0.6 && Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) <= st.width + 0.6) return true;
    }
  }
  return false;
}

export function buildCollider(L: SignatureLayout): SignatureCollider {
  const col = new SignatureCollider();
  for (const s of L.spaces) {
    const n = s.pts.length;
    for (let i = 0; i < n; i++) {
      const kind = s.edges[i];
      if (kind === 'open') continue;
      const a = s.pts[i], b = s.pts[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-3) continue;
      const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, [nx, nz] = inwardNormal(a, b);
      const t = kind === 'rail' ? 0.25 : s.wallT;
      for (const pc of edgeSolidPieces(s, i, len, kind === 'rail' ? 1.05 : s.height)) {
        const p0: Vec2 = [a[0] + ux * pc.s0, a[1] + uz * pc.s0], p1: Vec2 = [a[0] + ux * pc.s1, a[1] + uz * pc.s1];
        if (pc.y0 <= 0 && sillUnderFlight(L, p0, p1, s.y + pc.y1)) continue; // a flight lands on this sill (door to a higher floor)
        col.addSolid([p0, p1, [p1[0] + nx * t, p1[1] + nz * t], [p0[0] + nx * t, p0[1] + nz * t]], s.y + pc.y0, s.y + pc.y1, `${kind}:${s.id}`);
      }
    }
  }
  // raised floors seen from below (stages, galleries reachable only by stairs)
  const bounds = L.spaces.map((s) => boundsOf(s.pts));
  L.spaces.forEach((s, i) => {
    const b = bounds[i];
    const below = L.spaces.some((o, j) => j !== i && o.y < s.y - SIG_MAX_CLIMB && bounds[j].minX < b.maxX && bounds[j].maxX > b.minX && bounds[j].minZ < b.maxZ && bounds[j].maxZ > b.minZ);
    if (below) col.addSolid(s.pts, s.y - 0.5, s.y - 0.3, `slab:${s.id}`);
  });
  // stair balustrades
  for (const st of L.stairs) {
    const nx = -st.dir[1], nz = st.dir[0], hw = st.width / 2, t = 0.2;
    const lo = Math.min(st.baseY, st.topY) - 0.1, hi = Math.max(st.baseY, st.topY) + 1.0;
    const sides: number[] = st.rails === 'both' ? [1, -1] : st.rails === 'left' ? [1] : st.rails === 'right' ? [-1] : [];
    for (const sg of sides) {
      const o0 = hw * sg, o1 = (hw + t) * sg;
      const P = (u: number, o: number): Vec2 => [st.start[0] + st.dir[0] * u + nx * o, st.start[1] + st.dir[1] * u + nz * o];
      col.addSolid([P(0, o0), P(st.length, o0), P(st.length, o1), P(0, o1)], lo, hi, `stairrail:${st.id}`);
    }
  }
  // the mass under a flight: nobody walks under / into a stair from behind or below. Each tread's
  // block stops 0.6 m under its tread, so a player on the flight (risers <= 0.25) never touches it.
  for (const st of L.stairs) {
    const lo = Math.min(st.baseY, st.topY), nx = -st.dir[1], nz = st.dir[0], hw = st.width / 2 - 0.02;
    const n = st.kind === 'ramp' ? Math.max(1, Math.ceil(st.length / 0.3)) : st.steps, run = st.length / n;
    for (let i = 0; i < n; i++) {
      const h = stairHeightAt(st, (i + 0.5) * run);
      if (h - lo <= 0.6) continue;
      const P = (u: number, o: number): Vec2 => [st.start[0] + st.dir[0] * u + nx * o, st.start[1] + st.dir[1] * u + nz * o];
      col.addSolid([P(i * run, -hw), P((i + 1) * run, -hw), P((i + 1) * run, hw), P(i * run, hw)], lo - 0.1, h - 0.6, `understair:${st.id}`);
    }
  }
  for (const s of L.solids) col.addSolid(s.pts, s.bottom, s.top, `part:${s.tag}:${s.space}`);
  // the closed leaves of every door out of the building: its cut leaves the wall open, and nothing is modelled beyond
  // it — without this the orbit camera of a player just inside swings out through the doorway and looks at the back
  // of the door, and a player could walk out of the model
  const byId = new Map(L.spaces.map((s) => [s.id, s]));
  for (const e of L.entrances) {
    const s = byId.get(e.space);
    if (!s) continue;
    const [ix, iz] = e.inward, ux = -iz, uz = ix, hw = e.width / 2, t = s.wallT;
    const P = (u: number, o: number): Vec2 => [e.at[0] + ux * u + ix * o, e.at[1] + uz * u + iz * o];
    col.addSolid([P(-hw, 0), P(hw, 0), P(hw, t), P(-hw, t)], e.y - 0.1, e.y + s.height, `entrance:${s.id}`);
  }
  return col;
}

// ------------------------------------------------------------------ navigation grid
export const NAV_CELL = 0.35;
/** Clearance radius used for reachability (a hair under the player's radius). */
export const NAV_RADIUS = PLAYER_RADIUS - 0.04;

export class NavGrid {
  readonly minX: number; readonly minZ: number; readonly nx: number; readonly nz: number;
  /** Nodes of cell c are cellStart[c] .. cellStart[c+1]-1, sorted by height. */
  readonly cellStart: Int32Array;
  readonly h: Float32Array;
  readonly surf: Int32Array;
  readonly free: Uint8Array;
  private adj: { start: Int32Array; list: Int32Array } | null = null;
  private radj: { start: Int32Array; list: Int32Array } | null = null;

  constructor(readonly index: SurfaceIndex, collider: SignatureCollider, readonly cell = NAV_CELL) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const s of index.surfaces) { minX = Math.min(minX, s.bounds.minX); maxX = Math.max(maxX, s.bounds.maxX); minZ = Math.min(minZ, s.bounds.minZ); maxZ = Math.max(maxZ, s.bounds.maxZ); }
    if (!Number.isFinite(minX)) { minX = maxX = minZ = maxZ = 0; }
    this.minX = minX; this.minZ = minZ;
    this.nx = Math.max(1, Math.ceil((maxX - minX) / cell)); this.nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
    const start = new Int32Array(this.nx * this.nz + 1), hs: number[] = [], ss: number[] = [], fr: number[] = [];
    const tmp: Surface[] = [], p = { x: 0, z: 0 };
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      const c = j * this.nx + i, x = minX + (i + 0.5) * cell, z = minZ + (j + 0.5) * cell;
      start[c] = hs.length;
      const here = index.at(x, z, tmp).map((s) => ({ s, h: s.height(x, z) })).sort((a, b) => a.h - b.h);
      let last = -Infinity;
      for (const { s, h } of here) {
        if (h - last < 0.05) { // same level from two outlines: keep the first (one node)
          continue;
        }
        last = h;
        hs.push(h); ss.push(s.index + (s.kind === 'stair' ? 1 << 20 : 0));
        p.x = x; p.z = z;
        fr.push(collider.resolveCircle(p, NAV_RADIUS, h + 0.02) ? 0 : 1);
      }
    }
    start[this.nx * this.nz] = hs.length;
    this.cellStart = start; this.h = Float32Array.from(hs); this.surf = Int32Array.from(ss); this.free = Uint8Array.from(fr);
  }

  get nodeCount(): number { return this.h.length; }
  cellOf(node: number): number {
    let lo = 0, hi = this.nx * this.nz - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.cellStart[m] <= node) lo = m; else hi = m - 1; }
    return lo;
  }
  pos(node: number): { x: number; y: number; z: number } {
    const c = this.cellOf(node), i = c % this.nx, j = (c - i) / this.nx;
    return { x: this.minX + (i + 0.5) * this.cell, y: this.h[node], z: this.minZ + (j + 0.5) * this.cell };
  }
  /** Surface of a node: ['space' | 'stair', index]. */
  surfaceOf(node: number): ['space' | 'stair', number] { const v = this.surf[node]; return v >= 1 << 20 ? ['stair', v - (1 << 20)] : ['space', v]; }

  private cellAt(x: number, z: number): number {
    const i = Math.floor((x - this.minX) / this.cell), j = Math.floor((z - this.minZ) / this.cell);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }

  /** Node for a player standing at (x, z) with feet at y (the ground rule), or -1. */
  nodeAt(x: number, z: number, y: number): number {
    const c = this.cellAt(x, z);
    if (c < 0) return -1;
    let best = -1;
    for (let k = this.cellStart[c]; k < this.cellStart[c + 1]; k++) if (this.h[k] <= y + SIG_MAX_CLIMB + 1e-4) best = k;
    if (best < 0 && this.cellStart[c + 1] > this.cellStart[c]) best = this.cellStart[c]; // below every surface: take the lowest
    return best;
  }

  /** Nearest FREE node to a point within `radius` metres, preferring heights close to y. */
  freeNodeNear(x: number, z: number, y: number, radius = 0.8): number {
    let best = -1, bestD = Infinity;
    const r = Math.ceil(radius / this.cell);
    const ci = Math.floor((x - this.minX) / this.cell), cj = Math.floor((z - this.minZ) / this.cell);
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) continue;
      const c = j * this.nx + i, cx = this.minX + (i + 0.5) * this.cell, cz = this.minZ + (j + 0.5) * this.cell;
      const dd = Math.hypot(cx - x, cz - z);
      if (dd > radius) continue;
      for (let k = this.cellStart[c]; k < this.cellStart[c + 1]; k++) {
        if (!this.free[k]) continue;
        const d = dd + Math.abs(this.h[k] - y) * 2;
        if (d < bestD) { bestD = d; best = k; }
      }
    }
    return best;
  }

  /** Forward adjacency (4-neighbour, the game's step rule: up to MAX_CLIMB, any drop). */
  private forward(): { start: Int32Array; list: Int32Array } {
    if (this.adj) return this.adj;
    const n = this.nodeCount, start = new Int32Array(n + 1), list: number[] = [];
    const { nx, nz, cellStart, h, free } = this;
    for (let c = 0; c < nx * nz; c++) {
      const i = c % nx, j = (c - i) / nx;
      for (let a = cellStart[c]; a < cellStart[c + 1]; a++) {
        start[a] = list.length;
        if (!free[a]) continue;
        const lim = h[a] + SIG_MAX_CLIMB + 1e-4;
        for (const [di, dj] of NB) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
          const cc = jj * nx + ii;
          let t = -1;
          for (let k = cellStart[cc]; k < cellStart[cc + 1]; k++) if (h[k] <= lim) t = k;
          if (t >= 0 && free[t]) list.push(t);
        }
      }
    }
    start[n] = list.length;
    this.adj = { start, list: Int32Array.from(list) };
    return this.adj;
  }

  private reverse(): { start: Int32Array; list: Int32Array } {
    if (this.radj) return this.radj;
    const f = this.forward(), n = this.nodeCount, count = new Int32Array(n + 1);
    for (let k = 0; k < f.list.length; k++) count[f.list[k] + 1]++;
    for (let i = 0; i < n; i++) count[i + 1] += count[i];
    const start = count.slice(), fill = count.slice(0, n), list = new Int32Array(f.list.length);
    for (let a = 0; a < n; a++) for (let k = f.start[a]; k < f.start[a + 1]; k++) list[fill[f.list[k]]++] = a;
    this.radj = { start, list };
    return this.radj;
  }

  /**
   * Breadth-first distances (in steps) from `sources`; forward = where you can walk TO from them,
   * reverse = which nodes can walk to them. Unreached = -1.
   */
  bfs(sources: number[], reverse = false): Int32Array {
    const g = reverse ? this.reverse() : this.forward(), dist = new Int32Array(this.nodeCount).fill(-1), q = new Int32Array(this.nodeCount);
    let head = 0, tail = 0;
    for (const s of sources) if (s >= 0 && dist[s] < 0) { dist[s] = 0; q[tail++] = s; }
    while (head < tail) {
      const a = q[head++];
      for (let k = g.start[a]; k < g.start[a + 1]; k++) { const b = g.list[k]; if (dist[b] < 0) { dist[b] = dist[a] + 1; q[tail++] = b; } }
    }
    return dist;
  }

  /**
   * Follow a distance field (from bfs(targets, true)) downhill from `node` for up to `steps`
   * cells; returns the node reached (the next guidance point).
   */
  descend(dist: Int32Array, node: number, steps: number): number {
    const f = this.forward();
    let cur = node;
    for (let s = 0; s < steps; s++) {
      if (dist[cur] <= 0) break;
      let next = -1;
      for (let k = f.start[cur]; k < f.start[cur + 1]; k++) { const b = f.list[k]; if (dist[b] >= 0 && dist[b] < dist[cur] && (next < 0 || dist[b] < dist[next])) next = b; }
      if (next < 0) break;
      cur = next;
    }
    return cur;
  }
}
const NB: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Space whose outline contains the point at the given level (helper for tests / tools). */
export function spaceContaining(L: SignatureLayout, x: number, z: number, y: number): SpaceRec | undefined {
  let best: SpaceRec | undefined;
  for (const s of L.spaces) if (inPoly(x, z, s.pts) && spaceHeightAt(s, x, z) <= y + SIG_MAX_CLIMB && (!best || s.y > best.y)) best = s;
  return best;
}

/** Everything the game and the validator derive from a layout. */
export interface SignatureWorld { surfaces: SurfaceIndex; collider: SignatureCollider; nav: NavGrid }

export function buildWorld(L: SignatureLayout, cell = NAV_CELL): SignatureWorld {
  const surfaces = new SurfaceIndex(buildSurfaces(L)), collider = buildCollider(L);
  return { surfaces, collider, nav: new NavGrid(surfaces, collider, cell) };
}
