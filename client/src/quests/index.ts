// quests - client side of the OPT-IN quests, on top of the pure core in shared/quests.ts.
//
// Free roam is the default and stays the default: until the player opens the board (HUD button / key J / an
// in-world quest board) nothing is shown, tracked, persisted or sent. Every run can be dropped instantly with
// no penalty (and undone for 8 s). Rewards are cosmetics only. Class Rush is an opt-in card on the board; while
// opted out nothing about it appears anywhere.
//
// Self-contained: imports three (world/props.ts only), shared/*.ts and one TYPE from core/events.ts (Waypoint,
// for a compile-time compatibility check). Nothing here edits main.ts, the core or ui/styles.css.
//
// PUBLIC API (everything else in this directory is internal)
//   QuestManager            framework-free state + rules (manager.ts); observable via subscribe()/getState()
//   QuestHost               the small interface the manager talks to the game through
//   connectQuestEvents      bus adapter (events.ts); QuestBusEvents lists the new bus events
//   connectQuestNet         socket adapter for S2CQuest frames
//   QuestUi                 DOM: board, tracker chip, photo viewer, lobby, field goals, results, wardrobe
//   buildBoard / trackerModel / hudModel / wardrobeModel / lobbyView   pure view models (also used by tests)
//   createQuestBoardProp / createCheckpointRing / createCarriedItem / attachCarriedItem / createObjectiveBeacon
//   sampleTrajectory        kick flight -> Float32Array for a 3D ball
//   saneServerFrame / usableInstance / usableObjective   shape checks for server frames and saved runs
//
// WIRING (after the core Game exists; `game` = window.__game.game)
//
//   import { buildStampBook, collectStamps, questDataFromFiles, stampsForEvent } from '../../shared/quests.ts';
//   import { QuestManager, QuestUi, connectQuestEvents, createQuestBoardProp, QUEST_BOARD_INTERACT } from './quests/index.ts';
//
//   // 1. data: build ONCE after the world files are loaded (build a NEW object if a file arrives later)
//   const data = questDataFromFiles({ ucla, rosebowl, classrooms, dorms, facts, pois, tunnels,
//                                     seatSections /* Rose Bowl model */, goalPosts, landmarks });
//
//   // 2. manager + UI. `ui` is assigned right after the manager; the manager only calls setWaypoint / carry /
//   //    applyCosmetics / showPhoto during construction (to restore a saved run), never toast.
//   let ui: QuestUi;
//   const manager = new QuestManager({
//     data,
//     host: {
//       toast: (text, o) => (o?.action ? ui.toast(text, o) : game.bus.emit('ui:toast', { text, ms: o?.ms })),
//       setWaypoint: (wp, place) => { game.setWaypoint(wp); beacon.show(place); },   // place.y = metres above ground
//       carry: { attach: (item, n) => carried.show(item.id, n), detach: () => carried.hide() },
//       applyCosmetics: (equipped, rewards) => avatarCosmetics.apply(rewards),       // title / trail / line colour / accessory
//       send: (msg) => game.net.send(msg),                                           // C2SQuest (see step 5)
//       claimRush: (classroomId) => game.net.claim(classroomId),
//       onKick: (kick) => stadiumBall.fly(sampleTrajectory(kick.flight)),            // optional 3D ball
//     },
//   });
//   ui = new QuestUi({
//     root: game.ui.root, manager,
//     onOpenChange: (open) => game.blockInput('quests', open),
//     extras: () => ({ stamps: { collected: almanac.count, total: book.total } }),   // optional
//     onOpenStampBook: () => facts.panel.open(),                                     // optional
//   });
//   document.querySelector('.hud-buttons')?.append(ui.createHudButton());            // no layout shift: one more button
//
//   // 3. events. Existing bus events are mapped as they are; other modules (or the integrator on their behalf)
//   //    emit the new ones listed in QuestBusEvents (room:entered, dorm:room-entered, building:entered,
//   //    poi:reached, section:reached, stamp:collected, plaque:read, traversal:checkpoint, quest:use,
//   //    quest:event, quest:server, quest:board). Add `extends QuestBusEvents` to GameEvents.
//   connectQuestEvents(game.bus, manager, { ui });
//   game.addSystem(() => {                                   // throttled inside: 1 Hz tick + 4 Hz position,
//     const s = game.state;                                  // and a no-op while free-roaming
//     manager.update(s.interior === null ? { zone: s.zone, x: s.pos[0], z: s.pos[2], agl: s.pos[1] - terrain.heightAt(s.pos[0], s.pos[2]) } : null);
//   });
//   //    Callback-style modules can call the manager directly instead of going through the bus:
//   //      facts onStamp:      for (const st of stamps) manager.feed({ t: 'collected', stampKey: st.key })
//   //      facts plaque read:  manager.feedInteraction(placeId)      // landmark ids are aliased automatically
//   //      tunnels stamp:      manager.feed({ t: 'collected', stampKey: stampKey('tunnel', stamp.id) })
//   //      traversal rings:    manager.feed({ t: 'checkpoint', index })   (or rely on the 4 Hz position check)
//   //      dorms:              manager.feed({ t: 'entered-dorm-room', dormId, room: String(unit.number) })
//   //      move-in cart prop:  manager.feedInteraction('cart')
//   //    Stamp-book rewards from collectStamps(...) go through the same wardrobe: manager.applyExternalEffects(fx).
//
//   // 4. in-world quest boards: a prop + an interactable of kind 'questBoard' (connectQuestEvents opens the UI)
//   const board = createQuestBoardProp(); board.object.position.set(x, terrain.heightAt(x, z), z); scene.add(board.object);
//   game.interactions.add({ id: 'questBoard:bruin-plaza', x, z, owner: sceneId, ...QUEST_BOARD_INTERACT });
//
//   // 5. network. Route every server frame the net layer does not know to the manager, e.g. in net/client.ts
//   //    `default: bus.emit('quest:server', { msg })`, and expose a raw send for C2SQuest. connectQuestEvents
//   //    already maps net:welcome (player id, names, online), net:status, net:joined, net:snap and the legacy
//   //    net:game frame (used for Class Rush ONLY while opted in). Also: manager.setServerOffset(
//   //    game.net.serverNow() - Date.now()) after the welcome, and REMOVE the always-on Class Rush banner /
//   //    auto-waypoint from the core HUD: the board card + tracker replace it.
//   //    Tag / hide-and-seek claims are made by the game (it knows who is in reach): manager.claimTag(id) when
//   //    "it" touches someone, manager.claimFound(id) when the seeker interacts with a hider in the same room.
//
//   // 6. world props for the active objective (see world/props.ts): createObjectiveBeacon() at the waypoint
//   //    place, createCheckpointRing(radius) per TrialCheckpoint of a time-trial objective (setState next /
//   //    upcoming / passed from instance.progress.checkpoint), createCarriedItem(item.id, count) +
//   //    attachCarriedItem(avatar.root, prop) from host.carry.
//
// ROBUSTNESS CONTRACT (what the integrator can rely on; covered by tests/quests/adversarial.test.ts)
//   * Nothing from outside can throw through the manager: host hooks are wrapped (a throwing toast / waypoint /
//     avatar hook is logged and skipped), persisted runs are deep-validated on load (validate.ts) and dropped
//     when damaged, server frames are shape-checked (malformed or foreign frames are ignored), startPlan refuses
//     unusable plans, and a non-finite clock / position / prop argument is ignored or replaced by a default.
//   * manager.update() is safe to call every frame: it returns immediately in free roam, steps at most 1 Hz
//     (tick) + 4 Hz (position), publishes state only when something changed, and recovers when the wall clock
//     is set back.
//   * Photo Hunt: the waypoint AND the raw place handed to host.setWaypoint carry the building name only (plus
//     the floor once the floor hint is out), never the room. Do not read manager.getState().solo.objectives to
//     label anything on screen during a photo hunt: the plan itself necessarily contains the answer.
//   * The results card is non-modal and leaves by itself after 30 s; QuestUi.dispose() removes every node,
//     listener and timer it created. Every world prop's dispose() frees its geometries / materials / texture.
//   * Costs (measured): quest board 1 draw call (+1 for the sign texture) / ~330 triangles; checkpoint ring
//     2 calls / 400-1300 triangles by preset; beacon 2 calls / 60-144 triangles; carried item 1 call / <300.
//
// KNOWN GAPS IN THE SHARED CORE / PROTOCOL (reported, not worked around in shared/)
//   * There is no 'request hint' QuestEvent: the Hint button moves objectiveStartedAt back so the next timed
//     hint is due (photoModel.requestNextHint). Same cost as a timed unlock.
//   * The lobby protocol has no per-player "ready" flag: the lobby shows who is there and the host starts.
//   * Photo file names contain the classroom id; the viewer paints photos on a canvas so the name is not a
//     long-press away, but it is still visible in the network tab.
export { QuestManager, UNDO_MS, ALL_REWARDS } from './manager.ts';
export type {
  PlayerPosition, QuestGenOptions, QuestHost, QuestManagerOptions, QuestManagerState, QuestResult, QuestSlot, QuestWaypoint,
  RushState, StartResult, ToastOptions, ToastTone,
} from './manager.ts';
export { connectQuestEvents, connectQuestNet, defaultMapScene, interactTargetId } from './events.ts';
export type { BusLike, ConnectOptions, QuestBusEvents } from './events.ts';
export { QuestUi } from './ui/questUi.ts';
export type { BoardActivityCard, QuestUiOptions } from './ui/questUi.ts';
export { buildBoard, hudModel, questCard, trackerModel, wardrobeModel } from './models.ts';
export type { BoardExtras, BoardFilter, HudModel, QuestCard, TrackerItem, TrackerModel, WardrobeModel } from './models.ts';
export { initialLobbyState, lobbyView, reduceLobby } from './lobbyModel.ts';
export type { LobbyState, LobbyView } from './lobbyModel.ts';
export { photoLadder, photoUrl } from './photoModel.ts';
export type { HintRung, PhotoLadder } from './photoModel.ts';
export { createKickMeter, meterValues, pressMeter, resolveKick, sampleTrajectory } from './kickModel.ts';
export type { KickMeter, KickResult } from './kickModel.ts';
export { loadSave, memoryStore, parseSave, QUEST_SAVE_KEY, QUEST_SAVE_VERSION, safeLocalStorage } from './storage.ts';
export type { EquippedCosmetics, KeyValueStore, QuestRecord, QuestSave } from './storage.ts';
export {
  attachCarriedItem, CARRY_OFFSET, createCarriedItem, createCheckpointRing, createObjectiveBeacon, createQuestBoardProp, QUEST_BOARD_INTERACT,
} from './world/props.ts';
export type { CheckpointRing, ObjectiveBeacon, QuestProp, RingState } from './world/props.ts';
export { makeFixtureQuestData } from './fixture.ts';
export { saneServerFrame, usableInstance, usableObjective } from './validate.ts';
