// Hedrick Grand Prix join-in: the multiplayer scooter race at Hedrick Hall as a pure state machine.
// Somebody starts a race at Hedrick (lobby:create, activity 'hedrick-race', with their engine choice); every
// player on the server is invited and has config.joinWindowMs to join. When the window closes the grid is
// fixed (slots in join order), everybody rides the HOST's engine and the start ("GO") is at startAt on the
// server clock, so every client counts 3-2-1 down to the same instant. Clients report their own finish time
// (ms after startAt); the server checks it against its own clock and ranks the humans. AI rivals fill the
// grid on each client and are not part of this state.
// The server feeds joins, leaves, finishes and ticks; nothing here reads a clock or Math.random.

export type RaceEngine = 'electric' | 'v8';
export const RACE_ENGINES: readonly RaceEngine[] = ['electric', 'v8'];

/** Racers on the grid, humans plus AI (the client fills the free slots with AI rivals). */
export const HEDRICK_GRID_SIZE = 6;

export interface HedrickRaceConfig {
  engine: RaceEngine;
  /** How long the invitation stays open (0: the grid forms at the next tick). */
  joinWindowMs: number;
  /** From the grid forming to GO: time to put everybody on their slot plus the 3-2-1 countdown. */
  gridLeadMs: number;
  /** A race that is still going this long after GO is closed (racers who have not finished are DNF). */
  maxRaceMs: number;
  /** Once the first human finishes, the rest have this long. */
  closeAfterFirstMs: number;
  /** Fastest believable finish (ms after GO). */
  minRaceMs: number;
  /** A finish report may be this much ahead of the server's clock (client clock drift / rounding). */
  earlySlackMs: number;
  /** ...and arrive this much later than the finish it reports (network, a frozen tab). */
  lateSlackMs: number;
  minPlayers: number;
  maxPlayers: number;
}

export const HEDRICK_RACE_DEFAULTS: Omit<HedrickRaceConfig, 'engine'> = {
  joinWindowMs: 10_000,
  gridLeadMs: 4_000,
  maxRaceMs: 5 * 60_000,
  closeAfterFirstMs: 30_000,
  minRaceMs: 30_000,
  earlySlackMs: 2_000,
  lateSlackMs: 15_000,
  minPlayers: 1,
  maxPlayers: HEDRICK_GRID_SIZE,
};

export interface HedrickRacer {
  id: string;
  /** Grid slot (0 = pole), assigned when the grid forms; -1 before. */
  slot: number;
  /** ms after GO, or null while still racing. */
  finishMs: number | null;
  /** Left after the grid formed: stays in the standings (with their time if they had finished, else DNF). */
  left: boolean;
}
export type HedrickEndReason = 'finished' | 'time' | 'empty';
export interface HedrickRaceState {
  phase: 'lobby' | 'racing' | 'ended';
  config: HedrickRaceConfig;
  hostId: string | null;
  players: HedrickRacer[];   // join order
  joinClosesAt: number;
  /** GO on the server clock (0 until the grid forms). */
  startAt: number;
  /** When the race is closed at the latest (0 until the grid forms). */
  endsAt: number;
  endReason?: HedrickEndReason;
  /** Finishers fastest first, then DNF in grid order (set when ended). */
  ranking?: { id: string; ms: number | null }[];
}
export type HedrickRaceInput =
  | { t: 'join'; id: string }
  | { t: 'leave'; id: string }
  | { t: 'finish'; id: string; ms: number }
  /** Host only: close the invitation now (the grid forms at once). */
  | { t: 'start'; by: string }
  | { t: 'tick' };
export type HedrickRaceEvent =
  | { t: 'joined'; id: string }
  | { t: 'left'; id: string }
  | { t: 'host'; id: string | null }
  | { t: 'grid'; startAt: number; slots: { id: string; slot: number }[] }
  | { t: 'finished'; id: string; ms: number; place: number }
  | { t: 'rejected'; id: string; reason: string }
  | { t: 'ended'; reason: HedrickEndReason; ranking: { id: string; ms: number | null }[] };
export interface HedrickRaceStep { state: HedrickRaceState; events: HedrickRaceEvent[] }

export function createHedrickRaceState(config: HedrickRaceConfig, now: number): HedrickRaceState {
  return { phase: 'lobby', config, hostId: null, players: [], joinClosesAt: now + Math.max(0, config.joinWindowMs), startAt: 0, endsAt: 0 };
}

/** Racers still in the race (on the road or finished): everybody except those who left after the grid formed. */
export const activeRacers = (s: HedrickRaceState): HedrickRacer[] => s.players.filter((p) => !p.left);
/** Racers who can still finish: in the race and not finished yet. */
const stillRacing = (s: HedrickRaceState): HedrickRacer[] => s.players.filter((p) => !p.left && p.finishMs === null);

function end(s: HedrickRaceState, reason: HedrickEndReason, now: number, ev: HedrickRaceEvent[]): void {
  s.phase = 'ended';
  s.endReason = reason;
  s.endsAt = Math.min(s.endsAt || now, now);
  s.ranking = rankHedrickRacers(s.players);
  ev.push({ t: 'ended', reason, ranking: s.ranking });
}

/** Finishers fastest first (ties: grid order), then everybody who did not finish in grid order. */
export function rankHedrickRacers(players: readonly HedrickRacer[]): { id: string; ms: number | null }[] {
  const order = (p: HedrickRacer, i: number): number => (p.slot >= 0 ? p.slot : HEDRICK_GRID_SIZE + i);
  return players.map((p, i) => ({ p, k: order(p, i) }))
    .sort((a, b) => {
      const fa = a.p.finishMs, fb = b.p.finishMs;
      if (fa !== null && fb !== null) return fa - fb || a.k - b.k;
      if (fa !== null) return -1;
      if (fb !== null) return 1;
      return a.k - b.k;
    })
    .map(({ p }) => ({ id: p.id, ms: p.finishMs }));
}

const firstFinish = (s: HedrickRaceState): number => {
  let best = Infinity;
  for (const p of s.players) if (p.finishMs !== null && p.finishMs < best) best = p.finishMs;
  return best;
};

/** The clock: close the window (form the grid) and close the race when its time is up. */
function applyClock(s: HedrickRaceState, now: number, ev: HedrickRaceEvent[]): void {
  const c = s.config;
  if (s.phase === 'lobby' && now >= s.joinClosesAt) {
    if (s.players.length < c.minPlayers) { end(s, 'empty', now, ev); return; }
    s.phase = 'racing';
    s.players.forEach((p, i) => { p.slot = i; });
    s.startAt = s.joinClosesAt + c.gridLeadMs;
    s.endsAt = s.startAt + c.maxRaceMs;
    ev.push({ t: 'grid', startAt: s.startAt, slots: s.players.map((p) => ({ id: p.id, slot: p.slot })) });
  }
  if (s.phase === 'racing') {
    const first = firstFinish(s);
    const closeAt = Number.isFinite(first) ? Math.min(s.endsAt, s.startAt + first + c.closeAfterFirstMs) : s.endsAt;
    if (now >= closeAt) end(s, 'time', closeAt, ev);
  }
}

export function hedrickRaceStep(state: HedrickRaceState, input: HedrickRaceInput, now: number): HedrickRaceStep {
  const ev: HedrickRaceEvent[] = [];
  if (!Number.isFinite(now)) return { state, events: ev };
  const s: HedrickRaceState = { ...state, players: state.players.map((p) => ({ ...p })) };
  if (s.ranking) s.ranking = s.ranking.map((r) => ({ ...r }));
  const c = s.config;
  // The clock is applied before EVERY input: a join that arrives after the window closed is refused even when
  // the server has not ticked since, and a finish after the race closed cannot change the result.
  applyClock(s, now, ev);
  switch (input.t) {
    case 'join': {
      if (s.players.some((p) => p.id === input.id)) break;
      if (s.phase !== 'lobby') { ev.push({ t: 'rejected', id: input.id, reason: 'the race has already started' }); break; }
      if (s.players.length >= c.maxPlayers) { ev.push({ t: 'rejected', id: input.id, reason: 'the grid is full' }); break; }
      s.players.push({ id: input.id, slot: -1, finishMs: null, left: false });
      ev.push({ t: 'joined', id: input.id });
      if (s.hostId === null) { s.hostId = input.id; ev.push({ t: 'host', id: input.id }); }
      break;
    }
    case 'leave': {
      const i = s.players.findIndex((p) => p.id === input.id && !p.left);
      if (i < 0) break;
      if (s.phase === 'lobby') s.players.splice(i, 1);
      else if (s.phase === 'racing') s.players[i]!.left = true;
      else break; // ended: the standings are final
      ev.push({ t: 'left', id: input.id });
      if (s.hostId === input.id) {
        s.hostId = activeRacers(s)[0]?.id ?? null;
        ev.push({ t: 'host', id: s.hostId });
      }
      if (s.phase === 'racing' && stillRacing(s).length === 0) {
        end(s, s.players.some((p) => p.finishMs !== null) ? 'finished' : 'empty', now, ev);
      }
      break;
    }
    case 'finish': {
      const reject = (reason: string): void => { ev.push({ t: 'rejected', id: input.id, reason }); };
      const me = s.players.find((p) => p.id === input.id && !p.left);
      if (s.phase !== 'racing' || !me) { reject('you are not in a running race'); break; }
      if (me.finishMs !== null) { reject('already finished'); break; }
      const ms = input.ms, sinceGo = now - s.startAt;
      if (!Number.isFinite(ms) || ms < c.minRaceMs) { reject('implausible time'); break; }
      if (ms > sinceGo + c.earlySlackMs) { reject('that finish is in the future'); break; }
      if (ms < sinceGo - c.lateSlackMs) { reject('that finish arrived too late'); break; }
      me.finishMs = Math.round(ms);
      const place = s.players.filter((p) => p.finishMs !== null && p.finishMs <= me.finishMs! && p.id !== me.id).length + 1;
      ev.push({ t: 'finished', id: me.id, ms: me.finishMs, place });
      if (stillRacing(s).length === 0) end(s, 'finished', now, ev);
      break;
    }
    case 'start': {
      if (s.phase !== 'lobby') { ev.push({ t: 'rejected', id: input.by, reason: 'the race has already started' }); break; }
      if (input.by !== s.hostId) { ev.push({ t: 'rejected', id: input.by, reason: 'only the host can start' }); break; }
      s.joinClosesAt = now;
      applyClock(s, now, ev);
      break;
    }
    case 'tick':
      break;
  }
  return { state: s, events: ev };
}
