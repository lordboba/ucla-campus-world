// "Class Rush" helpers that do not touch the DOM or three.js (unit tested):
// countdown formatting, score table, phase tracking, and LocalRush — the offline
// fallback, which runs the *server's own* round logic (server/src/game.ts is a
// pure class with injected clock/randomness) so both modes behave identically.

import type { GameState, PlayerState } from '../../../shared/types.ts';
import { ClassRush, type GameUpdate } from '../../../server/src/game.ts';

export type RushEvent = 'round-start' | 'round-won' | 'round-timeout';
export type RushPhase = 'idle' | 'active' | 'intermission';
export const LOCAL_PLAYER_ID = 'local';

/** "2:05", "0:09"; never negative. */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Phase after a game message; the protocol has no phase field, so it is derived from the events. */
export function nextPhase(prev: RushPhase, game: GameState, event?: RushEvent): RushPhase {
  if (!game.targetClassroomId) return 'idle';
  if (event === 'round-start') return 'active';
  if (event === 'round-won') return 'intermission';
  if (event === 'round-timeout') return 'intermission'; // a round-start follows immediately
  return prev === 'idle' ? 'active' : prev;
}

export interface ScoreRow { id: string; name: string; color: string; score: number; me: boolean; where: string; rank: number; }

/** Score table: every known player (also those with 0 points), best first, ties share a rank. */
export function scoreRows(
  scores: Record<string, number>, players: Iterable<Pick<PlayerState, 'id' | 'name' | 'color' | 'zone' | 'interior' | 'room'>>,
  meId: string | null, describeWhere: (p: Pick<PlayerState, 'zone' | 'interior' | 'room'>) => string = () => '',
): ScoreRow[] {
  const rows: ScoreRow[] = [];
  const seen = new Set<string>();
  for (const p of players) {
    seen.add(p.id);
    rows.push({ id: p.id, name: p.name, color: p.color, score: scores[p.id] ?? 0, me: p.id === meId, where: describeWhere(p), rank: 0 });
  }
  for (const [id, score] of Object.entries(scores)) {
    if (!seen.has(id)) rows.push({ id, name: id === meId ? 'You' : `Player ${id.slice(0, 4)}`, color: '#9aa7b5', score, me: id === meId, where: '', rank: 0 });
  }
  rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  rows.forEach((r, i) => { r.rank = i > 0 && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1; });
  return rows;
}

export interface LocalRushOptions {
  /** Classroom ids that can be targets (all walk-in rooms). */
  targets: () => readonly { id: string; osmBuildingId?: string }[];
  now?: () => number;
  random?: () => number;
  roundMs?: number;
  intermissionMs?: number;
}

/** Single-player Class Rush: same rules, timers and points as the server. */
export class LocalRush {
  private rush: ClassRush;
  constructor(opts: LocalRushOptions) {
    this.rush = new ClassRush({
      now: opts.now ?? (() => Date.now()), random: opts.random ?? Math.random, classrooms: opts.targets,
      roundMs: opts.roundMs, intermissionMs: opts.intermissionMs,
    });
  }
  get phase(): RushPhase { return this.rush.currentPhase; }
  snapshot(): GameState { return this.rush.snapshot(); }
  /** Starts the first round; returns the round-start update. */
  start(): GameUpdate | null { return this.rush.addPlayer(LOCAL_PLAYER_ID); }
  stop(): void { this.rush.removePlayer(LOCAL_PLAYER_ID); }
  tick(): GameUpdate[] { return this.rush.tick(); }
  claim(classroomId: string, state: Pick<PlayerState, 'zone' | 'room'>): GameUpdate | null {
    const res = this.rush.claim(LOCAL_PLAYER_ID, classroomId, state);
    return res.ok ? res.update : null;
  }
}
