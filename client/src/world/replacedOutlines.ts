// OSM outlines that stand INSIDE a walk-in landmark model and are part of what the model draws and collides itself
// (like the Rose Bowl's pavilion outlines: rosebowl/glb.ts MODEL_REPLACED_OUTLINES). Left in the zone they are a
// second, generic copy of the same structure: a plain extrusion drawn over the model and a footprint prism that
// closes what the model opens. Drake Stadium: way/232480959 (building=grandstand, the west stand's outline, 12 m)
// — a grey block over the modelled seating rows whose prism made every row, aisle and the top concourse solid.
// world/loader.ts takes them out of the in-memory zone (world/<zone>.json is untouched); only for models that are
// shown on every graphics setting (Landmark.structural), so the block never disappears without its replacement.
import { LANDMARKS, type Landmark } from './landmarks.ts';

/** Manifest slug -> ids of the zone's buildings the model replaces besides its own. */
export const MODEL_REPLACED_OUTLINES: Readonly<Record<string, readonly string[]>> = {
  drake_stadium: ['way/232480959'],
};

/** Remove the outlines a zone's walk-in models replace (in place, idempotent). Returns the ids removed. */
export function dropReplacedOutlines(zone: { id: string; buildings: { id: string }[] }, list: ReadonlyArray<Pick<Landmark, 'slug' | 'zone' | 'buildingId' | 'structural'>> = LANDMARKS): string[] {
  const drop = new Set<string>();
  for (const lm of list) {
    if (lm.zone !== zone.id || !lm.structural || !zone.buildings.some((b) => b.id === lm.buildingId)) continue;
    for (const id of MODEL_REPLACED_OUTLINES[lm.slug] ?? []) drop.add(id);
  }
  if (!drop.size) return [];
  const gone = zone.buildings.filter((b) => drop.has(b.id)).map((b) => b.id);
  if (gone.length) zone.buildings.splice(0, zone.buildings.length, ...zone.buildings.filter((b) => !drop.has(b.id)));
  return gone;
}
