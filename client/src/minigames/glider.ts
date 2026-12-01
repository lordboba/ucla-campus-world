// Stand-in flyer for the time-trial harness (the real game feeds the real traversal state instead). Pure.
// Constant forward speed with yaw / pitch steering and a boost; never faster than the traversal's top speed.
import { TRIAL_LIMITS, gaussian, type Rng, type TrialCourse } from '../../../shared/minigames.ts';
import type { Vec3 } from '../../../shared/replay.ts';

export const GLIDER = { speed: 13, boost: 19, yawRate: 1.9, pitchRate: 1.3, maxPitch: 0.9, minY: 2 } as const;

export class Glider {
  readonly pos: Vec3 = [0, 0, 0];
  /** three.js yaw: 0 faces north (-z). */
  yaw = 0;
  pitch = 0;
  speed: number = GLIDER.speed;
  boosting = false;

  /** Puts the glider `back` metres before the first checkpoint, pointing at it (and along the course). */
  placeAtStart(course: TrialCourse, back = 30): void {
    const a = course.checkpoints[0]!.pos, b = course.checkpoints[1]?.pos ?? [a[0], a[1], a[2] - 1];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const d = Math.hypot(dx, dz) || 1;
    this.pos[0] = a[0] - (dx / d) * back; this.pos[1] = a[1]; this.pos[2] = a[2] - (dz / d) * back;
    this.yaw = Math.atan2(-dx, -dz); this.pitch = 0; this.speed = GLIDER.speed; this.boosting = false;
  }

  /** steer: -1..1 (right positive), climb: -1..1 (up positive). */
  step(dt: number, steer: number, climb: number, boost: boolean): void {
    const s = Math.max(-1, Math.min(1, Number.isFinite(steer) ? steer : 0)), c = Math.max(-1, Math.min(1, Number.isFinite(climb) ? climb : 0));
    dt = Math.min(Math.max(dt, 0), 0.1);
    this.yaw -= s * GLIDER.yawRate * dt;
    this.pitch = Math.max(-GLIDER.maxPitch, Math.min(GLIDER.maxPitch, this.pitch + c * GLIDER.pitchRate * dt));
    if (c === 0) this.pitch *= Math.exp(-dt * 1.5);
    this.boosting = boost;
    const target = Math.min(boost ? GLIDER.boost : GLIDER.speed, TRIAL_LIMITS.maxSpeed);
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * 2.5));
    const h = Math.cos(this.pitch) * this.speed;
    this.pos[0] += -Math.sin(this.yaw) * h * dt;
    this.pos[2] += -Math.cos(this.yaw) * h * dt;
    this.pos[1] = Math.max(GLIDER.minY, this.pos[1] + Math.sin(this.pitch) * this.speed * dt);
  }
}

/**
 * Autoplay: steer at the next ring. Skill sharpens the aim point, the reactions and the use of boost.
 * Returns [steer, climb, boost(0/1)] in `out`.
 */
export function gliderBot(g: Glider, target: Vec3 | null, skill: number, rng: Rng, state: { jx: number; jy: number; jz: number; index: number }, index: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  out[0] = 0; out[1] = 0; out[2] = 0;
  if (!target) return out;
  const k = Math.max(0, Math.min(1, skill));
  if (state.index !== index) {
    state.index = index;
    const sd = 14 * (1 - k) + 0.4;
    state.jx = gaussian(rng) * sd; state.jy = gaussian(rng) * sd * 0.6; state.jz = gaussian(rng) * sd;
  }
  // the aim error fades on the approach (a pilot corrects once the ring is close), so nobody orbits a phantom point
  const near = Math.min(1, Math.hypot(target[0] - g.pos[0], target[1] - g.pos[1], target[2] - g.pos[2]) / 45);
  const dx = target[0] + state.jx * near - g.pos[0], dy = target[1] + state.jy * near - g.pos[1], dz = target[2] + state.jz * near - g.pos[2];
  const want = Math.atan2(-dx, -dz);
  let dYaw = want - g.yaw;
  while (dYaw > Math.PI) dYaw -= Math.PI * 2;
  while (dYaw < -Math.PI) dYaw += Math.PI * 2;
  const gain = 1.2 + 3 * k;
  out[0] = Math.max(-1, Math.min(1, -dYaw * gain));
  const wantPitch = Math.atan2(dy, Math.hypot(dx, dz) || 1);
  out[1] = Math.max(-1, Math.min(1, (wantPitch - g.pitch) * gain * 1.5));
  out[2] = k > 0.45 && Math.abs(dYaw) < 0.5 - 0.25 * (1 - k) ? 1 : 0;
  return out;
}
