// Mini Bruin Bear riding physics — pure (no three.js, no DOM), deterministic, unit tested.
//
// The bear is a heading + forward-speed vehicle (it does not strafe or reverse): the stick gives a camera-relative
// direction, the bear turns towards it with a speed-dependent turn rate and accelerates along its own heading with a
// speed-dependent acceleration. Releasing the stick coasts, pulling against the motion brakes hard (a skid above
// SKID_MIN). Space pounces, F dashes (cooldown). No stamina.
//
// The WORLD is the very same one the on-foot walker uses (player/controller.ts): the active scene's Collider
// (resolveCircle, circle-vs-footprint), the scene's height probe (terrain + stairs / ramps / decks of
// ZoneWorld.groundAt) and the shared climb rule (player/climbRule.ts canClimb: retaining walls refused, stairs and
// slopes followed). Only the integration loop is the bear's own, mirroring the controller's sub-stepped one.
import { canClimb, type GroundProbe } from '../player/climbRule.ts';
import { BEAR } from './tuning.ts';

export interface MountWorld {
  /** Walkable height under (x, z) for feet at fromY (PlayerController.groundProbe). */
  probe: GroundProbe;
  /** Push a circle out of solids at feet height y (Collider.resolveCircle); true when it moved. */
  resolve(p: { x: number; z: number }, r: number, y: number): boolean;
  /** Hard scene bounds (SceneBounds), optional. */
  bounds?: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
}

export interface MountInput {
  /** Stick, camera relative: moveX = strafe right, moveY = forward (each -1..1). */
  moveX: number; moveY: number;
  /** Shift: gallop. */
  run: boolean;
  /** Edge-triggered this tick. */
  jump: boolean; dash: boolean;
  camYaw: number;
}

export interface MountState {
  x: number; y: number; z: number;
  /** Heading (0 = north / -z, + turns west: three.js rotation.y of a model facing -z). */
  yaw: number;
  /** Forward speed along the heading (>= 0). */
  speed: number;
  vy: number;
  grounded: boolean;
  /** Seconds since the bear last stood on the ground (coyote time). */
  airTime: number;
  /** Ground height under the bear. */
  groundY: number;
  dashT: number; dashCd: number;
  /** > 0 while skidding (seconds left of the skid look). */
  skidT: number;
  /** Actual yaw rate (rad/s) and the smoothed lean (rad, + = right side down) / body pitch from the slope (rad, + = nose up). */
  yawRate: number; lean: number; slope: number;
  /** Horizontal distance moved in the last step / dt (what the gait and the network see). */
  groundSpeed: number;
  time: number;
}

export type MountEvent =
  | { type: 'jump'; speed: number }
  | { type: 'land'; impact: number }
  | { type: 'dash' }
  | { type: 'skid'; speed: number }
  | { type: 'bump'; speed: number };
export type MountEmit = (e: MountEvent) => void;

export function createMountState(x = 0, y = 0, z = 0, yaw = 0): MountState {
  return {
    x, y, z, yaw, speed: 0, vy: 0, grounded: true, airTime: 0, groundY: y, dashT: 0, dashCd: 0, skidT: 0,
    yawRate: 0, lean: 0, slope: 0, groundSpeed: 0, time: 0,
  };
}

export const wrapAngle = (a: number): number => {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
};
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Max turn rate (rad/s) at a forward speed. */
export function turnRate(speed: number): number { return BEAR.TURN_BASE / (1 + BEAR.TURN_FALLOFF * Math.max(0, speed)); }

/** Acceleration (m/s²) at a forward speed towards a top speed: strong from standstill, tapering near the top (weight). */
export function accelAt(speed: number, top: number): number {
  const f = top > 0 ? clamp(speed / top, 0, 1) : 1;
  return BEAR.ACCEL * (1 - (1 - BEAR.ACCEL_TOP_FRAC) * f);
}

/** Top speed for a stick magnitude and the Shift state (dash excluded). */
export function topSpeed(mag: number, run: boolean): number { return clamp(mag, 0, 1) * (run ? BEAR.GALLOP : BEAR.LOPE); }

/** Camera-relative stick -> world heading (yaw convention above) and magnitude. */
export function stickHeading(moveX: number, moveY: number, camYaw: number): { yaw: number; mag: number } {
  let mx = moveX, my = moveY;
  const mag = Math.hypot(mx, my);
  if (mag > 1) { mx /= mag; my /= mag; }
  const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
  const wx = -sin * my + cos * mx, wz = -cos * my - sin * mx;
  return { yaw: Math.atan2(-wx, -wz), mag: Math.min(1, mag) };
}

const P = { x: 0, z: 0 };

/**
 * Advance the bear by dt (sliced into <= 1/30 s steps so a low frame rate keeps the same arcs). Emits gameplay
 * events (jump, land, dash, skid, bump). Jump / dash in `inp` are consumed by the first slice.
 */
export function stepMount(s: MountState, inp: MountInput, dt: number, world: MountWorld, emit?: MountEmit): void {
  if (!(dt > 0)) return;
  let jump = inp.jump, dash = inp.dash;
  for (let left = dt; left > 1e-6; left -= 1 / 30) {
    const h = Math.min(left, 1 / 30);
    stepSlice(s, inp, h, world, jump, dash, emit);
    jump = false; dash = false;
  }
}

function stepSlice(s: MountState, inp: MountInput, dt: number, world: MountWorld, jump: boolean, dash: boolean, emit?: MountEmit): void {
  s.time += dt;
  s.dashCd = Math.max(0, s.dashCd - dt);
  s.dashT = Math.max(0, s.dashT - dt);
  s.skidT = Math.max(0, s.skidT - dt);
  const air = !s.grounded;
  const want = stickHeading(inp.moveX, inp.moveY, inp.camYaw);
  const moving = want.mag > 0.05;

  // ---- dash (allowed in the air too: a pounce-dash is fun)
  if (dash && s.dashCd <= 0) {
    s.dashT = BEAR.DASH_TIME; s.dashCd = BEAR.DASH_COOLDOWN;
    emit?.({ type: 'dash' });
  }

  // ---- steering
  const diff = moving ? wrapAngle(want.yaw - s.yaw) : 0;
  const rate = turnRate(s.speed) * (air ? BEAR.AIR_TURN : 1) * (s.dashT > 0 ? 0.6 : 1);
  const reversing = moving && !air && Math.abs(diff) > BEAR.REVERSE_ANGLE && s.speed > BEAR.SKID_MIN;
  const turn = clamp(diff, -rate * dt, rate * dt) * (reversing ? 0.35 : 1);
  s.yaw = wrapAngle(s.yaw + turn);
  s.yawRate = turn / dt;

  // ---- forward speed
  if (s.dashT > 0) {
    s.speed = Math.min(BEAR.DASH, s.speed + BEAR.DASH_ACCEL * dt);
  } else if (reversing) {
    if (s.skidT <= 0 && !air) emit?.({ type: 'skid', speed: s.speed });
    s.skidT = 0.25;
    s.speed = Math.max(0, s.speed - BEAR.BRAKE * dt);
  } else {
    // carve: a tight turn bleeds some speed (cos of the heading error)
    const top = moving ? topSpeed(want.mag, inp.run) * (0.55 + 0.45 * Math.max(0, Math.cos(diff))) : 0;
    const k = air ? BEAR.AIR_ACCEL : 1;
    if (s.speed < top) s.speed = Math.min(top, s.speed + accelAt(s.speed, top) * k * dt);
    else {
      // above the target: coast down (after a dash, or the stick eased off); hard brake when pulling back
      const braking = moving && Math.abs(diff) > Math.PI / 2;
      const dec = (braking ? BEAR.BRAKE : BEAR.COAST) * (air ? 0.15 : 1);
      if (braking && !air && s.speed > BEAR.SKID_MIN) { if (s.skidT <= 0) emit?.({ type: 'skid', speed: s.speed }); s.skidT = 0.25; }
      s.speed = Math.max(top, s.speed - dec * dt);
    }
  }

  // ---- jump / gravity
  if (s.grounded) s.airTime = 0; else s.airTime += dt;
  if (jump && (s.grounded || s.airTime < BEAR.COYOTE) && s.vy <= 0.5) {
    s.vy = BEAR.JUMP_SPEED; s.grounded = false; s.airTime = BEAR.COYOTE;
    if (moving) s.speed += BEAR.JUMP_BOOST;
    emit?.({ type: 'jump', speed: s.speed });
  }
  if (!s.grounded) {
    s.vy -= BEAR.GRAVITY * dt;
    s.y += s.vy * dt;
  }

  // ---- horizontal move, sub-stepped collision (same loop as PlayerController.update)
  const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
  const dx = fx * s.speed * dt, dz = fz * s.speed * dt;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / BEAR.MAX_STEP));
  const p = P; p.x = s.x; p.z = s.z;
  const sx = dx / steps, sz = dz / steps, feet = s.y, probe = world.probe, R = BEAR.RADIUS;
  for (let i = 0; i < steps; i++) {
    const ox = p.x, oz = p.z;
    p.x += sx; p.z += sz;
    world.resolve(p, R, feet);
    if (!canClimb(probe, ox, oz, p.x, p.z, feet)) {
      // too steep: slide along whichever axis is still walkable, else stay
      p.x = ox + sx; p.z = oz;
      world.resolve(p, R, feet);
      if (Math.abs(sx) < 1e-6 || !canClimb(probe, ox, oz, p.x, p.z, feet)) {
        p.x = ox; p.z = oz + sz;
        world.resolve(p, R, feet);
        if (Math.abs(sz) < 1e-6 || !canClimb(probe, ox, oz, p.x, p.z, feet)) { p.x = ox; p.z = oz; }
      }
    }
  }
  const b = world.bounds;
  if (b) { p.x = clamp(p.x, b.minX, b.maxX); p.z = clamp(p.z, b.minZ, b.maxZ); }
  const moved = Math.hypot(p.x - s.x, p.z - s.z);
  s.groundSpeed = moved / dt;
  // blocked (wall, refused climb): the speed is what actually happened, so the gallop stops against a wall
  if (s.speed > s.groundSpeed + 0.5) {
    const lost = s.speed - s.groundSpeed;
    if (lost > 6 && s.speed > 8) emit?.({ type: 'bump', speed: s.speed });
    s.speed = Math.max(0, s.groundSpeed);
    if (s.dashT > 0 && lost > 6) s.dashT = 0;
  }
  s.x = p.x; s.z = p.z;

  // ---- follow the ground (same rules as the controller: slopes followed, ledges start a fall)
  const feetY = s.y;
  s.groundY = probe(s.x, s.z, feetY);
  if (s.grounded) {
    const drop = feetY - s.groundY;
    if (drop > BEAR.DROP_SNAP && drop > moved * 1.2) { s.grounded = false; s.vy = 0; }
    else s.y = s.groundY;
  } else if (s.y <= s.groundY && s.vy <= 0) {
    const impact = -s.vy;
    s.y = s.groundY; s.vy = 0; s.grounded = true;
    emit?.({ type: 'land', impact });
  }

  // ---- body language: lean into turns, pitch with the slope
  const leanT = clamp(-s.yawRate * s.speed * BEAR.LEAN_K, -BEAR.LEAN_MAX, BEAR.LEAN_MAX);
  s.lean += (leanT - s.lean) * (1 - Math.exp(-8 * dt));
  if (s.grounded) {
    const ahead = probe(s.x + fx * 0.8, s.z + fz * 0.8, s.y + 0.9), behind = probe(s.x - fx * 0.8, s.z - fz * 0.8, s.y + 0.9);
    const slopeT = clamp(Math.atan2(ahead - behind, 1.6), -0.5, 0.5);
    s.slope += (slopeT - s.slope) * (1 - Math.exp(-10 * dt));
  } else s.slope += (clamp(s.vy * 0.04, -0.35, 0.35) - s.slope) * (1 - Math.exp(-6 * dt));
}

/** Teleport the bear (mount at the player's position): speed kept only when asked (a running mount keeps momentum). */
export function placeMount(s: MountState, x: number, y: number, z: number, yaw: number, speed = 0): void {
  s.x = x; s.y = y; s.z = z; s.yaw = yaw; s.speed = Math.max(0, speed); s.vy = 0; s.grounded = true; s.groundY = y;
  s.airTime = 0; s.skidT = 0; s.yawRate = 0; s.lean = 0; s.groundSpeed = s.speed;
}
