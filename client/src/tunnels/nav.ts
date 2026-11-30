// Navigation helpers over the tunnel graph (pure): shortest paths, nearest exits, "where am I",
// "which building is above me".

import type { Building, TunnelNode, XZ } from '../../../shared/types.ts';
import { pointInPolygon } from '../core/math.ts';
import type { TunnelLayout } from './layout.ts';

export interface TunnelPath {
  /** Node ids from start to goal (inclusive). */
  nodes: string[];
  /** Segment ids walked, nodes.length - 1 entries. */
  segments: string[];
  /** Metres along the centrelines. */
  length: number;
}

export interface ExitInfo { node: TunnelNode; distance: number; path: TunnelPath; }

export interface TunnelLocation {
  /** Segment the point is in (undefined inside a node box / chamber). */
  segmentId?: string;
  /** Node whose box / room contains the point, else the nearer end node of the segment. */
  nodeId: string;
  inNode: boolean;
  floorY: number;
}

interface Edge { to: number; seg: number; len: number; }

export type BuildingLocator = (x: number, z: number) => Building | null;

/** Point-in-footprint lookup over a zone's buildings (uniform grid; build once). */
export function makeBuildingLocator(buildings: readonly Building[], cell = 48): BuildingLocator {
  const cells = new Map<string, Building[]>();
  for (const b of buildings) {
    if (b.minHeight && b.minHeight > 0) continue; // building parts floating above ground
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of b.footprint) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    for (let cx = Math.floor(minX / cell); cx <= Math.floor(maxX / cell); cx++) {
      for (let cz = Math.floor(minZ / cell); cz <= Math.floor(maxZ / cell); cz++) {
        const k = `${cx},${cz}`, list = cells.get(k);
        if (list) list.push(b); else cells.set(k, [b]);
      }
    }
  }
  return (x, z) => {
    const list = cells.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`);
    if (!list) return null;
    let best: Building | null = null;
    for (const b of list) {
      if (!pointInPolygon(x, z, b.footprint, b.holes)) continue;
      if (!best || (b.name && !best.name)) best = b; // prefer named buildings over anonymous parts
    }
    return best;
  };
}

export class TunnelNav {
  private adj: Edge[][];
  private accessIdx: number[] = [];

  constructor(readonly layout: TunnelLayout, private buildings?: BuildingLocator) {
    this.adj = layout.nodes.map(() => []);
    for (const s of layout.segs) {
      this.adj[s.a].push({ to: s.b, seg: s.index, len: s.seg.length });
      this.adj[s.b].push({ to: s.a, seg: s.index, len: s.seg.length });
    }
    layout.nodes.forEach((n, i) => { if (n.node.kind === 'access') this.accessIdx.push(i); });
  }

  /** Ids of all access nodes (exits). */
  get exits(): string[] { return this.accessIdx.map((i) => this.layout.nodes[i].node.id); }

  /** Dijkstra from one node. blocked = node index that may not be passed through; firstSeg = forced first edge. */
  private dijkstra(from: number, blocked = -1, firstSeg = -1): { dist: Float64Array; prev: Int32Array; prevSeg: Int32Array } {
    const n = this.adj.length;
    const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), prevSeg = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    dist[from] = 0;
    for (;;) {
      let u = -1, best = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
      if (u < 0) break;
      done[u] = 1;
      if (u === blocked && u !== from) continue;
      for (const e of this.adj[u]) {
        if (u === from && firstSeg >= 0 && e.seg !== firstSeg) continue;
        if (e.to === blocked) continue;
        const d = dist[u] + e.len;
        if (d < dist[e.to]) { dist[e.to] = d; prev[e.to] = u; prevSeg[e.to] = e.seg; }
      }
    }
    return { dist, prev, prevSeg };
  }

  private trace(r: { dist: Float64Array; prev: Int32Array; prevSeg: Int32Array }, to: number): TunnelPath {
    const nodes: string[] = [], segments: string[] = [];
    for (let u = to; u >= 0; u = r.prev[u]) {
      nodes.push(this.layout.nodes[u].node.id);
      if (r.prevSeg[u] >= 0) segments.push(this.layout.segs[r.prevSeg[u]].seg.id);
    }
    nodes.reverse(); segments.reverse();
    return { nodes, segments, length: r.dist[to] };
  }

  /** Shortest path between two nodes along the tunnels, or null when not connected / unknown ids. */
  shortestPath(fromId: string, toId: string): TunnelPath | null {
    const a = this.layout.nodeIndex.get(fromId), b = this.layout.nodeIndex.get(toId);
    if (a === undefined || b === undefined) return null;
    const r = this.dijkstra(a);
    return Number.isFinite(r.dist[b]) ? this.trace(r, b) : null;
  }

  /**
   * Nearest access node from `fromId`. With `viaSegmentId` the route must leave through that segment and may
   * not come back through the start node (what a direction sign at a junction arm should say).
   * The start node itself is never returned when `viaSegmentId` is given.
   */
  nearestExit(fromId: string, viaSegmentId?: string): ExitInfo | null {
    const a = this.layout.nodeIndex.get(fromId);
    if (a === undefined) return null;
    const via = viaSegmentId === undefined ? -1 : this.layout.segIndex.get(viaSegmentId) ?? -2;
    if (via === -2) return null;
    let r: { dist: Float64Array; prev: Int32Array; prevSeg: Int32Array };
    if (via >= 0) {
      // leave through `via`, never re-enter the start node
      const s = this.layout.segs[via];
      if (s.a !== a && s.b !== a) return null; // that segment does not leave this node
      const other = s.a === a ? s.b : s.a;
      r = this.dijkstra(other, a);
      let best = -1;
      for (const i of this.accessIdx) if (i !== a && (best < 0 || r.dist[i] < r.dist[best])) best = i;
      if (best < 0 || !Number.isFinite(r.dist[best])) return null;
      const tail = this.trace(r, best);
      return {
        node: this.layout.nodes[best].node, distance: tail.length + s.seg.length,
        path: { nodes: [fromId, ...tail.nodes], segments: [s.seg.id, ...tail.segments], length: tail.length + s.seg.length },
      };
    }
    r = this.dijkstra(a);
    let best = -1;
    for (const i of this.accessIdx) if (best < 0 || r.dist[i] < r.dist[best]) best = i;
    if (best < 0 || !Number.isFinite(r.dist[best])) return null;
    return { node: this.layout.nodes[best].node, distance: r.dist[best], path: this.trace(r, best) };
  }

  /** Node nearest to (x, z) in plan (optionally only of some kinds). */
  nearestNode(x: number, z: number, filter?: (n: TunnelNode) => boolean): TunnelNode | null {
    let best: TunnelNode | null = null, bd = Infinity;
    for (const n of this.layout.nodes) {
      if (filter && !filter(n.node)) continue;
      const d = (n.node.pos[0] - x) ** 2 + (n.node.pos[1] - z) ** 2;
      if (d < bd) { bd = d; best = n.node; }
    }
    return best;
  }

  /** Access node whose surface point is nearest to a surface position (for "go down here" prompts). */
  nearestAccessToSurface(x: number, z: number, maxDist = Infinity): TunnelNode | null {
    let best: TunnelNode | null = null, bd = maxDist * maxDist;
    for (const i of this.accessIdx) {
      const n = this.layout.nodes[i].node, sp: XZ = n.surfacePos ?? n.pos;
      const d = (sp[0] - x) ** 2 + (sp[1] - z) ** 2;
      if (d <= bd) { bd = d; best = n; }
    }
    return best;
  }

  /** Access nodes that lead into a given building (basement doors). */
  accessForBuilding(buildingId: string): TunnelNode[] {
    return this.accessIdx.map((i) => this.layout.nodes[i].node).filter((n) => n.buildingId === buildingId);
  }

  /** Where a point is in the network, or null in the void. */
  locate(x: number, z: number, nearY?: number): TunnelLocation | null {
    const p = this.layout.pieceAt(x, z, nearY);
    if (!p) return null;
    const floorY = this.layout.floorAt(x, z, nearY);
    if (p.owner === 'node') return { nodeId: this.layout.nodes[p.index].node.id, inNode: true, floorY };
    const s = this.layout.segs[p.index];
    const a = this.layout.nodes[s.a].node, b = this.layout.nodes[s.b].node;
    const da = (a.pos[0] - x) ** 2 + (a.pos[1] - z) ** 2, db = (b.pos[0] - x) ** 2 + (b.pos[1] - z) ** 2;
    return { segmentId: s.seg.id, nodeId: da <= db ? a.id : b.id, inNode: false, floorY };
  }

  /**
   * Building above a point. Uses real footprints when a BuildingLocator was supplied (world/ucla.json), otherwise
   * falls back to the `buildingId` of an access / chamber node within `fallbackRadius` metres.
   */
  buildingAbove(x: number, z: number, fallbackRadius = 14): { id: string; name?: string } | null {
    if (this.buildings) {
      const b = this.buildings(x, z);
      return b ? { id: b.id, name: b.name } : null;
    }
    const n = this.nearestNode(x, z, (q) => !!q.buildingId);
    if (!n || !n.buildingId) return null;
    if (Math.hypot(n.pos[0] - x, n.pos[1] - z) > fallbackRadius) return null;
    const name = n.label?.replace(/^↑\s*/, '');
    return { id: n.buildingId, name };
  }
}
