// How the graphics settings (perf/settings.ts QualitySettings — the ONE quality system) gate the lit exterior
// layer: sun shadows (sky.ts), lawn grass (grass.ts), lidar trees (greenery.ts), the aerial ground image
// (ground.ts), the HDR sky light and the landmark models. Pure; unit tested in tests/world/worldQuality.test.ts.
import type { QualitySettings } from '../perf/settings.ts';

export interface WorldQuality {
  /** Sun shadow map on / off and its size (px). */
  shadows: boolean;
  shadowMapSize: number;
  /** Share of lawn cells planted with grass blades near the player; 0 = no grass (nothing is loaded). */
  grassDensity: number;
  /** Share of the lidar trees drawn. */
  treeDensity: number;
  /** Multiplier of the greenery library's LOD distances (greenery.ts LOD_SCALE = 0.7 is the authored look). */
  treeLodScale: number;
  /** Lowest tree LOD ever shown: 0 = hero models up close, 1 = never better than the mid model. */
  treeMinLod: 0 | 1;
  /** Longest side (px) of the aerial ground image on the GPU. */
  groundTextureSize: number;
  /** Distance LOD of the terrain chunks under the ground image (ground.ts TerrainLod); null = full detail everywhere. */
  terrainLod: { chunk: number; near: number; mid: number } | null;
  /** Texture anisotropy of the ground image and landmark models. */
  anisotropy: number;
  /** Image-based sky light from env/sky.hdr; off = hemisphere stand-in (no HDR download, no PMREM). */
  envLighting: boolean;
  /** Detailed landmark models (GLB). */
  landmarkModels: boolean;
  /** Longest side (px) a landmark model's textures are uploaded at (drawn down at load time; Infinity = as authored, up to 4096). */
  landmarkTextureSize: number;
  /** Fog end / start (m) on a clear day. */
  drawDistance: number;
  fogStart: number;
  /** Rain streak budget. */
  rainParticles: number;
  /**
   * Phone memory saving (iOS closes a tab that holds too much): the landmark models of a zone the player left are
   * freed (ExteriorScene.freeLandmarkModels). (Decoded images and vertex arrays are let go after upload on every
   * preset: world/gpuRelease.ts.)
   */
  lowMemory: boolean;
}

/** greenery.ts LOD_SCALE: the look the tree library was tuned for (desktop preset). */
const AUTHORED_TREE_LOD_SCALE = 0.7;
/** treeImpostorDistance of the desktop preset = the authored LOD distances. */
const AUTHORED_TREE_DISTANCE = 160;

/**
 * terrainLodBias 0..3 -> chunk LOD of the terrain (near must stay above the 80 m shadow-catcher range).
 * Chunks of 64 cells (192 m), the size the no-LOD path uses: with 32 the terrain alone was 138-149 of the laptop
 * preset's ~670 draw calls (phone 63-75 of ~320) for 6-9 % of the triangles; with 64 it is 43-47 (phone 24-28) for
 * 18-28 k more triangles (+2 % laptop, +5 % phone) — a chunk is at full detail as soon as any of it is within `near`.
 */
const TERRAIN_LODS: Array<WorldQuality['terrainLod']> = [null, { chunk: 64, near: 240, mid: 700 }, { chunk: 64, near: 110, mid: 300 }, { chunk: 64, near: 90, mid: 200 }];

export function worldQuality(s: QualitySettings): WorldQuality {
  const treeLodScale = AUTHORED_TREE_LOD_SCALE * Math.min(1.5, Math.max(0.1, s.treeImpostorDistance / AUTHORED_TREE_DISTANCE));
  return {
    shadows: s.shadows > 0,
    shadowMapSize: s.shadowMapSize,
    grassDensity: Math.min(1, Math.max(0, s.grassDensity)),
    treeDensity: Math.min(1, Math.max(0.05, s.treeDensity)),
    treeLodScale,
    // hero trees are 14k-65k triangles each: only where the LOD distances are close to the authored ones
    treeMinLod: s.treeImpostorDistance < 120 ? 1 : 0,
    groundTextureSize: s.groundTextureSize,
    terrainLod: TERRAIN_LODS[Math.min(3, Math.max(0, Math.round(s.terrainLodBias)))],
    anisotropy: s.preset === 'phone' ? 1 : s.preset === 'laptop' ? 4 : 8,
    envLighting: s.envLighting,
    landmarkModels: s.landmarkModels,
    // phone 512: a quarter of 1024's memory per image (landmark and tree textures were the biggest thing on a phone's
    // GPU once the player looked round), and at a phone's screen size the difference is hard to see
    landmarkTextureSize: s.preset === 'phone' ? 512 : s.preset === 'laptop' ? 2048 : Infinity,
    drawDistance: s.drawDistance,
    fogStart: Math.min(s.fogStart, s.drawDistance),
    rainParticles: s.rainParticles,
    lowMemory: s.preset === 'phone',
  };
}

/** The authored look (every knob at main's defaults); used when no settings are given (tests, harnesses). */
export const FULL_WORLD_QUALITY: WorldQuality = {
  shadows: true, shadowMapSize: 2048, grassDensity: 1, treeDensity: 1, treeLodScale: AUTHORED_TREE_LOD_SCALE, treeMinLod: 0,
  groundTextureSize: 4096, terrainLod: null, anisotropy: 8, envLighting: true, landmarkModels: true, landmarkTextureSize: Infinity, drawDistance: 1700, fogStart: 350, rainParticles: 5000,
  lowMemory: false,
};
