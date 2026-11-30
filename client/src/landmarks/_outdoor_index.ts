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
// 4. Ground height: in the player controller's ground query use
//        const y = Math.max(terrainY, model.surfaceAt?.(x, z) ?? -Infinity)   (when surfaceAt is defined there)
//    Janss Steps returns the exact tread height (87 risers of ~15.5 cm), so the walk controller needs
//    a step-up tolerance >= 0.2 m (or simply snap to surfaceAt). The Inverted Fountain's 0.5 m rim is a
//    surfaceAt step, not a solid, so players can wade in and out; its well is covered at lip height.
// 5. Terrain mesh: JanssStepsModel.carveGround(x, z, y) and InvertedFountainModel.carveGround(x, z, y)
//    return the height the ground mesh should have under / beside the landmark (it lowers the terrain
//    so it cannot poke through the flat landings or fill the well). Apply them to terrain vertices
//    within ~12 m of those two landmarks when building the ground mesh. Without this the terrain may
//    show through parts of the stair (the lidar surface and the idealised flights differ by up to ~1 m).
// 6. Per frame: model.update?.(dt, timeSeconds) — only the two fountains animate (uniform writes only,
//    no allocations). Skip the call when the fountain is beyond its lodDistance.
// 7. Grapple: register model.grapplePoints with the traversal system. Plaques / facts: model.plaque
//    for the four single landmarks; SculptureGardenModel.plaques has one { id, text, pos, facing } per
//    artwork (text = title + artist from the OSM tags) for the InteractionSystem.
// 8. Teardown: remove the groups and call model.dispose() when the exterior scene is destroyed (every
//    geometry, material and texture created here is released).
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
  createSculptureGarden, sculpturesFactory, sculptureFor, sculpturePlaqueText, isSculpturePoi, SCULPTURE_FORMS,
  type SculptureGardenModel, type SculptureGardenOptions, type SculpturePlaque, type SculptureSpec, type SculptureForm, type SculptureMaterial,
} from './sculptures.ts';

/** All five outdoor landmark factories, in build order. */
export const OUTDOOR_LANDMARK_FACTORIES: ReadonlyArray<LandmarkFactory> = [
  janssStepsFactory, invertedFountainFactory, shapiroFountainFactory, bruinBearFactory, sculpturesFactory,
];

/** POIs replaced by a dedicated model (sculpture POIs are matched with isSculpturePoi instead). */
export const OUTDOOR_LANDMARK_POI_IDS: ReadonlyArray<string> = [JANSS_POI_ID, INVERTED_POI_ID, SHAPIRO_POI_ID, BRUIN_BEAR_POI_ID];
