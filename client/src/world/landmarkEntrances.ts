// Doors of landmark buildings follow their MODELS (pure; applied to the in-memory zone by world/loader.ts before
// anything reads Building.entrances — world/<zone>.json and the pipeline are untouched, indices stay stable):
//
//   * a walk-in model with `gates` (LandmarkManifest.gates: the open gaps of its fence — Drake Stadium, Wallis
//     Annenberg Stadium): every mapped entrance moves to the middle of the nearest gate. The map's entrance node of
//     Drake Stadium (-358.5, -23.9) lies on the model's fence 10 m from the main gate's opening; the stadium's "door"
//     — map waypoints, the landmark registry's position, fact markers, campus-life's door spot, the walk graph, the
//     "Enter" prompt of an enterable landmark — is the gate.
//   * a model with `entrances` (LandmarkManifest.entrances: the door groups it shows — Pauley Pavilion): a mapped
//     entrance within SNAP_M of one moves onto it (same door, exact place); the modelled doors the map lacks are
//     real doors missing from the map data and live in shared/extraEntrances.ts (the server must accept them too:
//     an interior entry / exit is a door move only near an entrance) — appended here for landmark buildings.
//     tests/world/landmark-entrances.test.ts keeps that list in step with the manifest.
import { applyExtraEntrances } from '../../../shared/extraEntrances.ts';
import type { XZ, ZoneId } from '../../../shared/types.ts';
import { LANDMARKS, segmentDistance, type Landmark } from './landmarks.ts';

/** A mapped entrance this close to a modelled door group is that door. */
export const SNAP_M = 4;

type EntranceLandmark = Pick<Landmark, 'zone' | 'buildingId' | 'structural' | 'gates' | 'entrances'>;
interface EntranceZone { id: string; buildings: { id: string; entrances?: [number, number][] }[] }

/** Middle of the gate nearest (x, z). */
export function nearestGate(lm: Pick<Landmark, 'gates'>, x: number, z: number): { name: string; mid: XZ; dist: number } | null {
  let best: { name: string; mid: XZ; dist: number } | null = null;
  for (const g of lm.gates ?? []) {
    const dist = segmentDistance(g.a, g.b, x, z);
    if (!best || dist < best.dist) best = { name: g.name, mid: [(g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2], dist };
  }
  return best;
}

/** The modelled door groups of `lm` that no mapped entrance of `mapped` stands for (the ones shared/extraEntrances.ts lists). */
export function unmappedEntrances(lm: Pick<Landmark, 'entrances'>, mapped: ReadonlyArray<readonly [number, number]>): XZ[] {
  return (lm.entrances ?? []).filter((e) => !mapped.some((m) => Math.hypot(m[0] - e.x, m[1] - e.z) < SNAP_M)).map((e) => [e.x, e.z] as XZ);
}

/** Apply the rules of the header to a zone (in place, idempotent). Returns what moved / was added per building. */
export function applyLandmarkEntrances(zone: EntranceZone, list: ReadonlyArray<EntranceLandmark> = LANDMARKS): Array<{ buildingId: string; moved: number; added: number }> {
  const out: Array<{ buildingId: string; moved: number; added: number }> = [];
  for (const lm of list) {
    if (lm.zone !== zone.id || !lm.buildingId) continue;
    const b = zone.buildings.find((x) => x.id === lm.buildingId);
    if (!b) continue;
    const have = (b.entrances ??= []);
    let moved = 0, added = 0;
    if (lm.structural && lm.gates?.length) {
      const next: [number, number][] = [];
      for (const e of have) {
        const g = nearestGate(lm, e[0], e[1])!, p: [number, number] = [Math.round(g.mid[0] * 100) / 100, Math.round(g.mid[1] * 100) / 100];
        if (Math.hypot(p[0] - e[0], p[1] - e[1]) > 0.01) moved++;
        if (!next.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.5)) next.push(p);
      }
      b.entrances = next;
    } else if (lm.entrances?.length) {
      const used = new Set<number>();
      for (const e of have) {
        let best = -1, d = SNAP_M;
        lm.entrances.forEach((m, i) => { const dd = Math.hypot(m.x - e[0], m.z - e[1]); if (dd < d && !used.has(i)) { d = dd; best = i; } });
        if (best < 0) continue;
        used.add(best);
        if (d > 0.01) { e[0] = lm.entrances[best].x; e[1] = lm.entrances[best].z; moved++; }
      }
      added = applyExtraEntrances(zone, zone.id as ZoneId, new Set([b.id]));
    }
    if (moved || added) out.push({ buildingId: b.id, moved, added });
  }
  return out;
}
