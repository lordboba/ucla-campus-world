// Class Rush as an OPT-IN activity: a policy wrapper around the existing round logic (server/src/game.ts
// ClassRush, used unchanged). Only opted-in players are registered with the game, so only they are scored,
// may claim and receive rush:state; ClassRush already goes idle when its last player is removed and starts a
// round when the first one is added, so rounds run only while at least one player is opted in.
import type { S2CQuest } from '../../../shared/quests.ts';
import type { GameState, PlayerState } from '../../../shared/types.ts';
import type { ClaimResult, GameUpdate } from '../game.ts';

/** The part of ClassRush this policy needs (ClassRush satisfies it structurally). */
export interface RushGame {
  addPlayer(id: string): GameUpdate | null;
  removePlayer(id: string): void;
  tick(): GameUpdate[];
  claim(playerId: string, classroomId: string, state: Pick<PlayerState, 'zone' | 'room'>): ClaimResult;
  snapshot(): GameState;
}

/** What opted-out players are shown wherever a GameState is still required (e.g. the legacy 'welcome'). */
export const EMPTY_GAME: GameState = Object.freeze({ round: 0, targetClassroomId: null, endsAt: 0, scores: Object.freeze({}) as Record<string, number> });

export type RushStateMsg = Extract<S2CQuest, { t: 'rush:state' }>;
export interface RushOut { to: 'player' | 'opted-in'; id?: string; msg: RushStateMsg }

export class RushOptIn {
  private readonly opted = new Set<string>();
  constructor(private readonly game: RushGame) {}

  readonly isOptedIn = (id: string): boolean => this.opted.has(id);
  get count(): number { return this.opted.size; }

  private state(event?: GameUpdate['event']): RushStateMsg {
    const msg: RushStateMsg = { t: 'rush:state', optedIn: true, players: this.opted.size, game: this.game.snapshot() };
    if (event) msg.event = event;
    return msg;
  }
  private fromUpdate(u: GameUpdate): RushStateMsg {
    const msg: RushStateMsg = { t: 'rush:state', optedIn: true, players: this.opted.size, game: u.game };
    if (u.event) msg.event = u.event;
    return msg;
  }

  /** rush:opt. Returns the messages to deliver, in order (idempotent: repeating the current choice just re-sends your state). */
  setOpt(id: string, optIn: boolean): RushOut[] {
    if (optIn) {
      if (this.opted.has(id)) return [{ to: 'player', id, msg: this.state() }];
      this.opted.add(id);
      const started = this.game.addPlayer(id);
      // Everyone opted in (including the new player) sees the new score entry and, if this started one, the round.
      return [{ to: 'opted-in', msg: this.state(started?.event) }];
    }
    const was = this.opted.delete(id);
    if (was) this.game.removePlayer(id);
    const out: RushOut[] = [{ to: 'player', id, msg: { t: 'rush:state', optedIn: false, players: this.opted.size, game: null } }];
    if (was && this.opted.size > 0) out.push({ to: 'opted-in', msg: this.state() });
    return out;
  }

  /** Disconnect: same as opting out, minus the reply to the player who is gone. */
  leave(id: string): RushOut[] {
    if (!this.opted.delete(id)) return [];
    this.game.removePlayer(id);
    return this.opted.size > 0 ? [{ to: 'opted-in', msg: this.state() }] : [];
  }

  /** Advance round timers. Nothing happens (and nothing is sent) while nobody is opted in. */
  tick(): RushOut[] {
    if (this.opted.size === 0) return [];
    return this.game.tick().map((u) => ({ to: 'opted-in' as const, msg: this.fromUpdate(u) }));
  }

  /** The legacy { t: 'claim' }. Opted-out players are refused before the game is consulted. */
  claim(id: string, classroomId: string, state: Pick<PlayerState, 'zone' | 'room'>): { result: ClaimResult; out: RushOut[] } {
    if (!this.opted.has(id)) return { result: { ok: false, reason: 'opt in to Class Rush first' }, out: [] };
    const result = this.game.claim(id, classroomId, state);
    return { result, out: result.ok ? [{ to: 'opted-in', msg: this.fromUpdate(result.update) }] : [] };
  }

  /** GameState for a given viewer: the real one when opted in, an empty one otherwise. */
  gameFor(id: string): GameState {
    return this.opted.has(id) ? this.game.snapshot() : EMPTY_GAME;
  }
}
