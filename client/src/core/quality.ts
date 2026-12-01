// Render quality: URL options and adaptive resolution.
//   ?aa=0      disable MSAA          ?res=<n>  fixed pixel ratio (disables adaptation)
//   ?shadows=0 disable sun shadows   ?grass=shells the old grass shells   ?grass=clumps flat + 3D clumps near the player
// Adaptive resolution lowers the pixel ratio when the frame rate stays low
// (weak GPUs / software rendering) and raises it again when there is headroom.

import type * as THREE from 'three';

export interface QualityOptions { antialias: boolean; fixedRatio: number | null; shadows: boolean; }

export function readQualityOptions(search: string = location.search): QualityOptions {
  const q = new URLSearchParams(search);
  const res = parseFloat(q.get('res') ?? '');
  return { antialias: q.get('aa') !== '0', fixedRatio: Number.isFinite(res) && res > 0 ? Math.min(res, 3) : null, shadows: q.get('shadows') !== '0' };
}

/**
 * Ground cover: 'flat' (default) painted into the terrain (world/groundDetail.ts); 'clumps' the same
 * plus 3D lawn clumps round the player (world/lawnClumps.ts); 'shells' grass.ts's stacked shells
 * (~1.8x the frame time).
 */
export type GrassMode = 'flat' | 'clumps' | 'shells';
export function grassMode(search: string = typeof location === 'undefined' ? '' : location.search): GrassMode {
  const g = new URLSearchParams(search).get('grass');
  return g === 'shells' || g === 'clumps' ? g : 'flat';
}

/** Pure step function (unit tested): next pixel ratio for a measured fps. */
export function nextPixelRatio(ratio: number, fps: number, min: number, max: number, goodStreak: number): number {
  if (fps < 30) return Math.max(min, ratio * (fps < 15 ? 0.7 : 0.85));
  if (fps > 56 && goodStreak >= 3) return Math.min(max, ratio * 1.15);
  return ratio;
}

export class AdaptiveResolution {
  ratio: number;
  /** Hold the current ratio (the microprofiler draws every frame twice while open). */
  paused = false;
  private timer = 0;
  private streak = 0;
  private readonly max: number;
  private readonly min = 0.5;

  constructor(private renderer: THREE.WebGLRenderer, private opts: QualityOptions, private onChange: () => void) {
    this.max = Math.min(window.devicePixelRatio || 1, 2);
    this.ratio = opts.fixedRatio ?? this.max;
    renderer.setPixelRatio(this.ratio);
  }

  update(dt: number, fps: number): void {
    if (this.paused || this.opts.fixedRatio !== null || fps <= 0) return;
    this.timer += dt;
    if (this.timer < 1.5) return;
    this.timer = 0;
    this.streak = fps > 56 ? this.streak + 1 : 0;
    const next = nextPixelRatio(this.ratio, fps, this.min, this.max, this.streak);
    if (Math.abs(next - this.ratio) < 1e-3) return;
    if (next > this.ratio) this.streak = 0;
    this.ratio = next;
    this.renderer.setPixelRatio(next);
    this.onChange();
  }
}
