// Bus network — pure helpers behind the destination picker (unit tested in tests/busNetwork.test.ts).
// Stops come from Zone.busStops ({ id, name, pos, routes }); `routes` are the real OSM route names,
// e.g. "Bruin Bus U1", "Big Blue Bus 17", "Metro Local 2". Stops are grouped by route line (a stop on
// three lines appears in three groups); stops without a known route go to "Other stops".

import type { BusStop, XZ, Zone, ZoneId } from '../../../shared/types.ts';

export interface StopEntry { stop: BusStop; /** straight-line metres from the origin stop */ dist: number; }
export interface StopGroup { id: string; title: string; operator: string; entries: StopEntry[]; }
export interface ZoneDestination { zone: ZoneId; label: string; note: string; }

/** Operators in the order the picker lists them (campus shuttle first); unknown operators follow, alphabetically. */
export const OPERATOR_ORDER = ['Bruin Bus', 'Big Blue Bus', 'Metro', 'Culver CityBus', 'Commuter Express', 'Long Beach Transit', 'LADOT', 'Amtrak Thruway', 'Flixbus'];
export const OTHER_GROUP = 'Other stops';

/** "Big Blue Bus Rapid 12" → "Big Blue Bus", "Metro Local 2" → "Metro", "Bruin Bus U5" → "Bruin Bus". */
export function routeOperator(route: string): string {
  for (const op of OPERATOR_ORDER) if (route === op || route.startsWith(`${op} `)) return op;
  // unknown: everything before the last word that contains a digit
  const words = route.trim().split(/\s+/);
  const i = words.findIndex((w) => /\d/.test(w));
  return (i > 0 ? words.slice(0, i) : words).join(' ').replace(/\s+(Local|Rapid|Express)$/i, '') || route;
}

function operatorRank(op: string): number {
  const i = OPERATOR_ORDER.indexOf(op);
  return i < 0 ? OPERATOR_ORDER.length : i;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Group order: operator (OPERATOR_ORDER), then route name with natural number order (U1 < U2, 2 < 17 < Rapid 12). */
export function compareRoutes(a: string, b: string): number {
  const oa = routeOperator(a), ob = routeOperator(b);
  const r = operatorRank(oa) - operatorRank(ob);
  if (r) return r;
  if (oa !== ob) return collator.compare(oa, ob);
  // plain numbered lines before Local / Rapid / Express variants of the same operator
  const va = /\b(rapid|express)\b/i.test(a) ? 1 : 0, vb = /\b(rapid|express)\b/i.test(b) ? 1 : 0;
  return va - vb || collator.compare(a, b);
}

/**
 * Inside the zone's soft boundary (Zone.softBounds, UCLA: z <= 1000). Beyond it the map data thins out and the
 * gameplay branch's softBounds feature carries players back, so no ride ends there.
 */
export function insideSoftBounds(zone: Pick<Zone, 'softBounds'>, p: XZ): boolean {
  const sb = zone.softBounds;
  if (!sb) return true;
  return !((sb.minX !== undefined && p[0] < sb.minX) || (sb.maxX !== undefined && p[0] > sb.maxX)
    || (sb.minZ !== undefined && p[1] < sb.minZ) || (sb.maxZ !== undefined && p[1] > sb.maxZ));
}

/** The stops a ride may end at: every stop inside the soft boundary. */
export function reachableStops(zone: Pick<Zone, 'softBounds' | 'busStops'>): BusStop[] {
  return zone.busStops.filter((s) => insideSoftBounds(zone, s.pos));
}

export function stopDistance(a: XZ, b: XZ): number { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

/** "85 m", "1.2 km". */
export function formatDistance(m: number): string {
  if (!Number.isFinite(m)) return '';
  return m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`;
}

function words(query: string): string[] { return query.toLowerCase().split(/\s+/).filter(Boolean); }

/** Every query word occurs in one of the strings (case-insensitive). Empty query matches. */
export function matchesQuery(query: string, ...hay: string[]): boolean {
  const w = words(query);
  if (!w.length) return true;
  const h = hay.join(' ').toLowerCase();
  return w.every((x) => h.includes(x));
}

/**
 * Stops reachable from `origin` (every stop of the zone but the origin), grouped by route line, each group
 * sorted by distance from the origin. With a query, a stop is kept in a group when every query word occurs in
 * its name or in that group's title (so "u5" lists just the U5 line, "ackerman" every line serving Ackerman).
 */
export function groupStops(stops: readonly BusStop[], origin: BusStop | XZ | null, query = ''): StopGroup[] {
  const from: XZ | null = origin ? ('pos' in origin ? origin.pos : origin) : null;
  const originId = origin && 'id' in origin ? origin.id : null;
  const byRoute = new Map<string, StopEntry[]>();
  for (const stop of stops) {
    if (stop.id === originId) continue;
    const entry: StopEntry = { stop, dist: from ? stopDistance(from, stop.pos) : 0 };
    const routes = stop.routes?.length ? [...new Set(stop.routes)] : [OTHER_GROUP];
    for (const r of routes) {
      if (!matchesQuery(query, stop.name, r === OTHER_GROUP ? '' : r)) continue;
      let list = byRoute.get(r);
      if (!list) byRoute.set(r, list = []);
      list.push(entry);
    }
  }
  const ids = [...byRoute.keys()].sort((a, b) => (a === OTHER_GROUP ? 1 : b === OTHER_GROUP ? -1 : compareRoutes(a, b)));
  return ids.map((id) => ({
    id, title: id, operator: id === OTHER_GROUP ? '' : routeOperator(id),
    entries: byRoute.get(id)!.sort((a, b) => a.dist - b.dist || collator.compare(a.stop.name, b.stop.name)),
  }));
}

/** Nearest stop to a point, optionally skipping one stop id. */
export function nearestStopTo(stops: readonly BusStop[], p: XZ, skipId: string | null = null): { stop: BusStop; dist: number } | null {
  let best: BusStop | null = null, bd = Infinity;
  for (const s of stops) {
    if (s.id === skipId) continue;
    const d = stopDistance(s.pos, p);
    if (d < bd) { bd = d; best = s; }
  }
  return best ? { stop: best, dist: bd } : null;
}

export const ZONE_DESTINATIONS: readonly ZoneDestination[] = [
  { zone: 'ucla', label: 'UCLA campus', note: 'Westwood' },
  { zone: 'rosebowl', label: 'Rose Bowl Stadium', note: 'Pasadena · about 26 miles' },
  { zone: 'jrs', label: 'Jackie Robinson Stadium', note: 'UCLA baseball · West LA' },
];

/** Other zones a bus from `zone` can go to (those the build actually has), optionally filtered by a query. */
export function zoneDestinations(zone: ZoneId, available: readonly ZoneId[], query = ''): ZoneDestination[] {
  return ZONE_DESTINATIONS.filter((d) => d.zone !== zone && available.includes(d.zone) && matchesQuery(query, d.label, d.note, d.zone === 'rosebowl' ? 'pasadena football' : ''));
}
