// Pure physics for Campus Bicycles (tap-Shift-to-pedal) and E-Scooters (Eco 10 / Sport 15 / Sport+ 18 m/s).
// Shares the same MountWorld contract (probe, resolve, bounds) as mount/physics.ts so stairs, ramps, slopes,
// and wall collisions work identically to the walker and mini Bruin Bear.
import { BIKE, SCOOTER } from './tuning.ts';
import type { MountWorld } from './physics.ts';
import type { ScooterMode } from './vehicleModels.ts';

export type ScooterEngine = 'electric' | 'v8';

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
  /** Scooter-only: active drive mode ('eco' | 'sport' | 'sport+' | 'hyper'). */
  scooterMode: ScooterMode;
  /** Scooter-only: electric single-speed or 5-speed V8 gas engine. */
  engineType: ScooterEngine;
  /** V8 scooter current gear (1..5). */
  gear: number;
  /** V8 scooter normalized engine RPM (0..1); sweet spot for upshift is 0.78..0.96. */
  rpm: number;
  /** Active Mario Kart / shift turbo boost time remaining (s). */
  boostT: number;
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

export function createVehicleState(kind: 'bike' | 'scooter', engineType: ScooterEngine = 'electric'): VehicleState {
  return {
    kind,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    yaw: 0, groundY: 0, grounded: true, coyote: 0,
    lean: 0, steer: 0, slope: 0, braking: false,
    pedalEnergy: 0, pedalCd: 0, pedalPhase: 0,
    scooterMode: 'sport',
    engineType,
    gear: 1,
    rpm: 0,
    boostT: 0,
    groundSpeed: 0,
  };
}

/** Upshift the V8 scooter (1..5). Hitting the 0.78..0.96 redline sweet spot grants a turbo shift-boost. */
export function upshiftV8(s: VehicleState): 'perfect' | 'good' | 'early' | 'max' {
  if (s.engineType !== 'v8' || s.gear >= SCOOTER.V8_GEARS.length) return 'max';
  let result: 'perfect' | 'good' | 'early' = 'early';
  if (s.rpm >= 0.78 && s.rpm <= 1.0) {
    result = 'perfect';
    s.boostT = Math.max(s.boostT, 0.95);
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    const nextSpeed = Math.min(SCOOTER.V8_GEARS[s.gear]! + 3.5, s.groundSpeed + 2.1);
    s.vx = fx * nextSpeed;
    s.vz = fz * nextSpeed;
    s.groundSpeed = nextSpeed;
  } else if (s.rpm >= 0.55) {
    result = 'good';
  }
  s.gear += 1;
  s.rpm = Math.max(0.28, s.rpm * 0.56);
  return result;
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
  s.pedalEnergy = 0; s.pedalCd = 0; s.gear = 1; s.rpm = 0; s.boostT = 0; s.groundSpeed = 0;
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
): { jumped: boolean; landed: boolean; wipedOut: boolean; crashCause: 'wall' | 'bump' | null } {
  const cdt = Math.min(0.05, Math.max(0, dt));
  const cfg = s.kind === 'bike' ? BIKE : SCOOTER;
  const fwdX = -Math.sin(s.yaw);
  const fwdZ = -Math.cos(s.yaw);
  let speed = s.vx * fwdX + s.vz * fwdZ;
  if (speed < 0) speed = 0;
  if (s.boostT > 0) s.boostT = Math.max(0, s.boostT - cdt);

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

  // V8 5-speed gear auto-downshift + gear ceiling & RPM calculation
  let maxSpeed: number;
  let accelRate: number;
  if (s.kind === 'bike') {
    maxSpeed = BIKE.CRUISE + s.pedalEnergy;
    accelRate = BIKE.ACCEL;
  } else if (s.engineType === 'v8') {
    const gears = SCOOTER.V8_GEARS;
    s.gear = Math.max(1, Math.min(gears.length, s.gear));
    while (s.gear > 1 && speed < gears[s.gear - 2]! * 0.72) {
      s.gear -= 1;
    }
    const gearCap = gears[s.gear - 1]!;
    const prevCap = s.gear > 1 ? gears[s.gear - 2]! * 0.65 : 0;
    s.rpm = Math.max(0.12, Math.min(1, (speed - prevCap) / Math.max(1, gearCap - prevCap)));
    maxSpeed = gearCap + (s.boostT > 0 ? 4.8 : 0);
    // V8 pulls harder in mid-RPM powerband, tapers near redline so upshifting pays off!
    const powerBand = s.rpm > 0.94 ? 0.35 : 0.72 + Math.sin(Math.min(1, s.rpm) * Math.PI) * 0.65;
    accelRate = (SCOOTER.ACCEL_HYPER * 1.12) * powerBand + (s.boostT > 0 ? 8.5 : 0);
  } else {
    maxSpeed = scooterTopSpeed(s.scooterMode) + (s.boostT > 0 ? 5.0 : 0);
    const baseAccel = scooterAccel(s.scooterMode);
    // Progressive torque taper: brisk launch, gradual climb to top speed
    const frac = Math.min(1, speed / Math.max(1, maxSpeed));
    accelRate = baseAccel * (1.28 - 0.62 * frac) + (s.boostT > 0 ? 9.0 : 0);
  }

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

  // Jump / bunny-hop (bicycles only — scooters stay planted on the ground)
  let jumped = false;
  if (s.grounded) s.coyote = cfg.COYOTE;
  else s.coyote = Math.max(0, s.coyote - cdt);
  if (s.kind === 'bike' && inp.jump && s.coyote > 0) {
    s.vy = cfg.JUMP_SPEED;
    s.grounded = false;
    s.coyote = 0;
    jumped = true;
  }

  // Sub-step horizontal movement + collision (head-on wall/tree crash at speed launches rider!)
  const dist = Math.hypot(s.vx * cdt, s.vz * cdt);
  const steps = Math.max(1, Math.ceil(dist / cfg.MAX_STEP));
  const subDt = cdt / steps;
  const p = { x: s.x, z: s.z };
  let wallCrash = false;
  for (let i = 0; i < steps; i++) {
    const preSpeed = speed;
    p.x += s.vx * subDt;
    p.z += s.vz * subDt;
    const preX = p.x, preZ = p.z;
    const hit = world.resolve(p, cfg.RADIUS, s.y);
    if (hit) {
      const pushX = p.x - preX, pushZ = p.z - preZ;
      const headOn = -(pushX * nfx + pushZ * nfz);
      if (s.kind === 'scooter' && preSpeed >= 9.0 && headOn > 0.025) {
        wallCrash = true;
      }
      // Dampen speed on wall scrape
      speed *= wallCrash ? 0.2 : 0.75;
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
  let crashCause: 'wall' | 'bump' | null = null;
  if (wallCrash) {
    wipedOut = true;
    crashCause = 'wall';
  } else if (s.kind === 'scooter' && s.scooterMode !== 'hyper' && speed >= 12.5 && bumpSeverity >= 0.16) {
    const chance = Math.min(0.65, 0.22 + (speed - 12.5) * 0.035 + (bumpSeverity - 0.16) * 0.9);
    if (rng() < chance) {
      wipedOut = true;
      crashCause = 'bump';
    }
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

  return { jumped, landed, wipedOut, crashCause };
}

export interface MovingBusLike {
  x: number;
  y: number;
  z: number;
  yaw: number;
  atStop: boolean;
}

export interface BusHitResult {
  /** Launch velocity vector (m/s) flinging the player forward along the bus's path. */
  vx: number;
  vy: number;
  vz: number;
}

/**
 * Checks whether a player at (px, py, pz) is struck by any moving campus BruinBus (10.6 m x 2.55 m).
 * Stopped buses at stops do not launch players so boarding at bus stops stays smooth.
 */
export function checkBusHit(
  px: number,
  py: number,
  pz: number,
  buses: readonly MovingBusLike[],
): BusHitResult | null {
  for (const b of buses) {
    if (b.atStop) continue;
    if (Math.abs(py - b.y) > 3.1) continue;
    const dx = px - b.x;
    const dz = pz - b.z;
    if (dx * dx + dz * dz > 42) continue;
    const fx = -Math.sin(b.yaw);
    const fz = -Math.cos(b.yaw);
    const rx = Math.cos(b.yaw);
    const rz = -Math.sin(b.yaw);
    const fwd = dx * fx + dz * fz;
    const lat = dx * rx + dz * rz;
    if (Math.abs(fwd) <= 5.55 && Math.abs(lat) <= 1.55) {
      const side = lat >= 0 ? 1 : -1;
      return {
        vx: fx * 15.5 + rx * side * 3.2,
        vy: 8.4,
        vz: fz * 15.5 + rz * side * 3.2,
      };
    }
  }
  return null;
}

export const COMBO_WINDOW_SEC = 5.0;
export const KNOCKDOWN_PAYOUT = 10;

export interface PedestrianComboState {
  count: number;
  timer: number;
  earned: number;
}

export function createComboState(): PedestrianComboState {
  return { count: 0, timer: 0, earned: 0 };
}

export function comboTitle(count: number): string {
  if (count >= 8) return `UNSTOPPABLE! ${count}x COMBO`;
  if (count >= 5) return `SCOOTER RAMPAGE! ${count}x COMBO`;
  if (count === 4) return 'BRUIN WALK MENACE! 4x COMBO';
  if (count === 3) return 'TRIPLE STRIKE! 3x COMBO';
  if (count === 2) return 'DOUBLE BOWL! 2x COMBO';
  return 'PEDESTRIAN HIT! 1x';
}

export function registerComboHits(
  st: PedestrianComboState,
  hits: number,
): { count: number; earned: number; title: string } {
  if (hits <= 0) return { count: st.count, earned: 0, title: comboTitle(st.count) };
  st.count += hits;
  st.timer = COMBO_WINDOW_SEC;
  const earned = hits * KNOCKDOWN_PAYOUT;
  st.earned += earned;
  return { count: st.count, earned, title: comboTitle(st.count) };
}

export function stepCombo(st: PedestrianComboState, dt: number): boolean {
  if (st.count <= 0) return false;
  st.timer = Math.max(0, st.timer - Math.max(0, dt));
  if (st.timer <= 0) {
    st.count = 0;
    st.earned = 0;
    return true;
  }
  return false;
}
