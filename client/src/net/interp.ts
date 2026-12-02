// Snapshot interpolation (pure, unit tested). Remote players are rendered a
// little in the past (INTERP_DELAY_MS) between the two snapshots that bracket
// the render time, which hides network jitter at the 10 Hz snapshot rate.

import { lerpAngle } from '../core/math.ts';

export interface Snapshot { t: number; x: number; y: number; z: number; yaw: number; }
export interface Sample { x: number; y: number; z: number; yaw: number; /** horizontal speed estimate, m/s */ speed: number; }

export const INTERP_DELAY_MS = 180;
const MAX_SNAPSHOTS = 24;
/** A jump larger than this between two snapshots is a teleport: do not glide through walls. */
export const TELEPORT_DIST = 30;
/** When the newest snapshot is older than this, hold position instead of extrapolating. */
const MAX_EXTRAPOLATE_MS = 250;
/** Snapshots arrive at ~10 Hz: a shorter gap between two of them is an arrival burst, not a real time step. */
const MIN_SPAN_MS = 50;

export class SnapshotBuffer {
  private buf: Snapshot[] = [];

  get length(): number { return this.buf.length; }
  get latest(): Snapshot | undefined { return this.buf[this.buf.length - 1]; }

  /** `teleportDist`: a longer jump from the last snapshot starts afresh (remote players far away use a longer one). */
  push(t: number, x: number, y: number, z: number, yaw: number, teleportDist = TELEPORT_DIST): void {
    const last = this.latest;
    if (last && t <= last.t) t = last.t + 1; // keep timestamps strictly increasing
    if (last && Math.hypot(x - last.x, z - last.z) > teleportDist) this.buf.length = 0;
    this.buf.push({ t, x, y, z, yaw });
    if (this.buf.length > MAX_SNAPSHOTS) this.buf.shift();
  }

  clear(): void { this.buf.length = 0; }

  /** Sample the state at absolute time `t` (same clock as push). Returns false when empty. */
  sample(t: number, out: Sample): boolean {
    const b = this.buf, n = b.length;
    if (n === 0) return false;
    if (n === 1 || t <= b[0].t) { const s = b[0]; out.x = s.x; out.y = s.y; out.z = s.z; out.yaw = s.yaw; out.speed = 0; return true; }
    const last = b[n - 1];
    if (t >= last.t) {
      // short dead-reckoning from the last two snapshots, then hold
      // (span floor: two snapshots that were processed in one burst — a stalled frame — are 1 ms apart on our
      // clock; dividing by that turned the last 0.2 m of somebody's stop into a 25 m overshoot that then held)
      const prev = b[n - 2], span = Math.max(MIN_SPAN_MS, last.t - prev.t);
      const moving = t - last.t < MAX_EXTRAPOLATE_MS;
      const ext = (Math.min(t - last.t, MAX_EXTRAPOLATE_MS) / span) * 0.5;
      out.x = last.x + (last.x - prev.x) * ext;
      out.z = last.z + (last.z - prev.z) * ext;
      out.y = last.y; out.yaw = last.yaw;
      out.speed = moving ? (Math.hypot(last.x - prev.x, last.z - prev.z) / span) * 1000 : 0;
      return true;
    }
    let i = n - 2;
    while (i > 0 && b[i].t > t) i--;
    const a = b[i], c = b[i + 1], span = Math.max(1, c.t - a.t), f = Math.min(1, (t - a.t) / span);
    out.x = a.x + (c.x - a.x) * f; out.y = a.y + (c.y - a.y) * f; out.z = a.z + (c.z - a.z) * f;
    out.yaw = lerpAngle(a.yaw, c.yaw, f);
    out.speed = (Math.hypot(c.x - a.x, c.z - a.z) / Math.max(MIN_SPAN_MS, span)) * 1000;
    return true;
  }
}

/** Exponential reconnect backoff with jitter (pure). attempt starts at 0. */
export function backoffDelay(attempt: number, rnd: () => number = Math.random, baseMs = 800, maxMs = 15000): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.min(attempt, 10));
  return Math.round(exp * (0.7 + 0.6 * rnd()));
}
