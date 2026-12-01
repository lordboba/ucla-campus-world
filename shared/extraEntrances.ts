// Extra entrances: real street doors that are missing from the map data (world/<zone>.json Building.entrances).
// Data only, shared by both sides so they always agree:
//   - the client appends them to Building.entrances before a zone's exterior builds its doors (main.ts
//     createExterior -> client/src/interior/signature/registry.ts addSignatureEntrances), so the door marker,
//     the "Enter" prompt and the exit spot exist like for any mapped entrance (indices continue after the
//     mapped ones, in the order listed here);
//   - the server counts them as real entrances for the relocation rules (server/src/worldAnchors.ts: an interior
//     entry / exit is a door move only within RELOCATION.doorM of an entrance).
// Zone coordinates (x east, z south), a point on the building's footprint outline. Kept here rather than in the
// generated world/<zone>.json so the pipeline output is untouched (same pattern as shared/returnPoints.ts).
import type { ZoneId } from './types.ts';

export const EXTRA_ENTRANCES: Readonly<Partial<Record<ZoneId, Readonly<Record<string, ReadonlyArray<readonly [number, number]>>>>>> = {
  ucla: {
    // Royce Hall: OSM has only the rear (Royce Drive) door; the main entrance is the arcaded porch on the quad (south face).
    'way/422876632': [[167.6, -164.1]],
  },
};

/** Entrances closer than this to an existing one are not added twice. */
const SAME_DOOR_M = 0.5;

/**
 * Append a zone's extra entrances to its buildings (in place, idempotent). `only`: restrict to these Building ids.
 * Returns the number of entrances added.
 */
export function applyExtraEntrances(zone: { id?: string; buildings: { id: string; entrances?: [number, number][] }[] }, zoneId: ZoneId = (zone.id ?? 'ucla') as ZoneId, only?: ReadonlySet<string>): number {
  const extra = EXTRA_ENTRANCES[zoneId];
  if (!extra) return 0;
  let added = 0;
  for (const b of zone.buildings) {
    const list = extra[b.id];
    if (!list || (only && !only.has(b.id))) continue;
    const have = (b.entrances ??= []);
    for (const [x, z] of list) {
      if (have.some((p) => Math.hypot(p[0] - x, p[1] - z) < SAME_DOOR_M)) continue;
      have.push([x, z]);
      added++;
    }
  }
  return added;
}
