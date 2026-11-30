// Field-goal minigame model (pure): three timing meters (aim, power, angle) locked one after another with a
// single button, then the shared physics. The DOM overlay and any 3D ball both read from this.
import { judgeKick, KICK, kickAtDistance, kickPosition, simulateKick } from '../../../shared/quests.ts';
import type { GoalGeometry, KickFlight, KickOutcome, KickSetup } from '../../../shared/quests.ts';

export type KickPhase = 'aim' | 'power' | 'angle' | 'locked';
export interface KickMeter {
  phase: KickPhase;
  /** Epoch ms the current meter started sweeping. */
  phaseStartedAt: number;
  /** Locked values so far (aimX -1..1, power 0..1, angle in degrees). */
  aimX: number;
  power: number;
  angle: number;
  /** Sweep period scale: later kicks sweep a little faster. */
  speed: number;
}
export const KICK_METER = { aimPeriodMs: 2100, powerPeriodMs: 1700, anglePeriodMs: 1900, minSpeed: 0.7 } as const;

/** Ping-pong 0 -> 1 -> 0 with the given period; starts at 0. Non-finite input => 0. */
export function pingPong(elapsedMs: number, periodMs: number): number {
  if (!Number.isFinite(elapsedMs) || !(periodMs > 0)) return 0;
  const u = (((elapsedMs % periodMs) + periodMs) % periodMs) / periodMs;
  return u < 0.5 ? u * 2 : 2 - u * 2;
}

export function createKickMeter(now: number, kickIndex = 0): KickMeter {
  return { phase: 'aim', phaseStartedAt: now, aimX: 0, power: 0.5, angle: 40, speed: Math.max(KICK_METER.minSpeed, 1 - 0.07 * Math.max(0, kickIndex)) };
}

/** The value the sweeping meter shows right now, normalised 0..1 (0 for 'locked'). */
export function meterSweep(m: KickMeter, now: number): number {
  const t = now - m.phaseStartedAt;
  switch (m.phase) {
    case 'aim': return pingPong(t + (KICK_METER.aimPeriodMs * m.speed) / 4, KICK_METER.aimPeriodMs * m.speed); // starts centred
    case 'power': return pingPong(t, KICK_METER.powerPeriodMs * m.speed);
    case 'angle': return pingPong(t, KICK_METER.anglePeriodMs * m.speed);
    case 'locked': return 0;
  }
}

export const sweepToAim = (v: number): number => v * 2 - 1;
export const sweepToAngle = (v: number): number => KICK.minAngle + (KICK.maxAngle - KICK.minAngle) * v;
export const angleToSweep = (deg: number): number => (deg - KICK.minAngle) / (KICK.maxAngle - KICK.minAngle);

/** Live values: locked ones as stored, the sweeping one from the clock. */
export function meterValues(m: KickMeter, now: number): { aimX: number; power: number; angle: number } {
  const v = meterSweep(m, now);
  return {
    aimX: m.phase === 'aim' ? sweepToAim(v) : m.aimX,
    power: m.phase === 'power' ? v : m.power,
    angle: m.phase === 'angle' ? sweepToAngle(v) : m.angle,
  };
}

/** One press of the button: lock the sweeping meter and move on. A press in 'locked' changes nothing. */
export function pressMeter(m: KickMeter, now: number): KickMeter {
  if (m.phase === 'locked' || !Number.isFinite(now)) return m;
  const v = meterValues(m, now);
  if (m.phase === 'aim') return { ...m, aimX: v.aimX, phase: 'power', phaseStartedAt: now };
  if (m.phase === 'power') return { ...m, power: v.power, phase: 'angle', phaseStartedAt: now };
  return { ...m, angle: v.angle, phase: 'locked', phaseStartedAt: now };
}

export interface KickResult {
  /** Index of the kick inside the objective (0-based) and its setup. */
  index: number;
  setup: KickSetup;
  power: number; angle: number; aimX: number;
  flight: KickFlight;
  outcome: KickOutcome;
  /** Where the ball crosses the goal plane (kicker frame), or null when it lands short. */
  crossing: { x: number; y: number; t: number } | null;
}

export function resolveKick(setup: KickSetup, index: number, power: number, angle: number, aimX: number): KickResult {
  const flight = simulateKick(power, angle, aimX, setup.wind);
  return { index, setup, power, angle, aimX, flight, outcome: judgeKick(flight, setup.goal), crossing: kickAtDistance(flight, setup.goal.distance) };
}

/**
 * Samples the flight into a flat [x, y, z, x, y, z, ...] array in the kicker frame (origin at the ball, +z
 * downfield, +x right, +y up), `samples` + 1 points from kick to landing. The 2D view draws it; the integrator
 * can transform it into the stadium to fly a 3D ball along the same path.
 */
export function sampleTrajectory(f: KickFlight, samples = 32, out?: Float32Array): Float32Array {
  const n = Number.isFinite(samples) ? Math.max(1, Math.min(4096, Math.floor(samples))) : 32;
  const buf = out && out.length >= (n + 1) * 3 ? out : new Float32Array((n + 1) * 3);
  for (let i = 0; i <= n; i++) {
    const p = kickPosition(f, (f.flightTime * i) / n);
    buf[i * 3] = p[0]; buf[i * 3 + 1] = p[1]; buf[i * 3 + 2] = p[2];
  }
  return buf;
}

export const KICK_OUTCOME_TEXT: Record<KickOutcome, string> = {
  good: 'It is good!', short: 'Short of the posts', under: 'Under the crossbar', 'wide-left': 'Wide left', 'wide-right': 'Wide right',
};

/** Plain-language read of the wind for the overlay. */
export function windText(setup: KickSetup): string {
  const { x, z } = setup.wind;
  const parts: string[] = [];
  if (Math.abs(x) >= 0.5) parts.push(`${Math.abs(x).toFixed(1)} m/s ${x > 0 ? 'left to right' : 'right to left'}`);
  if (Math.abs(z) >= 0.5) parts.push(`${Math.abs(z).toFixed(1)} m/s ${z > 0 ? 'tailwind' : 'headwind'}`);
  return parts.length > 0 ? parts.join(', ') : 'calm';
}

export function goalText(goal: GoalGeometry): string {
  const yards = Math.round(goal.distance / 0.9144);
  const side = Math.abs(goal.centerX) < 0.75 ? 'dead centre' : `${Math.abs(goal.centerX).toFixed(1)} m ${goal.centerX > 0 ? 'right' : 'left'} of centre`;
  return `${yards} yards, posts ${side}`;
}
