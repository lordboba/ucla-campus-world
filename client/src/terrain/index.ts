// terrain — real USGS 3DEP ground for every zone: loading, LOD mesh, draping, building seating, ground queries,
// minimap relief. Self-contained: depends only on three, shared/terrain.ts, shared/types.ts, shared/protocol-ext.ts.
//
// Layers
//   pure (no DOM / WebGL, unit-tested in tests/terrain, safe in Workers):
//     load.ts       loadTerrain, flatTerrain, terrainFromFile, makeGroundAt, surfaceHeightAt, raycastTerrain
//     tile.ts       buildTerrainTile (+ tileLayout, extractTileHeights, tileParams, selectLod, lodIndices ...)
//     drape.ts      drapePolyline, drapeRing, mergeMeshData
//     seat.ts       seatBuilding, computeBuildingGround, buildPlinth
//     hillshade.ts  renderHillshade, hillshadeValue
//   async:
//     tileBuilder.ts / tileWorker.ts   TerrainTileBuilder: module Worker with a time-sliced main-thread fallback
//   three.js:
//     terrainMesh.ts  TerrainMesh, tileDataToGeometry, meshDataToGeometry, DRAPE_MATERIAL_PARAMS, TERRAIN_LOD_PRESETS
//
// WIRED: world/loader.ts (loadZoneTerrain), world/exteriorScene.ts + ground.ts + seats.ts (mesh, drape, seats,
// collision), player/controller.ts (ground following, climb rule), app/features/terrain.ts (ZoneWorld).
// Step 6 (hillshade on the minimap) is not wired. Reference of the steps:
// HOW TO WIRE THIS INTO THE GAME (integrator; nothing here touches core/ on its own)
//
//  1. Load, per zone, next to world/loader.ts loadZone():
//       const terrain = await loadTerrain(zone.id, '', { flatBounds: zone.bounds });
//     It never rejects. When world/terrain-<zone>.json/.bin are missing or broken it returns a flat y = 0
//     heightfield with `terrain.flat === true` (and `terrain.reason`), so every step below still works.
//
//  2. Ground mesh — in world/exteriorScene.ts, instead of the flat ground plane of world/ground.ts:
//       const ground = new TerrainMesh(terrain.heightfield, { quality, material: groundMaterial });
//       scene.add(ground.group);
//       // per frame (or every 3rd frame), e.g. from GameScene.update or game.addSystem:
//       ground.update(camera.position);
//       // on zone exit: ground.dispose();
//     Tiles carry uv = world (x, z) / uvScale (default 8 m, tiles seamlessly) and, with the default
//     colorMode 'natural', a near-white vertex colour that darkens steep and concave ground: use a material with
//     `vertexColors: true` and a tiling grass/dirt map. Tile meshes are ordinary frustum-culled Meshes with exact
//     bounds and receiveShadow = true. On a quality change recreate the TerrainMesh (the coarsest LOD of the
//     whole zone is built synchronously: 30-140 ms measured in headless Chromium, so do it behind the zone-load
//     screen, not mid-frame) or call setLodDistances(). update() is allocation-free and costs ~0.01 ms.
//     Geometry is in ZONE space: leave ground.group at the origin (it has matrixAutoUpdate off); to move the whole
//     zone, parent the group under your own Object3D. dispose() frees every tile geometry, the default material
//     (not one you passed in) and the private builder / Worker; it is safe to call twice and update() is a no-op
//     afterwards. Builds are streamed nearest-first, 4 at a time, through a module Worker; if the Worker cannot
//     start or dies the builder switches to a time-sliced main-thread queue by itself (stats().builder says which).
//
//  3. Ground height for gameplay — one function for player, collision, grapple, props and minimap:
//       terrain.groundAt(x, z)                       // == heightfield.heightAt, bilinear, clamped at the edges
//       surfaceHeightAt(terrain.heightfield, x, z)   // the drawn triangles at full detail (see below)
//     groundAt is smooth and is what decals and building seats are computed from. The mesh splits every cell into
//     two flat triangles, so inside a twisted cell the drawn surface differs from groundAt (UCLA: median < 1 cm,
//     99th percentile 0.2 m, ~1.9 m on a few retaining walls). If feet must touch the visible ground exactly, use
//     surfaceHeightAt for the local player; both agree at grid nodes. Every quality preset draws the tiles around
//     the camera at full detail; remote avatars further than the first LOD distance (40 m phone / 170 m laptop)
//     stand on coarser tiles and can be off by a few decimetres on rough ground.
//     The player controller currently assumes floor y = 0 outdoors (player.groundY): set it from groundAt(x, z)
//     each frame when not inside an interior. Remote avatars: PlayerState.p already carries y. Trees, bus shelters,
//     labels, entrances markers: add groundAt(x, z) to their y. Slope limits / sliding: heightfield.slopeAt /
//     normalAt (both allocate a small tuple: fine per player per frame, not per particle). Grapple hooks and
//     camera collision against the ground: raycastTerrain(heightfield, ox, oy, oz, dx, dy, dz, maxDist, out) —
//     pass a reused `out` to keep it allocation-free; it returns null on a miss or non-finite input and never
//     marches further than 20 km.
//
//  4. Buildings (world/buildings.ts) — per building, before extruding:
//       const seat = seatBuilding(terrain.buildingGround, b.id);   // { baseY, plinthHeight, ... }
//       // extrude walls from seat.baseY (+ b.minHeight) up; then one foundation wall per building:
//       parts.push(buildPlinth(b.footprint, seat.baseY, seat.plinthHeight, { holes: b.holes }));
//     Default policy: the floor is level with the HIGHEST ground under the footprint (nothing buried) and the
//     plinth reaches 1 m below the lowest ground. Pass { maxPlinth: 4 } (or bias < 1) to dig big buildings into
//     the hill instead of standing them on tall plinths. Entrance doors / interaction points should use
//     y = seat.baseY; buildings missing from the table: computeBuildingGround(b.footprint, heightfield).
//     Skip `kind === 'part'` plinths if the parent building already has one. Merge plinths per chunk with
//     mergeMeshData() + meshDataToGeometry() and give them a concrete/stone material.
//     Known consequence of the default policy: on steep sites the downhill doors are above the ground (median
//     exposed plinth ~1.5 m, worst 16 m at UCLA); stairs / ramps are not generated here.
//
//  5. Roads, paths, areas (world/ground.ts, world/ribbon.ts):
//       drapePolyline(road.points, road.width, heightfield, 2.5)      // ribbon, u across 0..1, v along
//       drapeRing(area.ring, heightfield, { maxEdge: 5 })             // triangulated, uv = world / 8
//     merge with mergeMeshData(), convert with meshDataToGeometry(), and spread DRAPE_MATERIAL_PARAMS into the
//     material (polygonOffset) so decals survive the coarser terrain LODs in the distance. Layer order by offset:
//     areas 0.04 (default) < paths 0.06 < roads 0.08.
//     All of these are build-time helpers (they allocate; never call them per frame). They tolerate bad input:
//     non-finite points are skipped, degenerate lines / rings return an empty mesh (indices.length === 0, safe to
//     merge), and one drapePolyline call is capped at 2 M vertices by coarsening its segments.
//
//  6. Minimap / full map (ui/): const img = renderHillshade(heightfield, { width, height, bounds: zone.bounds });
//       ctx.putImageData(new ImageData(img.data, img.width, img.height), 0, 0)   // row 0 = north
//     Use palette 'gray' and globalCompositeOperation 'multiply' to shade an existing map instead.
//
//  7. Server: nothing required. If the server ever validates y, it can import shared/terrain.ts directly.
//
// Budget (UCLA, 727 x 866 nodes at 2.5 m => 12 x 14 = 168 tiles of 160 m; one shared material, <= 168 draw calls
// before frustum culling, ~25-30 terrain draw calls at eye level). Terrain triangles for the whole zone with the
// camera at eye height (skirts included, before culling): phone 60-72 k, laptop 190-205 k, desktop 300-330 k.
// See TERRAIN_LOD_PRESETS. Not measured on a real GPU (headless software WebGL only).
// Decals at maxSegLen 4 m: roads ~66 k + paths ~56 k triangles; areas other than grass/forest ~24 k with the
// drapeRing defaults. Grass and forest areas are huge (0.8 km2 => ~260 k triangles): leave them to the ground
// material (the terrain IS the lawn) or drape them with { maxEdge: 20, minEdge: 5, tolerance: 0.25 } (~72 k).

export { loadTerrain, flatTerrain, terrainFromFile, makeGroundAt, raycastTerrain, surfaceHeightAt } from './load.ts';
export type { TerrainData, LoadTerrainOptions, FlatBounds, TerrainHit } from './load.ts';

export {
  buildTerrainTile, tileLayout, extractTileHeights, tileParams, lodIndices, lodVertexCount,
  edgeLodError, skirtDepthForEdge, distanceToTile, selectLod,
} from './tile.ts';
export type { TileParams, TileGeometryData, TileRect, TileColorMode } from './tile.ts';

export { drapePolyline, drapeRing, mergeMeshData } from './drape.ts';
export type { MeshData, XZPoint, DrapePolylineOptions, DrapeRingOptions } from './drape.ts';

export { seatBuilding, computeBuildingGround, buildPlinth } from './seat.ts';
export type { BuildingSeat, SeatOptions, PlinthOptions } from './seat.ts';

export { renderHillshade, hillshadeValue } from './hillshade.ts';
export type { HillshadeOptions, RgbaImage } from './hillshade.ts';

export { TerrainTileBuilder } from './tileBuilder.ts';
export type { TileBuilderOptions } from './tileBuilder.ts';

export { TerrainMesh, TERRAIN_LOD_PRESETS, DRAPE_MATERIAL_PARAMS, tileDataToGeometry, meshDataToGeometry } from './terrainMesh.ts';
export type { TerrainMeshOptions, TerrainMeshStats, TerrainLodConfig } from './terrainMesh.ts';

export { Heightfield, decodeTerrain } from '../../../shared/terrain.ts';
