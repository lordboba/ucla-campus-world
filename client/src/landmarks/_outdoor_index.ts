// PUBLIC API of the "landmarks-outdoor" module (Janss Steps, Inverted Fountain, Shapiro Fountain,
// Bruin Bear, sculpture placeholders). client/src/landmarks/index.ts belongs to the landmark
// integrator; re-export from here or import the files directly.
//
// HOW TO WIRE INTO THE GAME (after the core is finished)
// 1. Data: after loading world/pois.json (PoiFile) and the terrain (shared/terrain.ts Heightfield for
//    zone 'ucla'), build once per exterior scene:
//        const input: LandmarkInput = { quality, buildings: [], pois: uclaPois, groundAt: (x, z) => hf.heightAt(x, z) };
//        const models = OUTDOOR_LANDMARK_FACTORIES.map((f) => f(input));
//    Every model is built in ZONE coordinates and already seated at groundAt(...) — pass ABSOLUTE terrain
//    heights and leave group.position.y = 0. (If you prefer heights relative to a base, pass a relative
//    groundAt and set group.position.y / lowGroup.position.y to that base; solids / surfaceAt /
//    grapplePoints / plaque are in the same frame as groundAt.) Without groundAt everything sits on y = 0
//    and Janss Steps uses a nominal 13.4 m rise.
// 2. Scene: add model.group and model.lowGroup to the exterior scene; show group when the camera is
//    nearer than model.lodDistance, lowGroup beyond it (toggle .visible). `replaces` is empty for all
//    five (none of them is an OSM building). Skip the generic POI props for the POIs they cover:
//    OUTDOOR_LANDMARK_POI_IDS + every POI for which isSculpturePoi(poi) is true.
// 3. Collision: for each model.solids entry call collisionGrid.add(solid.ring, solid.holes, solid.bottom, solid.top, ref).
//    Solids are walls, piers, kerbs, plinths and statues only; walking surfaces are never solids. The Janss
//    side-wall prisms are stepped (<= 2 m long, each as tall as the coping at its upper end) so a player on
//    any step is blocked by the wall next to it (tested against world/collision.ts CollisionGrid).
// 4. Ground height: in the player controller's ground query, where a model's surfaceAt(x, z) returns a
//    number USE IT INSTEAD OF the terrain height (it is authoritative on the landmark):
//        const y = model.surfaceAt?.(x, z) ?? terrainY
//    Do not take max(terrain, surfaceAt): the raw lidar terrain is up to ~1 m ABOVE the idealised flat
//    landings of Janss Steps, so max() would make the player hover over the brick wherever the terrain
//    mesh was not carved (step 5). surfaceAt is O(1) and allocation-free; test the cheap bounds first
//    (Janss: profile.toLocal; fountains / bear: a radius around plaque / geom centre) or put the five
//    models in whatever spatial index the game uses. Step sizes the walk controller must accept:
//      - Janss Steps: 87 risers of ~15.5 cm (well under traversal's STEP_UP of 0.35 m); with step 5
//        applied no transition on / off the stair exceeds 0.35 m anywhere across its width (tested).
//      - Inverted Fountain rim: a 0.5 m seat (jump or snap up from outside); from inside the bowl the
//        step back onto the rim is 0.1 m, so nobody is ever trapped. Its well is covered at lip height.
//      - Shapiro kerb 0.5 m (also a solid), bear plinth 0.6 m, sculpture plinths 0.3 - 1.25 m: jump targets.
//    The tops of the Janss lamp piers are solids without a surfaceAt entry (not meant to be stood on).
// 5. Terrain mesh: JanssStepsModel.carveGround(x, z, y) and InvertedFountainModel.carveGround(x, z, y)
//    return the height the ground mesh should have under / beside the landmark (it lowers the terrain
//    so it cannot poke through the flat landings or fill the well, and RAISES it by up to ~1.2 m behind
//    the top of the stair so the top tread meets the ground). Apply them to terrain vertices within
//    ~12 m of those two landmarks when building the ground mesh. Without this the terrain shows through
//    parts of the stair (up to 0.98 m above the middle landing on the real data). The other three models
//    seat themselves on the highest ground under their footprint and need no carving (they have skirts).
// 6. Per frame: model.update?.(dt, timeSeconds) — only the two fountains animate (uniform writes only,
//    no allocations). Skip the call when the fountain is beyond its lodDistance.
// 7. Grapple: register model.grapplePoints with the traversal system. Plaques / facts: model.plaque
//    for the four single landmarks; SculptureGardenModel.plaques has one { id, text, pos, facing } per
//    artwork (text = title + artist from the OSM tags) for the InteractionSystem. sculptureFor(poi) is
//    the pure per-POI description; the garden renders arrangeSculptures(specs) (reliefs standing in a
//    row are turned side by side, overlapping plinths shrink) and exposes the result as model.specs.
// 8. Teardown: remove the groups and call model.dispose() when the exterior scene is destroyed (every
//    geometry, material and texture created here is released).
// Robustness: a missing / degenerate POI (collapsed line or ring, NaN) falls back to built-in real
// geometry; non-finite groundAt samples are treated as 0 (Janss: nominal ramp). Factories never throw.
// Time: update() wraps time at 3600 s (one visual pop per hour); non-finite time is treated as 0.
// Cost (laptop preset, renderer.info, model only): Janss 3 draw calls / 3.3k tris; Inverted Fountain
// 6 calls / 15k tris (650 instanced stones); Shapiro 6 calls / 1.4k tris; bear 2 calls / 1.9k tris;
// all 51 sculptures 3 calls / ~16k tris (one merged mesh per material spanning the campus, so no
// per-piece culling). Every lowGroup is a single draw call.
// Shadows: meshes set castShadow / receiveShadow; they are ignored if the renderer has no shadow map.
import type { LandmarkFactory } from './types.ts';
import { janssStepsFactory, JANSS_POI_ID } from './janssSteps.ts';
import { invertedFountainFactory } from './invertedFountain.ts';
import { shapiroFountainFactory } from './shapiroFountain.ts';
import { bruinBearFactory, BRUIN_BEAR_POI_ID } from './bruinBear.ts';
import { sculpturesFactory } from './sculptures.ts';
import { INVERTED_POI_ID, SHAPIRO_POI_ID } from './_outdoor_fountainGeom.ts';

export { createJanssSteps, janssStepsFactory, JANSS_POI_ID, type JanssStepsModel, type JanssStepsOptions } from './janssSteps.ts';
export { JANSS_STEP_COUNT, type JanssProfile, type JanssSection } from './_outdoor_janssProfile.ts';
export { createInvertedFountain, invertedFountainFactory, type InvertedFountainModel } from './invertedFountain.ts';
export { createShapiroFountain, shapiroFountainFactory, type ShapiroFountainModel } from './shapiroFountain.ts';
export { INVERTED_POI_ID, SHAPIRO_POI_ID } from './_outdoor_fountainGeom.ts';
export { createBruinBear, bruinBearFactory, BRUIN_BEAR_POI_ID, type BruinBearModel, type BruinBearOptions } from './bruinBear.ts';
export {
  createSculptureGarden, sculpturesFactory, sculptureFor, arrangeSculptures, sculpturePlaqueText, isSculpturePoi, SCULPTURE_FORMS,
  type SculptureGardenModel, type SculptureGardenOptions, type SculpturePlaque, type SculptureSpec, type SculptureForm, type SculptureMaterial,
} from './sculptures.ts';

/** All five outdoor landmark factories, in build order. */
export const OUTDOOR_LANDMARK_FACTORIES: ReadonlyArray<LandmarkFactory> = [
  janssStepsFactory, invertedFountainFactory, shapiroFountainFactory, bruinBearFactory, sculpturesFactory,
];

/** POIs replaced by a dedicated model (sculpture POIs are matched with isSculpturePoi instead). */
export const OUTDOOR_LANDMARK_POI_IDS: ReadonlyArray<string> = [JANSS_POI_ID, INVERTED_POI_ID, SHAPIRO_POI_ID, BRUIN_BEAR_POI_ID];
