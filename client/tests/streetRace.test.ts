import { describe, expect, it } from 'vitest';
import { circuitLength, HEDRICK_CIRCUIT, HedrickStreetRace, sampleCircuit } from '../src/mount/streetRace.ts';
import { createVehicleState, nextScooterMode, placeVehicle, scooterTopSpeed, stepVehicle } from '../src/mount/vehiclePhysics.ts';
import { SCOOTER } from '../src/mount/tuning.ts';

const flatWorld = { probe: () => 0, resolve: () => false, bounds: null };

describe('Hedrick Underground Scooter Street Racing (40 m/s Pink Slips)', () => {
  it('hyper scooter mode reaches 40 m/s and unlocks in mode cycling when pink slips are won', () => {
    expect(scooterTopSpeed('hyper')).toBe(40);
    expect(nextScooterMode('sport+', false)).toBe('eco');
    expect(nextScooterMode('sport+', true)).toBe('hyper');
    expect(nextScooterMode('hyper', true)).toBe('eco');

    const s = createVehicleState('scooter');
    s.scooterMode = 'hyper';
    placeVehicle(s, 0, 0, 0, 0);
    for (let i = 0; i < 60; i++) stepVehicle(s, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, flatWorld, 0.05);
    expect(s.groundSpeed).toBeCloseTo(SCOOTER.SPEED_HYPER, 1);
  });

  it('Hedrick street circuit is a valid loop and winning awards a pink slip + unlocks hyper mode', () => {
    const len = circuitLength();
    expect(len).toBeGreaterThan(1000);
    expect(sampleCircuit(0).done).toBe(false);
    expect(sampleCircuit(len + 10).done).toBe(true);

    const race = new HedrickStreetRace(() => 0);
    try {
      const grid = race.start();
      expect(race.phase).toBe('countdown');
      expect(grid.rival.name.length).toBeGreaterThan(0);

      // Step through 3-second countdown
      for (let i = 0; i < 40; i++) race.update(0.1, grid.x, grid.z, () => {}, () => {});
      expect(race.phase).toBe('racing');

      // Pass every checkpoint ahead of the AI rival -> win pink slip!
      let finish = null;
      for (const cp of HEDRICK_CIRCUIT) {
        finish = race.update(0.1, cp.pos[0], cp.pos[1], () => {}, () => {});
      }
      expect(finish).not.toBeNull();
      expect(finish!.won).toBe(true);
      expect(finish!.newPinkSlip).toBe(true);
      expect(race.hasHyperUnlocked()).toBe(true);
      expect(race.phase).toBe('idle');
    } finally {
      race.dispose();
    }
  });
});
