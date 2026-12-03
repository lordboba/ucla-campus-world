import { describe, expect, it } from 'vitest';
import { decodeVehicle, encodeVehicle } from '../../shared/mount.ts';
import { BikeModel, ScooterModel } from '../src/mount/vehicleModels.ts';
import {
  COMBO_WINDOW_SEC, KNOCKDOWN_PAYOUT, checkBusHit, createComboState, createVehicleState,
  coastScooter, downshiftV8, nextScooterMode, placeVehicle, registerComboHits, scooterTopSpeed, stepCombo, stepVehicle, upshiftV8,
} from '../src/mount/vehiclePhysics.ts';
import { BIKE, SCOOTER } from '../src/mount/tuning.ts';
import { campusScooterSpots } from '../src/mount/scooterSpots.ts';

const flatWorld = {
  probe: () => 0,
  resolve: () => false,
  bounds: null,
};

describe('rideable campus bikes and e-scooters', () => {
  it('encodes and decodes bear, bike, and scooter variants cleanly', () => {
    expect(decodeVehicle(encodeVehicle('bear', 1))).toEqual({ kind: 'bear', variant: 1 });
    expect(decodeVehicle(encodeVehicle('bike', 2))).toEqual({ kind: 'bike', variant: 2 });
    expect(decodeVehicle(encodeVehicle('scooter', 0))).toEqual({ kind: 'scooter', variant: 0 });
    expect(decodeVehicle(0)).toBeNull();
    expect(decodeVehicle(10)).toBeNull();
  });

  it('scooter reaches Eco (10), Sport (15), and Sport+ (18) m/s top speeds', () => {
    expect(scooterTopSpeed('eco')).toBe(10);
    expect(scooterTopSpeed('sport')).toBe(15);
    expect(scooterTopSpeed('sport+')).toBe(18);
    expect(nextScooterMode('eco')).toBe('sport');
    expect(nextScooterMode('sport')).toBe('sport+');
    expect(nextScooterMode('sport+')).toBe('eco');

    for (const [mode, target] of [['eco', SCOOTER.SPEED_ECO], ['sport', SCOOTER.SPEED_SPORT], ['sport+', SCOOTER.SPEED_SPORT_PLUS]] as const) {
      const s = createVehicleState('scooter');
      s.scooterMode = mode;
      placeVehicle(s, 0, 0, 0, 0);
      for (let i = 0; i < 120; i++) stepVehicle(s, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, flatWorld, 0.05);
      expect(s.groundSpeed).toBeCloseTo(target, 1);
    }
  });

  it('bicycle cruises gently on W alone and accelerates much faster when spamming pedal taps', () => {
    const cruise = createVehicleState('bike');
    placeVehicle(cruise, 0, 0, 0, 0);
    for (let i = 0; i < 40; i++) stepVehicle(cruise, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, flatWorld, 0.05);
    expect(cruise.groundSpeed).toBeCloseTo(BIKE.CRUISE, 1);

    const sprint = createVehicleState('bike');
    placeVehicle(sprint, 0, 0, 0, 0);
    for (let i = 0; i < 60; i++) {
      stepVehicle(sprint, { dirX: 0, dirZ: -1, jump: false, pedalTap: i % 2 === 0 }, flatWorld, 0.05);
    }
    expect(sprint.groundSpeed).toBeGreaterThan(12);
    expect(sprint.groundSpeed).toBeLessThanOrEqual(BIKE.TOP_SPEED + 0.01);
  });

  it('builds and disposes BikeModel, ScooterModel, and campus scooter hubs cleanly', () => {
    const bike = new BikeModel('red');
    bike.update(0.05, { speed: 10, steer: 0.2, lean: 0.1, slope: 0, braking: false, pedalPhase: 1.5, appear: 1 });
    bike.dispose();

    const scooter = new ScooterModel('ucla');
    scooter.update(0.05, { speed: 18, steer: -0.1, lean: -0.1, slope: 0, braking: true, pedalPhase: 0, mode: 'sport+', appear: 1 });
    scooter.dispose();

    expect(campusScooterSpots().length).toBeGreaterThanOrEqual(20);
  });

  it('regular scooter can wipe out on a sharp elevation bump at high speed, while 40 m/s hyper racing scooter never does', () => {
    let ground = 0;
    const bumpWorld = { probe: () => ground, resolve: () => false, bounds: null };

    // Regular Sport+ scooter at 16 m/s hitting a 0.28 m curb/bump with rng=0 -> wipedOut
    const regular = createVehicleState('scooter');
    regular.scooterMode = 'sport+';
    placeVehicle(regular, 0, 0, 0, 0);
    regular.vz = -16;
    ground = 0.28;
    const regHit = stepVehicle(regular, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, bumpWorld, 0.05, () => 0);
    expect(regHit.wipedOut).toBe(true);

    // Hyper racing scooter on the exact same bump -> never wipes out on bumps
    ground = 0;
    const hyper = createVehicleState('scooter');
    hyper.scooterMode = 'hyper';
    placeVehicle(hyper, 0, 0, 0, 0);
    hyper.vz = -24;
    ground = 0.28;
    const hyperHit = stepVehicle(hyper, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, bumpWorld, 0.05, () => 0);
    expect(hyperHit.wipedOut).toBe(false);
  });

  it('launches the rider off the scooter when slamming head-on into a wall or tree at speed', () => {
    const wallWorld = {
      probe: () => 0,
      resolve: (p: { x: number; z: number }) => {
        if (p.z < -2) { p.z = -2; return true; }
        return false;
      },
      bounds: null,
    };
    const s = createVehicleState('scooter');
    s.scooterMode = 'sport';
    placeVehicle(s, 0, 0, -1.9, 0);
    s.vz = -14;
    const hit = stepVehicle(s, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, wallWorld, 0.05);
    expect(hit.wipedOut).toBe(true);
    expect(hit.crashCause).toBe('wall');
  });

  it('V8 6-speed manual scooter upshifts cleanly without artificial boost and bogs if shifted too early', () => {
    const v8Model = new ScooterModel('slate', 'v8');
    v8Model.update(0.05, { speed: 20, steer: 0, lean: 0, slope: 0, braking: false, pedalPhase: 0, mode: 'hyper', appear: 1 });
    v8Model.dispose();

    expect(SCOOTER.V8_GEARS.length).toBe(6);

    // Shifting immediately from 1st -> 5th at low speed bogs heavily (barely accelerates!)
    const bogged = createVehicleState('scooter', 'v8');
    placeVehicle(bogged, 0, 0, 0, 0);
    bogged.vz = -4;
    bogged.groundSpeed = 4;
    expect(upshiftV8(bogged)).toBe('early');
    expect(bogged.gear).toBe(2);
    expect(bogged.boostT).toBe(0);

    // Revving out 1st gear and shifting cleanly gives no artificial boost
    const clean = createVehicleState('scooter', 'v8');
    placeVehicle(clean, 0, 0, 0, 0);
    for (let i = 0; i < 65; i++) stepVehicle(clean, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, flatWorld, 0.05);
    expect(clean.gear).toBe(1);
    const speedBefore = clean.groundSpeed;
    expect(upshiftV8(clean)).toBe('clean');
    expect(clean.gear).toBe(2);
    expect(clean.boostT).toBe(0);
    expect(clean.groundSpeed).toBeCloseTo(speedBefore, 2);
  });

  it('electric scooter decelerates smoothly on flat ground when off throttle (never accelerates by itself)', () => {
    const s = createVehicleState('scooter', 'electric');
    s.scooterMode = 'hyper';
    placeVehicle(s, 0, 0, 0, 0);
    s.vz = -20;
    s.groundSpeed = 20;
    for (let i = 0; i < 20; i++) stepVehicle(s, { dirX: 0, dirZ: 0, jump: false, pedalTap: false }, flatWorld, 0.05);
    expect(s.groundSpeed).toBeLessThan(18);
  });

  it('scooter only drives while the throttle is held: steering alone (A / D) never speeds it back up', () => {
    const s = createVehicleState('scooter', 'electric');
    s.scooterMode = 'hyper';
    placeVehicle(s, 0, 0, 0, 0);
    s.vz = -20;
    s.groundSpeed = 20;
    // Hold a sideways direction with no forward throttle for 3 s: the speed only ever goes down
    let prev = s.groundSpeed;
    for (let i = 0; i < 60; i++) {
      stepVehicle(s, { dirX: 1, dirZ: 0, jump: false, pedalTap: false, throttle: 0 }, flatWorld, 0.05);
      expect(s.groundSpeed).toBeLessThanOrEqual(prev + 1e-9);
      prev = s.groundSpeed;
    }
    expect(s.groundSpeed).toBeLessThan(15);
    // Gentle: about 2 m/s^2 of regen, not a hard stop
    expect(s.groundSpeed).toBeGreaterThan(12);
    // Throttle back on: accelerates again
    const before = s.groundSpeed;
    for (let i = 0; i < 20; i++) stepVehicle(s, { dirX: 0, dirZ: -1, jump: false, pedalTap: false, throttle: 1 }, flatWorld, 0.05);
    expect(s.groundSpeed).toBeGreaterThan(before);
  });

  it('coasting: regen slows it on flat and uphill, a downhill loses less, holds, or gains a little (capped)', () => {
    const flat = coastScooter(20, 0, 'electric', 25, 1);
    const uphill = coastScooter(20, 0.1, 'electric', 25, 1);
    const gentleDown = coastScooter(20, -0.1, 'electric', 25, 1);
    const steepDown = coastScooter(20, -0.3, 'electric', 25, 1);
    expect(flat).toBeLessThan(20);
    expect(uphill).toBeLessThan(flat);
    expect(gentleDown).toBeGreaterThan(flat);
    expect(gentleDown).toBeLessThanOrEqual(20);
    expect(steepDown).toBeGreaterThan(20);
    expect(steepDown - 20).toBeLessThan(1.5);
    // Never runs away past top speed + 3 on a hill
    expect(coastScooter(28, -0.35, 'electric', 25, 1)).toBeLessThanOrEqual(28);
  });

  it('V8 downshift (Z) drops a gear without adding speed and engine-brakes down to the lower gear cap', () => {
    const s = createVehicleState('scooter', 'v8');
    placeVehicle(s, 0, 0, 0, 0);
    s.gear = 4;
    s.vz = -20;
    s.groundSpeed = 20;
    expect(downshiftV8(s)).toBe(true);
    expect(s.gear).toBe(3);
    expect(s.groundSpeed).toBe(20);
    for (let i = 0; i < 40; i++) stepVehicle(s, { dirX: 0, dirZ: -1, jump: false, pedalTap: false, throttle: 1 }, flatWorld, 0.05);
    expect(s.groundSpeed).toBeLessThan(20);
    expect(s.groundSpeed).toBeGreaterThanOrEqual(SCOOTER.V8_GEARS[2]! - 1e-6);
    s.gear = 1;
    expect(downshiftV8(s)).toBe(false);
  });

  it('launches the player flying forward when struck by a moving BruinBus, but ignores stopped buses', () => {
    const movingBus = [{ x: 0, y: 0, z: 0, yaw: 0, atStop: false }];
    // Standing right in front of a bus heading north (-Z) -> flung north (-Z) and upward
    const hit = checkBusHit(0.2, 0, -4.5, movingBus);
    expect(hit).not.toBeNull();
    expect(hit!.vz).toBeLessThan(-10);
    expect(hit!.vy).toBeGreaterThan(6);

    // Stopped bus at a bus stop -> safe to board
    const stoppedBus = [{ x: 0, y: 0, z: 0, yaw: 0, atStop: true }];
    expect(checkBusHit(0.2, 0, -4.5, stoppedBus)).toBeNull();
  });

  it('tracks scooter pedestrian knockdown combos ($10 each) and resets after 5 seconds', () => {
    const c = createComboState();
    const r1 = registerComboHits(c, 1);
    expect(r1.count).toBe(1);
    expect(r1.earned).toBe(KNOCKDOWN_PAYOUT);
    expect(c.timer).toBe(COMBO_WINDOW_SEC);

    // 3s later, still alive -> hit 2 more -> 3x combo!
    expect(stepCombo(c, 3.0)).toBe(false);
    const r2 = registerComboHits(c, 2);
    expect(r2.count).toBe(3);
    expect(r2.earned).toBe(2 * KNOCKDOWN_PAYOUT);
    expect(r2.title).toContain('3x COMBO');
    expect(c.timer).toBe(COMBO_WINDOW_SEC);

    // 5.1s with no hits -> resets cleanly
    expect(stepCombo(c, 5.1)).toBe(true);
    expect(c.count).toBe(0);
    expect(c.earned).toBe(0);
  });

  it('does not jump while riding a scooter', () => {
    const s = createVehicleState('scooter');
    placeVehicle(s, 0, 0, 0, 0);
    const res = stepVehicle(s, { dirX: 0, dirZ: -1, jump: true, pedalTap: false }, flatWorld, 0.05);
    expect(res.jumped).toBe(false);
    expect(s.grounded).toBe(true);
    expect(s.vy).toBe(0);
  });
});
