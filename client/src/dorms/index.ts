// dorms — procedural dorm interiors from world/dorms.json.
//
// PUBLIC API
//   generateDormBuilding(dorm, opts?) -> DormLayout          pure, deterministic (seed = hash(dorm.id))
//   footprintHintFromRing(ring) -> FootprintHint              min-area bounding box of an OSM footprint
//   validateLayout(layout) -> string[]                        invariants (empty = OK); reachableRooms, roomWalkable
//   buildDormFloor(layout, floorIndex, quality, opts?)        -> { group, colliders, interactables, lights, ceiling, dispose }
//   buildFloorCollider(layout, floorIndex) -> CollisionGrid   walls + solid furniture
//   floorInteractables(layout, floorIndex, owner)             exit / plaque / stairs / elevator (pure)
//   listEnterableRooms(layout) -> DormRoomTarget[]            every room + a free standing spot (teleport targets)
//   class DormInteriorScene implements GameScene              one floor at a time, floor switching, exit, plaque
//   setDormDaylight(k)                                        time of day for every live dorm scene (0 night .. 1 day)
//   FIXTURE_DORMS                                             5 representative dorms for tests / offline dev
//   Everything else exported below (computeWalls, floorColliderBoxes, FURNITURE, roomWalkable, ...) is for
//   tests and tooling; an integrator only needs the names listed above.
//
// INTEGRATION (after the core is finished; nothing here imports Game)
//   1. Load data once:  const file: DormFile = await (await fetch('world/dorms.json')).json();
//      Index by OSM building id: for (const d of file.dorms) for (const id of d.osmBuildingIds) dormByBuilding.set(id, d).
//   2. Mark dorm buildings enterable (ExteriorOptions.isEnterable) and, on the bus:
//        game.bus.on('interact', (ev) => {
//          if (ev.target.kind === 'entrance') {
//            const { building, door } = ev.target.data as EntranceData;
//            const dorm = dormByBuilding.get(building.id); if (!dorm) return;
//            ev.handled = true; enterDorm(dorm, building, door);
//          } else if (activeDorm?.handleInteract(ev.target)) ev.handled = true;   // exit / plaque / stairs / elevator
//        });
//   3. enterDorm:
//        const layout = generateDormBuilding(dorm, { footprintHint: footprintHintFromRing(building.footprint) });
//        const scene = new DormInteriorScene(layout, {
//          quality,                                                    // QualityPreset currently in use
//          interactions: game.interactions,                            // add / removeByOwner (owner = scene.id)
//          emit: (t, p) => game.bus.emit(t, p),                        // 'ui:toast'
//          placePlayer: (x, z, yaw, col) => { game.player.teleport(x, z, col, 0); game.player.face(yaw); },
//          // setZone switches scenes first (SceneManager.unregister refuses the CURRENT scene), then dispose:
//          onExit: () => { void game.setZone('ucla', { x: door.x, z: door.z }).then(() => {
//                            game.scenes.unregister(scene.id); activeDorm = null; }); },   // unregister() calls scene.dispose()
//          onPlaque: (plaque) => showInfoCard(plaque),                 // optional; default is a toast (plaqueText)
//          onFloorChanged: (i) => { game.state.floor = i + 1; },       // optional (state field owned by the core)
//          pickFloor: (cur, floors) => openElevatorPicker(cur, floors) // optional UI; default = up one floor, wraps
//          daylight: () => sky.daylight01(),                           // optional: 0 night .. 1 day, polled per frame
//        });
//      or, without deps.daylight, call setDormDaylight(k) (0 night .. 1 day) whenever the time of day changes
//      (e.g. once a second): every live dorm scene follows it. Only intensities / colours / uniforms change,
//      never the light count, so no shader recompiles. Night = dark windows, dim corridors, warm lamp-lit rooms.
//        game.scenes.register(scene); game.scenes.switchTo(scene.id); activeDorm = scene;
//        game.renderer.compile(scene.scene, game.camera);              // optional: avoids a first-frame shader hitch
//        game.state.interior = building.id;
//        const e = scene.entrance; game.player.teleport(e.x, e.z, scene.collider, 0); game.player.face(e.yaw);
//      scene.collider is a stable object (the floor's CollisionGrid is swapped underneath), scene.bounds clamps
//      to the floor plate, scene.groundAt() is 0 (every floor is modelled at y = 0, one floor visible at a time).
//      Behaviour worth knowing:
//      - The constructor builds the ground floor immediately (20-100 ms); a floor change rebuilds meshes + collider
//        (same cost, one frame hitch) and re-registers the floor's interactables under owner = scene.id.
//      - The exit door stays solid; leaving is the 'dorm:exit' interactable -> deps.onExit. Stairs are decor:
//        'dorm:stairs' / 'dorm:elevator' interactables swap the floor and call deps.placePlayer.
//      - pickFloor may be async; an answer that arrives after the floor changed, after exit() or after dispose()
//        is dropped, as are null / out-of-range answers and a picker that throws or rejects.
//      - dispose() is idempotent; afterwards setFloor / handleInteract return false. Shared materials and
//        furniture prototypes are freed when the LAST live DormInteriorScene is disposed.
//      - update() only toggles the ceiling (hidden while the camera is above it); no per-frame allocations.
//      - generateDormBuilding never throws on odd data (0 / NaN floors, empty roomTypes, silly footprint hints):
//        floors are clamped to [1, maxFloors (default 40)], width to [40, 76] m.
//   4. Optional per-frame: game.state.room = scene.roomAt(player.x, player.z)?.label ?? null (minimap / presence).
//      Remote players in the same dorm should only be shown when they are on the same floor (send floorIndex).
//   5. Automation (window.__game sweep): for (const t of scene.teleportTargets()) scene.teleportToRoom(t.roomId);
//      each target is a free spot just inside the room's door on its floor; validateLayout(layout) must be [].
//   6. Info plaques outside: layout.plaque (name, housing type label, room types, dining, capacity, year, sourceUrl).
//
// Dev harness: client/harness/dorms.html (npx vite --port 5211, open /harness/dorms.html).

import type { XZ } from '../../../shared/types.ts';
import type { FootprintHint } from './types.ts';

export * from './types.ts';
export { generateDormBuilding, HOUSING_LABEL, DORM_MIN_WIDTH, DORM_MAX_WIDTH } from './generate.ts';
export { validateLayout, reachableRooms, buildRoomGraph, roomWalkable, roomKey, countDesks, countKind } from './validate.ts';
export { computeWalls, floorColliderBoxes, furnitureRect, doorsOfRoom, doorInside, doorBands } from './geom.ts';
export type { ColliderBox, WallSeg } from './geom.ts';
export { FURNITURE, isSolid, sleepsOf, desksOf } from './furnitureKinds.ts';
export { floorInteractables, listEnterableRooms, floorLabel } from './interact.ts';
export type { DormInteractable, DormInteractData, DormRoomTarget } from './interact.ts';
export { buildFloorCollider } from './collide.ts';
export { buildDormFloor, disposeDormAssets } from './buildFloor.ts';
export type { DormFloorBuild, BuildFloorOptions } from './buildFloor.ts';
export { DormInteriorScene, plaqueText, setDormDaylight } from './scene.ts';
export type { DormSceneDeps, DormInteractionSink, DormFloorChoice } from './scene.ts';
export { FIXTURE_DORMS } from './fixtures.ts';
export { setDormVenueHook, dormVenueHook, venueSpots } from './venues.ts';
export { FRONT_DESKS, FRONT_DESK_DORMS, LLC_BY_DORM, MAIL_CENTER_DORM, frontDeskFor } from './reslife.ts';
export type { FrontDesk } from './reslife.ts';
export { roomWindows, windowZone, WINDOW_ROOMS } from './geom.ts';
export type { WindowSpan } from './geom.ts';
export type { DormVenueHook, DormVenueRef, VenueSpot } from './venues.ts';

/**
 * Width/depth of the smallest rectangle (over all edge directions) enclosing a building footprint.
 * Pass the result as DormGenOptions.footprintHint; the generator clamps it to sane sizes.
 */
export function footprintHintFromRing(ring: XZ[]): FootprintHint | undefined {
  if (ring.length < 3) return undefined;
  let best: FootprintHint | undefined, bestArea = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of ring) {
      const u = p[0] * ux + p[1] * uz, v = -p[0] * uz + p[1] * ux;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    const w = u1 - u0, d = v1 - v0;
    if (w * d < bestArea) { bestArea = w * d; best = { width: Math.max(w, d), depth: Math.min(w, d) }; }
  }
  return best;
}
