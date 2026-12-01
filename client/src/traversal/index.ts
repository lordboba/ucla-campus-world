// Traversal: the game's grapple-and-swing movement (public API).
//
// What is in here
//   stepTraversal / stepTraversalInto   pure deterministic simulation: on-foot (same speeds as player/controller.ts),
//                                       grapple swing, pump, reel, release boost, chained swings, wall-run,
//                                       wall-climb / mantle, landing roll, swept collision, zone bounds.
//   TraversalWorld + buildAnchorIndex   solids (prisms) and grapple anchors derived from a Zone.
//   TraversalDriver                     fixed-timestep wrapper with render interpolation and input latching.
//   GrappleLineRenderer                 ribbon lines + anchor flash for local and remote players (three.js).
//   traversalAnim / poseHint            anim names ('fall' | 'swing' | 'wallrun' | 'climb' | 'roll' + idle/walk/run) and pose hints.
//   suggestFov / suggestCamDist / suggestLookAhead / speedFx   camera suggestions (pure).
//   createSwingBot / runBot             scripted traveller that uses only TraversalInput (tests, e2e, attract mode).
//
// Wiring into Game (after the core is finished) — nothing in here touches Game on its own:
//   1. World, once per exterior zone (after the zone + terrain are loaded):
//        const world = buildAnchorIndex(zone, {
//          groundAt: (x, z) => heightfield.heightAt(x, z),
//          buildingGround: (id) => terrainFile.buildingGround[id],
//          baseOf: ...          // only if buildings are NOT seated at BuildingGround.y by the renderer
//          skipBuilding: (b) => landmarkReplaces.has(b.id),
//          extraSolids: landmark.solids (bottom/top offset by the landmark base height),
//          landmarkPoints: landmark.grapplePoints (y offset by the landmark base height),
//          trees: collectTreePositions(zone, collider),   // so anchors match the trees that are drawn
//        });
//      Interiors: pass a TraversalWorld with their own prisms and no anchors (on-foot only), or keep using
//      PlayerController there.
//   2. Simulation: const driver = new TraversalDriver(world); driver.teleport(x, y, z, yaw) on spawn / setZone /
//      player.teleport. Each frame, instead of the movement part of PlayerController.update():
//        input: fill a TraversalInput from player/input.ts — moveX, moveY, run, jump = input.jumpHeld,
//               camYaw/camPitch = player.camYaw/camPitch, grapple = (KeyQ || right mouse || touch 'swing' button held),
//               reel = wheel or R/F (optional), aim* = camera forward when pointer-locked (optional).
//               While game.blockInput(...) is active or !player.canMove pass createInput() (neutral).
//        driver.update(dt, input);
//        player.position.set(driver.render.x, driver.render.y, driver.render.z); player.yaw = driver.render.yaw;
//        player.groundY = driver.state.y when grounded (so the existing orbit camera floor clamp keeps working);
//        then player.updateCamera(dt, collider) as today.
//      The avatar: Avatar.update(dt, anim, speed) with anim = traversalAnim(driver.state); poseHint() gives lean /
//      bank / spin / arm raise for the new anims ('fall' | 'swing' | 'wallrun' | 'climb' | 'roll').
//   3. Camera feel (optional): camera.fov = lerp(fov, suggestFov(baseFov, speed)); boom = suggestCamDist(player.camDist, speed, attached);
//      add suggestLookAhead(state, tmp) to the look-at target.
//   4. Network: state.anim = traversalAnim(driver.state) (PlayerState.anim | TraversalAnim) and the PlayerTraversalExt
//      field g = attached ? [ax, ay, az] : null on the outgoing 'state' message. Positions are plain p = [x, y, z];
//      top speed is capped at TRAVERSAL.MAX_SPEED (38 m/s), under the server's 60 m/s validation.
//   5. Lines: const lines = new GrappleLineRenderer({ quality }); scene.add(lines.group) (re-parent on scene switch).
//      Every frame: lines.setLocal(driver.state, pose, 'local', render.x, render.y, render.z);
//      for each visible remote player: lines.setRemote(id, interpolatedP, playerState.g, colour);
//      lines.retain(id => id === 'local' || remotePlayers.has(id)); lines.update(dt, camera). dispose() on shutdown.
//   6. Events for audio / fx: compare driver.state.attachSeq / releaseSeq / landSeq with the previous frame
//      (e.g. bus.emit('traversal:attach', ...)); state.lastBoost > 1 right after a release = well-timed launch.
//   7. Touch: add one 'swing' button to ui/touchControls.ts that sets a boolean while pressed -> input.grapple.
//      Press = fire at the best anchor (keeps looking while held if none is in reach), hold = stay attached,
//      release = launch. Keyboard: hold Q / right mouse to swing, Space = jump (or release with a hop), Shift = run.
//
// Things an integrator should know without reading the internals:
//   - Zone bounds come from zone.bounds (override with opts.bounds); the player is held 0.5 m inside them.
//   - Any position may be handed in (spawn, server correction, door exit): a state that sits inside a solid is
//     moved out on the next step (sideways when < 2 m inside a wall, otherwise onto that roof) and a non-finite
//     state is reset to finite numbers. traversalDebug counts these (unsticks / nanResets / reverts) for a dev HUD;
//     in normal play all three stay at 0.
//   - dt is clamped to 0.1 s per call and dt <= 0 / NaN is a no-op that keeps button presses pending. Use
//     TraversalDriver (fixed 1/60 ticks, at most 6 per frame) rather than calling stepTraversal with frame dt.
//   - stepTraversal() allocates the returned state; per frame use TraversalDriver or stepTraversalInto(s, s, ...).
//   - The release boost (state.lastBoost > 1) needs >= 0.15 s on the line, full after 0.45 s: taps give none.
//   - Prisms are flat-topped (roofShape is ignored) and trees are anchors only, not solids; tree-top height is
//     opts.treeHeight (7.5 m) above the terrain.
//   - GrappleLineRenderer: setLocal()/setRemote() must be called every frame while a line exists (a line that is
//     not refreshed retracts in 0.16 s); at most maxLines (24) lines, extra ones are skipped. 2 draw calls total.
//
// Added by the integration / game-feel pass (app/features/traversal.ts is the wiring):
//   buildAnchorIndexFromSolids       the world from the EXACT solids a scene collides with (its CollisionGrid).
//   TraversalWorld.groundAt(x, z, fromY)   walkable ground incl. stairs / decks / roofs within reach of the feet.
//   pickSwingAnchor / lastPick       the anchor choice re-ranked by a PREDICTED swing (the candidate arcs are simulated);
//                                    lastPick.blocked = that anchor's swing would end in a wall -> the line ZIPs
//                                    the player to the roof edge instead (state.zip; a tap is enough, jump cancels).
//   on foot: response curves (GROUND_ACCEL / GROUND_STOP ...), coyote time, jump buffer, variable jump height,
//            the walker's climb rule (player/climbRule.ts); in the air: glancing wall hits deflect (DEFLECT_KEEP).
//   state counters for events: jumpSeq / landImpact / impactSeq (+ attachSeq / releaseSeq / landSeq).
//   feel.ts FeelTracker (events + combo), fx.ts TraversalFx (dust, wind streaks), hud.ts TraversalHud (reticle,
//   combo chip, speed), sweep.ts (route sweep + on-foot measurements; scripts/traversal-sweep.ts, e2e/traversal.cjs).
//   traversalDebug.legacyAim: MEASUREMENT ONLY — the pre-pass anchor choice / wall response for before / after runs.
//
// Dev harness: client/harness/traversal.html (vite dev server), window.__trav.
export { TRAVERSAL, createInput, createState, copyState } from './types.ts';
export type { Anchor, AnchorKind, Prism, TraversalBounds, TraversalInput, TraversalState, TraversalWorld, WallMode } from './types.ts';
export { stepTraversal, stepTraversalInto, attachTo, lastPick, pickSwingAnchor, traversalDebug } from './step.ts';
export { buildAnchorIndex, buildAnchorIndexFromSolids, TraversalWorldIndex } from './world.ts';
export type { AnchorIndexOptions, SolidIndexOptions, SolidInput } from './world.ts';
export { pickAnchor, lineClear, swingBlocked, intentDir } from './aim.ts';
export { supportAt, segmentBlocked, prismContaining, insidePrismXZ } from './geom.ts';
export { TraversalDriver } from './driver.ts';
export { traversalAnim, poseHint, createPoseHint, suggestFov, suggestCamDist, suggestLookAhead, speedFx } from './camera.ts';
export type { PoseHint, TraversalAnimName } from './camera.ts';
export { ribbonPoint, RIBBON_THROW_TIME, RIBBON_FLASH_TIME } from './ribbon.ts';
export { GrappleLineRenderer } from './lineRenderer.ts';
export type { GrappleLineOptions } from './lineRenderer.ts';
export { createSwingBot, runBot, heightAboveGround } from './bot.ts';
export { FeelTracker, COMBO_GRACE } from './feel.ts';
export type { FeelEmit, FeelEvents } from './feel.ts';
export type { BotRunResult, SwingBot, SwingBotOptions } from './bot.ts';
