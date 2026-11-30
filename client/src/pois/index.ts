// POIs — the points-of-interest layer (client/public/world/pois.json): instanced street furniture, generic
// stairs / footbridges / walls, pool / pitch / garden areas, and the named-place directory with in-world signs.
//
// PUBLIC API
//   new PoiLayer(pois, options)       three.js layer for ONE zone. `.group` (add to the zone scene; zone coordinates,
//                                     absolute heights from options.groundAt), `.update(dt, time, camera)`,
//                                     `.setNight(0..1)`, `.setWind(dx, dz, strength)`, `.surfaceAt(x, z)`,
//                                     `.solids` (collision prisms), `.interactables()`, `.directory`, `.stats()`, `.dispose()`.
//   new PlaceDirectory(pois)          pure: categories(), byCategory(), search(text, { zone, category, limit, near }),
//                                     nearest(zone, x, z, n), get(id); entries carry `target` { zone, pos, buildingId, label }.
//   stampInteractables(dir, zone)     pure: Interactable-shaped descriptors (kind 'poi') for stamp-worthy places.
//   buildPoiPlan(pois, options)       pure: classification + caps + chunking + corridors + solids (what PoiLayer draws).
//   classifyPoi(poi, exclude)         pure: how one POI is handled (prop / area / line / named place / reason).
//   DEFAULT_EXCLUDE                   Set of ids / kinds drawn by the landmarks module (4 landmark POIs, 'artwork', 'statue').
//
// WIRING (integrator, once the core is finished) — per zone, e.g. inside the exterior scene:
//   const file = await fetch('world/pois.json').then(r => r.json()) as PoiFile;
//   const layer = new PoiLayer(file.pois, {
//     zone: zone.id, quality,                                   // QualityPreset from shared/protocol-ext.ts
//     exclude: DEFAULT_EXCLUDE,                                 // + ids of any other POIs with dedicated models
//     groundAt: (x, z) => heightfield.heightAt(x, z),           // same function the ground mesh / player use
//     paths: [...zone.paths, ...zone.roads],                    // aligns benches, lamps, racks, gates
//     buildings: zone.buildings,                                // name signs hang outside the nearest wall
//     buildingTopAt: (id) => roofY(id),                         // optional: parking-deck lamps / stadium masts / rooftop courts
//     wind: sky.windUniforms,                                   // optional { dir: {value: Vector2}, strength: {value}, time: {value} }
//   });
//   scene.add(layer.group);
//   game.addSystem((dt) => layer.update(dt, timeSeconds, camera));       // culling + animation, allocation-free
//   sky / day-night:  layer.setNight(nightLevel)                 // 0 day .. 1 night (lamp heads + halos)
//   collision:        for (const s of layer.solids) collisionGrid.add(polygon s.ring, s.bottom .. s.top)
//   ground height:    y = Math.max(terrainY, layer.surfaceAt(x, z) ?? -Infinity)   // stairs + bridge decks (absolute y)
//   interactions:     for (const it of layer.interactables()) game.interactions.add(it)   // owner "pois:<zone>"
//                     game.bus.on('interact', ev => { if (ev.target.kind === 'poi') { const d = ev.target.data as PoiInteractData;
//                       quests.stamp(d.stampKey); ev.handled = true; } })
//                     stamp keys default to "poi:<POI id>"; pass { stampKeyOf } to PlaceDirectory to use shared/quests.ts.
//   map / directory UI: layer.directory.search(text, { near: [px, pz] }) -> hit.entry.target -> game.setWaypoint(...)
//   leaving the zone: game.interactions.removeByOwner(`pois:${zone.id}`); layer.dispose();
import type { PoiFile, ZoneId } from '../../../shared/types.ts';
import { PlaceDirectory } from './directory.ts';
import { PoiLayer, type PoiLayerOptions } from './layer.ts';

export { PoiLayer, type PoiLayerOptions, type PoiLayerStats } from './layer.ts';
export {
  PlaceDirectory, stampInteractables, poiStampKey,
  type PlaceEntry, type PlaceHit, type PlaceQuery, type WaypointTarget, type PoiInteractable, type PoiInteractData, type PlaceDirectoryOptions,
} from './directory.ts';
export {
  classifyPoi, isKnownKind, DEFAULT_EXCLUDE, LANDMARK_MODEL_IDS, PLACE_CATEGORIES, PROP_TYPES, STAMP_CATEGORIES,
  type Handling, type PlaceCategory, type PropType, type AreaBuilder, type LineBuilder, type Render,
} from './classify.ts';
export {
  buildPoiPlan, PROP_BUDGET, DISTANCE_SCALE, PROP_STRIDE,
  type PoiPlan, type PoiPlanOptions, type PoiSolid, type ChunkPlan, type Disposition, type KindStats, type StaticJob, type Status,
} from './plan.ts';
export { SurfaceIndex, buildStairCorridor, buildBridgeCorridor, corridorSurfaceAt, type Corridor, type GroundFn } from './surfaces.ts';
export { planSigns, type SignSpec, type FootprintLike } from './signs.ts';
export type { WindUniforms } from './materials.ts';
export { CHUNK_SIZE, chunkKey } from './util.ts';

/** Convenience: one directory for the whole file plus a layer per requested zone. */
export function createPoiLayers(file: PoiFile, zones: ReadonlyArray<ZoneId>, options: (zone: ZoneId) => Omit<PoiLayerOptions, 'zone' | 'directory'>): { directory: PlaceDirectory; layers: Map<ZoneId, PoiLayer> } {
  const directory = new PlaceDirectory(file.pois);
  const layers = new Map<ZoneId, PoiLayer>();
  for (const zone of zones) layers.set(zone, new PoiLayer(file.pois, { ...options(zone), zone, directory }));
  return { directory, layers };
}
