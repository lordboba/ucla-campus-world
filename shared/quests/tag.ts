// Bruin Bear Tag: server-authoritative rules as a pure state machine. The server feeds it joins, leaves,
// the positions it already tracks, tag claims and ticks; it never reads a clock or Math.random itself.
import type { ZoneId } from '../types.ts';
import type { TagConfig } from './generators.ts';
import { mulberry32Step } from './rng.ts';

export interface TagPlayer {
  id: string;
  itMs: number;            // total time spent as "it" (the current stint is added when it ends)
  tagsMade: number;
  timesTagged: number;
  safeUntil: number;       // epoch ms; safe while now < safeUntil AND still on the plinth
  safeReadyAt: number;     // plinth safety can start again at this time
  zone: ZoneId | null;
  p: [number, number, number] | null;
}
export type TagEndReason = 'time' | 'not-enough-players';
export interface TagState {
  phase: 'lobby' | 'countdown' | 'playing' | 'ended';
  config: TagConfig;
  hostId: string | null;
  players: TagPlayer[];    // join order
  itId: string | null;
  itSince: number;
  itFrozenUntil: number;
  phaseEndsAt: number;     // countdown end / game end (0 in lobby)
  rng: number;             // mulberry32 state
  endReason?: TagEndReason;
  /** Final standings, least time as "it" first (set when ended). */
  ranking?: { id: string; itMs: number; tagsMade: number }[];
}
export type TagInput =
  | { t: 'join'; id: string }
  | { t: 'leave'; id: string }                       // also used for disconnects
  | { t: 'start'; by: string }
  | { t: 'move'; id: string; zone: ZoneId; p: [number, number, number] } // from the server's own player state
  | { t: 'claim'; by: string; target: string }
  | { t: 'tick' }
  | { t: 'reset'; by: string };                      // ended -> lobby, same players
export type TagEvent =
  | { t: 'joined'; id: string }
  | { t: 'left'; id: string }
  | { t: 'host'; id: string | null }
  | { t: 'countdown'; endsAt: number }
  | { t: 'started'; itId: string; endsAt: number }
  | { t: 'tagged'; by: string; target: string }
  | { t: 'it-changed'; itId: string; reason: 'tag' | 'left' }
  | { t: 'safe'; id: string; until: number }
  | { t: 'rejected'; id: string; reason: string }
  | { t: 'ended'; reason: TagEndReason; ranking: { id: string; itMs: number; tagsMade: number }[] };
export interface TagStep { state: TagState; events: TagEvent[] }

/** Extra reach granted to claims to absorb latency between the two position reports. */
export const TAG_SLACK_M = 1.5;

export function createTagState(config: TagConfig): TagState {
  return { phase: 'lobby', config, hostId: null, players: [], itId: null, itSince: 0, itFrozenUntil: 0, phaseEndsAt: 0, rng: config.seed | 0 };
}

const find = (s: TagState, id: string): TagPlayer | undefined => s.players.find((p) => p.id === id);

function onPlinth(s: TagState, pl: TagPlayer): boolean {
  if (pl.zone !== s.config.zone || !pl.p) return false;
  return Math.hypot(pl.p[0] - s.config.bearPos[0], pl.p[2] - s.config.bearPos[1]) <= s.config.plinthRadius;
}
export function isTagSafe(s: TagState, id: string, now: number): boolean {
  const pl = find(s, id);
  return pl !== undefined && s.itId !== id && now < pl.safeUntil && onPlinth(s, pl);
}

function pickIt(s: TagState): string {
  const r = mulberry32Step(s.rng);
  s.rng = r.state;
  return s.players[Math.min(s.players.length - 1, Math.floor(r.value * s.players.length))]!.id;
}
function closeStint(s: TagState, now: number): void {
  const it = s.itId !== null ? find(s, s.itId) : undefined;
  if (it) it.itMs += Math.max(0, now - s.itSince);
}
function end(s: TagState, reason: TagEndReason, now: number, ev: TagEvent[]): void {
  if (s.phase === 'playing') closeStint(s, now);
  s.phase = 'ended';
  s.endReason = reason;
  s.itId = null;
  s.phaseEndsAt = now;
  s.ranking = s.players.map((p, i) => ({ id: p.id, itMs: p.itMs, tagsMade: p.tagsMade, i }))
    .sort((a, b) => a.itMs - b.itMs || b.tagsMade - a.tagsMade || a.i - b.i).map(({ id, itMs, tagsMade }) => ({ id, itMs, tagsMade }));
  ev.push({ t: 'ended', reason, ranking: s.ranking });
}

function toLobby(s: TagState): void {
  s.phase = 'lobby';
  s.itId = null;
  s.itSince = 0;
  s.itFrozenUntil = 0;
  s.phaseEndsAt = 0;
  delete s.endReason;
  delete s.ranking;
  for (const p of s.players) { p.itMs = 0; p.tagsMade = 0; p.timesTagged = 0; p.safeUntil = 0; p.safeReadyAt = 0; }
}

export function tagStep(state: TagState, input: TagInput, now: number): TagStep {
  const s: TagState = { ...state, players: state.players.map((p) => ({ ...p })) };
  const ev: TagEvent[] = [];
  const c = s.config;
  if (!Number.isFinite(now)) return { state, events: ev };
  // The clock is applied before EVERY input, so a claim / move that arrives after the round's end time but
  // before the next 1 Hz tick cannot change the result.
  if (s.phase === 'playing' && now >= s.phaseEndsAt) end(s, 'time', s.phaseEndsAt, ev);
  switch (input.t) {
    case 'join': {
      if (find(s, input.id)) break;
      if (s.phase !== 'lobby') { ev.push({ t: 'rejected', id: input.id, reason: 'a round is in progress' }); break; }
      if (s.players.length >= c.maxPlayers) { ev.push({ t: 'rejected', id: input.id, reason: 'the lobby is full' }); break; }
      s.players.push({ id: input.id, itMs: 0, tagsMade: 0, timesTagged: 0, safeUntil: 0, safeReadyAt: 0, zone: null, p: null });
      ev.push({ t: 'joined', id: input.id });
      if (s.hostId === null) { s.hostId = input.id; ev.push({ t: 'host', id: input.id }); }
      break;
    }
    case 'leave': {
      const i = s.players.findIndex((p) => p.id === input.id);
      if (i < 0) break;
      const wasIt = s.itId === input.id;
      if (wasIt && s.phase === 'playing') closeStint(s, now);
      s.players.splice(i, 1);
      ev.push({ t: 'left', id: input.id });
      if (s.hostId === input.id) { s.hostId = s.players[0]?.id ?? null; ev.push({ t: 'host', id: s.hostId }); }
      if (wasIt) s.itId = null;
      if (s.players.length === 0 && s.phase === 'ended') { toLobby(s); break; } // an empty lobby is joinable again
      if (s.phase === 'countdown' || s.phase === 'playing') {
        if (s.players.length < c.minPlayers) { end(s, 'not-enough-players', now, ev); break; }
        if (wasIt && s.phase === 'playing') {
          s.itId = pickIt(s);
          s.itSince = now;
          s.itFrozenUntil = now + c.itFreezeMs;
          ev.push({ t: 'it-changed', itId: s.itId, reason: 'left' });
        }
      }
      break;
    }
    case 'start': {
      if (s.phase !== 'lobby') { ev.push({ t: 'rejected', id: input.by, reason: 'already started' }); break; }
      if (input.by !== s.hostId) { ev.push({ t: 'rejected', id: input.by, reason: 'only the host can start' }); break; }
      if (s.players.length < c.minPlayers) { ev.push({ t: 'rejected', id: input.by, reason: `need at least ${c.minPlayers} players` }); break; }
      s.phase = 'countdown';
      s.phaseEndsAt = now + c.countdownMs;
      ev.push({ t: 'countdown', endsAt: s.phaseEndsAt });
      break;
    }
    case 'move': {
      const pl = find(s, input.id);
      if (!pl) break;
      // A malformed position must never count as "in reach" (NaN compares false against the tag radius).
      if (!Array.isArray(input.p) || !Number.isFinite(input.p[0]) || !Number.isFinite(input.p[1]) || !Number.isFinite(input.p[2])) break;
      pl.zone = input.zone;
      pl.p = [input.p[0], input.p[1], input.p[2]];
      if (s.phase === 'playing' && s.itId !== pl.id && now >= pl.safeReadyAt && onPlinth(s, pl)) {
        pl.safeUntil = now + c.safeMs;
        pl.safeReadyAt = pl.safeUntil + c.safeCooldownMs;
        ev.push({ t: 'safe', id: pl.id, until: pl.safeUntil });
      }
      break;
    }
    case 'claim': {
      const reject = (reason: string): void => { ev.push({ t: 'rejected', id: input.by, reason }); };
      const by = find(s, input.by), target = find(s, input.target);
      if (s.phase !== 'playing') { reject('no round is being played'); break; }
      if (!by || s.itId !== input.by) { reject('you are not "it"'); break; }
      if (!target || target.id === by.id) { reject('no such player in this round'); break; }
      if (now < s.itFrozenUntil) { reject('count to three first'); break; }
      if (!by.p || !target.p || by.zone !== c.zone || target.zone !== c.zone) { reject('too far away'); break; }
      if (!(Math.hypot(by.p[0] - target.p[0], by.p[1] - target.p[1], by.p[2] - target.p[2]) <= c.tagRadius + TAG_SLACK_M)) { reject('too far away'); break; }
      if (isTagSafe(s, target.id, now)) { reject('they are safe on the plinth'); break; }
      closeStint(s, now);
      by.tagsMade += 1;
      target.timesTagged += 1;
      target.safeUntil = 0;
      s.itId = target.id;
      s.itSince = now;
      s.itFrozenUntil = now + c.itFreezeMs;
      ev.push({ t: 'tagged', by: by.id, target: target.id }, { t: 'it-changed', itId: target.id, reason: 'tag' });
      break;
    }
    case 'tick': {
      if (s.phase === 'countdown' && now >= s.phaseEndsAt) {
        if (s.players.length < c.minPlayers) { end(s, 'not-enough-players', now, ev); break; }
        s.phase = 'playing';
        s.itId = pickIt(s);
        s.itSince = now;
        s.itFrozenUntil = now + c.itFreezeMs;
        s.phaseEndsAt = now + c.durationMs;
        ev.push({ t: 'started', itId: s.itId, endsAt: s.phaseEndsAt });
      } else if (s.phase === 'playing' && now >= s.phaseEndsAt) {
        end(s, 'time', s.phaseEndsAt, ev);
      }
      break;
    }
    case 'reset': {
      if (s.phase !== 'ended' || input.by !== s.hostId) break;
      toLobby(s);
      break;
    }
  }
  return { state: s, events: ev };
}

/** Result for one player once the round has ended (feeds the client's `match-ended` quest event). */
export function tagOutcomeFor(s: TagState, id: string): { outcome: 'win' | 'loss' | 'draw' | 'cancelled'; points: number } {
  if (s.phase !== 'ended' || !s.ranking || s.endReason !== 'time') return { outcome: 'cancelled', points: 0 };
  const me = s.ranking.find((r) => r.id === id);
  if (!me) return { outcome: 'cancelled', points: 0 };
  const best = s.ranking[0]!.itMs;
  const winners = s.ranking.filter((r) => r.itMs === best).length;
  const points = 50 + me.tagsMade * 10 + (me.itMs === best ? 100 : 0);
  if (me.itMs !== best) return { outcome: 'loss', points };
  return { outcome: winners === s.ranking.length && winners > 1 ? 'draw' : 'win', points };
}
