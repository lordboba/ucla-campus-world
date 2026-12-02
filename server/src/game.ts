// "Class Rush" round logic. Pure: clock, randomness and the classroom list are injected.
import type { GameState, PlayerState } from '../../shared/types.ts';

export interface TargetRoom { id: string; osmBuildingId?: string }
export type GameEvent = 'round-start' | 'round-won' | 'round-timeout';
export interface GameUpdate { event?: GameEvent; game: GameState }

export interface GameOptions {
  now: () => number;
  random: () => number;
  classrooms: () => readonly TargetRoom[];
  roundMs?: number;
  intermissionMs?: number;
  winPoints?: number;
  latePoints?: number;
  /** Claims are rejected during the first `minClaimMs` of a round (nobody can legitimately be there yet). Default 0. */
  minClaimMs?: number;
}

export type ClaimResult =
  | { ok: true; kind: 'win' | 'late'; points: number; update: GameUpdate }
  | { ok: false; reason: string };

type Phase = 'idle' | 'active' | 'intermission';

export const BUILTIN_CLASSROOMS: readonly TargetRoom[] = [
  { id: 'BOELTER-3400' }, { id: 'MOORE-100' }, { id: 'HAINES-39' }, { id: 'ROYCE-190' },
];

/** Extract usable targets from a parsed ClassroomFile; null when the shape is wrong or empty. */
export function parseClassroomFile(json: unknown): TargetRoom[] | null {
  if (typeof json !== 'object' || json === null) return null;
  const list = (json as { classrooms?: unknown }).classrooms;
  if (!Array.isArray(list)) return null;
  const out: TargetRoom[] = [];
  const seen = new Set<string>();
  for (const c of list) {
    if (typeof c !== 'object' || c === null) continue;
    const { id, osmBuildingId } = c as { id?: unknown; osmBuildingId?: unknown };
    if (typeof id !== 'string' || id.length === 0 || id.length > 64 || seen.has(id)) continue;
    seen.add(id);
    out.push(typeof osmBuildingId === 'string' && osmBuildingId ? { id, osmBuildingId } : { id });
  }
  return out.length > 0 ? out : null;
}

export class ClassRush {
  readonly roundMs: number;
  readonly intermissionMs: number;
  readonly winPoints: number;
  readonly latePoints: number;
  readonly minClaimMs: number;
  private phase: Phase = 'idle';
  private round = 0;
  private target: string | null = null;
  private targetBuilding: string | null = null;
  private startedAt = 0;
  private endsAt = 0;
  private lastWinner: string | undefined;
  private scores = new Map<string, number>();
  private claimed = new Set<string>();

  constructor(private readonly opts: GameOptions) {
    this.roundMs = opts.roundMs ?? 180_000;
    this.intermissionMs = opts.intermissionMs ?? 8_000;
    this.winPoints = opts.winPoints ?? 100;
    this.latePoints = opts.latePoints ?? 25;
    this.minClaimMs = opts.minClaimMs ?? 0;
  }

  get currentPhase(): Phase { return this.phase; }
  get playerCount(): number { return this.scores.size; }

  snapshot(): GameState {
    const g: GameState = {
      round: this.round,
      targetClassroomId: this.target,
      endsAt: this.endsAt,
      scores: Object.fromEntries(this.scores),
    };
    if (this.lastWinner !== undefined) g.lastWinner = this.lastWinner;
    return g;
  }

  /** Registers a score entry. The first player to arrive starts a round. */
  addPlayer(id: string): GameUpdate | null {
    if (!this.scores.has(id)) this.scores.set(id, 0);
    if (this.phase === 'idle') return this.startRound();
    return null;
  }

  /** Drops the score. When nobody is left the game goes idle (no target, nothing ticks). */
  removePlayer(id: string): void {
    this.scores.delete(id);
    this.claimed.delete(id);
    if (this.scores.size === 0) {
      this.phase = 'idle';
      this.target = null;
      this.targetBuilding = null;
      this.endsAt = 0;
      this.claimed.clear();
    }
  }

  /** Advance timers. Returns the broadcasts to make, in order. */
  tick(): GameUpdate[] {
    if (this.phase === 'idle' || this.scores.size === 0) return [];
    if (this.opts.now() < this.endsAt) return [];
    if (this.phase === 'active') {
      const timeout: GameUpdate = { event: 'round-timeout', game: this.snapshot() };
      return [timeout, this.startRound()];
    }
    return [this.startRound()];
  }

  /**
   * A claim counts only when the player's last *reported* state puts them in the target classroom
   * in zone 'ucla' — and, when `state.interior` is given and the target's building is known, inside
   * that building — and the round is at least `minClaimMs` old. First valid claim wins the round;
   * others may still arrive during the intermission for a one-off consolation score.
   * The server still trusts reported positions: this stops trivial spoofing, not a modified client.
   */
  claim(playerId: string, classroomId: string, state: Pick<PlayerState, 'zone' | 'room'> & { interior?: string | null }): ClaimResult {
    if (!this.scores.has(playerId)) return { ok: false, reason: 'not in the game' };
    if (this.phase === 'idle' || this.target === null) return { ok: false, reason: 'no active round' };
    if (classroomId !== this.target) return { ok: false, reason: 'that is not the target classroom' };
    if (state.zone !== 'ucla' || state.room !== this.target) return { ok: false, reason: 'you are not in the target classroom' };
    if (this.targetBuilding !== null && state.interior !== undefined && state.interior !== this.targetBuilding) return { ok: false, reason: 'you are not in the target building' };
    if (this.phase === 'active' && this.opts.now() - this.startedAt < this.minClaimMs) return { ok: false, reason: 'too early' };
    if (this.claimed.has(playerId)) return { ok: false, reason: 'already claimed this round' };
    const now = this.opts.now();
    if (now >= this.endsAt) return { ok: false, reason: 'round is over' };
    this.claimed.add(playerId);
    if (this.phase === 'active') {
      this.scores.set(playerId, (this.scores.get(playerId) ?? 0) + this.winPoints);
      this.lastWinner = playerId;
      this.phase = 'intermission';
      this.endsAt = now + this.intermissionMs;
      return { ok: true, kind: 'win', points: this.winPoints, update: { event: 'round-won', game: this.snapshot() } };
    }
    this.scores.set(playerId, (this.scores.get(playerId) ?? 0) + this.latePoints);
    return { ok: true, kind: 'late', points: this.latePoints, update: { game: this.snapshot() } };
  }

  private startRound(): GameUpdate {
    this.round += 1;
    this.phase = 'active';
    this.claimed.clear();
    const t = this.pickTarget();
    this.target = t.id;
    this.targetBuilding = t.osmBuildingId ?? null;
    this.startedAt = this.opts.now();
    this.endsAt = this.startedAt + this.roundMs;
    return { event: 'round-start', game: this.snapshot() };
  }

  private pickTarget(): TargetRoom {
    let all = this.opts.classrooms();
    if (all.length === 0) all = BUILTIN_CLASSROOMS;
    const mapped = all.filter((c) => c.osmBuildingId);
    let pool = mapped.length > 0 ? mapped : all;
    if (pool.length > 1 && this.target !== null) {
      const prev = this.target;
      pool = pool.filter((c) => c.id !== prev); // never the same room twice in a row
    }
    const r = this.opts.random();
    const i = Math.min(pool.length - 1, Math.max(0, Math.floor((Number.isFinite(r) ? r : 0) * pool.length)));
    return pool[i]!;
  }
}
