// POIs — the points-of-interest layer (client/public/world/pois.json): instanced street furniture, generic
// stairs / footbridges / walls, pool / pitch / garden areas, and the named-place directory with in-world signs.
//
// PUBLIC API
//   new PoiLayer(pois, options)       three.js layer for ONE zone (pass the whole file.pois; other zones are ignored).
//                                     `.group` (add to the zone scene; zone coordinates, absolute heights from
//                                     options.groundAt), `.update(dt, timeSeconds, camera)`, `.setNight(0..1)`,
//                                     `.setWind(dx, dz, strength)`, `.surfaceAt(x, z, fromY?)`, `.solids`,
//                                     `.interactables()`, `.directory`, `.signSpecs`, `.stats()`, `.dispose()`.
//   new PlaceDirectory(pois)          pure: categories(), byCategory(), search(text, { zone, category, limit, near }),
//                                     nearest(zone, x, z, n), get(id); entries carry `target` { zone, pos, buildingId, label }.
//   stampInteractables(dir, zone)     pure: Interactable-shaped descriptors (kind 'poi') for stamp-worthy places.
//   poiStampKey(poi)                  "<category>:<POI id>" in the shared/quests.ts stampKey format.
//   buildPoiPlan(pois, options)       pure: classification + caps + chunking + corridors + solids (what PoiLayer draws).
//   classifyPoi(poi, exclude)         pure: how one POI is handled (prop / area / line / named place / reason).
//   DEFAULT_EXCLUDE                   Set of ids / kinds drawn by the landmarks module (4 landmark POIs, 'artwork', 'statue').
//
// WIRING (integrator, once the core is finished) — per zone, e.g. inside the exterior scene:
//   const file = await fetch('world/pois.json').then(r => r.json()) as PoiFile;
//   const layer = new PoiLayer(file.pois, {
//     zone: zone.id, quality,                                   // QualityPreset from shared/protocol-ext.ts
//     exclude: DEFAULT_EXCLUDE,                                 // + ids of any other POIs with dedicated models
//     groundAt: (x, z) => heightfield.heightAt(x, z),           // MUST be the surface the ground mesh actually draws
//     paths: [...zone.paths, ...zone.roads],                    // aligns benches, lamps, racks, gates
//     buildings: zone.buildings,                                // name signs hang outside the nearest wall
//     buildingTopAt: (id) => roofY(id),                         // optional: parking-deck lamps / stadium masts / rooftop courts
//     wind: sky.windUniforms,                                   // optional { dir: {value: Vector2 (x,z)}, strength: {value 0..1}, time: {value s} }
//   });
//   scene.add(layer.group);
//   game.addSystem((dt) => layer.update(dt, timeSeconds, camera));       // culling + animation, allocation-free;
//                                                                        // camera.matrixWorld must be current
//   sky / day-night:  layer.setNight(nightLevel)                 // 0 day .. 1 night (lamp heads + halos)
//                     layer.setWind(dx, dz, strength)            // only when no `wind` uniforms were passed
//   collision:        layer.solids.forEach((s, i) => collisionGrid.add(s.ring, undefined, s.bottom, s.top, ref + i))
//                     bottom / top are absolute y and MUST be honoured: bridge railings only occupy deck - 0.8 m ..
//                     rail top, so the ground under a span stays walkable. Bollards only with { bollardSolids: true }.
//   ground height:    const s = layer.surfaceAt(x, z, feetY);    // stairs + bridge decks, absolute y
//                     y = s !== undefined ? Math.max(terrainY, s) : terrainY;
//                     ALWAYS pass the walker's current feet height: surfaces more than 0.6 m above it are ignored, so
//                     walking under a footbridge does not snap the player onto its deck (without it the highest
//                     surface wins). Stair risers are <= 0.2 m wherever the terrain allows (worst real one < 0.45 m).
//   interactions:     for (const it of layer.interactables()) game.interactions.add(it)   // owner "pois:<zone>"
//                     game.bus.on('interact', ev => { if (ev.target.kind !== 'poi') return;
//                       const d = ev.target.data as PoiInteractData;
//                       // quests + stamps (shared/quests.ts): feed the quest event; the stamp book resolves the keys
//                       questEvent({ t: 'reached-poi', poiId: d.poiId });
//                       ev.handled = true; })
//                     d.stampKey is the POI's primary key in the shared format ("dining:node/1", "library:way/2",
//                     "sports:...", "sculpture:...", "landmark:..."); every dining / library / sports-venue key of
//                     buildStampBook() has an interactable here (tested). Gardens, pitches, pools, museums and
//                     theatres are offered as interactables too but are not in the shared book today (collectStamps
//                     ignores unknown keys). Override with new PlaceDirectory(pois, { stampKeyOf }) + options.directory.
//   map / directory UI: layer.directory.search(text, { near: [px, pz] }) -> hit.entry.target -> game.setWaypoint(...)
//                     (createPoiLayers(file, zones, optionsFor) shares ONE directory between the zone layers)
//   leaving the zone: game.interactions.removeByOwner(`pois:${zone.id}`); remove the solids you added; layer.dispose();
//
// THINGS TO GET RIGHT
//   * groundAt: if the terrain mesh is coarser than the heightfield, pass the MESH interpolation, else stairs and
//     flat markings are partly buried. Non-finite heights are treated as 0.
//   * Flat markings / court fills sit at groundAt + markingLift (default 0.06 m, polygonOffset); raise markingLift if
//     the ground layer lifts its own pitch / plaza surfaces.
//   * Outdoor pitches that lie inside footprints mapped as buildings (Wallis Annenberg Stadium, Straus Stadium ...)
//     are drawn at ground level: the buildings layer must not put a solid box there.
//   * POIs with a buildingId are treated as indoor and skipped unless buildingTopAt() returns a roof height
//     (lamps, masts, pitches, pools, bleachers); parking-entrance signs are the exception and stand at their mapped
//     position, which for 26 of them is just inside the footprint edge (expect them to be hidden by the wall).
//   * The glow / sign materials are plain ShaderMaterials: they ignore scene fog and tone mapping.
import type { PoiFile, ZoneId } from '../../../shared/types.ts';
import { PlaceDirectory } from './directory.ts';
import { PoiLayer, type PoiLayerOptions } from './layer.ts';

export { PoiLayer, type PoiLayerOptions, type PoiLayerStats } from './layer.ts';
export {
  PlaceDirectory, stampInteractables, poiStampKey,
  type PlaceEntry, type PlaceHit, type PlaceQuery, type WaypointTarget, type PoiInteractable, type PoiInteractData, type PlaceDirectoryOptions, type PoiStampCategory,
} from './directory.ts';
export {
  classifyPoi, isKnownKind, DEFAULT_EXCLUDE, LANDMARK_MODEL_IDS, PLACE_CATEGORIES, PROP_TYPES, STAMP_CATEGORIES,
  type Handling, type PlaceCategory, type PropType, type AreaBuilder, type LineBuilder, type Render,
} from './classify.ts';
export {
  buildPoiPlan, PROP_BUDGET, DISTANCE_SCALE, PROP_STRIDE,
  type PoiPlan, type PoiPlanOptions, type PoiSolid, type ChunkPlan, type Disposition, type KindStats, type StaticJob, type Status,
} from './plan.ts';
export { SurfaceIndex, buildStairCorridor, buildBridgeCorridor, corridorSurfaceAt, MAX_STEP_UP, type Corridor, type GroundFn } from './surfaces.ts';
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
