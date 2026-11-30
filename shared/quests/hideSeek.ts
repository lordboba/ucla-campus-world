// Hide and Seek in Classrooms: server-authoritative rules as a pure state machine.
// Rules: the host starts; one seeker (chosen or seeded-random). Hiders get config.hideMs to get into ANY
// classroom of the chosen building. When seeking starts, hiders who are not in one of those classrooms are
// out, and a hider who leaves their room afterwards is out. The seeker finds a hider by being in the same
// classroom and claiming them. All found => seeker wins; clock runs out => surviving hiders win.
import type { HideSeekConfig } from './generators.ts';
import { mulberry32Step } from './rng.ts';

export type HideFoundReason = 'found' | 'no-room' | 'left-room';
export interface HidePlayer {
  id: string;
  role: 'hider' | 'seeker' | null;
  interior: string | null;   // Building.id the server last saw them in
  room: string | null;       // Classroom.id the server last saw them in
  hideRoom: string | null;   // locked in when seeking starts
  found: boolean;
  foundAt?: number;
  foundReason?: HideFoundReason;
}
export type HideEndReason = 'all-found' | 'time' | 'seeker-left' | 'not-enough-players';
export interface HideSeekState {
  phase: 'lobby' | 'hiding' | 'seeking' | 'ended';
  config: HideSeekConfig;
  hostId: string | null;
  players: HidePlayer[];
  seekerId: string | null;
  phaseEndsAt: number;
  rng: number;
  endReason?: HideEndReason;
  winner?: 'seeker' | 'hiders' | 'none';
}
export type HideSeekInput =
  | { t: 'join'; id: string }
  | { t: 'leave'; id: string }
  | { t: 'start'; by: string; seekerId?: string }
  | { t: 'move'; id: string; interior: string | null; room: string | null }
  | { t: 'claim'; by: string; target: string }
  | { t: 'tick' }
  | { t: 'reset'; by: string };
export type HideSeekEvent =
  | { t: 'joined'; id: string }
  | { t: 'left'; id: string }
  | { t: 'host'; id: string | null }
  | { t: 'hiding'; seekerId: string; endsAt: number }
  | { t: 'seeking'; endsAt: number; hiding: number }
  | { t: 'found'; id: string; reason: HideFoundReason }
  | { t: 'rejected'; id: string; reason: string }
  | { t: 'ended'; reason: HideEndReason; winner: 'seeker' | 'hiders' | 'none'; survivors: string[] };
export interface HideSeekStep { state: HideSeekState; events: HideSeekEvent[] }

export function createHideSeekState(config: HideSeekConfig): HideSeekState {
  return { phase: 'lobby', config, hostId: null, players: [], seekerId: null, phaseEndsAt: 0, rng: config.seed | 0 };
}

const find = (s: HideSeekState, id: string): HidePlayer | undefined => s.players.find((p) => p.id === id);
const hiders = (s: HideSeekState): HidePlayer[] => s.players.filter((p) => p.role === 'hider');

function end(s: HideSeekState, reason: HideEndReason, now: number, ev: HideSeekEvent[]): void {
  s.phase = 'ended';
  s.endReason = reason;
  s.phaseEndsAt = now;
  const survivors = hiders(s).filter((p) => !p.found).map((p) => p.id);
  s.winner = reason === 'all-found' ? 'seeker' : reason === 'time' ? (survivors.length > 0 ? 'hiders' : 'seeker') : 'none';
  ev.push({ t: 'ended', reason, winner: s.winner, survivors });
}
function markFound(s: HideSeekState, p: HidePlayer, reason: HideFoundReason, now: number, ev: HideSeekEvent[]): void {
  p.found = true;
  p.foundAt = now;
  p.foundReason = reason;
  ev.push({ t: 'found', id: p.id, reason });
  if (s.phase === 'seeking' && hiders(s).every((h) => h.found)) end(s, 'all-found', now, ev);
}

function toLobby(s: HideSeekState): void {
  s.phase = 'lobby';
  s.seekerId = null;
  s.phaseEndsAt = 0;
  delete s.endReason;
  delete s.winner;
  for (const p of s.players) { p.role = null; p.found = false; p.hideRoom = null; delete p.foundAt; delete p.foundReason; }
}

function applyClock(s: HideSeekState, now: number, ev: HideSeekEvent[]): void {
  if (s.phase === 'hiding' && now >= s.phaseEndsAt) {
    const start = s.phaseEndsAt;
    s.phase = 'seeking';
    s.phaseEndsAt = start + s.config.seekMs;
    const valid = new Set(s.config.classroomIds);
    let hiding = 0;
    const out: HidePlayer[] = [];
    for (const h of hiders(s)) {
      if (h.room !== null && valid.has(h.room)) { h.hideRoom = h.room; hiding++; } else out.push(h);
    }
    ev.push({ t: 'seeking', endsAt: s.phaseEndsAt, hiding });
    for (const h of out) if (s.phase === 'seeking') markFound(s, h, 'no-room', start, ev); else { h.found = true; h.foundAt = start; h.foundReason = 'no-room'; }
  }
  if (s.phase === 'seeking' && now >= s.phaseEndsAt) end(s, 'time', s.phaseEndsAt, ev);
}

export function hideSeekStep(state: HideSeekState, input: HideSeekInput, now: number): HideSeekStep {
  const s: HideSeekState = { ...state, players: state.players.map((p) => ({ ...p })) };
  const ev: HideSeekEvent[] = [];
  const c = s.config;
  if (!Number.isFinite(now)) return { state, events: ev };
  // The clock is applied before EVERY input (not only ticks), so a move or claim that arrives after a phase
  // boundary but before the next 1 Hz tick is judged in the right phase.
  applyClock(s, now, ev);
  switch (input.t) {
    case 'join': {
      if (find(s, input.id)) break;
      if (s.phase !== 'lobby') { ev.push({ t: 'rejected', id: input.id, reason: 'a round is in progress' }); break; }
      if (s.players.length >= c.maxPlayers) { ev.push({ t: 'rejected', id: input.id, reason: 'the lobby is full' }); break; }
      s.players.push({ id: input.id, role: null, interior: null, room: null, hideRoom: null, found: false });
      ev.push({ t: 'joined', id: input.id });
      if (s.hostId === null) { s.hostId = input.id; ev.push({ t: 'host', id: input.id }); }
      break;
    }
    case 'leave': {
      const i = s.players.findIndex((p) => p.id === input.id);
      if (i < 0) break;
      s.players.splice(i, 1);
      ev.push({ t: 'left', id: input.id });
      if (s.hostId === input.id) { s.hostId = s.players[0]?.id ?? null; ev.push({ t: 'host', id: s.hostId }); }
      if (s.players.length === 0 && s.phase === 'ended') { toLobby(s); break; } // an empty lobby is joinable again
      if (s.phase !== 'hiding' && s.phase !== 'seeking') break;
      if (s.seekerId === input.id) { s.seekerId = null; end(s, 'seeker-left', now, ev); break; }
      const left = hiders(s);
      if (left.length === 0) { end(s, 'not-enough-players', now, ev); break; }
      if (s.phase === 'seeking' && left.every((h) => h.found)) end(s, 'all-found', now, ev);
      break;
    }
    case 'start': {
      if (s.phase !== 'lobby') { ev.push({ t: 'rejected', id: input.by, reason: 'already started' }); break; }
      if (input.by !== s.hostId) { ev.push({ t: 'rejected', id: input.by, reason: 'only the host can start' }); break; }
      if (s.players.length < c.minPlayers) { ev.push({ t: 'rejected', id: input.by, reason: `need at least ${c.minPlayers} players` }); break; }
      if (c.classroomIds.length === 0) { ev.push({ t: 'rejected', id: input.by, reason: 'this building has no classrooms' }); break; }
      let seeker = input.seekerId !== undefined ? find(s, input.seekerId) : undefined;
      if (!seeker) {
        const r = mulberry32Step(s.rng);
        s.rng = r.state;
        seeker = s.players[Math.min(s.players.length - 1, Math.floor(r.value * s.players.length))]!;
      }
      for (const p of s.players) { p.role = p.id === seeker.id ? 'seeker' : 'hider'; p.found = false; p.hideRoom = null; delete p.foundAt; delete p.foundReason; }
      s.seekerId = seeker.id;
      s.phase = 'hiding';
      s.phaseEndsAt = now + c.hideMs;
      ev.push({ t: 'hiding', seekerId: seeker.id, endsAt: s.phaseEndsAt });
      break;
    }
    case 'move': {
      const pl = find(s, input.id);
      if (!pl) break;
      pl.interior = input.interior;
      pl.room = input.room;
      if (s.phase === 'seeking' && pl.role === 'hider' && !pl.found && pl.room !== pl.hideRoom) markFound(s, pl, 'left-room', now, ev);
      break;
    }
    case 'claim': {
      const reject = (reason: string): void => { ev.push({ t: 'rejected', id: input.by, reason }); };
      const by = find(s, input.by), target = find(s, input.target);
      if (s.phase === 'hiding') { reject('still counting - no peeking'); break; }
      if (s.phase !== 'seeking') { reject('no round is being played'); break; }
      if (!by || s.seekerId !== input.by) { reject('you are not the seeker'); break; }
      if (!target || target.role !== 'hider') { reject('no such hider'); break; }
      if (target.found) { reject('already found'); break; }
      if (by.room === null || by.room !== target.hideRoom || target.room !== target.hideRoom) { reject('they are not in this room'); break; }
      markFound(s, target, 'found', now, ev);
      break;
    }
    case 'tick':
      break; // the clock was applied above
    case 'reset': {
      if (s.phase !== 'ended' || input.by !== s.hostId) break;
      toLobby(s);
      break;
    }
  }
  return { state: s, events: ev };
}

/** Per-viewer copy for broadcasting: the seeker must not learn where unfound hiders are. */
export function hideSeekViewFor(s: HideSeekState, viewerId: string): HideSeekState {
  if (s.phase === 'ended' || viewerId !== s.seekerId) return s;
  return { ...s, players: s.players.map((p) => (p.role === 'hider' && !p.found ? { ...p, room: null, interior: null, hideRoom: null } : p)) };
}

export function hideSeekOutcomeFor(s: HideSeekState, id: string): { outcome: 'win' | 'loss' | 'draw' | 'cancelled'; points: number } {
  const me = find(s, id);
  if (s.phase !== 'ended' || !me || me.role === null || s.winner === undefined || s.winner === 'none') return { outcome: 'cancelled', points: 0 };
  const found = hiders(s).filter((h) => h.foundReason === 'found').length;
  if (me.role === 'seeker') return { outcome: s.winner === 'seeker' ? 'win' : 'loss', points: 40 * found + (s.winner === 'seeker' ? 100 : 0) };
  return { outcome: !me.found ? 'win' : 'loss', points: me.found ? 30 : 150 };
}
