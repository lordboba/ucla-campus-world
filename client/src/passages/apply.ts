// Applies world/passages.json to an in-memory zone at load (world/loader.ts), before any scene is built:
//   * forms: the building's mass with the opening cut out (BUILDING_FORMS, read by buildings.ts + solids.ts);
//   * extraBuildings: synthetic structure parts (the Strathmore Place underpass deck), appended to zone.buildings;
//   * restoredWays: street-level ways the zone pipeline dropped as tunnel / layer<0 (the road under the deck);
//   * the deck outlines of underpasses become the zone's covered ground (world/covered.ts: asphalt, nothing planted).
// world/<zone>.json and the pipeline are untouched; applying twice changes nothing.
import type { PassageFile, Zone } from '../../../shared/types.ts';
import { setCoveredGround } from '../world/covered.ts';
import { BUILDING_FORMS } from './forms.ts';

/**
 * `modelled`: buildings a landmark model draws. An underpass whose structure is modelled (the Blender Parking Structure 8
 * GLB models the Strathmore Place tunnel itself) gets no synthetic deck: the model is the lid, the street stays restored.
 */
export function applyPassages(zone: Pick<Zone, 'id' | 'buildings' | 'roads' | 'paths'>, file: Pick<PassageFile, 'passages' | 'forms' | 'extraBuildings' | 'restoredWays'>, modelled: ReadonlySet<string> = new Set()): { forms: number; buildings: number; ways: number } {
  const ids = new Set(zone.buildings.map((b) => b.id));
  const mine = new Set(file.passages.filter((p) => p.zone === zone.id).flatMap((p) => p.buildingIds));
  let forms = 0, buildings = 0, ways = 0;
  for (const f of file.forms) if (ids.has(f.buildingId) && mine.has(f.buildingId)) { BUILDING_FORMS.set(f.buildingId, f.pieces); forms++; }
  const lidless = new Set(file.passages.filter((p) => p.kind === 'underpass' && p.buildingIds.some((id) => modelled.has(id))).flatMap((p) => p.buildingIds));
  // the street under an underpass deck is covered ground whoever draws the deck (world/covered.ts)
  const decks = new Set(file.passages.filter((p) => p.zone === zone.id && p.kind === 'underpass').flatMap((p) => p.buildingIds));
  setCoveredGround(zone.id, file.extraBuildings.filter((b) => decks.has(b.id)).map((b) => b.footprint));
  for (const b of file.extraBuildings) if (mine.has(b.id) && !ids.has(b.id) && !lidless.has(b.id)) { zone.buildings.push({ ...b, entrances: [] }); ids.add(b.id); buildings++; }
  if (file.passages.some((p) => p.zone === zone.id)) {
    for (const r of file.restoredWays) {
      const list = r.target === 'roads' ? zone.roads : zone.paths;
      if (list.some((l) => l.id === r.line.id)) continue;
      list.push({ ...r.line, points: r.line.points.map((p) => [p[0], p[1]] as [number, number]) });
      ways++;
    }
  }
  return { forms, buildings, ways };
}
