// materials — shared procedural PBR material library + interior-mapped windows. No external assets.
//
// WHAT IS IN HERE
//   tiles.ts / noise.ts   pure tile functions (height, albedo, roughness), periodic by construction
//   atlas.ts              pure atlas layout + pixel generation; documents the mip-safe gutter scheme
//   campusMaterials.ts    CampusMaterials: DataTextures + two shared materials (`building`, `surface`)
//   shaders.ts            the GLSL injected via onBeforeCompile
//   facade.ts             facadeAttributes(): per-vertex data for prism walls; facadeStyleFor(): default looks
//   interiorMath.ts       CPU reference of the window grid / interior-mapping maths (mirrors the GLSL)
//   environment.ts        MaterialEnvironment: uWetness / uNight / uSunDir / sky colours, one update() per frame
//   ao.ts                 bakeGroundAO(): baked vertex occlusion (ground contact + inner corners)
//
// INTEGRATION (for whoever wires this into Game once the core is finished)
//   1. Create once, after the renderer exists and the quality preset is known:
//        const mats = await CampusMaterials.createAsync({ preset, maxAnisotropy: renderer.capabilities.getMaxAnisotropy() });
//      (or `createCampusMaterials(...)` synchronously; generation measured ~0.6 s for the phone atlas and 2-3 s
//      for the 2048 atlas + normals in headless Chromium on a busy 4-core box, so prefer the async form, which
//      yields between tiles, behind the loading screen).
//      A preset change means dispose() + create again (the atlas size and shader variants differ).
//   2. Building mesher (world/buildings.ts): per building
//        const style = facadeStyleFor(b);                                  // or your own FacadeStyle
//        const walls = facadeAttributes(b, footprintWallSegments(b, groundY), style);
//      append `walls` (position, normal, aUv, aSurf, aTint, aWinA, aWinB + index) to the chunk; for roofs/slabs
//      write position/normal yourself and call fillSurfaceAttributes(buf, start, count, style.roofTile, tint).
//      Optionally multiply bakeGroundAO(...) into aSurf.y. One geometry per chunk via setCampusAttributes(),
//      ONE mesh with `mats.building` => one draw call per chunk for walls + windows + roofs.
//   3. Ground / paving / props / trunks: geometry with position, normal, aSurf (tile, ao, -1) and aTint, material
//      `mats.surface` (tile projected from world position; works with InstancedMesh).
//   4. Every frame (e.g. game.addSystem): `mats.env.updateFromSky(sky.state)` with the sky module's SkyState,
//      or `mats.env.update({ night, wetness, sunDir, skyZenith, skyHorizon })`.
//   5. On teardown: `mats.dispose()` (materials + textures; geometries belong to the mesher).
//   THINGS THE INTEGRATOR SHOULD KNOW
//   - Attribute contract (facade.ts header): `building` needs position, normal, aUv(4), aSurf(3), aTint(3), aWinA(4),
//     aWinB(4) on EVERY vertex of the mesh (roof vertices via fillSurfaceAttributes, which marks them world-projected);
//     `surface` needs position, normal, aSurf, aTint only. No `uv` attribute is used anywhere.
//   - aUv.y is metres above the wall segment's own y0 (floor lines, base course and ground AO hang off it): pass ONE
//     baseY per building to footprintWallSegments (e.g. the terrain height at the lowest footprint corner).
//   - Tile ids are `Tile.*` (0..15). Bad input is tolerated rather than trusted: facadeAttributes clamps style
//     overrides (bay >= 0.5 m, floor >= 1.5 m, seed 0..255, unknown tile -> White, unknown window style -> None),
//     footprintWallSegments skips degenerate / non-finite edges, MaterialEnvironment ignores non-finite values and
//     the shader clamps tile indices.
//   - World-projected tiles use the absolute world position, so tiles line up across chunks; meshes may be translated
//     but the pattern then stays fixed in world space (do not use `surface` on moving objects).
//   - Shadows work as with any MeshStandard/Lambert material (stock depth material; windows are not cut out).
//   - Window light levels were tuned under ACESFilmicToneMapping with a sun of ~3 and hemisphere of ~1.
//   - `mats.env` can be shared: pass `environment` to several CampusMaterials (e.g. while swapping presets).
//   - Verified in the harness (window.__materials.gpuHashCheck()): the GLSL window hash equals the CPU `cellHash`
//     bit for bit, so `windowCell` + `cellHash(col, row, seed, CellSalt.Lit)` + `litAmount` tell game code which
//     windows are lit (seed = aWinA.w of that wall).
//   - Frame cost on real GPUs is NOT measured (only software WebGL was available, where these shaders are several
//     times the cost of an untextured stock material and anisotropy is the biggest single factor): profile on a
//     phone and a mid laptop early; `maxAnisotropy` is the first knob, the preset the second.
//   Cost per pixel: 2 atlas fetches (1 on 'phone'); window pixels add a ray/box test and ~12 integer hashes, no
//   extra textures or passes. Lighting, fog, shadows and tone mapping are the stock three.js ones: the materials are a
//   MeshStandardMaterial (MeshLambertMaterial on 'phone') with injected code, so scene lights just work.

export { Tile, TILES, TILE_COUNT, sampleTile, tileHeight, createTileSample } from './tiles.ts';
export {
  brickHeight, stoneHeight, roofTileHeight, concreteBoardHeight, stuccoHeight, glassHeight, asphaltHeight,
  paverHeight, grassHeight, barkHeight, metalHeight,
} from './tiles.ts';
export type { TileId, TileDef, TileSample } from './tiles.ts';

export { atlasLayout, atlasSizeForPreset, atlasUV, generateAtlasPixels, generateAtlasPixelsAsync } from './atlas.ts';
export type { AtlasLayout, AtlasPixels } from './atlas.ts';

export { CampusMaterials, createCampusMaterials, presetFeatures, setCampusAttributes } from './campusMaterials.ts';
export type { CampusMaterialsOptions, PresetFeatures } from './campusMaterials.ts';

export { MaterialEnvironment } from './environment.ts';
export type { MaterialEnvInput, SkyStateLike } from './environment.ts';

export {
  facadeAttributes, facadeStyleFor, footprintWallSegments, fillSurfaceAttributes, createCampusVertexBuffers, ringArea, hashId,
} from './facade.ts';
export type { FacadeAttributes, FacadeBuildingInput, FacadeStyle, WallSegment, CampusVertexBuffers } from './facade.ts';

export {
  WindowStyle, RoomWall, CellSalt, WIN_EDGE, WIN_PARAPET,
  windowCell, windowColumns, windowRows, windowSdf, cellHash, intersectRoom, wallSpaceDir, litAmount,
} from './interiorMath.ts';
export type { WindowStyleId, WindowGrid, WindowCell, RoomHit, RoomWallId } from './interiorMath.ts';

export { bakeGroundAO } from './ao.ts';
export type { GroundAOOptions } from './ao.ts';
