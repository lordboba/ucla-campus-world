// Applies world/courtyards.json to an in-memory zone at load (world/loader.ts), before any scene is built:
//   * 'cut' courts (courts OSM maps without an inner ring, data/courtyard-overrides.json) become Building.holes, so
//     the extrusion, the roof and the collision prism all leave the court open (buildings.ts / solids.ts already
//     honour holes);
//   * synthesized court doors are APPENDED to Building.entrances (existing indices, e.g. ClassroomDoor.entrance, stay
//     valid): the court gets a door marker + "Enter" prompt and the interior an exit into the court.
// world/<zone>.json and the pipeline are untouched. Also records which buildings have open courts
// (COURTYARD_BUILDINGS) so landmarks.ts keeps their extrusion instead of a generated model that fills the court.
import type { CourtyardFile, Zone } from '../../../shared/types.ts';

/** Buildings with a court cut into / inside them (filled by applyCourtyards). See world/landmarks.ts. */
export const COURTYARD_BUILDINGS = new Set<string>();

export interface ApplyReport { cut: number; doors: number; missing: string[] }

export function applyCourtyards(zone: Pick<Zone, 'id' | 'buildings'>, file: Pick<CourtyardFile, 'courtyards'>): ApplyReport {
  const byId = new Map(zone.buildings.map((b) => [b.id, b]));
  const rep: ApplyReport = { cut: 0, doors: 0, missing: [] };
  for (const c of file.courtyards) {
    if (c.zone !== zone.id) continue;
    // real courts (>= 100 m2, or cut) — light wells are left to whatever draws the building
    if (c.kind !== "enclosed" && (c.kind === "cut" || c.area >= 100)) for (const id of c.buildingIds) COURTYARD_BUILDINGS.add(id);
    if (c.kind === 'cut') {
      const b = byId.get(c.buildingIds[0]);
      if (!b) { rep.missing.push(c.buildingIds[0]); continue; }
      const same = (b.holes ?? []).some((h) => h.length === c.ring.length && h.every((p, i) => p[0] === c.ring[i][0] && p[1] === c.ring[i][1]));
      if (!same) { (b.holes ??= []).push(c.ring.map((p) => [p[0], p[1]] as [number, number])); rep.cut++; }
    }
    for (const d of c.doors) {
      const b = byId.get(d.buildingId);
      if (!b) { rep.missing.push(d.buildingId); continue; }
      b.entrances ??= [];
      if (b.entrances.some((e) => Math.hypot(e[0] - d.pos[0], e[1] - d.pos[1]) < 0.5)) continue;
      b.entrances.push([d.pos[0], d.pos[1]]);
      rep.doors++;
    }
  }
  return rep;
}
