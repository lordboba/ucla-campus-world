import { describe, expect, it } from 'vitest';
import { decodeVehicle, encodeVehicle } from '../../shared/mount.ts';
import { BikeModel, ScooterModel } from '../src/mount/vehicleModels.ts';
import { createVehicleState, nextScooterMode, placeVehicle, scooterTopSpeed, stepVehicle } from '../src/mount/vehiclePhysics.ts';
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
      for (let i = 0; i < 60; i++) stepVehicle(s, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, flatWorld, 0.05);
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
});
