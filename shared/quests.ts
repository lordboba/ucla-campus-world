// ============================================================================================
// shared/quests.ts - the pure QUEST CORE shared by client and server.
// No DOM, no Node APIs, no three.js. Import with a relative .ts path:
//   client: import { ... } from '../../../shared/quests.ts'      server: '../../shared/quests.ts'
//
// DESIGN RULES (enforced by types and by client/tests/quests-core):
//   * Free roam is the default. Every quest is OPT-IN from the quest board and can be ignored forever.
//   * Any quest can be ABANDONED at any time with no penalty (`abandonQuest`); a timed-out run just ends.
//   * NOTHING is locked behind progress: QuestEffect has no lock/unlock/ability variant, QuestDef.gatesContent
//     is the literal `false`, and rewards are COSMETIC ONLY (CosmeticSlot: title | trail | accessory |
//     stamp-page | line-color).
//
// WHAT IS IN HERE
//   quests/types.ts      QuestId, QuestDef, QuestObjective, QuestPlan, QuestInstance, QuestEvent, QuestEffect
//   quests/catalog.ts    QUEST_DEFS (the quest board), COSMETIC_REWARDS, getQuestDef, getReward
//   quests/reducer.ts    startQuest(plan, now), advanceQuest(instance, event, now), abandonQuest, waypointFor,
//                        currentObjective, questTimeLeft
//   quests/generators.ts generateFirstDay / PhotoHunt / FinalsDelivery / GameDay / DormMoveIn / SwingTrial /
//                        LandmarkTour / TunnelSurvey (solo plans), generateBearTag / generateHideSeek (plan + config
//                        for the state machines), classRushPlan. All: (QuestData, seed) -> { quest | null, reason }
//   quests/data.ts       QuestData, questDataFromFiles, resolveLandmarks, ringSections, geometry helpers
//   quests/stamps.ts     Campus Explorer Stamps: buildStampBook, stampKey, stampsForEvent, collectStamps, stampProgress
//   quests/kick.ts       simulateKick(power, angle, aimX, wind), isGood(flight, goal), judgeKick, kickPosition
//   quests/tag.ts        createTagState, tagStep(state, input, now), tagOutcomeFor
//   quests/hideSeek.ts   createHideSeekState, hideSeekStep(state, input, now), hideSeekViewFor, hideSeekOutcomeFor
//   quests/protocol.ts   C2SQuest, S2CQuest, QUEST_LIMITS, parseC2SQuest, questDoneProblem, insertBoardEntry
//   quests/rng.ts        mulberry32, hashSeed, pick, shuffled, randInt
//
// CLIENT WIRING (after the core Game is finished)
//   1. After the world files are loaded build the data once:
//        const data = questDataFromFiles({ ucla, rosebowl, classrooms, dorms, facts, pois, tunnels,
//                                          seatSections: <from the Rose Bowl landmark model>, goalPosts, landmarks });
//        const book = buildStampBook(data);
//   2. Quest board UI lists QUEST_DEFS. When the player picks a solo quest:
//        const g = generateFirstDay(data, seed);      // seed e.g. hashSeed(`${playerId}:${Date.now()}`)
//        if (g.quest) ({ instance, effects } = startQuest(g.quest, Date.now())); else show g.reason;
//   3. Translate game events into QuestEvents and feed BOTH the active quest and the stamp book:
//        interior entered (EventBus)      -> { t: 'entered-building', buildingId }
//        classroom entered                -> { t: 'entered-room', classroomId }
//        dorm room entered                -> { t: 'entered-dorm-room', dormId, room }
//        zone changed (bus)               -> { t: 'entered-zone', zone }
//        every ~250 ms while a quest runs -> { t: 'reached-point', zone, pos: [x, z], agl: y - terrainHeight }
//        InteractionSystem 'use' on a POI / plaque / counter / the move-in cart
//                                         -> { t: 'reached-poi', poiId } / { t: 'interacted', targetId }
//                                            (plaque targetId = landmark id, e.g. 'royce-hall'; cart = 'cart')
//        Rose Bowl model seat section     -> { t: 'reached-section', sectionId }
//        kick minigame released           -> { t: 'kicked', power, angle, aimX }  (the reducer runs the physics)
//        tunnel / fact stamp picked up    -> { t: 'collected', stampKey: stampKey('tunnel', stamp.id) }
//        once a second                    -> { t: 'tick' }
//      then: ({ instance, effects } = advanceQuest(instance, ev, Date.now()));
//            ({ collected, effects: stampFx } = collectStamps(book, collected, stampsForEvent(book, ev)));
//   4. Apply effects: toast -> HUD toast; waypoint -> waypoint marker / minimap pin (place.y is metres above
//      local ground: add Heightfield.heightAt); objective -> tracker text; hint -> photo-hunt hint panel;
//      carry -> show/hide the carried prop on the avatar; reward -> add the id to the player's unlocked
//      cosmetics (persist locally); complete -> results card and, for solo quests,
//      send { t: 'quest:done', questId, ms, score, medal }; ended -> clear the tracker.
//   5. "Abandon" button -> abandonQuest(instance, Date.now()). Persist `instance` (plain JSON) if you want
//      quests to survive a reload; persist the stamp set and unlocked cosmetics in localStorage.
//   6. Multiplayer: send C2SQuest messages from the quest board (rush:opt, lobby:*). On tag:state / hs:state
//      render roles and timers from the authoritative state; on tag:event 'tagged' with by === me feed
//      { t: 'tagged', targetId }; on activity:result feed { t: 'match-ended', outcome, points } to the reducer.
//
// SERVER WIRING
//   * Hub: if (isC2SQuestType(msg.t)) { const q = parseC2SQuest(msg); if (!q) -> quest:error 'bad-message' }.
//   * Class Rush becomes opt-in: call ClassRush.addPlayer(id) on { t:'rush:opt', in:true } and removePlayer(id)
//     on in:false / disconnect (NOT on join any more); send game updates as rush:state to opted-in ids only and
//     drop `game` from what opted-out players see. 'claim' keeps working unchanged for opted-in players.
//   * Lobbies: keep Map<lobbyId, { info: LobbyInfo, tag?: TagState, hs?: HideSeekState }>. lobby:create ->
//     generateBearTag(data, seed) / generateHideSeek(data, seed, { buildingId }) -> createTagState(config) /
//     createHideSeekState(config). Feed every member's PlayerState update as a 'move' input, tag:claim /
//     hs:found as 'claim', a 1 Hz timer as 'tick', disconnects as 'leave'. Broadcast the returned events
//     and state (hideSeekViewFor per recipient); on 'ended' send activity:result built from
//     tagOutcomeFor / hideSeekOutcomeFor.
//   * Hide and Seek secrecy: the regular 10 Hz 'snap' carries PlayerState.interior/room/p for everyone. While a
//     round is in phase 'hiding' or 'seeking', blank those fields for unfound hiders in the snap sent to that
//     lobby's seeker (or the seeker's client can simply read where everybody is).
//   * quest:done: rate-limit with QUEST_LIMITS.doneCooldownMs, then insertBoardEntry per quest.
// ============================================================================================
export * from './quests/types.ts';
export * from './quests/rng.ts';
export * from './quests/catalog.ts';
export * from './quests/data.ts';
export * from './quests/kick.ts';
export * from './quests/reducer.ts';
export * from './quests/generators.ts';
export * from './quests/stamps.ts';
export * from './quests/tag.ts';
export * from './quests/hideSeek.ts';
export * from './quests/protocol.ts';
