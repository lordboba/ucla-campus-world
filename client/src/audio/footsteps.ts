// Footsteps: surface -> recipe, pace-dependent cadence, wet overlay. The cadence maths is pure.

import type { AudioEngine, PlayOpts } from './engine.ts';
import type { OneShotName } from './recipes.ts';
import { clamp, clamp01, fin } from './util.ts';

export type Surface = 'grass' | 'concrete' | 'brick' | 'wood' | 'tunnel';
export const SURFACES: readonly Surface[] = ['grass', 'concrete', 'brick', 'wood', 'tunnel'];
export const SURFACE_SOUND: Readonly<Record<Surface, OneShotName>> = {
  grass: 'step.grass', concrete: 'step.concrete', brick: 'step.brick', wood: 'step.wood', tunnel: 'step.tunnel',
};

/** Seconds between footfalls at a ground speed (m/s): stride lengthens with pace. Infinity when standing. */
export function stepInterval(speed: number): number {
  const v = Math.abs(fin(speed, 0));
  if (v < 0.3) return Infinity;
  return clamp((0.45 + 0.21 * v) / v, 0.22, 0.75);
}
/** Footfall loudness: walking is quiet, sprinting is louder but still under other sounds. */
export function stepGain(speed: number): number {
  return clamp(0.3 + 0.05 * Math.abs(fin(speed, 0)), 0.3, 0.65);
}

export class Footsteps {
  /** Ground wetness 0..1 (sky.wetness.value): adds a splashy layer to every step. */
  wetness = 0;
  private acc = 0;
  private left = false;
  private readonly opts: PlayOpts = { gain: 1, pitch: 1 };

  constructor(private readonly engine: AudioEngine) {}

  /** One footfall (call from the animation's step event, or let update() time it). intensity 0..1+. */
  step(surface: Surface, intensity = 1): void {
    const name = SURFACE_SOUND[surface] ?? SURFACE_SOUND.concrete;
    const g = clamp(fin(intensity, 1), 0, 1.5);
    if (g <= 0) return;
    this.left = !this.left;
    this.opts.gain = g;
    this.opts.pitch = this.left ? 1.03 : 0.97; // the two feet never sound identical
    this.engine.play(name, this.opts);
    const wet = clamp01(this.wetness);
    if (wet > 0.05) {
      this.opts.gain = g * wet;
      this.engine.play('step.wet', this.opts);
    }
  }

  /**
   * Alternative to step events: call every frame with the horizontal speed; fires steps at the
   * pace-dependent cadence while grounded. Returns true on the frames a step was played.
   */
  update(dt: number, speed: number, grounded: boolean, surface: Surface): boolean {
    const interval = stepInterval(speed);
    if (interval === Infinity) { this.acc = 0; return false; }
    if (!grounded || !(dt > 0)) return false;
    this.acc += Math.min(dt, 0.25);
    if (this.acc < interval) return false;
    this.acc = this.acc % interval;
    this.step(surface, stepGain(speed));
    return true;
  }

  /** Make the next update() step land immediately (e.g. right after landing). */
  reset(): void { this.acc = 1; }
}
