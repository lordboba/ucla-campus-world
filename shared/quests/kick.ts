// Field-goal minigame physics. Pure, closed-form (no integration loop), deterministic.
// Kicker frame: origin at the ball, +z straight downfield toward the goal line, +x to the kicker's right, +y up.
import type { GoalGeometry, Wind } from './types.ts';

export const KICK = {
  gravity: 9.81,
  minSpeed: 10,          // m/s at power 0
  maxSpeed: 30,          // m/s at power 1
  minAngle: 10,          // degrees of elevation
  maxAngle: 70,
  maxAimYaw: 0.35,       // radians at aimX = +-1 (about 20 degrees)
  windCoupling: 0.18,    // 1/s: acceleration per m/s of wind (linearised drag toward the air mass)
  maxWind: 12,           // m/s, generators stay well below this
  ballRadius: 0.11,
  /** Regulation-like posts: 5.64 m between uprights, crossbar at 3.05 m. */
  defaultGoal: { width: 5.64, crossbarHeight: 3.05 },
} as const;

export interface KickFlight {
  /** Initial velocity and constant wind acceleration, kicker frame. */
  vx: number; vy: number; vz: number;
  ax: number; az: number;
  flightTime: number;    // seconds until the ball lands
  range: number;         // downfield distance at landing
  drift: number;         // lateral position at landing
  apex: number;          // highest point
}

/** Clamp; a non-finite value becomes `fallback` (default: the low end). */
const clamp = (v: number, lo: number, hi: number, fallback = lo): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/**
 * @param power 0..1 (clamped)
 * @param angle elevation in degrees (clamped to KICK.minAngle..maxAngle)
 * @param aimX  -1..1 left/right aim (clamped), mapped to +-KICK.maxAimYaw
 * @param wind  m/s in the kicker frame: x > 0 blows to the right, z > 0 is a tailwind
 * Non-finite inputs are neutral, never extreme: power -> 0, angle -> minAngle, aimX -> 0 (straight), wind -> calm.
 */
export function simulateKick(power: number, angle: number, aimX: number, wind: Wind = { x: 0, z: 0 }): KickFlight {
  const speed = KICK.minSpeed + (KICK.maxSpeed - KICK.minSpeed) * clamp(power, 0, 1);
  const elev = (clamp(angle, KICK.minAngle, KICK.maxAngle) * Math.PI) / 180;
  const yaw = clamp(aimX, -1, 1, 0) * KICK.maxAimYaw;
  const horiz = speed * Math.cos(elev);
  const vx = horiz * Math.sin(yaw);
  const vz = horiz * Math.cos(yaw);
  const vy = speed * Math.sin(elev);
  const ax = KICK.windCoupling * clamp(wind?.x, -KICK.maxWind, KICK.maxWind, 0);
  const az = KICK.windCoupling * clamp(wind?.z, -KICK.maxWind, KICK.maxWind, 0);
  const flightTime = (2 * vy) / KICK.gravity;
  return {
    vx, vy, vz, ax, az, flightTime,
    range: vz * flightTime + 0.5 * az * flightTime * flightTime,
    drift: vx * flightTime + 0.5 * ax * flightTime * flightTime,
    apex: (vy * vy) / (2 * KICK.gravity),
  };
}

/** Ball position at time t (seconds), clamped to the flight. */
export function kickPosition(f: KickFlight, t: number): [number, number, number] {
  const tt = clamp(t, 0, f.flightTime);
  return [f.vx * tt + 0.5 * f.ax * tt * tt, Math.max(0, f.vy * tt - 0.5 * KICK.gravity * tt * tt), f.vz * tt + 0.5 * f.az * tt * tt];
}

/** Where the ball crosses the vertical plane `distance` metres downfield, or null when it lands short. */
export function kickAtDistance(f: KickFlight, distance: number): { x: number; y: number; t: number } | null {
  if (!(distance > 0) || !Number.isFinite(distance)) return null;
  let t: number;
  if (Math.abs(f.az) < 1e-9) {
    if (f.vz <= 0) return null;
    t = distance / f.vz;
  } else {
    const disc = f.vz * f.vz + 2 * f.az * distance;
    if (disc < 0) return null;                       // a headwind stops the ball before the plane
    t = (-f.vz + Math.sqrt(disc)) / f.az;            // first (smallest positive) crossing
  }
  if (!(t > 0) || t > f.flightTime) return null;
  return { x: f.vx * t + 0.5 * f.ax * t * t, y: f.vy * t - 0.5 * KICK.gravity * t * t, t };
}

export type KickOutcome = 'good' | 'short' | 'under' | 'wide-left' | 'wide-right';

/** Classifies a kick against the posts: over the crossbar and between the uprights (extended upward). */
export function judgeKick(f: KickFlight, goal: GoalGeometry): KickOutcome {
  const c = kickAtDistance(f, goal.distance);
  if (!c) return 'short';
  const half = goal.width / 2 - KICK.ballRadius;
  const dx = c.x - goal.centerX;
  if (!Number.isFinite(dx) || !Number.isFinite(half) || !Number.isFinite(goal.crossbarHeight)) return 'short'; // malformed posts can never score
  if (dx < -half) return 'wide-left';
  if (dx > half) return 'wide-right';
  if (c.y < goal.crossbarHeight + KICK.ballRadius) return 'under';
  return 'good';
}

export function isGood(f: KickFlight, goal: GoalGeometry): boolean { return judgeKick(f, goal) === 'good'; }
