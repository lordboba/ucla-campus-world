// ============================================================================================
// server/src/quests - server side of the opt-in quests (built on the pure core in shared/quests.ts).
//
// PUBLIC API
//   class QuestServer({ host, configs, rush?, ...LobbyOptions })
//     onRaw(playerId, raw: unknown)            decoded frame with a quest `t` -> validate + dispatch
//     onMessage(playerId, msg: C2SQuest)       same, for an already-typed message (re-validated)
//     onPlayerState(playerId, state)           after the hub accepted a 'state' message
//     onLeave(playerId)                        from Hub.disconnect (lobby cleanup, rush opt-out, limiter cleanup)
//     tick(now?)                               from the hub's 10 Hz tick (rush timers, activity clocks, idle lobbies)
//     onRushClaim(playerId, classroomId)       the legacy { t: 'claim' } -> ClaimResult (broadcasts on success)
//     isRushOptedIn(id), gameFor(id)           opt-in predicate / per-viewer GameState for legacy messages
//     redactSnap(viewerId, players)            hide unfound hiders from the seeker in the 10 Hz 'snap'
//     lobbyList(), board(questId), .lobbies (LobbyManager), .boards (SoloBoards), .rush (RushOptIn | null)
//   interface QuestHost { send(playerId, msg), broadcast(msg, filter?), getPlayer(id), now(), random?() }
//   validateC2SQuest(raw) -> { ok, msg } | { ok: false, error }      pure validation of every C2SQuest
//   activityConfigsFromQuestData(data | () => data), loadQuestData(worldDir), fixtureActivityConfigs(opts)
//   RushOptIn (policy around ClassRush), EMPTY_GAME, SoloBoards, LobbyManager, QUEST_SERVER_LIMITS
//
// WIRING INTO server/src/hub.ts (nothing in this directory edits the hub)
//   1. Construct next to `this.game`:
//        this.quests = new QuestServer({
//          host: {
//            send: (id, msg) => { const c = this.players.get(id); if (c) this.sendTo(c, msg); },
//            broadcast: (msg, filter) => this.broadcastWhere(msg, filter),   // see 4.
//            getPlayer: (id) => this.players.get(id)?.player ?? null,
//            now: this.now, random: opts.random,
//          },
//          configs: activityConfigsFromQuestData(() => questData),  // questData = loadQuestData(<client world dir>)
//          rush: this.game,
//        });
//      (S2C in shared/types.ts must be widened to S2C | S2CQuest for sendTo / broadcast.)
//   2. In Hub.handle, after the flood limiter and BEFORE parseC2S (parseC2S rejects unknown `t`):
//        peek at the JSON: if (isC2SQuestType(obj.t)) { if (!conn.player) -> error 'join first';
//        else this.quests.onRaw(conn.player.id, obj); return; }
//      Keep the maxMessageBytes check that parseC2S does for the legacy path.
//   3. Class Rush opt-in:
//        join:        delete `this.game.addPlayer(player.id)` and the two 'game' broadcasts;
//                     welcome.game = this.quests.gameFor(player.id)   (an empty GameState: nobody is opted in on join)
//        disconnect:  replace `this.game.removePlayer(p.id)` + the 'game' broadcast with this.quests.onLeave(p.id)
//        tick:        replace `for (const u of this.game.tick()) this.broadcastGame(u)` with this.quests.tick(now)
//        'claim':     const res = this.quests.onRushClaim(player.id, msg.classroomId);
//                     if (!res.ok) sendTo(conn, { t: 'error', message: `claim rejected: ${res.reason}` });
//      Opted-in players get rush:state (with the GameState) from QuestServer; the legacy 'game' message is no
//      longer sent to anyone. If the client still needs 'game', broadcast it with the same predicate:
//        broadcastWhere({ t: 'game', game, event }, this.quests.isRushOptedIn).
//   4. Add a filtered broadcast:
//        private broadcastWhere(msg, filter?: (id: string) => boolean) {
//          const data = JSON.stringify(msg);
//          for (const [id, c] of this.players) if (!filter || filter(id)) try { c.transport.send(data) } catch {}
//        }
//   5. 'state' case, after the fields were copied onto `player`: this.quests.onPlayerState(player.id, player).
//   6. Hide and Seek secrecy in Hub.tick: instead of one serialised 'snap' for everyone,
//        const roster = this.roster();
//        for (const [id, c] of this.players) {
//          const view = this.quests.redactSnap(id, roster);          // === roster for almost everybody
//          c.transport.send(view === roster ? shared : JSON.stringify({ t: 'snap', players: view }));
//        }
//      The client must not draw players whose interior is HIDDEN_INTERIOR ('~hidden').
//
// BEHAVIOUR NOTES
//   * A player is in at most one lobby; empty lobbies are deleted at once; a lobby that sits in phase
//     'lobby' or 'ended' for QUEST_LIMITS.lobbyIdleCloseMs is closed (members get lobby:state null +
//     quest:error 'lobby-closed'). Host migration is the state machines' (next player in join order).
//   * Rejections of lobby operations arrive as quest:error; rejected tag:claim / hs:found arrive as
//     tag:event / hs:event { t: 'rejected' } to the claimer only.
//   * Positions, rooms and solo times are client-reported: the server checks consistency (same zone and
//     interior, distance, room ids, plausible durations), not truth. host.getPlayer is called on the hot
//     path (every accepted 'state' and every claim) and must be an O(1) lookup returning the LIVE player.
//   * Bear Tag indoors: tags need both players in the same zone AND interior; a player inside a building
//     never earns or keeps plinth safety (interior coordinates are not campus coordinates).
//   * Hide and Seek claims need seeker and hider in the lobby's building (PlayerState.interior ===
//     Building.id; set strictInterior: false if the client reports interiors differently), within
//     hideSeekFoundRadiusM, on top of the shared same-room rule. The clock is applied before the checks.
//   * lobby:create is refused ('rejected') when the config provider returns a reason, throws, or returns a
//     config with non-finite / non-positive durations; maxPlayers is clamped to [2, 16], minPlayers to >= 2.
//   * Hub.disconnect: call quests.onLeave(p.id) while or after the player is removed - it sends nothing to the
//     leaver and only needs host.send to be a no-op for unknown ids. Result names come from getPlayer, so
//     members who left before the end are simply absent from activity:result.
//   * Cost (measured, 16-player lobby, Node 22, shared 4-CPU box): onPlayerState ~1 us, tick ~1 us per
//     running lobby; one tag:state / hs:state per member per second while a round runs.
//   * Leaderboards are in memory only and keyed by sanitised display name (shared insertBoardEntry).
// ============================================================================================
export { QuestServer, HIDDEN_INTERIOR, type QuestHost, type QuestServerOptions } from './questServer.ts';
export { LobbyManager, type ActivityConfigs, type LobbyIO, type LobbyOptions, type QuestPlayerView } from './lobbies.ts';
export { RushOptIn, EMPTY_GAME, type RushGame, type RushOut, type RushStateMsg } from './rush.ts';
export { SoloBoards, type DoneMsg } from './leaderboard.ts';
export { validateC2SQuest, isSafeId, LOBBY_ID_RE, QUEST_SERVER_LIMITS, type QuestParse } from './validation.ts';
export { activityConfigsFromQuestData, fixtureActivityConfigs, loadQuestData } from './configs.ts';
