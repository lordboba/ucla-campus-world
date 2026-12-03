// Fastest-route A* road pathfinder for the UCLA campus bus system (pure, no three.js).
// Builds a weighted intersection graph directly from Zone.roads (speed-weighted by road kind)
// so a local bus ride physically drives the fastest real-street route between any two stops.
import type { XZ, Zone } from '../../../shared/types.ts';

type Road = Zone['roads'][number];

export interface RoadRoute {
  points: XZ[];
  cum: number[];
  totalMeters: number;
  etaSeconds: number;
  streets: string[];
}

interface Edge {
  to: number;
  dist: number;
  cost: number; // travel time in seconds
  name: string;
}

export interface RoadGraph {
  nodes: XZ[];
  adj: Edge[][];
}

const ROAD_SPEED: Record<string, number> = {
  primary: 20,
  secondary: 19,
  tertiary: 17,
  unclassified: 16,
  residential: 14,
  living_street: 11,
  service: 9,
};

function speedOf(kind: string): number {
  return ROAD_SPEED[kind] ?? 13;
}

/** Builds a road intersection graph from `roads`, snapping nearby endpoints into shared junctions. */
export function buildRoadGraph(roads: readonly Road[]): RoadGraph {
  const nodes: XZ[] = [];
  const adj: Edge[][] = [];
  const buckets = new Map<string, number[]>();
  const CELL = 4;

  const keyOf = (cx: number, cz: number): string => `${cx},${cz}`;
  const getNode = (x: number, z: number): number => {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = buckets.get(keyOf(cx + dx, cz + dz));
        if (!list) continue;
        for (const id of list) {
          const p = nodes[id]!;
          if (Math.hypot(p[0] - x, p[1] - z) <= 3.2) return id;
        }
      }
    }
    const id = nodes.length;
    nodes.push([x, z]);
    adj.push([]);
    const k = keyOf(cx, cz);
    const arr = buckets.get(k);
    if (arr) arr.push(id);
    else buckets.set(k, [id]);
    return id;
  };

  for (const r of roads) {
    const pts = r.points;
    if (!pts || pts.length < 2) continue;
    const spd = speedOf(r.kind);
    const name = r.name ?? '';
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!, b = pts[i + 1]!;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d < 0.2) continue;
      const u = getNode(a[0], a[1]);
      const v = getNode(b[0], b[1]);
      if (u === v) continue;
      const cost = d / spd;
      adj[u]!.push({ to: v, dist: d, cost, name });
      adj[v]!.push({ to: u, dist: d, cost, name });
    }
  }

  return { nodes, adj };
}

function nearestNode(graph: RoadGraph, pos: XZ): number {
  let best = -1, bestD2 = Infinity;
  for (let i = 0; i < graph.nodes.length; i++) {
    if (graph.adj[i]!.length === 0) continue;
    const p = graph.nodes[i]!;
    const dx = p[0] - pos[0], dz = p[1] - pos[1];
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) { bestD2 = d2; best = i; }
  }
  return best;
}

/** Computes cumulative arc-length table for a polyline. */
function makeRoute(points: XZ[], streets: string[], cruiseSpeed = 17): RoadRoute {
  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum.push(total);
  }
  return { points, cum, totalMeters: total, etaSeconds: total / cruiseSpeed, streets };
}

/**
 * Finds the fastest drivable road route between `from` and `to` using A* (minimizing travel time).
 * Falls back cleanly to a direct polyline if the zone has disconnected road islands.
 */
export function findFastestRoadRoute(graph: RoadGraph, from: XZ, to: XZ): RoadRoute {
  const start = nearestNode(graph, from);
  const goal = nearestNode(graph, to);
  if (start < 0 || goal < 0 || start === goal) {
    return makeRoute([from, to], []);
  }

  const n = graph.nodes.length;
  const gScore = new Float64Array(n).fill(Infinity);
  const fScore = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const prevStreet: string[] = new Array(n).fill('');
  const closed = new Uint8Array(n);

  const gx = graph.nodes[goal]![0], gz = graph.nodes[goal]![1];
  const h = (id: number): number => Math.hypot(graph.nodes[id]![0] - gx, graph.nodes[id]![1] - gz) / 20;

  // Binary min-heap open set
  const heap: number[] = [start];
  gScore[start] = 0;
  fScore[start] = h(start);

  const push = (id: number): void => {
    heap.push(id);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (fScore[heap[p]!] <= fScore[heap[i]!]) break;
      const tmp = heap[p]!; heap[p] = heap[i]!; heap[i] = tmp;
      i = p;
    }
  };
  const pop = (): number => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let sm = i;
        if (l < heap.length && fScore[heap[l]!] < fScore[heap[sm]!]) sm = l;
        if (r < heap.length && fScore[heap[r]!] < fScore[heap[sm]!]) sm = r;
        if (sm === i) break;
        const tmp = heap[i]!; heap[i] = heap[sm]!; heap[sm] = tmp;
        i = sm;
      }
    }
    return top;
  };

  let found = false;
  while (heap.length) {
    const cur = pop();
    if (closed[cur]) continue;
    if (cur === goal) { found = true; break; }
    closed[cur] = 1;
    const edges = graph.adj[cur]!;
    const baseG = gScore[cur]!;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i]!;
      if (closed[e.to]) continue;
      const ng = baseG + e.cost;
      if (ng < gScore[e.to]!) {
        gScore[e.to] = ng;
        fScore[e.to] = ng + h(e.to);
        prev[e.to] = cur;
        prevStreet[e.to] = e.name;
        push(e.to);
      }
    }
  }

  if (!found) {
    return makeRoute([from, to], []);
  }

  const pts: XZ[] = [];
  const streets: string[] = [];
  let cur = goal;
  while (cur !== -1) {
    pts.push(graph.nodes[cur]!);
    const st = prevStreet[cur]!;
    if (st && streets[streets.length - 1] !== st) streets.push(st);
    cur = prev[cur]!;
  }
  pts.reverse();
  streets.reverse();
  return makeRoute(pts, streets, 17.5);
}

/** Samples position (x, z) and three.js heading yaw (0 = -z) at arc distance `s` along `route`. */
export function sampleRoadRoute(route: RoadRoute, s: number): { x: number; z: number; yaw: number } {
  const { points, cum } = route;
  if (points.length < 2) {
    const p = points[0] ?? [0, 0];
    return { x: p[0], z: p[1], yaw: 0 };
  }
  const clamped = Math.max(0, Math.min(route.totalMeters, s));
  let lo = 0, hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid]! <= clamped) lo = mid;
    else hi = mid - 1;
  }
  const a = points[lo]!, b = points[lo + 1]!;
  const seg = Math.max(1e-6, cum[lo + 1]! - cum[lo]!);
  const t = Math.max(0, Math.min(1, (clamped - cum[lo]!) / seg));
  return {
    x: a[0] + (b[0] - a[0]) * t,
    z: a[1] + (b[1] - a[1]) * t,
    yaw: Math.atan2(-(b[0] - a[0]), -(b[1] - a[1])),
  };
}

/** Convenience cache wrapper per Zone. */
const graphCache = new WeakMap<Zone, RoadGraph>();
export function roadGraphFor(zone: Zone): RoadGraph {
  let g = graphCache.get(zone);
  if (!g) {
    g = buildRoadGraph(zone.roads);
    graphCache.set(zone, g);
  }
  return g;
}
