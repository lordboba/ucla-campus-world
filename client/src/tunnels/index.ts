// tunnels — the explorable underground level under zone 'ucla', rendered from world/tunnels.json.
//
// IMPORTANT: the procedural network is an IMAGINATIVE APPROXIMATION, not the real UCLA utility tunnels (only the
// source 'osm' underpasses are real). The scene says so on a sign at every entrance; `tunnelDisclaimer(file)` /
// `scene.disclaimer` is the full text for the README / credits screen.
//
// ---------------------------------------------------------------------------------------------------------
// Wiring into Game (after the core is finished) - nothing here imports Game:
//
//   import { loadTunnelFile, TunnelScene, TUNNEL_SURVEY_QUEST } from './tunnels/index.ts';
//
//   const file = await loadTunnelFile();                       // world/tunnels.json
//   const tunnels = new TunnelScene({
//     file,
//     quality,                                                 // QualityPreset: 'phone' | 'laptop' | 'desktop'
//     interactions: game.interactions,                         // InteractionSystem satisfies TunnelInteractionHost
//     buildings: zone.buildings,                               // optional: exact "building above me"
//     uiRoot: game.ui.root,                                    // optional: built-in map overlay
//     collectedStamps: savedStampIds,
//     hooks: {
//       onExit: (ev) => {                                      // back to the surface
//         game.setZone('ucla', { x: ev.surfacePos[0], z: ev.surfacePos[1] });   // or enter ev.buildingId's interior
//       },
//       onStamp: (ev) => { if (ev.firstTime) stampBook.add(ev.stamp.id); },     // ids "stamp/..." from the file
//       onLocation: (ev) => hud.setArea(ev.segmentName ?? ev.nodeLabel, ev.building?.name),
//       toast: (text) => game.bus.emit('ui:toast', { text }),
//     },
//   });
//   game.scenes.register(tunnels);
//
//   // 1. interactions: scene interactables have owner === tunnels.id and kind 'tunnel-exit' | 'tunnel-stamp' | 'tunnel-map'
//   game.bus.on('interact', (ev) => { if (ev.target.owner === tunnels.id) ev.handled = tunnels.handleInteract(ev.target); });
//
//   // 2. going down: for every tunnels.accessNodes() add a surface interactable at node.surfacePos (kind of your
//   //    choice; basement doors belong inside node.buildingId, hatches / stairs / portals are outdoors), then:
//   function enterTunnels(nodeId: string) {
//     const p = tunnels.entryPoint(nodeId);                    // also primes the floor tracking
//     game.scenes.switchTo(tunnels.id);                        // enter(): registers interactables, builds nearby clusters
//     game.player.teleport(p.x, p.z, tunnels.collider, p.y);   // collider = CollisionGrid-backed TunnelCollider
//     game.player.face(p.yaw);
//     game.state.interior = tunnels.id;                        // hides the player from the surface for others
//   }
//   // 3. per frame the SceneManager calls tunnels.update(dt, camera, x, z); the game MUST keep
//   //    player.groundY = tunnels.groundAt(x, z) every frame (GameScene.groundAt) - floors are at -4..-6 m and ramp
//   //    up to 0, so without it the avatar floats at y = 0. groundAt() returns the last known floor when (x, z) is
//   //    outside the tunnels (never NaN). The steepest stair (ts039) rises ~0.35 m per 0.3 m of travel, so a
//   //    MAX_CLIMB below that would block it. update() ignores NaN positions and clamps dt to [0, 0.25].
//   //    Jumping: the bores are 2.6 m high and the jump apex is ~1.07 m, so a jumping avatar's head pokes through
//   //    the ceiling mesh (collision is 2D + wall height; there is no ceiling collision for the player). Either
//   //    accept it or disable jumping while game.scenes.current === tunnels. Pedestals / machinery are solid to
//   //    1.5 m above their tops so they cannot be jumped onto.
//   // 4. camera: tunnels.collider.segmentCast also stops at ceilings, so the orbit boom stays inside the bore;
//   //    a shorter default camDist (3-4 m) reads best underground. The scene sets its own fog + background.
//   // 5. quality changes: tunnels.setQuality(preset). Leaving: scenes.switchTo(...) -> exit() frees all GPU clusters.
//   // 6. quests (opt-in): feed surveyReduce() from onStamp / enterTunnels / onExit and show surveyProgress();
//   //    see quest.ts. Stamp ids are the file's (e.g. "stamp/steam-junction").
//   // 7. persistence: scene.collected (Set of stamp ids) and scene.explored.segments / .nodes (Sets; restore with
//   //    scene.explored.restore({ segments, nodes })) are the only state worth saving.
//   // 8. handleInteract() returns false (and does nothing) for targets it does not know; onExit never switches
//   //    scenes itself - the hook must do it. collectStamp() may be called while on the surface.
//   // 9. dispose(): game.scenes.unregister(tunnels.id) while another scene is current; frees every GPU resource.
//
// Not rendered: the file's non-graph `passages` and `culverts` lists. Stair wells / hatches / portals are scenery:
// leaving always goes through the exit interactable + hooks.onExit. Heights are the file's (grade = 0), not the
// terrain heightfield, so surfacePos.y must come from the surface scene.
//
// Pure parts (unit-tested, no DOM / WebGL): layout.ts, collision.ts, nav.ts, decor.ts, geometry.ts, signage.ts,
// stream.ts, mapview.ts, quest.ts, profile.ts. three.js / DOM: render.ts, scene.ts, harness.ts.
// Dev harness: client/harness/tunnels.html (?node=tn069&quality=desktop&view=top|graph).

export { TunnelScene, loadTunnelFile, TUNNEL_KIND_EXIT, TUNNEL_KIND_MAP, TUNNEL_KIND_STAMP } from './scene.ts';
export type { TunnelExitEvent, TunnelHooks, TunnelInteractionHost, TunnelLocationEvent, TunnelSceneOptions, TunnelStampEvent, TunnelStats } from './scene.ts';

export { buildTunnelLayout, TunnelLayout } from './layout.ts';
export type { Arm, FeatureKind, LaidNode, LaidSegment, Piece, Station, Wall, WallFeature } from './layout.ts';
export { buildTunnelCollision, TunnelCollider } from './collision.ts';
export { makeBuildingLocator, TunnelNav } from './nav.ts';
export type { BuildingLocator, ExitInfo, TunnelLocation, TunnelPath } from './nav.ts';
export { buildTunnelDecor, TunnelDecor } from './decor.ts';
export { buildClusterGeometry, buildNodeShell, buildSegmentShell } from './geometry.ts';
export type { ClusterGeometry, MeshData } from './geometry.ts';
export { directionLines, nodeSignLines, shortDisclaimer, tunnelDisclaimer, TunnelSignage } from './signage.ts';
export type { SignSpec } from './signage.ts';
export { buildClusters, ClusterStreamer } from './stream.ts';
export type { Cluster } from './stream.ts';
export { drawTunnelMap, ExploreTracker, mapProjection } from './mapview.ts';
export { newSurveyState, surveyProgress, surveyReduce, TUNNEL_SURVEY_QUEST } from './quest.ts';
export type { SurveyProgress, TunnelSurveyEvent, TunnelSurveyQuest, TunnelSurveyState } from './quest.ts';
export { TUNNEL_QUALITY } from './render.ts';
export type { TunnelQuality } from './render.ts';
