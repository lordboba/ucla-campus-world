// Game-feel bookkeeping derived from the traversal state (pure, no three.js / DOM): which events happened since
// the last frame (footfalls, jump, landing with impact, line fire / attach / release, boosted release), the
// chained-swing COMBO count and a throttled wind level. The integrator forwards the events to the game's bus
// (core/events.ts: 'player:step' | 'player:jump' | 'player:land' | 'player:roll' | 'traversal:fire' |
// 'traversal:attach' | 'traversal:release' | 'traversal:combo' | 'traversal:wind').
import { speedFx } from './camera.ts';
import { TRAVERSAL as T } from './types.ts';
import type { TraversalState } from './types.ts';

/** Payloads by event name (a subset of GameEvents, repeated here so this file stays free of game imports). */
export interface FeelEvents {
  'player:step': { intensity: number };
  'player:jump': { kind: 'ground' | 'wall' };
  'player:land': { speed: number; roll: boolean; x: number; y: number; z: number };
  'player:roll': Record<string, never>;
  'traversal:fire': Record<string, never>;
  'traversal:attach': { x: number; y: number; z: number; combo: number };
  'traversal:release': { boost: boolean; factor: number; speed: number };
  'traversal:combo': { count: number; best: number };
  'traversal:wind': { speed: number; fx: number };
}
export type FeelEmit = <K extends keyof FeelEvents>(type: K, payload: FeelEvents[K]) => void;

/** A chain survives a touch-down this short (s): skimming the ground between two swings keeps the combo. */
export const COMBO_GRACE = 0.3;
const EMPTY: Record<string, never> = {};

export class FeelTracker {
  /** Lines attached in the current chain (0 = no chain) and the longest chain so far. */
  combo = 0;
  best = 0;
  /** Seconds since the combo last grew (HUD pulse). */
  comboAge = 99;
  /** Total footfalls / emitted events (tests, stats). */
  steps = 0;
  private attachSeq = 0; private releaseSeq = 0; private landSeq = 0; private jumpSeq = 0;
  private groundT = 0;
  private stepPhase = 0;
  private windSent = -1; private windT = 0;

  /** Forget the counters (teleport, zone change): nothing that happened before counts as an event. */
  reset(s: TraversalState): void {
    this.attachSeq = s.attachSeq; this.releaseSeq = s.releaseSeq; this.landSeq = s.landSeq; this.jumpSeq = s.jumpSeq;
    this.combo = 0; this.comboAge = 99; this.groundT = 0; this.stepPhase = 0;
  }

  update(s: TraversalState, dt: number, emit: FeelEmit): void {
    const speed = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
    this.comboAge += dt;
    if (s.jumpSeq !== this.jumpSeq) { this.jumpSeq = s.jumpSeq; emit('player:jump', { kind: s.jumpKind === 1 ? 'wall' : 'ground' }); }
    if (s.attachSeq !== this.attachSeq) {
      this.attachSeq = s.attachSeq;
      this.combo++; this.comboAge = 0; this.groundT = 0;
      if (this.combo > this.best) this.best = this.combo;
      emit('traversal:fire', EMPTY);
      emit('traversal:attach', { x: s.ax, y: s.ay, z: s.az, combo: this.combo });
      if (this.combo >= 2) emit('traversal:combo', { count: this.combo, best: this.best });
    }
    if (s.releaseSeq !== this.releaseSeq) {
      this.releaseSeq = s.releaseSeq;
      emit('traversal:release', { boost: s.lastBoost > 1.001, factor: s.lastBoost, speed });
    }
    if (s.landSeq !== this.landSeq) {
      this.landSeq = s.landSeq;
      const roll = s.rollT > 0;
      emit('player:land', { speed: s.landImpact, roll, x: s.x, y: s.y, z: s.z });
      if (roll) emit('player:roll', EMPTY);
      this.stepPhase = 0;
    }
    // the chain ends once the feet have been down for longer than the grace (hanging on a line does not count)
    if (s.grounded && !s.attached) {
      this.groundT += dt;
      if (this.combo > 0 && this.groundT > COMBO_GRACE) {
        const had = this.combo;
        this.combo = 0;
        if (had >= 2) emit('traversal:combo', { count: 0, best: this.best });
      }
    } else this.groundT = 0;
    // footfalls: the avatar's stride clock (player/avatar.ts), one step every half cycle
    if (s.grounded && s.rollT <= 0) {
      const hs = Math.hypot(s.vx, s.vz);
      if (hs > 0.8) {
        this.stepPhase += dt * (3.2 + Math.min(hs, 12) * 1.15);
        if (this.stepPhase >= Math.PI) {
          this.stepPhase -= Math.PI;
          this.steps++;
          emit('player:step', { intensity: Math.min(1.5, 0.45 + hs / T.RUN_SPEED) });
        }
      } else this.stepPhase = Math.PI * 0.6; // the first step comes quickly after standing
    }
    // wind: a few times per second and only when it changed audibly
    this.windT += dt;
    if (this.windT >= 0.2) {
      const fx = speedFx(speed);
      if (Math.abs(fx - this.windSent) > 0.04 || (fx === 0 && this.windSent !== 0)) {
        this.windSent = fx; this.windT = 0;
        emit('traversal:wind', { speed, fx });
      }
    }
  }
}
