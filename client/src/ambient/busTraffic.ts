// Ambient bus traffic (pure): one loop route over Zone.roads through the real bus stops and a
// deterministic timetable that is a closed-form function of absolute time, so every client sees
// the buses in the same place and `nextArrival(stopId, t)` can be answered without simulating.

import type { BusStop, Polyline, XZ } from '../../../shared/types.ts';
import { PolyGraph } from './walkGraph.ts';
import { yawOf } from './rng.ts';

export interface BusRouteStop {
  id: string; name: string;
  /** Arc length along the loop where the bus stops (metres). */
  s: number;
  /** Seconds into the cycle when the doors open here. */
  arrive: number;
}

export interface BusRoute {
  /** Closed polyline (last point connects back to the first), road centre line. */
  px: Float32Array; pz: Float32Array;
  /** Cumulative arc length at each point; cum[n] (one extra entry) = loop length. */
  cum: Float32Array;
  length: number;
  stops: BusRouteStop[];
  /** Stop ids that share a served stop (the twin across the street) -> index into stops. */
  alias: Map<string, number>;
  /** Seconds for one full loop including dwells. */
  period: number;
  dwell: number;
  /** legStart[i] = cycle time when the bus leaves stop i-1 (wrapping) towards stop i; legTime[i] its duration. */
  legTime: Float32Array;
}

export interface BusRouteOptions {
  /** Which stops the ambient route serves. Default: campus shuttle stops ("Bruin Bus" routes); all stops when none match. */
  filter?: (s: BusStop) => boolean;
  /** Cruise speed in m/s and dwell seconds per stop. */
  speed?: number; dwell?: number;
  /** Stops closer than this to an already served stop become its alias (metres). */
  mergeDist?: number;
  /** Only stops inside these bounds are served. */
  bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
}

const ROAD_COST: Record<string, number> = { motorway: 0, service: 2.6, living_street: 2.2, residential: 1.5, primary: 1, secondary: 1, secondary_link: 1.2, tertiary: 1, unclassified: 1.1 };

/** Build the loop. Returns null when fewer than two stops can be joined by road. */
export function buildBusRoute(roads: readonly Polyline[], busStops: readonly BusStop[], o: BusRouteOptions = {}): BusRoute | null {
  const speed = o.speed ?? 8.5, dwell = o.dwell ?? 12, merge = o.mergeDist ?? 70;
  const graph = PolyGraph.build(roads, { maxSeg: 14, cost: (p) => ROAD_COST[p.kind] ?? 1.4 });
  if (graph.nodeCount < 2) return null;
  const inB = (s: BusStop): boolean => !o.bounds || (s.pos[0] >= o.bounds.minX && s.pos[0] <= o.bounds.maxX && s.pos[1] >= o.bounds.minZ && s.pos[1] <= o.bounds.maxZ);
  let cand = busStops.filter((s) => inB(s) && (o.filter ? o.filter(s) : s.routes.some((r) => r.startsWith('Bruin Bus'))));
  if (cand.length < 2 && !o.filter) cand = busStops.filter(inB);
  // snap to the road network (main component only) and merge twins across the street
  const served: { stop: BusStop; node: number }[] = [];
  const alias = new Map<string, number>();
  const sorted = [...cand].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const s of sorted) {
    const node = graph.nearest(s.pos[0], s.pos[1], 45, graph.compSize[0]);
    if (node < 0 || graph.comp[node] !== 0) continue;
    const twin = served.findIndex((v) => Math.hypot(v.stop.pos[0] - s.pos[0], v.stop.pos[1] - s.pos[1]) < merge);
    if (twin >= 0) { alias.set(s.id, twin); continue; }
    alias.set(s.id, served.length); served.push({ stop: s, node });
  }
  if (served.length < 2) return null;
  // order around the centroid: campus stops sit on a ring road, so the angular order is a sensible loop
  let cx = 0, cz = 0;
  for (const v of served) { cx += v.stop.pos[0]; cz += v.stop.pos[1]; }
  cx /= served.length; cz /= served.length;
  const order = served.map((_, i) => i).sort((a, b) =>
    Math.atan2(served[a].stop.pos[1] - cz, served[a].stop.pos[0] - cx) - Math.atan2(served[b].stop.pos[1] - cz, served[b].stop.pos[0] - cx));

  const xs: number[] = [], zs: number[] = [];
  const stops: BusRouteStop[] = [], remap = new Map<number, number>();
  const scratch = new Int32Array(1024);
  let prev = -1, first = -1;
  const join = (from: number, to: number): boolean => {
    const n = graph.findPath(from, to, scratch);
    if (n < 2 || scratch[n - 1] !== to) return false;
    for (let k = 1; k < n; k++) { xs.push(graph.x[scratch[k]]); zs.push(graph.z[scratch[k]]); }
    return true;
  };
  const lengthNow = (): number => { let l = 0; for (let i = 1; i < xs.length; i++) l += Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]); return l; };
  for (const oi of order) {
    const v = served[oi];
    if (prev < 0) { xs.push(graph.x[v.node]); zs.push(graph.z[v.node]); first = v.node; }
    else if (v.node === prev || !join(prev, v.node)) continue;
    remap.set(oi, stops.length);
    stops.push({ id: v.stop.id, name: v.stop.name, s: lengthNow(), arrive: 0 });
    prev = v.node;
  }
  if (stops.length < 2 || !join(prev, first)) return null;
  // the closing leg ends on the first point again: drop the duplicate, the loop closes implicitly
  xs.pop(); zs.pop();
  const n = xs.length, cum = new Float32Array(n + 1);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; cum[i + 1] = cum[i] + Math.hypot(xs[j] - xs[i], zs[j] - zs[i]); }
  const length = cum[n];
  const legTime = new Float32Array(stops.length);
  let t = 0;
  for (let i = 0; i < stops.length; i++) {
    const from = i === 0 ? stops[stops.length - 1].s - length : stops[i - 1].s;
    // every leg accelerates from and brakes to a stop: add a fixed penalty to the cruise time
    legTime[i] = (stops[i].s - from) / speed + 4;
    if (i > 0) { t += legTime[i]; stops[i].arrive = t; t += dwell; }
  }
  // stop 0: the cycle starts with its dwell; the leg into it closes the cycle
  stops[0].arrive = 0;
  let period = dwell;
  for (let i = 1; i < stops.length; i++) period += legTime[i] + dwell;
  period += legTime[0];
  for (let i = 1; i < stops.length; i++) stops[i].arrive += dwell;
  const aliasOut = new Map<string, number>();
  for (const [id, oi] of alias) { const k = remap.get(oi); if (k !== undefined) aliasOut.set(id, k); }
  return { px: Float32Array.from(xs), pz: Float32Array.from(zs), cum, length, stops, alias: aliasOut, period, dwell, legTime };
}

export interface BusPose {
  x: number; z: number; yaw: number;
  /** Index of the stop the bus is dwelling at, else -1. */
  atStop: number;
  /** Current speed share 0..1 (0 while dwelling). */
  moving: number;
  /** Arc length along the loop. */
  s: number;
}

function ease(u: number): number { return u * u * (3 - 2 * u); }

/** Cycle phase (seconds into the loop) of bus `k` of `count` at absolute time tSec. */
export function busPhase(route: BusRoute, k: number, count: number, tSec: number): number {
  const p = (tSec + (k * route.period) / Math.max(1, count)) % route.period;
  return p < 0 ? p + route.period : p;
}

/** Arc length + dwell state for a cycle phase. */
export function busAlong(route: BusRoute, phase: number, out: BusPose): BusPose {
  const st = route.stops, n = st.length;
  // find the stop whose [arrive, next arrive) window contains the phase
  let i = n - 1;
  for (let k = 0; k < n; k++) if (phase < st[k].arrive) { i = k - 1; break; }
  if (i < 0) i = n - 1;
  const since = phase - st[i].arrive;
  if (since >= 0 && since < route.dwell) { out.s = st[i].s; out.atStop = i; out.moving = 0; return out; }
  const j = (i + 1) % n, leg = route.legTime[j];
  const u = Math.min(1, Math.max(0, (since - route.dwell) / leg));
  let from = st[i].s, to = st[j].s;
  if (to <= from) to += route.length;
  let s = from + (to - from) * ease(u);
  if (s >= route.length) s -= route.length;
  out.s = s; out.atStop = -1; out.moving = Math.min(1, 6 * u * (1 - u) + 0.05);
  return out;
}

/** World pose at arc length s: position on the kerb side (right of travel) and heading. */
export function routePose(route: BusRoute, s: number, lateral: number, out: BusPose): BusPose {
  const n = route.px.length, cum = route.cum;
  let lo = 0, hi = n - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid - 1; }
  const j = (lo + 1) % n, seg = cum[lo + 1] - cum[lo] || 1e-3, t = (s - cum[lo]) / seg;
  let dx = route.px[j] - route.px[lo], dz = route.pz[j] - route.pz[lo];
  const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  out.x = route.px[lo] + (route.px[j] - route.px[lo]) * t - dz * lateral;
  out.z = route.pz[lo] + (route.pz[j] - route.pz[lo]) * t + dx * lateral;
  out.yaw = yawOf(dx, dz);
  return out;
}

export interface Arrival {
  /** Seconds until the doors open at the stop (0 = a bus is there right now). */
  seconds: number;
  /** Which bus (0..count-1). */
  bus: number;
  /** Seconds the bus still stays when it is at the stop, else 0. */
  dwellLeft: number;
}

/**
 * Next arrival at a stop (served stop or its across-the-street twin). null when the ambient route
 * does not serve it - the base bus feature then keeps its own schedule.
 */
export function nextArrival(route: BusRoute, stopId: string, count: number, tSec: number, out: Arrival = { seconds: 0, bus: 0, dwellLeft: 0 }): Arrival | null {
  const i = route.alias.get(stopId);
  if (i === undefined || count <= 0 || !Number.isFinite(tSec)) return null;
  const a = route.stops[i].arrive;
  let best = Infinity, bus = 0, left = 0;
  for (let k = 0; k < count; k++) {
    const ph = busPhase(route, k, count, tSec);
    let wait = a - ph;
    if (wait < 0) wait += route.period;
    const since = wait === 0 ? 0 : route.period - wait;   // seconds since this bus last opened its doors here
    if (since < route.dwell) { best = 0; bus = k; left = route.dwell - since; break; }
    if (wait < best) { best = wait; bus = k; left = 0; }
  }
  out.seconds = best; out.bus = bus; out.dwellLeft = left;
  return out;
}

/** Where stop `i` of the route is on the map (kerb-side point), for placing a boarding player. */
export function stopPoint(route: BusRoute, i: number, lateral = 2): XZ {
  const p = routePose(route, route.stops[i].s, lateral, { x: 0, z: 0, yaw: 0, atStop: -1, moving: 0, s: 0 });
  return [p.x, p.z];
}
