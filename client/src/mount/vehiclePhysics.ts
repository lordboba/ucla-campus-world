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
  /** Scooter-only: electric single-speed or 6-speed manual V8 gas engine. */
  engineType: ScooterEngine;
  /** V8 scooter current gear (1..6). */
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
  /** Scooter throttle 0..1 (forward key / stick forward). Omitted = 1 (any direction drives, the old behaviour). */
  throttle?: number;
  /** Brake 0..1 while still steering (AI riders; the player brakes by pulling against the motion). */
  brake?: number;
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

/** Upshift the 6-speed V8 scooter (1..6). No artificial boost; shifting early falls off the torque curve! */
export function upshiftV8(s: VehicleState): 'clean' | 'early' | 'max' {
  if (s.engineType !== 'v8' || s.gear >= SCOOTER.V8_GEARS.length) return 'max';
  const result: 'clean' | 'early' = s.rpm >= 0.65 ? 'clean' : 'early';
  s.gear += 1;
  const gearCap = SCOOTER.V8_GEARS[s.gear - 1]!;
  s.rpm = Math.max(0.06, Math.min(1, s.groundSpeed / gearCap));
  return result;
}

/** Manual downshift for the 6-speed V8 scooter (2..6 -> 1..5). */
export function downshiftV8(s: VehicleState): boolean {
  if (s.engineType !== 'v8' || s.gear <= 1) return false;
  s.gear -= 1;
  const gearCap = SCOOTER.V8_GEARS[s.gear - 1]!;
  s.rpm = Math.max(0.15, Math.min(1, s.groundSpeed / gearCap));
  return true;
}

/** Regenerative braking (m/s^2) when the scooter rolls off throttle on flat ground. */
export const SCOOTER_REGEN = { electric: 2.0, v8: 2.6 } as const;

/**
 * One off-throttle step for a grounded scooter. `slope` is the travel pitch in radians (negative = downhill).
 * Flat or uphill: slows down gently (regen, plus gravity uphill), never speeds up. Downhill: gravity offsets
 * the regen, so it loses less speed, holds it, or on a steep hill creeps up slowly (never past maxSpeed + 3).
 */
export function coastScooter(speed: number, slope: number, engine: ScooterEngine, maxSpeed: number, dt: number): number {
  const gravity = -Math.sin(slope) * 9.8; // > 0 going downhill
  const net = gravity - SCOOTER_REGEN[engine];
  if (net <= 0) return Math.max(0, speed + net * dt);
  const cap = maxSpeed + 3;
  if (speed >= cap) return Math.max(cap, speed - SCOOTER_REGEN[engine] * 0.5 * dt);
  return Math.min(cap, speed + net * 0.45 * dt);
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

  // V8 6-speed gear auto-downshift + gear ceiling & RPM calculation
  let maxSpeed: number;
  let accelRate: number;
  if (s.kind === 'bike') {
    maxSpeed = BIKE.CRUISE + s.pedalEnergy;
    accelRate = BIKE.ACCEL;
  } else if (s.engineType === 'v8') {
    const gears = SCOOTER.V8_GEARS;
    s.gear = Math.max(1, Math.min(gears.length, s.gear));
    // Auto-downshift only when nearly stalled so early-upshift bogging is heavily felt!
    while (s.gear > 1 && speed < gears[s.gear - 2]! * 0.25) {
      s.gear -= 1;
    }
    const gearCap = gears[s.gear - 1]!;
    s.rpm = Math.max(0.06, Math.min(1, speed / gearCap));
    maxSpeed = gearCap + (s.boostT > 0 ? 4.0 : 0);
    // Heavy torque-curve penalty if you upshift too early (rpm < 0.52 in gears 2..6): engine bogs down!
    const bog = s.gear > 1 && s.rpm < 0.52 ? 0.08 + Math.pow(s.rpm / 0.52, 2.2) * 0.42 : 1.0;
    // 1st gear launches heavier than Electric; 6th gear is a tall, low-torque overdrive that creeps slowly up to 31.5 m/s!
    const gearScale = s.gear === 1 ? 0.66 : s.gear === 6 ? 0.34 : 1.0;
    const band = s.rpm > 0.96 ? 0.25 : 0.62 + Math.sin(Math.min(1, s.rpm) * Math.PI) * 0.58;
    accelRate = SCOOTER.ACCEL_HYPER * gearScale * bog * band + (s.boostT > 0 ? 7.0 : 0);
  } else {
    maxSpeed = scooterTopSpeed(s.scooterMode) + (s.boostT > 0 ? 4.5 : 0);
    const baseAccel = scooterAccel(s.scooterMode);
    // Electric launches quicker than V8 off the line, then tapers smoothly up to 25 m/s
    const frac = Math.min(1, speed / Math.max(1, maxSpeed));
    accelRate = baseAccel * (1.35 - 0.78 * frac) + (s.boostT > 0 ? 7.5 : 0);
  }

  // Scooters only drive while the throttle (W / stick forward) is held: steering alone (A / D) just turns.
  const throttle = s.kind === 'scooter' ? Math.max(0, Math.min(1, inp.throttle ?? 1)) : 1;

  /** Off throttle: bikes keep pedal cadence; scooters roll on regenerative braking plus the hill they're on. */
  const coast = (): void => {
    if (s.kind === 'bike' && s.pedalEnergy > 0.2) {
      const target = Math.min(BIKE.TOP_SPEED, BIKE.CRUISE * 0.6 + s.pedalEnergy);
      if (speed < target) speed = Math.min(target, speed + accelRate * 0.7 * cdt);
      else speed = Math.max(0, speed - cfg.COAST * 0.65 * cdt);
    } else if (s.kind === 'scooter' && s.grounded) {
      speed = coastScooter(speed, s.slope, s.engineType, maxSpeed, cdt);
    } else {
      speed = Math.max(0, speed - cfg.COAST * cdt);
    }
  };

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
      if ((inp.brake ?? 0) > 0.05) {
        s.braking = true;
        speed = Math.max(0, speed - cfg.BRAKE * Math.min(1, inp.brake ?? 0) * cdt);
      } else if (throttle < 0.05) {
        coast();
      } else if (speed < maxSpeed) {
        speed = Math.min(maxSpeed, speed + accelRate * throttle * (s.grounded ? 1 : 0.3) * cdt);
      } else if (s.kind === 'scooter' && s.grounded) {
        // Over the cap (downhill run, or a downshift): ease back down instead of snapping
        speed = Math.max(maxSpeed, coastScooter(speed, s.slope, s.engineType, maxSpeed, cdt));
      } else {
        speed = Math.max(maxSpeed, speed - cfg.COAST * cdt);
      }
    }
  } else {
    coast();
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
