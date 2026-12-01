// Wind rush that scales with the player's speed — most of what makes swinging feel fast.
// The curves are pure; Wind applies them to the 'loop.windRush' bed.

import type { AudioEngine, LoopHandle } from './engine.ts';
import { clamp01, fin } from './util.ts';

/** Speed (m/s) below which there is no rush, and the speed of full rush. */
export const WIND_MIN_SPEED = 3;
export const WIND_FULL_SPEED = 42;

/** reserved: the rush is the one bed that must play even when ambience has used the whole loop budget. */
const WIND_LOOP_OPTS = { gain: 0, fade: 0, reserved: true } as const;

const norm = (speed: number): number => clamp01((Math.abs(fin(speed, 0)) - WIND_MIN_SPEED) / (WIND_FULL_SPEED - WIND_MIN_SPEED));

/** Loop gain 0..1: silent at walking pace, rising smoothly (monotonic) to 1 at WIND_FULL_SPEED. */
export function windGain(speed: number): number { return Math.pow(norm(speed), 1.25); }
/** Band-pass centre in Hz: the rush gets higher-pitched as you go faster (280 Hz .. 2.1 kHz). */
export function windCutoff(speed: number): number { return 280 * Math.pow(7.5, norm(speed)); }
/** Top multiplier of the hiss layer. At 4 the hiss carried more energy than the body at full speed (rendered centroid 5.6 kHz). */
export const WIND_HISS_MAX = 2;
/** Level of the airy high-passed hiss layer (multiplier of its recipe gain, 0..WIND_HISS_MAX): only at real speed. */
export function windHiss(speed: number): number { const n = norm(speed); return WIND_HISS_MAX * n * n; }

export class Wind {
  /** 0..1 scale applied on top of the speed curve (e.g. 0.3 indoors / in tunnels). */
  scale = 1;
  private handle: LoopHandle | null = null;
  private lastGain = -1;
  private lastCut = 0;
  private quietSince = -1;

  constructor(private readonly engine: AudioEngine) {}

  /** Call every frame (or whenever speed changes) with the player's total speed in m/s. No allocations. */
  setSpeed(v: number): void {
    const g = windGain(v) * clamp01(this.scale);
    const now = this.engine.now();
    if (!this.handle) {
      if (g < 0.004) return;
      this.handle = this.engine.startLoop('loop.windRush', WIND_LOOP_OPTS);
      if (!this.handle) return; // not unlocked yet / budget: try again next call
      this.lastGain = -1; this.lastCut = 0; this.quietSince = -1;
    }
    if (Math.abs(g - this.lastGain) > 0.01 || (g === 0 && this.lastGain !== 0)) {
      this.handle.setGain(g, 0.12);
      this.handle.setLayer(1, windHiss(v), null, 0.15);
      this.lastGain = g;
    }
    const cut = windCutoff(v);
    if (Math.abs(cut - this.lastCut) > this.lastCut * 0.02) {
      this.handle.setLayer(0, null, cut, 0.15);
      this.lastCut = cut;
    }
    // free the nodes after a few silent seconds (walking around, standing still)
    if (g < 0.004) {
      if (this.quietSince < 0) this.quietSince = now;
      else if (now - this.quietSince > 3) this.stop();
    } else this.quietSince = -1;
  }

  stop(): void {
    this.handle?.stop(0.2);
    this.handle = null;
  }
  dispose(): void { this.stop(); }
}
