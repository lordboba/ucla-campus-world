// terrain — real USGS 3DEP ground for every zone: loading, LOD mesh, draping, building seating, ground queries,
// minimap relief. Self-contained: depends only on three, shared/terrain.ts, shared/types.ts, shared/protocol-ext.ts.
//
// Layers
//   pure (no DOM / WebGL, unit-tested in tests/terrain, safe in Workers):
//     load.ts       loadTerrain, flatTerrain, terrainFromFile, makeGroundAt, raycastTerrain
//     tile.ts       buildTerrainTile (+ tileLayout, extractTileHeights, tileParams, selectLod, lodIndices ...)
//     drape.ts      drapePolyline, drapeRing, mergeMeshData
//     seat.ts       seatBuilding, computeBuildingGround, buildPlinth
//     hillshade.ts  renderHillshade, hillshadeValue
//   async:
//     tileBuilder.ts / tileWorker.ts   TerrainTileBuilder: module Worker with a time-sliced main-thread fallback
//   three.js:
//     terrainMesh.ts  TerrainMesh, tileDataToGeometry, meshDataToGeometry, DRAPE_MATERIAL_PARAMS, TERRAIN_LOD_PRESETS
//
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
//     bounds and receiveShadow = true. On a quality change recreate the TerrainMesh (cheap: coarsest LOD of the
//     whole zone is built synchronously in a few ms) or call setLodDistances().
//
//  3. Ground height for gameplay — one function for player, collision, grapple, props and minimap:
//       terrain.groundAt(x, z)                       // == heightfield.heightAt, bilinear, clamped at the edges
//     The player controller currently assumes floor y = 0 outdoors (player.groundY): set it from groundAt(x, z)
//     each frame when not inside an interior. Remote avatars: PlayerState.p already carries y. Trees, bus shelters,
//     labels, entrances markers: add groundAt(x, z) to their y. Slope limits / sliding: heightfield.slopeAt /
//     normalAt. Grapple hooks and camera collision against the ground: raycastTerrain(heightfield, ...).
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
//
//  5. Roads, paths, areas (world/ground.ts, world/ribbon.ts):
//       drapePolyline(road.points, road.width, heightfield, 2.5)      // ribbon, u across 0..1, v along
//       drapeRing(area.ring, heightfield, { maxEdge: 5 })             // triangulated, uv = world / 8
//     merge with mergeMeshData(), convert with meshDataToGeometry(), and spread DRAPE_MATERIAL_PARAMS into the
//     material (polygonOffset) so decals survive the coarser terrain LODs in the distance. Layer order by offset:
//     areas 0.04 (default) < paths 0.06 < roads 0.08.
//
//  6. Minimap / full map (ui/): const img = renderHillshade(heightfield, { width, height, bounds: zone.bounds });
//       ctx.putImageData(new ImageData(img.data, img.width, img.height), 0, 0)   // row 0 = north
//     Use palette 'gray' and globalCompositeOperation 'multiply' to shade an existing map instead.
//
//  7. Server: nothing required. If the server ever validates y, it can import shared/terrain.ts directly.
//
// Budget (UCLA, 727 x 866 nodes at 2.5 m => 12 x 14 = 168 tiles of 160 m; one shared material, <= 168 draw calls
// before frustum culling). Terrain triangles for the whole zone with the camera at the foot of Janss Steps
// (skirts included, before culling): phone ~47 k, laptop ~204 k, desktop ~321 k. See TERRAIN_LOD_PRESETS.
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
