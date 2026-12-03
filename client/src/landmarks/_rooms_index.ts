// PUBLIC API of the "landmarks-rooms" module (barrel; same role as _outdoor_index.ts / _venue_index.ts
// for the sibling landmark modules). Nothing here imports the game core; three is the only dependency.
//
//   buildBoelter3420(opts)        interior room, LOCAL coordinates (door centre = origin, room towards -z)
//   buildFoxTheater(input, opts?) exterior LandmarkModel (+ emissiveLevel), ZONE 'ucla' coordinates, base y = 0
//   buildBruinTheater(input, opts?)  "
//
// WIRING (integrator, once the core is finished)
//
// 1. Theaters (exterior scene, zone 'ucla'):
//      const fb = findFoxBuilding(zone.buildings), bb = findBruinBuilding(zone.buildings);   // id -> name -> position
//      const fox = buildFoxTheater({ quality, buildings: fb ? [fb] : [], pois: [] });
//      const bruin = buildBruinTheater({ quality, buildings: bb ? [bb] : [], pois: [] });
//    for each model m:
//      - hide the generic extrusions whose Building.id is in m.replaces (empty when no footprint was found:
//        the model then stands on a synthetic block at the Broxton / Weyburn corner);
//      - scene.add(m.group, m.lowGroup); set both position.y = terrain height at the building
//        (Heightfield.heightAt at m.plaque.pos is a good sample); show m.group when the camera is nearer
//        than m.lodDistance, m.lowGroup beyond it;
//      - collision: for (const s of m.solids) grid.add(s.ring, s.holes, s.bottom + baseY, s.top + baseY, ref);
//        solids[0] is the building block; the marquee solid starts ~4 m up so players walk under it;
//      - grapple: register m.grapplePoints (+ baseY); [0] is the highest point (Fox tower top 51.8 m, Bruin fin 19.7 m);
//      - facts: put the fact marker / plaque at m.plaque.pos (+ baseY), rotation.y = m.plaque.facing;
//      - every frame: m.emissiveLevel = darkness (0 day .. 1 night, from the sky module; clamped, NaN ignored)
//        and m.update(dt, time) (bulb chase; a pure function of `time`, no allocations);
//      - teardown: m.dispose() (idempotent; removes both groups from their parent).
//
// 2. Boelter 3420 (interior scene for Boelter Hall floor 3):
//      const room = buildBoelter3420({ quality, plaqueText: fact?.text });   // default: BOELTER_3420_FACT.text
//      scene.add(room.group); position / rotate room.group so room.door.pos lands on the corridor door
//      (someone walking in faces yaw room.door.facing in room space); then room.group.updateMatrixWorld()
//      and transform collider rings, interactable positions and room.spawn by room.group.matrixWorld.
//      - collision: for (const c of room.colliders) grid.add(ring, undefined, c.bottom + y0, c.top + y0, ref);
//        the lintel collider (bottom = door height) keeps the 1.0 m door gap open for a standing player;
//      - interactions: for (const it of room.interactables) game.interactions.add({ id: 'b3420:' + it.id,
//        x, z, radius: it.radius, prompt: it.prompt, ... }); on 'interact' switch on it.kind:
//        'plaque' -> fact card (BOELTER_3420_FACT or the facts.json entry), 'imp' / 'teletype' -> flavour card,
//        'stamp' -> award the collectible, then room.setStampCollected(true);
//      - every frame: room.update(dt, time); leaving the scene: room.dispose();
//      - opts.lights = false when the interior scene supplies its own lights; hide room.ceiling for
//        cut-away / orbit cameras above 3 m.
//
// Standalone preview: client/harness/landmarks-rooms.html (?m=lab|fox|bruin&q=phone|laptop|desktop&night=1).
export { buildBoelter3420, BOELTER_3420_FACT, ROOM_3420, IMP_LIGHT_COUNT, impLightLevel } from './boelter3420.ts';
export type { Boelter3420Options, Boelter3420Room, RoomCollider, RoomInteractable, RoomInteractableKind } from './boelter3420.ts';
export { buildFoxTheater, findFoxBuilding, FOX_OSM_ID, FOX_TOWER_HEIGHT } from './foxTheater.ts';
export type { FoxTheaterOptions } from './foxTheater.ts';
export { buildBruinTheater, findBruinBuilding, BRUIN_OSM_ID, BRUIN_FIN_TOP } from './bruinTheater.ts';
export type { BruinTheaterOptions } from './bruinTheater.ts';
export { buildGlendon, findGlendonBuilding, GLENDON_OSM_ID, GLENDON_MAIN_HEIGHT, GLENDON_CORNER_HEIGHT } from './glendon.ts';
export { buildJamesWest, findJamesWestBuilding, JAMES_WEST_OSM_ID, JAMES_WEST_HEIGHT, CTO_POS, CTO_NOTE } from './jamesWest.ts';
export { buildAsheCenter, findAsheBuilding, ASHE_OSM_ID, ASHE_WING_HEIGHT, ASHE_TOWER_HEIGHT, FALLEN_PINE_POS, FALLEN_PINE_NOTE } from './asheCenter.ts';
export { buildJohnWooden, findJohnWoodenBuilding, WOODEN_CENTER_OSM_ID, WOODEN_CENTER_HEIGHT } from './johnWooden.ts';
export { buildAckermanStairs, findAckermanBuilding, ACKERMAN_OSM_ID } from './ackermanStairs.ts';
export type { TheaterModel } from './_rooms_theater.ts';
