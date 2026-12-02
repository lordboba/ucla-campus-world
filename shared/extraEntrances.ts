// Extra entrances: real street doors that are missing from the map data (world/<zone>.json Building.entrances).
// Data only, shared by both sides so they always agree:
//   - the client appends them to Building.entrances before a zone's exterior builds its doors (main.ts
//     createExterior -> client/src/interior/signature/registry.ts addSignatureEntrances; doors of landmark models:
//     world/loader.ts -> client/src/world/landmarkEntrances.ts), so the door marker,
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
    // Pauley Pavilion: OSM has only the four corner doors (south-east and south-west). The landmark model
    // (client/src/world/landmarks/pauley_pavilion.json `entrances`) shows six more door groups: the south entrance,
    // the Bruin Den student entrance (north-west corner) and the four door groups of the north front door under the
    // canopy. Kept in step with the manifest by client/tests/world/landmark-entrances.test.ts; the client appends
    // them at zone load (client/src/world/landmarkEntrances.ts).
    'way/422876622': [[-263.4, 120.76], [-312, 21], [-247.6, 13.49], [-255.6, 13.46], [-261.6, 13.44], [-269.6, 13.41]],
  },
};

/**
 * Where a landmark model MOVED a mapped entrance (client/src/world/landmarkEntrances.ts: a stadium's entrance stands in
 * its gate, a mapped door within reach of a modelled door group sits on it). The client computes these from the
 * manifests; the server cannot read them, so it counts these points as entrances too (server/src/worldAnchors.ts).
 * Kept in step with the manifests by client/tests/world/landmark-entrances.test.ts.
 */
export const MODEL_ENTRANCES: Readonly<Partial<Record<ZoneId, Readonly<Record<string, ReadonlyArray<readonly [number, number]>>>>>> = {
  ucla: {
    'way/665447306': [[-364.94, -16.62]],                                                        // Drake Stadium: main gate
    'way/1350369662': [[-89.6, -130.9]],                                                         // Wallis Annenberg Stadium: east gate
    'way/422876622': [[-191.46, 119.21], [-193.48, 123.3], [-315.31, 118.15], [-319.31, 113.7]], // Pauley Pavilion: corner doors
  },
};

/** A zone's entrances the map lacks or a model moved: what the server adds to the zone file's (EXTRA + MODEL). */
export function serverExtraEntrances(zone: ZoneId): Record<string, ReadonlyArray<readonly [number, number]>> {
  const out: Record<string, ReadonlyArray<readonly [number, number]>> = {};
  for (const src of [EXTRA_ENTRANCES[zone], MODEL_ENTRANCES[zone]]) for (const [id, list] of Object.entries(src ?? {})) out[id] = [...(out[id] ?? []), ...list];
  return out;
}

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
