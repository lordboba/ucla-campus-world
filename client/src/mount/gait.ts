// Gait of the mini bear — pure. The leg cycle is locked to ground speed: the phase advances by distance / stride
// length, so the paws do not skate. Three gaits blend by speed: walk (lateral sequence), trot (diagonal pairs) and
// the bear's bounding gallop (hind pair, then fore pair). Footfalls are reported per leg for the paw-thud sounds.

/** Legs in order: 0 left fore, 1 right fore, 2 left hind, 3 right hind. */
export const LEGS = 4;

/** Phase offsets (cycle fraction) of each leg per gait. */
const OFFSETS = {
  walk: [0.25, 0.75, 0.0, 0.5],
  trot: [0.0, 0.5, 0.5, 0.0],
  gallop: [0.55, 0.65, 0.0, 0.1],
} as const;
/** Share of the cycle a paw is on the ground. */
const DUTY = { walk: 0.62, trot: 0.5, gallop: 0.38 } as const;

export interface GaitWeights { walk: number; trot: number; gallop: number }

export interface GaitState {
  /** Cycle phase 0..1. */
  phase: number;
  /** 0 standing … 1 moving (blends the legs to the stand pose). */
  move: number;
  weights: GaitWeights;
  /** Per-leg: is the paw down (for footfall edges). */
  down: boolean[];
  /** Distance covered (m), for tests. */
  dist: number;
}

export function createGait(): GaitState {
  return { phase: 0, move: 0, weights: { walk: 1, trot: 0, gallop: 0 }, down: [true, true, true, true], dist: 0 };
}

/** Stride length (m per full cycle) at a ground speed: longer strides at speed, like a real quadruped. */
export function strideLength(speed: number): number { return 0.9 + 0.17 * Math.max(0, speed); }

/** Leg cycles per second at a ground speed (the cadence the animation runs at). */
export function cadence(speed: number): number { return Math.max(0, speed) / strideLength(speed); }

const smooth = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Gait blend weights at a speed (sum 1): walk < 2.5 m/s, trot to ~8, gallop above. */
export function gaitWeights(speed: number, out: GaitWeights = { walk: 0, trot: 0, gallop: 0 }): GaitWeights {
  const g = smooth(7, 10, speed), t = smooth(2, 3.5, speed) * (1 - g);
  out.gallop = g; out.trot = t; out.walk = 1 - g - t;
  return out;
}

/** Blended phase offset and duty of a leg for the current weights. */
export function legTiming(leg: number, w: GaitWeights): { offset: number; duty: number } {
  // offsets are blended on the circle so walk -> trot -> gallop never jumps half a cycle
  let sx = 0, sy = 0;
  for (const k of ['walk', 'trot', 'gallop'] as const) {
    const a = OFFSETS[k][leg] * Math.PI * 2;
    sx += Math.cos(a) * w[k]; sy += Math.sin(a) * w[k];
  }
  let offset = Math.atan2(sy, sx) / (Math.PI * 2);
  if (offset < 0) offset += 1;
  return { offset, duty: DUTY.walk * w.walk + DUTY.trot * w.trot + DUTY.gallop * w.gallop };
}

/**
 * Advance the gait by dt at a ground speed. Airborne: the cycle freezes in a stretched pose (no footfalls).
 * Calls onFootfall(leg) for each paw that touches down this step.
 */
export function advanceGait(g: GaitState, speed: number, dt: number, grounded: boolean, onFootfall?: (leg: number) => void): void {
  const moving = grounded && speed > 0.3;
  g.move += ((moving ? 1 : 0) - g.move) * (1 - Math.exp(-8 * dt));
  if (!grounded) return;
  gaitWeights(speed, g.weights);
  const d = Math.max(0, speed) * dt;
  g.dist += d;
  if (!moving) {
    for (let i = 0; i < LEGS; i++) g.down[i] = true;
    return;
  }
  g.phase = (g.phase + d / strideLength(speed)) % 1;
  for (let i = 0; i < LEGS; i++) {
    const { offset, duty } = legTiming(i, g.weights);
    const local = (g.phase + offset) % 1;
    const down = local < duty;
    if (down && !g.down[i]) onFootfall?.(i);
    g.down[i] = down;
  }
}

export interface LegPose {
  /** Upper leg swing (rad, + = forward) and how far the paw is lifted (0..1, bends the lower leg). */
  swing: number; lift: number;
}

/** Pose of one leg at the current phase: stance sweeps back linearly, swing returns forward with a lift. */
export function legPose(g: GaitState, leg: number, speed: number, out: LegPose): LegPose {
  const { offset, duty } = legTiming(leg, g.weights);
  const local = (g.phase + offset) % 1;
  const amp = (0.28 + 0.5 * Math.min(1, speed / 14)) * g.move;
  if (local < duty) {
    const u = local / duty;                 // 0 touchdown (forward) … 1 lift-off (back)
    out.swing = amp * (1 - 2 * u); out.lift = 0;
  } else {
    const u = (local - duty) / (1 - duty);  // 0 lift-off … 1 touchdown
    out.swing = amp * (-1 + 2 * (0.5 - 0.5 * Math.cos(Math.PI * u)));
    out.lift = Math.sin(Math.PI * u) * g.move;
  }
  return out;
}
