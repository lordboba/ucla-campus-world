// QuestServer: the hub-facing facade for everything quest-related on the server.
// Logic only - the hub owns sockets, JSON, the flood limiter and the player roster; clock and randomness
// are injected through QuestHost. See index.ts for the wiring.
import { QUEST_LIMITS, type C2SQuest, type LobbyInfo, type QuestBoardEntry, type QuestId, type S2CQuest } from '../../../shared/quests.ts';
import type { GameState, PlayerState } from '../../../shared/types.ts';
import type { ClaimResult } from '../game.ts';
import { RateLimiter } from '../validation.ts';
import { SoloBoards } from './leaderboard.ts';
import { LobbyManager, type ActivityConfigs, type LobbyOptions, type QuestPlayerView } from './lobbies.ts';
import { EMPTY_GAME, RushOptIn, type RushGame, type RushOut } from './rush.ts';
import { QUEST_SERVER_LIMITS, validateC2SQuest } from './validation.ts';

/** Everything QuestServer needs from the hub. */
export interface QuestHost {
  /** Deliver one message to one joined player (no-op when they are gone). */
  send(playerId: string, msg: S2CQuest): void;
  /** Deliver to every joined player, or only those for which `filter(playerId)` is true. */
  broadcast(msg: S2CQuest, filter?: (playerId: string) => boolean): void;
  /** The hub's current view of a joined player, or null. PlayerState satisfies QuestPlayerView. */
  getPlayer(id: string): QuestPlayerView | null;
  /** Epoch ms. */
  now(): number;
  /** [0, 1); used for lobby seeds when the client sends none. Defaults to Math.random. */
  random?(): number;
  /** Players connected right now (all zones); a Grand Prix started by the only player skips its join window. */
  playerCount?(): number;
  /** Server time of the player's last teleport (explicit map teleport or refused jump); -Infinity when none / unknown. */
  teleportedAt?(playerId: string): number;
}

export interface QuestServerOptions extends LobbyOptions {
  host: QuestHost;
  /** Per-round configs for Bear Tag / Hide and Seek (activityConfigsFromQuestData or fixtureActivityConfigs). */
  configs: ActivityConfigs;
  /** The hub's ClassRush instance. Omit to run without Class Rush (rush:opt is then refused). */
  rush?: RushGame;
}

interface PlayerLimits { ops: RateLimiter; create: RateLimiter; claims: RateLimiter; rushOpt: RateLimiter; finish: RateLimiter; lastDoneAt: number; lastRaceAt: number }

/** PlayerState.interior value used by redactSnap for hidden hiders: never equals a real Building.id. */
export const HIDDEN_INTERIOR = '~hidden';

export class QuestServer {
  readonly lobbies: LobbyManager;
  readonly boards = new SoloBoards();
  readonly rush: RushOptIn | null;
  private readonly host: QuestHost;
  private readonly limits = new Map<string, PlayerLimits>();

  constructor(opts: QuestServerOptions) {
    this.host = opts.host;
    this.lobbies = new LobbyManager(opts.host, opts.configs, opts);
    this.rush = opts.rush ? new RushOptIn(opts.rush) : null;
  }

  // ------------------------------------------------------------------ hub entry points
  /**
   * A decoded frame whose `t` passed isC2SQuestType. Validates it and dispatches; anything invalid is
   * answered with quest:error 'bad-message'. Never throws for bad input.
   */
  onRaw(playerId: string, raw: unknown): void {
    const v = validateC2SQuest(raw);
    if (!v.ok) return this.error(playerId, 'bad-message', v.error);
    this.dispatch(playerId, v.msg);
  }

  /** Same as onRaw for an already-typed message (it is validated again: types are not a trust boundary). */
  onMessage(playerId: string, msg: C2SQuest): void {
    this.onRaw(playerId, msg);
  }

  /** Call after the hub has ACCEPTED a 'state' message (i.e. after its teleport check) with the updated player. */
  onPlayerState(playerId: string, state: QuestPlayerView): void {
    this.lobbies.move(playerId, state, this.host.now());
  }

  /** Call from Hub's join after the welcome: hands a newcomer the Grand Prix invitations that are still open. */
  onJoin(playerId: string): void {
    this.lobbies.sendOpenInvites(playerId, this.host.now());
  }

  /** Call from Hub.disconnect before the player is dropped from the roster. Idempotent. */
  onLeave(playerId: string): void {
    this.lobbies.leave(playerId, this.host.now(), false);
    if (this.rush) this.deliver(this.rush.leave(playerId));
    this.limits.delete(playerId);
  }

  /** Call from the hub's 10 Hz tick (any rate >= 1 Hz works). */
  tick(now: number = this.host.now()): void {
    if (this.rush) this.deliver(this.rush.tick());
    this.lobbies.tick(now);
  }

  /** The legacy { t: 'claim' } for Class Rush; broadcasts rush:state to opted-in players on success. */
  onRushClaim(playerId: string, classroomId: string): ClaimResult {
    const st = this.host.getPlayer(playerId);
    if (!this.rush || !st) return { ok: false, reason: 'Class Rush is not running' };
    const { result, out } = this.rush.claim(playerId, classroomId, st);
    this.deliver(out);
    return result;
  }

  // ------------------------------------------------------------------ queries for the hub
  readonly isRushOptedIn = (playerId: string): boolean => this.rush?.isOptedIn(playerId) ?? false;
  /** GameState to put in the legacy 'welcome' / 'game' messages for this viewer (empty unless opted in). */
  gameFor(playerId: string): GameState { return this.rush?.gameFor(playerId) ?? EMPTY_GAME; }
  lobbyList(): LobbyInfo[] { return this.lobbies.list(); }
  board(questId: QuestId): QuestBoardEntry[] { return this.boards.get(questId); }

  /**
   * Hide and Seek secrecy for the 10 Hz 'moves': returns `players` itself when `viewerId` may see everyone
   * (no allocation), otherwise a copy in which unfound hiders have interior HIDDEN_INTERIOR, room null and a
   * zeroed position - except a hider in the same classroom as the seeker, who is simply visible there.
   */
  redactSnap(viewerId: string, players: readonly PlayerState[]): readonly PlayerState[] {
    const hidden = this.lobbies.hiddenFrom(viewerId);
    if (!hidden) return players;
    // A hider standing in the very classroom the seeker has walked into is not hidden: the seeker sees the avatar
    // there (and the client claims it). Everything else about unfound hiders stays blank.
    const me = this.host.getPlayer(viewerId);
    const sameRoom = (p: PlayerState): boolean => !!me && me.room !== null && p.room === me.room && p.interior === me.interior && p.zone === me.zone;
    return players.map((p) => (hidden.includes(p.id) && !sameRoom(p) ? { ...p, interior: HIDDEN_INTERIOR, room: null, p: [0, 0, 0] as [number, number, number], yaw: 0, anim: 'idle' as const } : p));
  }

  // ------------------------------------------------------------------ internals
  private dispatch(playerId: string, msg: C2SQuest): void {
    const me = this.host.getPlayer(playerId);
    if (!me) return; // not joined (or already gone): nothing to answer to
    const now = this.host.now();
    const lim = this.limitsFor(playerId);
    switch (msg.t) {
      case 'rush:opt': {
        if (!this.rush) return this.error(playerId, 'rejected', 'Class Rush is not available');
        // Opting OUT is never refused; only repeated opt-ins are throttled.
        if (msg.in && !lim.rushOpt.allow(now)) return this.limited(playerId);
        return this.deliver(this.rush.setOpt(playerId, msg.in));
      }
      case 'lobby:leave':
        return this.lobbies.leave(playerId, now); // always allowed, never rate-limited
      case 'tag:claim':
        if (!lim.claims.allow(now)) return this.limited(playerId);
        return this.lobbies.tagClaim(playerId, msg.targetId, now);
      case 'hs:found':
        if (!lim.claims.allow(now)) return this.limited(playerId);
        return this.lobbies.hsFound(playerId, msg.targetId, now);
      case 'hr:finish':
        if (!lim.finish.allow(now)) return this.limited(playerId);
        return this.lobbies.raceFinish(playerId, msg.ms, now);
      case 'quest:done': {
        if (now - lim.lastDoneAt < QUEST_LIMITS.doneCooldownMs) return this.limited(playerId);
        lim.lastDoneAt = now;
        // a run that included a teleport is finished for the player but earns no leaderboard entry
        if ((this.host.teleportedAt?.(playerId) ?? -Infinity) > now - msg.ms - QUEST_LIMITS.teleportGraceMs) {
          this.error(playerId, 'rejected', 'not on the leaderboard: the run included a teleport');
          return this.host.send(playerId, { t: 'quest:board', questId: msg.questId, entries: this.boards.get(msg.questId) });
        }
        this.boards.submit(msg, me.name, now);
        return this.host.send(playerId, { t: 'quest:board', questId: msg.questId, entries: this.boards.get(msg.questId) });
      }
      default:
        break;
    }
    if (!lim.ops.allow(now)) return this.limited(playerId);
    switch (msg.t) {
      case 'lobby:list':
        return this.host.send(playerId, { t: 'lobby:list', lobbies: this.lobbies.list() });
      case 'quest:board':
        return this.host.send(playerId, { t: 'quest:board', questId: msg.questId, entries: this.boards.get(msg.questId) });
      case 'lobby:create': {
        if (!lim.create.allow(now)) return this.limited(playerId);
        if (msg.activity === 'hedrick-race') {
          // a Grand Prix invites everybody on the server: one started race per player per cooldown
          const wait = lim.lastRaceAt + QUEST_SERVER_LIMITS.hedrickCreateCooldownMs - now;
          if (wait > 0) return this.error(playerId, 'rate-limited', `you can start another Grand Prix in ${Math.ceil(wait / 1000)} s`);
          this.lobbies.create(playerId, msg.activity, 0, undefined, now, msg.engine);
          if (this.lobbies.lobbyIdOf(playerId) !== null) lim.lastRaceAt = now;
          return;
        }
        return this.lobbies.create(playerId, msg.activity, msg.seed ?? this.randomSeed(), msg.buildingId, now, msg.engine);
      }
      case 'lobby:join':
        return this.lobbies.join(playerId, msg.lobbyId, now);
      case 'lobby:start':
        return this.lobbies.start(playerId, msg.seekerId, now);
      case 'lobby:again':
        return this.lobbies.again(playerId, now);
    }
  }

  private randomSeed(): number {
    const r = (this.host.random ?? Math.random)();
    return Math.floor((Number.isFinite(r) ? Math.min(Math.max(r, 0), 0.9999999999) : 0) * (QUEST_LIMITS.maxSeed + 1)) >>> 0;
  }

  private limitsFor(id: string): PlayerLimits {
    let l = this.limits.get(id);
    if (!l) {
      const L = QUEST_SERVER_LIMITS;
      l = {
        ops: new RateLimiter(L.opsBurst, L.opsWindowMs), create: new RateLimiter(L.createBurst, L.createWindowMs),
        claims: new RateLimiter(QUEST_LIMITS.claimsPerSecond, 1_000), rushOpt: new RateLimiter(L.rushOptBurst, L.rushOptWindowMs),
        finish: new RateLimiter(L.finishBurst, L.finishWindowMs),
        lastDoneAt: -Infinity, lastRaceAt: -Infinity,
      };
      this.limits.set(id, l);
    }
    return l;
  }

  private deliver(out: readonly RushOut[]): void {
    for (const o of out) {
      if (o.to === 'player') this.host.send(o.id!, o.msg);
      else this.host.broadcast(o.msg, this.isRushOptedIn);
    }
  }

  private error(playerId: string, code: Extract<S2CQuest, { t: 'quest:error' }>['code'], message: string): void {
    this.host.send(playerId, { t: 'quest:error', code, message });
  }
  private limited(playerId: string): void {
    this.error(playerId, 'rate-limited', 'slow down a little');
  }
}
