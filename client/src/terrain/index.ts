// Terrain data helpers still used by the game (the tile renderer that lived here was never wired and is gone).
export { loadTerrain, flatTerrain, terrainFromFile, makeGroundAt, raycastTerrain, surfaceHeightAt } from './load.ts';
export type { TerrainData, LoadTerrainOptions, FlatBounds, TerrainHit } from './load.ts';
export { drapePolyline, drapeRing, mergeMeshData } from './drape.ts';
export type { MeshData, XZPoint, DrapePolylineOptions, DrapeRingOptions } from './drape.ts';
export { seatBuilding, computeBuildingGround, buildPlinth } from './seat.ts';
export type { BuildingSeat, SeatOptions, PlinthOptions } from './seat.ts';
export { Heightfield, decodeTerrain } from '../../../shared/terrain.ts';
