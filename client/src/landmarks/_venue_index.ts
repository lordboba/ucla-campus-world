// Public API of the "landmarks-venues" module: procedural models of UCLA's sports venues.
// (The shared client/src/landmarks/index.ts belongs to the landmark registry; re-export from here.)
//
// INTEGRATION (after the core is finished)
// ---------------------------------------
// 1. Build inputs from the loaded zone data (Zone.buildings + PoiFile.pois of the SAME zone):
//      roseBowl(roseBowlInputFrom(rosebowlZone.buildings, pois, quality))      // zone 'rosebowl'
//      pauleyPavilion(pauleyInputFrom(uclaZone.buildings, pois, quality))      // zone 'ucla'
//      drakeStadium(drakeInputFrom(uclaZone.buildings, pois, quality))         // zone 'ucla'
//      createJackieRobinsonStadium({ quality, home: [x, z], facing })          // own zone, explicit site
//    All four also exist as plain `LandmarkFactory` values (roseBowl, pauleyPavilion, drakeStadium,
//    jackieRobinsonStadium) for a generic registry; the *InputFrom helpers only select the relevant
//    buildings / POIs so the factories never scan a whole zone.
// 2. Scene (exterior GameScene of that zone): add `model.group` and `model.lowGroup` to the scene root, set
//    both `position.y` to the terrain height at the venue (Heightfield.heightAt at model.plaque.pos is a good
//    datum; TerrainFile.buildingGround[buildingId].y where available), and toggle `group.visible` /
//    `lowGroup.visible` by camera distance against `model.lodDistance`. Hide every generic building whose id
//    is in `model.replaces`.
//    Every model assumes a FLAT base: flatten (or clamp) the terrain mesh under the venue to that height,
//    otherwise real terrain pokes through fields and stands. Footprints to flatten: `layout.footprint`
//    (Drake, Pauley), `layout.siteRing` (baseball), `insideRoseBowl(layout, x, z)` for the Rose Bowl.
// 3. Collision: register each `model.solids[i]` (ring + bottom/top, heights relative to the group's y) with
//    the CollisionGrid as a prism collider. Ground height for the player controller inside a venue is
//    `baseY + model.surfaceAt(x, z)` when that returns a number (field, stands, tunnel stairs, roofs);
//    fall back to the terrain when it returns undefined (also for NaN / far-away coordinates). surfaceAt is
//    pure, allocation free and identical for every quality preset, so the server may run the same functions
//    (roseBowlSurfaceAt, drakeSurfaceAt, baseballSurfaceAt, pauleySurfaceAt on the `layout`).
//    What the controller must provide: a step-up limit of >= 0.6 m (every stand is a smooth ramp in surfaceAt
//    even though it is drawn stepped; verified by flood fill: no cell is walled in and all seats / gates /
//    fields are reachable on foot with that limit) and it must treat a larger rise in surfaceAt as a wall
//    (stand fronts, Rose Bowl tunnel sides). surfaceAt is single valued: Rose Bowl tunnels are open-top stair
//    trenches from the numbered gate up to the portal, and they interrupt the rim walkway (drop in, walk up).
//    Pauley: two prisms (concourse to 7 m, arena box 7 m..roof); its surfaceAt gives the two ROOF levels, which
//    are only reachable by grapple - the solids keep walkers out, so query surfaceAt there only for players
//    who are already above 6 m, or simply ignore it for grounded players outside the footprint.
//    Rose Bowl only: clamp the terrain mesh to `baseY + model.terrainCeilingAt(x, z)` inside the bowl if the
//    heightfield is not flat there (and always when `createRoseBowl(input, { fieldDepth })` sinks the field).
// 4. Per frame: `model.update?.(dt, time)` (flags only; skip when the venue is beyond lodDistance).
// 5. Traversal: feed `model.grapplePoints` (zone x, y above base, zone z -> add baseY) to the grapple system.
// 6. Facts / plaques: `model.plaque` gives the marker position and yaw; InteractionSystem can register it.
// 7. Quests: `RoseBowlModel.sections` ({ id '1'..'28', angle, entrance, seatPos, gate }) drives "find your
//    seat"; `roseBowlSectionAt(layout, x, z)` tells which section a player stands in. The field-goal minigame
//    uses `RoseBowlModel.goalPosts` ([north, south]) with `judgeFieldGoal(samples, post)` /
//    `isFieldGoalGood(samples, post)`: samples are ball positions [x, y above base, z] in flight order at any
//    rate (the plane crossing is interpolated; NaN samples are skipped); only the first crossing from the field
//    side counts; 'wide-left' / 'wide-right' and `post.left` / `post.right` are from the KICKER'S point of view.
//    `sampleKick` gives drag-free preview trajectories.
//    Drake: `trackPoint(track, lane, s)`, `laneAt`, `laneLength`, `laneStagger` for races. Baseball:
//    `BaseballLayout` (bases, mound, fence, foul poles) for a home-run derby or base-running quest.
// 8. Zone change / teardown: `model.dispose()` frees every geometry, material and texture it created.
//
// Bad data (missing files, NaN coordinates, degenerate rings) never throws: each factory falls back to its
// built-in default shape around the origin / the given centroid. `model.stats` reports triangles and draw
// calls (5-6 per venue; the lettering mesh only exists where a DOM canvas does, i.e. not under node).
//
// Jackie Robinson Stadium needs a zone: `baseballLayout(home, facing).siteRing` is a ready-made outline for
// that zone's building footprint, and `fieldRing` the playing surface (use it as an Area of kind 'pitch').

export { roseBowl, createRoseBowl, roseBowlLayout, roseBowlSurfaceAt, roseBowlSectionAt, roseBowlPoint, roseBowlCoords, roseBowlInputFrom, insideRoseBowl, judgeFieldGoal, isFieldGoalGood, sampleKick, FOOTBALL, ROSE_BOWL_ID, ROSE_BOWL_BUILDING_ID, ROSE_BOWL_POI_ID, ROSE_BOWL_SECTION_COUNT, ROSE_BOWL_TRIANGLE_BUDGET } from './rosebowl.ts';
export type { RoseBowlModel, RoseBowlLayout, RoseBowlSection, RoseBowlOptions, GoalPost, FieldGoalResult, FieldGoalReason } from './rosebowl.ts';
export { pauleyPavilion, createPauleyPavilion, pauleyLayout, pauleySurfaceAt, pauleyInputFrom, PAULEY_ID, PAULEY_BUILDING_ID, PAULEY_TRIANGLE_BUDGET } from './pauley.ts';
export type { PauleyModel, PauleyLayout, PauleyEntrance } from './pauley.ts';
export { drakeStadium, createDrakeStadium, drakeLayout, drakeSurfaceAt, drakeInputFrom, fitTrack, trackPoint, laneAt, laneLength, laneStagger, laneMeasureRadius, standHeight, DRAKE_ID, DRAKE_BUILDING_ID, DRAKE_TRACK_ID, DRAKE_LANES, DRAKE_TRIANGLE_BUDGET } from './drake.ts';
export type { DrakeModel, DrakeLayout, TrackGeometry } from './drake.ts';
export { jackieRobinsonStadium, createJackieRobinsonStadium, baseballLayout, baseballSurfaceAt, fenceDistance, BASEBALL, JACKIE_ROBINSON_ID, JACKIE_ROBINSON_TRIANGLE_BUDGET } from './jackieRobinson.ts';
export type { JackieRobinsonModel, BaseballLayout, BaseballSite } from './jackieRobinson.ts';
export type { VenueStats } from './_venue_geom.ts';
