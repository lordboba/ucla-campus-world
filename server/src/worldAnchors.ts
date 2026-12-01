// World data for the relocation rules (relocation.ts): bus stop positions and building entrances of every zone,
// read from the published client/public/world/<zone>.json (shipped with the server image next to classrooms.json
// and in the built client). Loaded lazily per zone, retried every 30 s while a file is missing; only the few numbers
// the rules need are kept.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { RETURN_STOPS } from '../../shared/returnPoints.ts';
import type { ZoneId } from '../../shared/types.ts';
import type { WorldAnchors, XZ } from './relocation.ts';

interface ZoneAnchors { stops: XZ[]; buildings: Map<string, { entrances: XZ[]; bbox: [number, number, number, number] }> }

/** The anchors of one zone file's contents (exported for tests). */
export function anchorsOfZone(zone: { busStops?: { pos: [number, number] }[]; buildings?: { id: string; footprint: [number, number][]; entrances?: [number, number][] }[] }): ZoneAnchors {
  const buildings = new Map<string, { entrances: XZ[]; bbox: [number, number, number, number] }>();
  for (const b of zone.buildings ?? []) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of b.footprint ?? []) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    if (!Number.isFinite(x0)) continue;
    buildings.set(b.id, { entrances: (b.entrances ?? []).map((e) => [e[0], e[1]] as const), bbox: [x0, x1, z0, z1] });
  }
  return { stops: (zone.busStops ?? []).map((s) => [s.pos[0], s.pos[1]] as const), buildings };
}

/** A zone's stops plus its return points (shared/returnPoints.ts: the client adds the same ones to Zone.busStops). */
function withReturnStops(zone: ZoneId, stops: XZ[] | null): XZ[] | null {
  const extra = RETURN_STOPS[zone];
  return stops && extra?.length ? [...stops, ...extra.map((s) => [s.pos[0], s.pos[1]] as const)] : stops;
}

/** WorldAnchors over in-memory zone data (tests, fixtures). */
export function worldAnchorsFrom(zones: Partial<Record<ZoneId, ZoneAnchors>>): WorldAnchors {
  return {
    stops: (zone) => zones[zone]?.stops ?? null,
    building: (zone, id) => zones[zone]?.buildings.get(id) ?? null,
  };
}

/** WorldAnchors read from `<dir>/<zone>.json` in the first of `dirs` that has the file. */
export function loadWorldAnchors(dirs: readonly string[], log: (m: string) => void = () => {}): WorldAnchors {
  const cache = new Map<ZoneId, ZoneAnchors>(), lastTry = new Map<ZoneId, number>();
  const get = (zone: ZoneId): ZoneAnchors | null => {
    const hit = cache.get(zone);
    if (hit) return hit;
    if (Date.now() - (lastTry.get(zone) ?? -Infinity) < 30_000) return null;
    lastTry.set(zone, Date.now());
    for (const dir of dirs) {
      try {
        const a = anchorsOfZone(JSON.parse(readFileSync(path.join(dir, `${zone}.json`), 'utf8')));
        cache.set(zone, a);
        log(`relocation: ${zone} from ${dir} (${a.stops.length} bus stops, ${a.buildings.size} buildings)`);
        return a;
      } catch { /* not there */ }
    }
    log(`relocation: no world data for zone ${zone} - bus stops and doors of that zone are not checked`);
    return null;
  };
  return { stops: (zone) => withReturnStops(zone, get(zone)?.stops ?? null), building: (zone, id) => get(zone)?.buildings.get(id) ?? null };
}
