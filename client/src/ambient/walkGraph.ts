// Pure graph construction + pathing over Zone polylines (no three.js, no DOM).
//  * BuildingIndex  - "is this point inside a building footprint" on a coarse grid.
//  * PolyGraph      - welded, subdivided polyline network in CSR form (walk paths or roads) with
//                     connected components, a node grid for nearest/ring queries and an A* that
//                     allocates nothing per query.
//  * buildWalkGraph - Zone.paths minus everything inside a footprint, plus named destinations
//                     (building doors, benches, cafes, bus stops) snapped to it.

import type { Building, BusStop, Poi, Polyline, XZ, Zone } from '../../../shared/types.ts';

// ---------------------------------------------------------------- buildings

function pointInRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** A footprint blocks walking when it stands on the ground: roofs/canopies and raised parts (bridges) do not. */
export function isGroundBuilding(b: Building): boolean {
  return b.kind !== 'roof' && (b.minHeight ?? 0) < 2.5 && b.footprint.length >= 3;
}

export class BuildingIndex {
  private readonly cell: number;
  private readonly minX: number; private readonly minZ: number;
  private readonly nx: number; private readonly nz: number;
  private readonly cellStart: Int32Array;
  private readonly cellItems: Int32Array;
  readonly buildings: Building[];

  constructor(buildings: readonly Building[], cell = 32) {
    this.buildings = buildings.filter(isGroundBuilding);
    this.cell = cell;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    const boxes: number[] = [];
    for (const b of this.buildings) {
      let a = Infinity, c = Infinity, d = -Infinity, e = -Infinity;
      for (const p of b.footprint) { if (p[0] < a) a = p[0]; if (p[0] > d) d = p[0]; if (p[1] < c) c = p[1]; if (p[1] > e) e = p[1]; }
      boxes.push(a, c, d, e);
      if (a < minX) minX = a; if (c < minZ) minZ = c; if (d > maxX) maxX = d; if (e > maxZ) maxZ = e;
    }
    if (!this.buildings.length) { minX = minZ = 0; maxX = maxZ = 1; }
    this.minX = minX; this.minZ = minZ;
    this.nx = Math.max(1, Math.ceil((maxX - minX) / cell)); this.nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
    const counts = new Int32Array(this.nx * this.nz + 1);
    const each = (fn: (c: number, i: number) => void): void => {
      for (let i = 0; i < this.buildings.length; i++) {
        const x0 = this.cx(boxes[i * 4]), z0 = this.cz(boxes[i * 4 + 1]), x1 = this.cx(boxes[i * 4 + 2]), z1 = this.cz(boxes[i * 4 + 3]);
        for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) fn(z * this.nx + x, i);
      }
    };
    each((c) => { counts[c + 1]++; });
    for (let i = 0; i < this.nx * this.nz; i++) counts[i + 1] += counts[i];
    this.cellStart = counts.slice();
    this.cellItems = new Int32Array(counts[this.nx * this.nz]);
    const fill = counts.slice(0, this.nx * this.nz);
    each((c, i) => { this.cellItems[fill[c]++] = i; });
  }

  private cx(x: number): number { return Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.minX) / this.cell))); }
  private cz(z: number): number { return Math.min(this.nz - 1, Math.max(0, Math.floor((z - this.minZ) / this.cell))); }

  /** Index into `buildings` of the footprint containing the point (courtyard holes excluded), or -1. */
  buildingAt(x: number, z: number): number {
    if (x < this.minX || z < this.minZ || x > this.minX + this.nx * this.cell || z > this.minZ + this.nz * this.cell) return -1;
    const c = this.cz(z) * this.nx + this.cx(x);
    for (let k = this.cellStart[c]; k < this.cellStart[c + 1]; k++) {
      const b = this.buildings[this.cellItems[k]];
      if (!pointInRing(x, z, b.footprint)) continue;
      let hole = false;
      if (b.holes) for (const h of b.holes) if (pointInRing(x, z, h)) { hole = true; break; }
      if (!hole) return this.cellItems[k];
    }
    return -1;
  }
  inside(x: number, z: number): boolean { return this.buildingAt(x, z) >= 0; }
}

// ---------------------------------------------------------------- polyline graph

export interface PolyGraphOptions {
  /** Longer segments are subdivided so that nodes are at most this far apart (metres). */
  maxSeg: number;
  /** Points closer than this are welded into one node (metres). */
  weld?: number;
  /** Nodes for which this returns true are dropped (and every edge sample that hits one). */
  reject?: (x: number, z: number) => boolean;
  /** Cost multiplier per polyline (default 1), e.g. steps are slower. <= 0 skips the polyline. */
  cost?: (p: Polyline) => number;
}

export class PolyGraph {
  nodeCount = 0;
  x: Float32Array = new Float32Array(0);
  z: Float32Array = new Float32Array(0);
  /** CSR adjacency: neighbours of n are adjNode[adjStart[n] .. adjStart[n+1]). */
  adjStart: Int32Array = new Int32Array(1);
  adjNode: Int32Array = new Int32Array(0);
  adjLen: Float32Array = new Float32Array(0);
  adjCost: Float32Array = new Float32Array(0);
  /** Width of the polyline the edge came from (metres). */
  adjWidth: Float32Array = new Float32Array(0);
  /** Component id per node; 0 is the largest component (by node count). */
  comp: Int32Array = new Int32Array(0);
  /** Node count per component, descending. */
  compSize: number[] = [];

  // node grid
  private cell = 16; private gx0 = 0; private gz0 = 0; private gnx = 1; private gnz = 1;
  private gridStart: Int32Array = new Int32Array(2);
  private gridItems: Int32Array = new Int32Array(0);

  // A* scratch
  private gScore: Float32Array = new Float32Array(0);
  private came: Int32Array = new Int32Array(0);
  private stamp: Int32Array = new Int32Array(0);
  private closed: Int32Array = new Int32Array(0);
  private heapNode: Int32Array = new Int32Array(0);
  private heapKey: Float32Array = new Float32Array(0);
  private epoch = 0;

  static build(polylines: readonly Polyline[], o: PolyGraphOptions): PolyGraph {
    const g = new PolyGraph();
    const weld = o.weld ?? 0.15;
    const ids = new Map<string, number>();
    const xs: number[] = [], zs: number[] = [];
    const ea: number[] = [], eb: number[] = [], el: number[] = [], ec: number[] = [], ew: number[] = [];
    const edgeSeen = new Set<number>();
    const nodeOf = (x0: number, z0: number): number => {
      // test the coordinates exactly as they are stored (Float32), so a point on a wall cannot flip sides later
      const x = Math.fround(x0), z = Math.fround(z0);
      if (o.reject && o.reject(x, z)) return -1;
      const key = Math.round(x / weld) + ',' + Math.round(z / weld);
      let id = ids.get(key);
      if (id === undefined) { id = xs.length; ids.set(key, id); xs.push(x); zs.push(z); }
      return id;
    };
    for (const p of polylines) {
      const cost = o.cost ? o.cost(p) : 1;
      if (cost <= 0 || p.points.length < 2) continue;
      for (let i = 1; i < p.points.length; i++) {
        const ax = p.points[i - 1][0], az = p.points[i - 1][1], bx = p.points[i][0], bz = p.points[i][1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1e-6) continue;
        const n = Math.max(1, Math.ceil(len / o.maxSeg));
        let prev = nodeOf(ax, az);
        for (let k = 1; k <= n; k++) {
          const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const cur = nodeOf(x, z);
          if (prev >= 0 && cur >= 0 && prev !== cur) {
            // reject edges that clip a footprint between their end points
            let ok = true;
            if (o.reject) {
              const px = xs[prev], pz = zs[prev];
              const m = Math.max(2, Math.ceil(Math.hypot(x - px, z - pz)));   // one sample per metre
              for (let s = 1; s < m && ok; s++) if (o.reject(px + ((x - px) * s) / m, pz + ((z - pz) * s) / m)) ok = false;
            }
            const lo = Math.min(prev, cur), hi = Math.max(prev, cur), key = lo * 1048576 + hi;
            if (ok && !edgeSeen.has(key)) {
              edgeSeen.add(key);
              const l = Math.hypot(x - xs[prev], z - zs[prev]);
              ea.push(prev); eb.push(cur); el.push(l); ec.push(l * cost); ew.push(p.width);
            }
          }
          prev = cur;
        }
      }
    }
    g.finish(xs, zs, ea, eb, el, ec, ew);
    return g;
  }

  /** Add extra nodes/edges (door connectors) to an already built graph by rebuilding its tables. */
  private finish(xs: number[], zs: number[], ea: number[], eb: number[], el: number[], ec: number[], ew: number[]): void {
    const n = xs.length;
    this.nodeCount = n;
    this.x = Float32Array.from(xs); this.z = Float32Array.from(zs);
    const start = new Int32Array(n + 1);
    for (let i = 0; i < ea.length; i++) { start[ea[i] + 1]++; start[eb[i] + 1]++; }
    for (let i = 0; i < n; i++) start[i + 1] += start[i];
    const m = ea.length * 2;
    this.adjStart = start; this.adjNode = new Int32Array(m); this.adjLen = new Float32Array(m);
    this.adjCost = new Float32Array(m); this.adjWidth = new Float32Array(m);
    const fill = start.slice(0, n);
    for (let i = 0; i < ea.length; i++) {
      let k = fill[ea[i]]++; this.adjNode[k] = eb[i]; this.adjLen[k] = el[i]; this.adjCost[k] = ec[i]; this.adjWidth[k] = ew[i];
      k = fill[eb[i]]++; this.adjNode[k] = ea[i]; this.adjLen[k] = el[i]; this.adjCost[k] = ec[i]; this.adjWidth[k] = ew[i];
    }
    this.edges = { ea, eb, el, ec, ew };
    this.components();
    this.buildGrid();
    this.gScore = new Float32Array(n); this.came = new Int32Array(n); this.stamp = new Int32Array(n); this.closed = new Int32Array(n);
    this.heapNode = new Int32Array(m + 2); this.heapKey = new Float32Array(m + 2);
    this.epoch = 0;
  }
  private edges: { ea: number[]; eb: number[]; el: number[]; ec: number[]; ew: number[] } = { ea: [], eb: [], el: [], ec: [], ew: [] };

  /** Append a node joined to `to` by one edge (build time only; rebuilds the tables). Returns the new node id. */
  addSpur(x: number, z: number, to: number, width: number): number {
    const xs = Array.from(this.x), zs = Array.from(this.z), e = this.edges;
    const id = xs.length; xs.push(x); zs.push(z);
    const l = Math.hypot(x - this.x[to], z - this.z[to]);
    e.ea.push(to); e.eb.push(id); e.el.push(l); e.ec.push(l); e.ew.push(width);
    this.finish(xs, zs, e.ea, e.eb, e.el, e.ec, e.ew);
    return id;
  }
  /** Batch version of addSpur: spurs[i] = [x, z, toNode, width]; returns the new node ids. */
  addSpurs(spurs: readonly (readonly [number, number, number, number])[]): number[] {
    const xs = Array.from(this.x), zs = Array.from(this.z), e = this.edges, out: number[] = [];
    for (const s of spurs) {
      const id = xs.length; xs.push(s[0]); zs.push(s[1]);
      const l = Math.hypot(s[0] - this.x[s[2]], s[1] - this.z[s[2]]);
      e.ea.push(s[2]); e.eb.push(id); e.el.push(l); e.ec.push(l); e.ew.push(s[3]);
      out.push(id);
    }
    if (spurs.length) this.finish(xs, zs, e.ea, e.eb, e.el, e.ec, e.ew);
    return out;
  }

  private components(): void {
    const n = this.nodeCount, raw = new Int32Array(n).fill(-1), sizes: number[] = [], stack: number[] = [];
    for (let s = 0; s < n; s++) {
      if (raw[s] >= 0) continue;
      const id = sizes.length; let size = 0;
      raw[s] = id; stack.push(s);
      while (stack.length) {
        const u = stack.pop() as number; size++;
        for (let k = this.adjStart[u]; k < this.adjStart[u + 1]; k++) { const v = this.adjNode[k]; if (raw[v] < 0) { raw[v] = id; stack.push(v); } }
      }
      sizes.push(size);
    }
    const order = sizes.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a]);
    const remap = new Int32Array(sizes.length);
    order.forEach((old, rank) => { remap[old] = rank; });
    this.comp = new Int32Array(n);
    for (let i = 0; i < n; i++) this.comp[i] = remap[raw[i]];
    this.compSize = order.map((i) => sizes[i]);
  }

  private buildGrid(): void {
    const n = this.nodeCount;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) { const x = this.x[i], z = this.z[i]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
    if (!n) { minX = minZ = 0; maxX = maxZ = 1; }
    this.gx0 = minX; this.gz0 = minZ;
    this.gnx = Math.max(1, Math.floor((maxX - minX) / this.cell) + 1); this.gnz = Math.max(1, Math.floor((maxZ - minZ) / this.cell) + 1);
    const start = new Int32Array(this.gnx * this.gnz + 1);
    for (let i = 0; i < n; i++) start[this.cellOf(this.x[i], this.z[i]) + 1]++;
    for (let i = 0; i < this.gnx * this.gnz; i++) start[i + 1] += start[i];
    const fill = start.slice(0, this.gnx * this.gnz);
    this.gridItems = new Int32Array(n);
    for (let i = 0; i < n; i++) this.gridItems[fill[this.cellOf(this.x[i], this.z[i])]++] = i;
    this.gridStart = start;
  }
  private cellOf(x: number, z: number): number {
    const cx = Math.min(this.gnx - 1, Math.max(0, Math.floor((x - this.gx0) / this.cell)));
    const cz = Math.min(this.gnz - 1, Math.max(0, Math.floor((z - this.gz0) / this.cell)));
    return cz * this.gnx + cx;
  }

  /** Nearest node within maxDist (metres), optionally restricted to components of at least minComp nodes. -1 if none. */
  nearest(x: number, z: number, maxDist: number, minComp = 0): number {
    const r = Math.ceil(maxDist / this.cell);
    const cx = Math.floor((x - this.gx0) / this.cell), cz = Math.floor((z - this.gz0) / this.cell);
    let best = -1, bd = maxDist * maxDist;
    for (let dz = -r; dz <= r; dz++) {
      const zz = cz + dz; if (zz < 0 || zz >= this.gnz) continue;
      for (let dx = -r; dx <= r; dx++) {
        const xx = cx + dx; if (xx < 0 || xx >= this.gnx) continue;
        const c = zz * this.gnx + xx;
        for (let k = this.gridStart[c]; k < this.gridStart[c + 1]; k++) {
          const i = this.gridItems[k];
          if (minComp && this.compSize[this.comp[i]] < minComp) continue;
          const d = (this.x[i] - x) * (this.x[i] - x) + (this.z[i] - z) * (this.z[i] - z);
          if (d < bd) { bd = d; best = i; }
        }
      }
    }
    return best;
  }

  /** Total length of all edges (metres). */
  totalLength(): number { let s = 0; for (let i = 0; i < this.adjLen.length; i++) s += this.adjLen[i]; return s / 2; }

  /** Width of the edge a-b (0 when not adjacent). */
  edgeWidth(a: number, b: number): number {
    for (let k = this.adjStart[a]; k < this.adjStart[a + 1]; k++) if (this.adjNode[k] === b) return this.adjWidth[k];
    return 0;
  }

  /**
   * A* from `from` to `to`. Writes the node sequence (including both ends) into `out` and returns
   * its length; 0 when unreachable. A route longer than `out` is truncated to its first out.length
   * nodes (the walker then simply re-plans from there). No allocations.
   * `maxExpand` caps the number of nodes the search may settle (0 when exceeded): per-frame callers
   * use it to bound the cost of a query whose only route is a huge detour; `greed` > 1 weights the
   * heuristic (faster, routes at most that factor longer than the shortest).
   */
  findPath(from: number, to: number, out: Int32Array, outOffset = 0, maxLen = out.length - outOffset, maxExpand = Infinity, greed = 1): number {
    if (from < 0 || to < 0 || from >= this.nodeCount || to >= this.nodeCount) return 0;
    if (this.comp[from] !== this.comp[to]) return 0;
    if (from === to) { out[outOffset] = from; return 1; }
    const ep = ++this.epoch, tx = this.x[to], tz = this.z[to];
    const hn = this.heapNode, hk = this.heapKey;
    let size = 0;
    this.stamp[from] = ep; this.gScore[from] = 0; this.came[from] = -1;
    hn[0] = from; hk[0] = Math.hypot(this.x[from] - tx, this.z[from] - tz) * greed; size = 1;
    let found = false, settled = 0;
    while (size > 0) {
      const u = hn[0];
      // pop
      size--;
      if (size > 0) {
        const node = hn[size], key = hk[size]; let i = 0;
        for (;;) {
          let c = i * 2 + 1; if (c >= size) break;
          if (c + 1 < size && hk[c + 1] < hk[c]) c++;
          if (hk[c] >= key) break;
          hn[i] = hn[c]; hk[i] = hk[c]; i = c;
        }
        hn[i] = node; hk[i] = key;
      }
      if (this.closed[u] === ep) continue;
      this.closed[u] = ep;
      if (u === to) { found = true; break; }
      if (++settled > maxExpand) break;
      const gu = this.gScore[u];
      for (let k = this.adjStart[u]; k < this.adjStart[u + 1]; k++) {
        const v = this.adjNode[k];
        if (this.closed[v] === ep) continue;
        const g = gu + this.adjCost[k];
        if (this.stamp[v] !== ep || g < this.gScore[v]) {
          this.stamp[v] = ep; this.gScore[v] = g; this.came[v] = u;
          if (size < hn.length) {
            // heap push, inlined so that a query allocates nothing (no closure)
            const key = g + Math.hypot(this.x[v] - tx, this.z[v] - tz) * greed;
            let i = size++;
            while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= key) break; hn[i] = hn[p]; hk[i] = hk[p]; i = p; }
            hn[i] = v; hk[i] = key;
          }
        }
      }
    }
    this.lastSettled = settled;
    if (!found) return 0;
    let len = 0;
    for (let n = to; n >= 0; n = this.came[n]) len++;
    let i = len - 1;
    for (let n = to; n >= 0; n = this.came[n], i--) if (i < maxLen) out[outOffset + i] = n;
    return Math.min(len, maxLen);
  }

  /** Nodes settled by the last findPath (cost measure for tests / tuning). */
  lastSettled = 0;

  /** Graph distance of the last successful findPath target (cost units = metres x cost factor). */
  lastCost(to: number): number { return this.gScore[to]; }
}

// ---------------------------------------------------------------- walk graph

export type WalkDestKind = 'classroom' | 'building' | 'bench' | 'cafe' | 'stop';
export interface WalkDest {
  kind: WalkDestKind;
  name: string;
  /** Graph node the destination hangs off (a door spur node for buildings with a clear doorstep). */
  node: number;
  /** Where the walker ends up: door node / bench position (never inside a footprint). */
  x: number; z: number;
}

export interface WalkGraph {
  graph: PolyGraph;
  buildings: BuildingIndex;
  dests: WalkDest[];
  /** Components smaller than this are never used for spawning or trips. */
  minComp: number;
}

export interface WalkGraphOptions {
  maxSeg?: number; minComp?: number;
  /** Which buildings have a door walkers can head for (the game passes THE ENTERABLE RULE, data/campus.ts). Default: every named / coded one. */
  hasDoor?: (b: Building) => boolean;
}

const SIT_POIS = new Set(['bench', 'picnic_table', 'outdoor_seating']);
const CAFE_POIS = new Set(['cafe', 'fast_food', 'restaurant', 'food_court']);

export function buildWalkGraph(
  zone: Pick<Zone, 'paths' | 'buildings'> & { busStops?: BusStop[] },
  pois: readonly Poi[] = [],
  opts: WalkGraphOptions = {},
): WalkGraph {
  const buildings = new BuildingIndex(zone.buildings);
  const graph = PolyGraph.build(zone.paths, {
    maxSeg: opts.maxSeg ?? 10,
    reject: (x, z) => buildings.inside(x, z),
    cost: (p) => (p.kind === 'steps' ? 1.5 : p.kind === 'track' ? 0 : 1),
  });
  const minComp = opts.minComp ?? 40;
  const dests: WalkDest[] = [];

  // Doors: a spur from the nearest path node to a doorstep just outside the footprint, when the
  // straight line between them is clear; otherwise the walker simply ends at the path node.
  const spurs: [number, number, number, number][] = [];
  const pending: { kind: WalkDestKind; name: string; node: number; spur: number }[] = [];
  for (const b of zone.buildings) {
    if (!(b.name || b.code) || !b.entrances.length || b.kind === 'part') continue;
    if (opts.hasDoor && !opts.hasDoor(b)) continue; // exterior only: nobody walks up to a wall
    const e = b.entrances[0];
    let dx = e[0] - b.centroid[0], dz = e[1] - b.centroid[1];
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const sx = e[0] + dx * 1.2, sz = e[1] + dz * 1.2;
    const node = graph.nearest(sx, sz, 30, minComp);
    if (node < 0) continue;
    let clear = !buildings.inside(sx, sz);
    for (let s = 1; s < 40 && clear; s++) {
      const t = s / 40;
      if (buildings.inside(sx + (graph.x[node] - sx) * t, sz + (graph.z[node] - sz) * t)) clear = false;
    }
    const kind: WalkDestKind = b.code || b.kind === 'university' ? 'classroom' : 'building';
    const name = b.name ?? (b.code as string);
    if (clear && Math.hypot(sx - graph.x[node], sz - graph.z[node]) > 1.5) {
      pending.push({ kind, name, node, spur: spurs.length });
      spurs.push([sx, sz, node, 2]);
    } else {
      pending.push({ kind, name, node, spur: -1 });
    }
  }
  const spurIds = graph.addSpurs(spurs);
  for (const p of pending) {
    const node = p.spur >= 0 ? spurIds[p.spur] : p.node;
    dests.push({ kind: p.kind, name: p.name, node, x: graph.x[node], z: graph.z[node] });
  }

  for (const poi of pois) {
    const sit = SIT_POIS.has(poi.kind), cafe = CAFE_POIS.has(poi.kind);
    if (!sit && !cafe) continue;
    const node = graph.nearest(poi.pos[0], poi.pos[1], sit ? 12 : 25, minComp);
    if (node < 0) continue;
    if (sit && !buildings.inside(poi.pos[0], poi.pos[1])) {
      dests.push({ kind: 'bench', name: poi.name ?? poi.kind, node, x: poi.pos[0], z: poi.pos[1] });
    } else {
      dests.push({ kind: 'cafe', name: poi.name ?? poi.kind, node, x: graph.x[node], z: graph.z[node] });
    }
  }
  for (const s of zone.busStops ?? []) {
    const node = graph.nearest(s.pos[0], s.pos[1], 20, minComp);
    if (node >= 0) dests.push({ kind: 'stop', name: s.name, node, x: graph.x[node], z: graph.z[node] });
  }
  return { graph, buildings, dests, minComp };
}
