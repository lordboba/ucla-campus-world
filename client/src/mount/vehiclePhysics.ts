// Pure physics for Campus Bicycles (tap-Shift-to-pedal) and E-Scooters (Eco 10 / Sport 15 / Sport+ 18 m/s).
// Shares the same MountWorld contract (probe, resolve, bounds) as mount/physics.ts so stairs, ramps, slopes,
// and wall collisions work identically to the walker and mini Bruin Bear.
import { BIKE, SCOOTER } from './tuning.ts';
import type { MountWorld } from './physics.ts';
import type { ScooterMode } from './vehicleModels.ts';

export interface VehicleState {
  kind: 'bike' | 'scooter';
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number;
  groundY: number;
  grounded: boolean;
  coyote: number;
  lean: number;
  steer: number;
  slope: number;
  braking: boolean;
  /** Bike-only: extra target speed built by rapidly tapping Shift (decays smoothly). */
  pedalEnergy: number;
  /** Bike-only: cooldown between counted pedal taps (s). */
  pedalCd: number;
  /** Bike-only: crank rotation phase (rad). */
  pedalPhase: number;
  /** Scooter-only: active drive mode ('eco' | 'sport' | 'sport+'). */
  scooterMode: ScooterMode;
  groundSpeed: number;
}

export interface VehicleInput {
  /** Camera-relative desired movement direction (unit or zero). */
  dirX: number;
  dirZ: number;
  /** Braking / reverse input (e.g. pulling stick sharply opposite to travel). */
  jump: boolean;
  /** Bike: true on the frame the player taps Shift to pump the pedals. */
  pedalTap: boolean;
}

export function createVehicleState(kind: 'bike' | 'scooter'): VehicleState {
  return {
    kind,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    yaw: 0, groundY: 0, grounded: true, coyote: 0,
    lean: 0, steer: 0, slope: 0, braking: false,
    pedalEnergy: 0, pedalCd: 0, pedalPhase: 0,
    scooterMode: 'sport',
    groundSpeed: 0,
  };
}

export function scooterTopSpeed(mode: ScooterMode): number {
  if (mode === 'hyper') return SCOOTER.SPEED_HYPER;
  if (mode === 'sport+') return SCOOTER.SPEED_SPORT_PLUS;
  if (mode === 'sport') return SCOOTER.SPEED_SPORT;
  return SCOOTER.SPEED_ECO;
}

export function scooterAccel(mode: ScooterMode): number {
  if (mode === 'hyper') return SCOOTER.ACCEL_HYPER;
  if (mode === 'sport+') return SCOOTER.ACCEL_SPORT_PLUS;
  if (mode === 'sport') return SCOOTER.ACCEL_SPORT;
  return SCOOTER.ACCEL_ECO;
}

export function nextScooterMode(mode: ScooterMode, hyperUnlocked = false): ScooterMode {
  if (mode === 'eco') return 'sport';
  if (mode === 'sport') return 'sport+';
  if (mode === 'sport+' && hyperUnlocked) return 'hyper';
  return 'eco';
}

export function placeVehicle(s: VehicleState, x: number, y: number, z: number, yaw: number): void {
  s.x = x; s.y = y; s.z = z; s.yaw = yaw;
  s.vx = 0; s.vy = 0; s.vz = 0;
  s.groundY = y; s.grounded = true; s.coyote = 0;
  s.lean = 0; s.steer = 0; s.slope = 0; s.braking = false;
  s.pedalEnergy = 0; s.pedalCd = 0; s.groundSpeed = 0;
}

function wrapAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function stepVehicle(
  s: VehicleState,
  inp: VehicleInput,
  world: MountWorld,
  dt: number,
  rng: () => number = Math.random,
): { jumped: boolean; landed: boolean; wipedOut: boolean } {
  const cdt = Math.min(0.05, Math.max(0, dt));
  const cfg = s.kind === 'bike' ? BIKE : SCOOTER;
  const fwdX = -Math.sin(s.yaw);
  const fwdZ = -Math.cos(s.yaw);
  let speed = s.vx * fwdX + s.vz * fwdZ;
  if (speed < 0) speed = 0;

  const hasDir = inp.dirX * inp.dirX + inp.dirZ * inp.dirZ > 0.01;
  let yawRate = 0;
  s.braking = false;

  // Bike tap-to-pedal cadence
  if (s.kind === 'bike') {
    s.pedalCd = Math.max(0, s.pedalCd - cdt);
    if (inp.pedalTap && s.pedalCd <= 0) {
      s.pedalCd = BIKE.PEDAL_TAP_COOLDOWN;
      s.pedalEnergy = Math.min(BIKE.TOP_SPEED - BIKE.CRUISE, s.pedalEnergy + BIKE.PEDAL_TAP_BOOST);
      if (s.grounded) speed = Math.min(BIKE.TOP_SPEED, speed + BIKE.PEDAL_TAP_BOOST * 0.55);
    } else {
      s.pedalEnergy = Math.max(0, s.pedalEnergy - BIKE.PEDAL_DECAY * cdt);
    }
  }

  const maxSpeed = s.kind === 'bike'
    ? BIKE.CRUISE + s.pedalEnergy
    : scooterTopSpeed(s.scooterMode);
  const accelRate = s.kind === 'bike' ? BIKE.ACCEL : scooterAccel(s.scooterMode);

  if (hasDir) {
    const wantYaw = Math.atan2(-inp.dirX, -inp.dirZ);
    const err = wrapAngle(wantYaw - s.yaw);
    if (Math.abs(err) > 2.25 && speed > 3.5) {
      // Pulling stick opposite to travel -> brake hard
      s.braking = true;
      speed = Math.max(0, speed - cfg.BRAKE * cdt);
    } else {
      const turnRate = cfg.TURN_BASE / (1 + cfg.TURN_FALLOFF * speed);
      const airScale = s.grounded ? 1 : 0.45;
      const stepYaw = Math.max(-turnRate * airScale * cdt, Math.min(turnRate * airScale * cdt, err));
      s.yaw = wrapAngle(s.yaw + stepYaw);
      yawRate = cdt > 0 ? stepYaw / cdt : 0;
      const targetSpeed = maxSpeed;
      if (speed < targetSpeed) {
        speed = Math.min(targetSpeed, speed + accelRate * (s.grounded ? 1 : 0.3) * cdt);
      } else {
        speed = Math.max(targetSpeed, speed - cfg.COAST * cdt);
      }
    }
  } else {
    // Coast smoothly (or keep bike momentum from rapid pedal taps!)
    if (s.kind === 'bike' && s.pedalEnergy > 0.2) {
      const target = Math.min(BIKE.TOP_SPEED, BIKE.CRUISE * 0.6 + s.pedalEnergy);
      if (speed < target) speed = Math.min(target, speed + accelRate * 0.7 * cdt);
      else speed = Math.max(0, speed - cfg.COAST * 0.65 * cdt);
    } else {
      speed = Math.max(0, speed - cfg.COAST * cdt);
    }
  }

  const nfx = -Math.sin(s.yaw), nfz = -Math.cos(s.yaw);
  s.vx = nfx * speed;
  s.vz = nfz * speed;

  // Jump / curb hop
  let jumped = false;
  if (s.grounded) s.coyote = cfg.COYOTE;
  else s.coyote = Math.max(0, s.coyote - cdt);
  if (inp.jump && s.coyote > 0) {
    s.vy = cfg.JUMP_SPEED;
    s.grounded = false;
    s.coyote = 0;
    jumped = true;
  }

  // Sub-step horizontal movement + collision
  const dist = Math.hypot(s.vx * cdt, s.vz * cdt);
  const steps = Math.max(1, Math.ceil(dist / cfg.MAX_STEP));
  const subDt = cdt / steps;
  const p = { x: s.x, z: s.z };
  for (let i = 0; i < steps; i++) {
    p.x += s.vx * subDt;
    p.z += s.vz * subDt;
    const hit = world.resolve(p, cfg.RADIUS, s.y);
    if (hit) {
      // Dampen speed slightly on wall scrape
      speed *= 0.75;
      s.vx = nfx * speed;
      s.vz = nfz * speed;
    }
    if (world.bounds) {
      p.x = Math.max(world.bounds.minX, Math.min(world.bounds.maxX, p.x));
      p.z = Math.max(world.bounds.minZ, Math.min(world.bounds.maxZ, p.z));
    }
  }
  s.x = p.x;
  s.z = p.z;

  // Vertical integration + ground following + bump/elevation wipeout check (regular scooters only, not 40 m/s hyper racing)
  const prevY = s.y;
  const prevVy = s.vy;
  const g = world.probe(s.x, s.z, s.y);
  s.groundY = g;
  let landed = false;
  let bumpSeverity = 0;
  if (s.grounded) {
    const stepDelta = Math.abs(g - prevY);
    if (g >= s.y - cfg.DROP_SNAP && g <= s.y + 0.85) {
      if (stepDelta >= 0.16) bumpSeverity = stepDelta;
      s.y = g;
      s.vy = 0;
    } else if (g < s.y - cfg.DROP_SNAP) {
      s.grounded = false;
    } else {
      bumpSeverity = Math.max(bumpSeverity, stepDelta);
      s.y = g;
      s.vy = 0;
    }
  } else {
    s.vy -= cfg.GRAVITY * cdt;
    s.y += s.vy * cdt;
    if (s.y <= g) {
      s.y = g;
      s.vy = 0;
      s.grounded = true;
      landed = true;
      if (-prevVy >= 4.5) bumpSeverity = Math.max(bumpSeverity, (-prevVy) * 0.08);
    }
  }

  let wipedOut = false;
  if (s.kind === 'scooter' && s.scooterMode !== 'hyper' && speed >= 12.5 && bumpSeverity >= 0.16) {
    const chance = Math.min(0.65, 0.22 + (speed - 12.5) * 0.035 + (bumpSeverity - 0.16) * 0.9);
    if (rng() < chance) wipedOut = true;
  }

  // Visual lean, steering angle, slope & pedal crank rotation
  const targetLean = Math.max(-cfg.LEAN_MAX, Math.min(cfg.LEAN_MAX, -yawRate * speed * cfg.LEAN_K));
  s.lean += (targetLean - s.lean) * Math.min(1, cdt * 10);
  const targetSteer = Math.max(-0.5, Math.min(0.5, yawRate * 0.22));
  s.steer += (targetSteer - s.steer) * Math.min(1, cdt * 12);
  const dy = s.y - prevY;
  const targetSlope = dist > 0.01 ? Math.max(-0.35, Math.min(0.35, Math.atan2(dy, dist))) : 0;
  s.slope += (targetSlope - s.slope) * Math.min(1, cdt * 8);
  s.groundSpeed = speed;

  if (s.kind === 'bike') {
    const cadence = s.pedalEnergy > 0.15 ? 4.5 + s.pedalEnergy * 0.65 : speed > 0.4 ? speed * 0.55 : 0;
    s.pedalPhase += cadence * cdt;
  }

  return { jumped, landed, wipedOut };
}
