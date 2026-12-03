// Additive wire protocol for quests (JSON text frames on the existing /ws socket). At integration time
// C2SQuest is merged into C2S and S2CQuest into S2C (shared/types.ts); nothing existing changes shape.
//
// Solo quests run entirely on the client (shared reducer) and only report a finished run for a cosmetic
// leaderboard. Multiplayer activities (Class Rush, Bruin Bear Tag, Hide and Seek) are server-authoritative:
// the server owns a TagState / HideSeekState per lobby, feeds it the PlayerState it already receives
// ('state' messages -> 'move' inputs) and broadcasts the result.
import type { GameState, ZoneId } from '../types.ts';
import { getQuestDef, isQuestId } from './catalog.ts';
import type { HedrickRaceEvent, HedrickRaceState, RaceEngine } from './hedrickRace.ts';
import type { HideSeekEvent, HideSeekState } from './hideSeek.ts';
import type { TagEvent, TagState } from './tag.ts';
import type { Medal, QuestId } from './types.ts';

/** The multiplayer activities of the quest board (also quest ids). */
export type ActivityId = 'bear-tag' | 'hide-seek';
export const ACTIVITY_IDS: readonly ActivityId[] = ['bear-tag', 'hide-seek'];
/** Everything a lobby can be for: the quest board's activities plus the Hedrick Grand Prix (joined from its invitation, not from the board). */
export type LobbyActivity = ActivityId | 'hedrick-race';

export interface LobbyInfo {
  id: string;
  activity: ActivityId;
  hostId: string;
  playerIds: string[];
  maxPlayers: number;
  phase: 'lobby' | 'running' | 'ended';
  /** hide-seek: the building being played in (Building.id) and its display name. */
  buildingId?: string;
  buildingName?: string;
}
export interface ActivityRanking { id: string; name: string; outcome: 'win' | 'loss' | 'draw' | 'cancelled'; points: number }
export interface QuestBoardEntry { name: string; ms: number; score?: number; medal?: Medal; at: number }

export type C2SQuest =
  /** Opt in to / out of Class Rush. Only opted-in players receive rush:state, get a target and are scored.
   *  Default for every connection is OUT. The existing { t: 'claim' } is accepted from opted-in players only. */
  | { t: 'rush:opt'; in: boolean }
  /** Ask for the open lobbies (answered with lobby:list). */
  | { t: 'lobby:list' }
  /** Create a lobby and become its host. `seed` picks the building for hide-seek unless `buildingId` is given.
   *  hedrick-race needs `engine` (everybody on the grid rides it) and invites every player on the server (hr:invite). */
  | { t: 'lobby:create'; activity: LobbyActivity; seed?: number; buildingId?: string; engine?: RaceEngine }
  /** Join an open lobby (only while it is in phase 'lobby'). A player is in at most one lobby. */
  | { t: 'lobby:join'; lobbyId: string }
  /** Leave the current lobby or running activity. Always allowed, no penalty. Disconnects are treated the same. */
  | { t: 'lobby:leave' }
  /** Host only: start the activity. hide-seek may name the seeker; otherwise it is drawn at random. */
  | { t: 'lobby:start'; seekerId?: string }
  /** Host only, after the result: back to the lobby with the same players. */
  | { t: 'lobby:again' }
  /** Bear Tag: "I (it) tagged targetId". Validated against the server's own positions. */
  | { t: 'tag:claim'; targetId: string }
  /** Hide and Seek: "I (seeker) found targetId in the room I am standing in". */
  | { t: 'hs:found'; targetId: string }
  /** Hedrick Grand Prix: "I crossed the finish line `ms` after GO" (checked against the server's own clock). */
  | { t: 'hr:finish'; ms: number }
  /** A solo quest was completed client-side. Loosely validated (known solo quest, plausible time); cosmetic leaderboard only. */
  | { t: 'quest:done'; questId: QuestId; ms: number; score?: number; medal?: Medal; seed?: number }
  /** Ask for a quest's leaderboard (answered with quest:board). */
  | { t: 'quest:board'; questId: QuestId };

export type S2CQuest =
  /** Sent to a player after rush:opt, and to every opted-in player whenever the round changes.
   *  `game` is null when the player is opted out (they see nothing of Class Rush). */
  | { t: 'rush:state'; optedIn: boolean; players: number; game: GameState | null; event?: 'round-start' | 'round-won' | 'round-timeout' }
  /** Answer to C2S lobby:list: every lobby that exists right now (any phase; join only works in phase 'lobby'). */
  | { t: 'lobby:list'; lobbies: LobbyInfo[] }
  /** Your current lobby changed (null: you left it or it closed). Sent to all members. A Hedrick Grand Prix sends
   *  no LobbyInfo (its members follow hr:state), only the final null when you are out of it. */
  | { t: 'lobby:state'; lobby: LobbyInfo | null }
  /** Authoritative Bear Tag state, sent to lobby members on every change and about once a second. */
  | { t: 'tag:state'; lobbyId: string; state: TagState; serverTime: number }
  /** One event returned by tagStep (joined / left / host / countdown / started / tagged / it-changed / safe / ended).
   *  'rejected' events go only to the player named in `event.id`; everything else to all lobby members. */
  | { t: 'tag:event'; lobbyId: string; event: TagEvent }
  /** Authoritative Hide and Seek state; the copy sent to the seeker hides unfound hiders (hideSeekViewFor). */
  | { t: 'hs:state'; lobbyId: string; state: HideSeekState; serverTime: number }
  /** One event returned by hideSeekStep (joined / left / host / hiding / seeking / found / ended).
   *  'rejected' events go only to the player named in `event.id`; everything else to all lobby members. */
  | { t: 'hs:event'; lobbyId: string; event: HideSeekEvent }
  /** Hedrick Grand Prix invitation, broadcast to every player on the server except the host when a race starts
   *  gathering. Join with lobby:join before `closesAt` (server clock; `serverTime` is when this was sent). */
  | { t: 'hr:invite'; lobbyId: string; hostId: string; hostName: string; hostZone: ZoneId; engine: RaceEngine; closesAt: number; serverTime: number }
  /** The invitation is over (broadcast to everybody): the grid formed ('started') or the race was called off. */
  | { t: 'hr:invite-end'; lobbyId: string; reason: 'started' | 'cancelled' }
  /** Authoritative race state, sent to its racers on every change and about once a second. When the race has
   *  ended it carries the final standings (`ranking`: finishers fastest first, then DNF), then lobby:state null follows. */
  | { t: 'hr:state'; lobbyId: string; state: HedrickRaceState; serverTime: number }
  /** One event returned by hedrickRaceStep; 'rejected' events go only to the racer named in `event.id`. */
  | { t: 'hr:event'; lobbyId: string; event: HedrickRaceEvent }
  /** Final standings of an activity (the client turns its own entry into a 'match-ended' quest event). */
  | { t: 'activity:result'; lobbyId: string; activity: ActivityId; ranking: ActivityRanking[] }
  /** Best solo runs, fastest first. */
  | { t: 'quest:board'; questId: QuestId; entries: QuestBoardEntry[] }
  /** A quest message could not be honoured. Informational only: the client shows `message` as a toast.
   *  bad-message = parseC2SQuest returned null; rejected = the state machine said no (reason in `message`). */
  | { t: 'quest:error'; code: 'bad-message' | 'not-in-lobby' | 'not-host' | 'lobby-full' | 'lobby-closed' | 'rate-limited' | 'rejected'; message: string };

export const QUEST_LIMITS = {
  maxLobbies: 32,
  maxLobbyPlayers: 16,
  lobbyIdMaxLen: 32,
  playerIdMaxLen: 64,
  buildingIdMaxLen: 48,
  /** Hedrick Grand Prix finish reports: plausible range (ms after GO). */
  maxRaceMs: 3_600_000,
  /** tag:claim / hs:found per player per second. */
  claimsPerSecond: 4,
  /** quest:done per player: at most one per this many ms. */
  doneCooldownMs: 5_000,
  /**
   * A run during which the server saw the player teleport (the map's teleport, a refused jump) is not
   * leaderboard-eligible: no teleport may fall inside [end - ms - this, end]. Bus rides and doors are not teleports.
   */
  teleportGraceMs: 1_500,
  /** Fastest believable run per solo quest, ms (loose: generous to honest players, rejects obvious junk). */
  minSoloMs: {
    'first-day': 20_000, 'photo-hunt': 3_000, 'finals-delivery': 20_000, 'game-day': 15_000, 'dorm-move-in': 10_000,
    'swing-trials': 3_000, 'landmark-tour': 30_000, 'tunnel-survey': 10_000,
  } as Partial<Record<QuestId, number>>,
  maxSoloMs: 6 * 3600_000,
  maxScore: 100_000,
  maxSeed: 0xffffffff,
  boardSize: 20,
  lobbyIdleCloseMs: 10 * 60_000,
} as const;

const C2S_TYPES = new Set(['rush:opt', 'lobby:list', 'lobby:create', 'lobby:join', 'lobby:leave', 'lobby:start', 'lobby:again', 'tag:claim', 'hs:found', 'hr:finish', 'quest:done', 'quest:board']);
/** True when a decoded frame's `t` belongs to this protocol (so the hub can route it here). */
export function isC2SQuestType(t: unknown): boolean { return typeof t === 'string' && C2S_TYPES.has(t); }

const MEDALS: readonly string[] = ['gold', 'silver', 'bronze', 'finisher'];
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const num = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Why a quest:done report is not acceptable, or null when it is. */
export function questDoneProblem(m: { questId: unknown; ms: unknown; score?: unknown; medal?: unknown; seed?: unknown }): string | null {
  if (!isQuestId(m.questId)) return 'unknown quest';
  const def = getQuestDef(m.questId);
  if (def.kind !== 'solo' || def.mode !== 'quest') return 'not a solo quest';
  if (!num(m.ms, QUEST_LIMITS.minSoloMs[m.questId] ?? 1_000, QUEST_LIMITS.maxSoloMs)) return 'implausible time';
  if (m.score !== undefined && !num(m.score, 0, QUEST_LIMITS.maxScore)) return 'implausible score';
  if (m.medal !== undefined && !(typeof m.medal === 'string' && MEDALS.includes(m.medal))) return 'unknown medal';
  if (m.medal !== undefined && m.questId !== 'swing-trials') return 'this quest has no medals';
  if (m.seed !== undefined && !(num(m.seed, 0, QUEST_LIMITS.maxSeed) && Number.isInteger(m.seed))) return 'bad seed';
  return null;
}

/**
 * Strict decoder for client -> server quest frames. Returns a clean copy (unknown fields dropped)
 * or null when the frame is not a valid quest message.
 */
export function parseC2SQuest(raw: unknown): C2SQuest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'rush:opt': return typeof m.in === 'boolean' ? { t: 'rush:opt', in: m.in } : null;
    case 'lobby:list': return { t: 'lobby:list' };
    case 'lobby:leave': return { t: 'lobby:leave' };
    case 'lobby:again': return { t: 'lobby:again' };
    case 'lobby:create': {
      if (m.activity !== 'bear-tag' && m.activity !== 'hide-seek' && m.activity !== 'hedrick-race') return null;
      const out: C2SQuest = { t: 'lobby:create', activity: m.activity };
      if (m.activity === 'hedrick-race') {
        if (m.engine !== 'electric' && m.engine !== 'v8') return null;
        out.engine = m.engine;
      } else if (m.engine !== undefined) return null;
      if (m.seed !== undefined) { if (!num(m.seed, 0, QUEST_LIMITS.maxSeed) || !Number.isInteger(m.seed)) return null; out.seed = m.seed; }
      if (m.buildingId !== undefined) { if (!str(m.buildingId, QUEST_LIMITS.buildingIdMaxLen)) return null; out.buildingId = m.buildingId; }
      return out;
    }
    case 'lobby:join': return str(m.lobbyId, QUEST_LIMITS.lobbyIdMaxLen) ? { t: 'lobby:join', lobbyId: m.lobbyId } : null;
    case 'lobby:start': {
      if (m.seekerId === undefined) return { t: 'lobby:start' };
      return str(m.seekerId, QUEST_LIMITS.playerIdMaxLen) ? { t: 'lobby:start', seekerId: m.seekerId } : null;
    }
    case 'tag:claim': return str(m.targetId, QUEST_LIMITS.playerIdMaxLen) ? { t: 'tag:claim', targetId: m.targetId } : null;
    case 'hs:found': return str(m.targetId, QUEST_LIMITS.playerIdMaxLen) ? { t: 'hs:found', targetId: m.targetId } : null;
    case 'hr:finish': return num(m.ms, 0, QUEST_LIMITS.maxRaceMs) ? { t: 'hr:finish', ms: Math.round(m.ms) } : null;
    case 'quest:board': return isQuestId(m.questId) ? { t: 'quest:board', questId: m.questId } : null;
    case 'quest:done': {
      if (questDoneProblem(m as { questId: unknown; ms: unknown }) !== null) return null;
      const out: C2SQuest = { t: 'quest:done', questId: m.questId as QuestId, ms: Math.round(m.ms as number) };
      if (m.score !== undefined) out.score = Math.round(m.score as number);
      if (m.medal !== undefined) out.medal = m.medal as Medal;
      if (m.seed !== undefined) out.seed = m.seed as number;
      return out;
    }
    default: return null;
  }
}

/** Inserts a run into a leaderboard (fastest first, one entry per name, capped). Returns a new array. */
export function insertBoardEntry(entries: readonly QuestBoardEntry[], entry: QuestBoardEntry): QuestBoardEntry[] {
  const prev = entries.find((e) => e.name === entry.name);
  if (prev && prev.ms <= entry.ms) return entries.slice();
  return [...entries.filter((e) => e.name !== entry.name), entry].sort((a, b) => a.ms - b.ms || a.at - b.at).slice(0, QUEST_LIMITS.boardSize);
}
