// stream — world streaming + building / tree LOD: the performance backbone for exterior zones.
// Replaces world/buildings.ts (merged extrusions per 256 m chunk), the door meshes and the trees of world/props.ts
// once integrated. Depends on three, shared/*, and (read-only) materials/ (facade attributes, tiles, AO),
// terrain/seat.ts and perf/workerPool.ts.
//
// LAYERS
//   pure (no DOM / WebGL; unit-tested in tests/stream; safe in Workers)
//     chunks.ts       128 m chunk grid, assignBuildings (every building in exactly one chunk, by centroid)
//     lod.ts          selectLod (hysteresis), loadPriority (distance + view direction)
//     scheduler.ts    BudgetScheduler: per-frame time budget on cost estimates
//     roofRule.ts     roofSpecFor: deterministic roof type / tile per building
//     geometry.ts     buildChunkGeometry(buildings, groundHeights, lod, params) -> transferable typed arrays
//     prisms.ts       buildingPrisms(zone, buildingGround): ring / bottom / top per building for collision, grapple
//     treeScatter.ts  scatterTrees: mapped trees + seeded scatter with exclusion zones
//     treeSpecies.ts  four original procedural low-poly species
//     jobs.ts         worker job handlers
//   worker
//     chunkWorker.ts  module Worker entry (perf serveWorker)
//   three.js
//     geometrySource.ts  WorkerGeometrySource (perf WorkerPool) / MainThreadGeometrySource
//     fade.ts            screen-door dither cross-fade for any built-in material (onBeforeCompile)
//     chunkManager.ts    ChunkManager
//     treeSystem.ts      TreeSystem (instanced meshes + impostor atlas)
//
// HOW TO WIRE THIS INTO THE GAME (integrator; nothing here touches core/ on its own)
//
//  Prerequisites, per exterior zone (world/exteriorScene.ts):
//     const terrain = await loadTerrain(zone.id, '', { flatBounds: zone.bounds });           // terrain module
//     const mats = await CampusMaterials.createAsync({ preset, maxAnisotropy });              // materials module (shared by zones)
//     const q: QualitySettings = game.perf.settings;                                          // perf module
//
//  1. Buildings — instead of buildBuildingMeshes(zone) and buildDoors(...):
//       const buildings = new ChunkManager({
//         zone, buildingGround: terrain.buildingGround, groundAt: terrain.groundAt, materials: mats, preset: q.preset,
//         lodDistances: q.buildingLodDistances,
//         exclude: landmarkReplacedIds,          // Building.id of everything a landmarks/* model replaces
//         castShadow: q.preset !== 'phone', receiveShadow: true,
//       });
//       scene.add(buildings.group);
//       // every frame, from GameScene.update(dt) (or game.addSystem): the camera the scene is rendered with
//       buildings.update(game.camera, dt);
//       // quality change event: buildings.setLodDistances(q.buildingLodDistances)   (a PRESET change: dispose + recreate,
//       //   because CampusMaterials is recreated too)
//       // zone exit: buildings.dispose();
//     `materials` only needs { building: THREE.Material, pixels?.avgColor }: any material that understands the
//     campus vertex format works. LOD 2 uses a private vertex-colour Lambert material, so it reacts to scene
//     lights and fog but not to MaterialEnvironment (night windows / wetness) — beyond buildingLodDistances[1].
//     Loading screen: poll `buildings.settled` after the first update() if the first frame must be complete;
//     otherwise chunks dither in, nearest and in-view first.
//     One geometry source (2..4 workers via perf defaultPoolSize) is created per ChunkManager. To share the
//     game-wide WorkerPool instead: its worker script must also serve `streamJobHandlers` (jobs.ts); then pass
//     `source: new WorkerGeometrySource({ pool: game.workers })`.
//
//  2. Collision / grapple / doors — the meshes carry no collision. The existing CollisionGrid keeps working in
//     x/z; for heights use
//       const prisms = buildingPrisms(zone, terrain.buildingGround, { exclude: landmarkReplacedIds });
//     (ring, holes, bottom, top, baseY = floor level for doors and interiors, deck = walkable roof level,
//     roofTop = ridge). If a `seat` option (terrain SeatOptions) is given to the ChunkManager, pass the SAME one here.
//     Doors: with `groundAt` the door meshes stand at the terrain height 0.8 m outside each entrance, clamped to
//     [lowest ground, floor] (a door through the plinth on the downhill side) — put the entrance interaction point
//     at terrain.groundAt there too; without `groundAt` all doors are at floor level (prism.baseY), which on slopes
//     is above the ground. Interiors start at prism.baseY either way; stairs / ramps are not generated.
//
//  3. Trees — instead of collectTreePositions + buildTrees in world/props.ts:
//       const set = scatterTrees(zone, { ...treeScatterPreset(q.preset), groundAt: terrain.groundAt });
//       const trees = new TreeSystem({ renderer: game.renderer, trees: set, preset: q.preset,
//                                      impostorDistance: q.treeImpostorDistance, drawDistance: q.drawDistance });
//       scene.add(trees.group);
//       trees.update(game.camera, dt);                         // every frame
//       // weather module: trees.wind.dirX / dirZ / strength (0 calm .. 1 storm); `time` advances in update()
//       //   Weather.windDirDeg is where the wind comes FROM: dirX = -sin(deg), dirZ = cos(deg) (x east, z south)
//       // quality change: trees.setDistances(q.treeImpostorDistance, q.drawDistance); density change => new scatterTrees + new TreeSystem
//       // zone exit: trees.dispose();
//     The constructor renders the impostor atlas ONCE (8 tiny draws into a render target; renderer state is
//     restored): construct it outside the render loop, after the renderer exists. Tree trunks have no collision
//     here: `set.position` / `set.height` are public if the collision module wants cylinders.
//
//  4. Scene.update order per frame: buildings.update, trees.update, then mats.env.update(...) as before.
//     Both update() calls are allocation-free in the steady state and cost well under 0.1 ms for the UCLA zone
//     (222 building chunks, ~100 tree chunks) plus whatever fits in `budgetMs` while chunks are streaming in.
//
//  5. Contract details worth knowing before wiring (verified in tests/stream/review.test.ts):
//     - `exclude` is fixed at construction: build the landmark id set BEFORE creating the ChunkManager (a late
//       landmark means dispose + recreate). TreeExclusion deliberately ignores `exclude` (something stands there).
//     - update(camera, dt): dt in SECONDS. dt <= 0 or NaN is treated as "no time passed" (fades / wind hold still);
//       a camera whose world position is not finite is ignored for that frame (nothing loads or unloads).
//     - lodDistances are sanitised: NaN / negative = 0, forced non-decreasing; [0, 0, 0] unloads everything.
//       Infinity as the last entry = never unload.
//     - Before the first update() nothing is shown and `settled` is trivially true: call update() once, then poll.
//     - A chunk whose build fails is counted in stats().buildErrors and left empty until its wanted
//       LOD changes; it is never retried every frame.
//     - LOD 0 pitched "hip-skirt" roofs rise up to ~2 m above the wall top; LOD 1 / 2 cap the same building flat at
//       the wall top (rectangular gabled / hipped roofs are kept at LOD 1). The cross-fade hides the step; on phone
//       (hard swap) it is a small visible change at buildingLodDistances[0]. buildingPrisms() reports the LOD 0 shape.
//     - Fade materials are clones of `materials.building` taken when first needed (shared uniforms via the base's
//       onBeforeCompile): do not mutate plain properties of the base material after creating the manager.
//     - TreeSystem.wind: dirX / dirZ = direction the air moves towards (normalised internally), strength 0..1
//       (about 1 m of crown-tip sway on a 10 m tree at 1). Near tree meshes are built lazily per chunk and kept until
//       dispose(); the far cards cost one draw call per 128 m tree chunk in range (up to ~135 on desktop before
//       frustum culling).
//
// TRIANGLE BUDGET (UCLA, measured in tests/stream/budget.test.ts, everything loaded around the camera, BEFORE
// frustum culling; whole-game budgets: phone 250 k, laptop 700 k, desktop 1.5 M visible):
//     this module's ceiling: phone <= 40 k, laptop <= 80 k, desktop <= 150 k (buildings + trees);
//     measured worst case over a 96 m grid of camera positions: phone 26 k, laptop 54 k, desktop 103 k.
//     The whole zone at one LOD: 222 k (LOD 0) / 115 k (LOD 1) / 28 k (LOD 2) triangles.
// Draw calls: one per loaded building chunk (LOD 0 / 1 share the campus material, LOD 2 the flat one), one per tree
// chunk in card range, plus up to four (species) per tree chunk in mesh range.

export { CHUNK_SIZE, assignBuildings, chunkCoord, chunkKey, chunkKeyAt, chunkNeighbours, distanceToChunk, parseChunkKey } from './chunks.ts';
export type { ChunkCoord, ChunkInfo } from './chunks.ts';

export { LOD_UNLOADED, loadPriority, selectLod } from './lod.ts';
export type { Lod, LodDistances } from './lod.ts';

export { BudgetScheduler } from './scheduler.ts';
export type { BudgetJob, PumpResult } from './scheduler.ts';

export { CAMPUS_CORE, roofSpecFor } from './roofRule.ts';
export type { RoofKind, RoofSpec, RoofRuleInput } from './roofRule.ts';

export { DEFAULT_TILE_AVG, buildChunkGeometry, buildingExtent, chunkGeometryTransferables, entranceGroundHeights, prepareFootprint, resolveRoof } from './geometry.ts';
export type { BuildLod, BuildingExtent, ChunkBuildParams, ChunkGeometry, ResolvedRoof, ResolvedRoofKind } from './geometry.ts';

export { buildingPrisms } from './prisms.ts';
export type { BuildingPrism } from './prisms.ts';

export { BUILD_JOB, streamJobHandlers } from './jobs.ts';
export type { ChunkBuildRequest } from './jobs.ts';
export { MainThreadGeometrySource, WorkerGeometrySource, createGeometrySource, isCancelledJob } from './geometrySource.ts';
export type { GeometryJob, GeometrySource } from './geometrySource.ts';

export { FadePool, createFadeMaterial } from './fade.ts';
export type { FadeMaterial } from './fade.ts';

export { ChunkManager, buildCostMs, uploadCostMs } from './chunkManager.ts';
export type { ChunkManagerOptions, ChunkManagerStats, StreamMaterials } from './chunkManager.ts';

export { TREE_SPECIES_COUNT, TREE_SPECIES_NAMES, TreeExclusion, TreeSpecies, scatterTrees, treeScatterPreset, treesByChunk } from './treeScatter.ts';
export type { TreeScatterOptions, TreeSet, TreeSpeciesId } from './treeScatter.ts';
export { TREE_FRAME, treeModel, treeModels } from './treeSpecies.ts';
export type { TreeModel } from './treeSpecies.ts';

export { TreeSystem } from './treeSystem.ts';
export type { TreeSystemOptions, TreeSystemStats, WindState } from './treeSystem.ts';
