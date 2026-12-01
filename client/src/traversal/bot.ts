// A scripted traveller that crosses the zone using only the public input record (what a touch player has:
// stick + run + the single swing button + jump). Deterministic; used by the tests, the dev harness autopilot
// and later e2e runs.
import { segmentBlocked } from './geom.ts';
import { createInput } from './types.ts';
import type { TraversalInput, TraversalState, TraversalWorld } from './types.ts';

export interface SwingBotOptions {
  targetX: number;
  targetZ: number;
  /** Horizontal distance at which the bot considers itself arrived (default 12 m). */
  arriveRadius?: number;
  /** false = travel on foot only (never presses the swing button). */
  swing?: boolean;
  /**
   * false = the first-generation bot (holds a line until it rises steeply or 6 s pass, never looks where the
   * swing is taking it). Default true: lets go when the flight path ahead is blocked, when the arc has passed
   * its low point and rises, and after 2.2 s at the latest — closer to what a player who can see the wall does.
   */
  lookAhead?: boolean;
}

export interface SwingBot {
  readonly targetX: number;
  readonly targetZ: number;
  /** True once the target has been reached (the bot then stands still). */
  arrived: boolean;
  /** Number of lines fired so far. */
  swings: number;
  /** Compute the input for the next simulation step from the current state. Writes into and returns `out`. */
  update(state: TraversalState, world: TraversalWorld, out?: TraversalInput): TraversalInput;
  setTarget(x: number, z: number): void;
}

export function createSwingBot(opts: SwingBotOptions): SwingBot {
  const arriveRadius = opts.arriveRadius ?? 12;
  const useSwing = opts.swing !== false;
  const lookAhead = opts.lookAhead !== false;
  const own = createInput();
  let tx = opts.targetX, tz = opts.targetZ;
  let holding = false, nextFire = 0, lastAttachSeq = -1;
  let checkT = -1, checkDist = 0, checkY = 0, detour = 0, detourUntil = 0, detourSide = 1, detourLevel = 0;
  let slowT = 0, lastT = -1, jumpUntil = 0, groundT = 0;
  let steer = 0, steerT = -1;

  const bot: SwingBot = {
    get targetX() { return tx; },
    get targetZ() { return tz; },
    arrived: false,
    swings: 0,
    setTarget(x: number, z: number): void { tx = x; tz = z; bot.arrived = false; checkT = -1; detourLevel = 0; detourUntil = 0; },
    update(s: TraversalState, world: TraversalWorld, out: TraversalInput = own): TraversalInput {
      const t = s.time, dt = lastT < 0 ? 0 : Math.max(0, t - lastT);
      lastT = t;
      out.moveX = 0; out.moveY = 0; out.run = false; out.jump = false; out.grapple = false; out.reel = 0;
      out.aimX = 0; out.aimY = 0; out.aimZ = 0; out.camPitch = 0.3;
      const dx = tx - s.x, dz = tz - s.z, dist = Math.hypot(dx, dz);
      if (dist < arriveRadius) {
        bot.arrived = true; holding = false;
        out.camYaw = s.yaw;
        return out;
      }
      if (s.attachSeq !== lastAttachSeq) { if (lastAttachSeq >= 0) bot.swings += s.attachSeq - lastAttachSeq; lastAttachSeq = s.attachSeq; }

      // ---- progress watchdog: when not getting closer, steer around for a while ----
      if (checkT < 0) { checkT = t; checkDist = dist; checkY = s.y; }
      if (t - checkT >= 2.5) {
        if (checkDist - dist < 4 && s.y - checkY < 3 && s.wall !== 2) {
          detourLevel = Math.min(4, detourLevel + 1);
          detourSide = -detourSide;
          detour = detourSide * (0.5 + 0.3 * detourLevel);
          detourUntil = t + 2 + detourLevel;
        } else if (t >= detourUntil) detourLevel = 0;
        checkT = t; checkDist = dist; checkY = s.y;
      }
      // ---- look ahead: prefer the heading closest to the target bearing with open air in front ----
      const bearing = Math.atan2(-dx, -dz);
      if (t - steerT >= 0.3) {
        steerT = t;
        const keep = clearAhead(world, s, bearing + steer, dist);
        if (keep < 30 || steer !== 0) {
          let best = steer, bestScore = keep >= 30 ? 100 - Math.abs(steer) * 20 + 4 : keep - Math.abs(steer) * 20;
          for (let i = 0; i < STEER.length; i++) {
            const c = clearAhead(world, s, bearing + STEER[i], dist);
            const sc = (c >= 30 ? 100 : c) - Math.abs(STEER[i]) * 20;
            if (sc > bestScore) { bestScore = sc; best = STEER[i]; }
          }
          steer = best;
        }
      }
      const yaw = bearing + (t < detourUntil ? detour : steer);
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      out.camYaw = yaw;
      out.moveY = 1; out.run = true;

      const speed = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
      groundT = s.grounded ? groundT + dt : 0;
      // blocked on foot (or hanging on a wall): jump, which also starts a climb
      slowT = speed < 2 && !s.attached ? slowT + dt : 0;
      if (slowT > 0.35 && s.wall === 0) { jumpUntil = t + 0.3; slowT = 0; } // held: a full-height jump (variable jump height)
      if (t < jumpUntil) out.jump = true;

      if (!useSwing) return out;

      if (holding && !s.attached) { holding = false; nextFire = Math.max(nextFire, t + 0.22); } // nothing in reach / line dropped
      if (s.attached) {
        let hold = true;
        const ahead = (s.x - s.ax) * fx + (s.z - s.az) * fz;
        const fwd = s.vx * fx + s.vz * fz;
        const el = (): number => (speed > 1 ? Math.asin(Math.max(-1, Math.min(1, s.vy / speed))) : 0);
        if (!s.grounded && s.wall === 0) {
          if (s.vy > 0 && ahead > 0 && el() > 0.5 && fwd > 3) hold = false;      // rising in front of the anchor: launch
          if (s.attachAge > 0.4 && fwd < -2) hold = false;                       // swinging back / whipped around the anchor: let go
          if (s.attachAge > 1.0 && speed < 2.5 && s.stallT <= 0) hold = false;   // dangling
          if (ahead > 0 && Math.hypot(s.x - s.ax, s.z - s.az) > dist) hold = false; // would overshoot the target
        } else if (s.grounded && s.attachAge > 0.5) hold = false;               // touched down: start over
        if (s.attachAge > 6) hold = false;
        if (lookAhead && hold && !s.grounded && s.wall === 0 && s.attachAge > 0.25 && !s.zip) {
          const mid = 0.9, t1 = 0.4;
          // a wall where the swing is heading: let go now and keep the speed (the next line goes somewhere better)
          if (speed > 8 && segmentBlocked(world, s.x, s.y + mid, s.z, s.x + s.vx * t1, s.y + mid + s.vy * t1, s.z + s.vz * t1)) hold = false;
          if (s.vy > 0 && ahead > 0 && fwd > 3 && el() > 0.38 && s.attachAge > 0.5) hold = false; // past the low point and rising
          if (s.attachAge > 2.2) hold = false;
        }
        if (!hold) { nextFire = t + 0.3; }
        holding = hold;
      } else if (t >= nextFire && s.wall === 0 && dist > 30) {
        const high = s.y - world.groundAt(s.x, s.z);
        const ready = s.grounded ? groundT > 0.15 && s.rollT <= 0 : s.vy < 2.5 || high < 7;
        if (ready) holding = true;
      }
      out.grapple = holding;
      // pump along the travel direction while swinging (moveY = 1 already does it); reel in a little when low
      if (s.attached && !s.grounded && s.y - world.groundAt(s.x, s.z) < 3) out.reel = -1;
      return out;
    },
  };
  return bot;
}

const STEER = [0, 0.35, -0.35, 0.7, -0.7];

/** Free distance (up to 45 m, or the distance to the target) along a heading, a little above head height. */
function clearAhead(world: TraversalWorld, s: TraversalState, yaw: number, maxDist: number): number {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), y = s.y + 4;
  const lim = maxDist < 45 ? maxDist : 45;
  for (let d = 15; d < lim + 15; d += 15) {
    const e = d < lim ? d : lim;
    if (segmentBlocked(world, s.x, y, s.z, s.x + fx * e, y, s.z + fz * e)) return e - 15 > 0 ? e - 15 : 0;
    if (e >= lim) break;
  }
  return 100;
}

export interface BotRunResult {
  arrived: boolean;
  time: number;
  steps: number;
  swings: number;
  maxSpeed: number;
  /** Seconds spent attached / airborne (for tuning). */
  attachedTime: number;
  airTime: number;
}

/**
 * Run a bot to completion with a fixed time step. `stepFn` is stepTraversalInto (passed in so this file has no
 * dependency cycle); `onStep` may record a trace.
 */
export function runBot(
  bot: SwingBot, state: TraversalState, world: TraversalWorld, maxTime: number, dt: number,
  stepFn: (out: TraversalState, s: TraversalState, input: TraversalInput, world: TraversalWorld, dt: number) => TraversalState,
  onStep?: (s: TraversalState, input: TraversalInput) => void,
): BotRunResult {
  const input = createInput();
  const res: BotRunResult = { arrived: false, time: 0, steps: 0, swings: 0, maxSpeed: 0, attachedTime: 0, airTime: 0 };
  const t0 = state.time;
  while (state.time - t0 < maxTime) {
    bot.update(state, world, input);
    if (bot.arrived) break;
    stepFn(state, state, input, world, dt);
    res.steps++;
    const sp = Math.sqrt(state.vx * state.vx + state.vy * state.vy + state.vz * state.vz);
    if (sp > res.maxSpeed) res.maxSpeed = sp;
    if (state.attached) res.attachedTime += dt;
    if (!state.grounded) res.airTime += dt;
    onStep?.(state, input);
  }
  res.arrived = bot.arrived; res.time = state.time - t0; res.swings = bot.swings;
  return res;
}

/** Height of the feet above the terrain (convenience for HUDs and bots). */
export function heightAboveGround(s: TraversalState, world: TraversalWorld): number {
  return s.y - world.groundAt(s.x, s.z);
}

