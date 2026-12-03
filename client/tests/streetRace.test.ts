import { describe, expect, it } from 'vitest';
import { circuitLength, HEDRICK_CIRCUIT, HedrickStreetRace, sampleCircuit, STREET_RIVALS } from '../src/mount/streetRace.ts';
import { createVehicleState, nextScooterMode, placeVehicle, scooterTopSpeed, stepVehicle } from '../src/mount/vehiclePhysics.ts';
import { SCOOTER } from '../src/mount/tuning.ts';

const flatWorld = { probe: () => 0, resolve: () => false, bounds: null };

describe('Hedrick Grand Prix Mario Kart Scooter Racing (25 m/s, 6 Racers)', () => {
  it('hyper scooter mode builds gradually up to 25 m/s and unlocks in mode cycling when won', () => {
    expect(scooterTopSpeed('hyper')).toBe(25);
    expect(nextScooterMode('sport+', false)).toBe('eco');
    expect(nextScooterMode('sport+', true)).toBe('hyper');
    expect(nextScooterMode('hyper', true)).toBe('eco');

    const s = createVehicleState('scooter');
    s.scooterMode = 'hyper';
    placeVehicle(s, 0, 0, 0, 0);
    // After 1.5s it should still be accelerating (not instant top speed!)
    for (let i = 0; i < 30; i++) stepVehicle(s, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, flatWorld, 0.05);
    expect(s.groundSpeed).toBeLessThan(20);
    // After ~8s it reaches the 25 m/s top speed
    for (let i = 0; i < 160; i++) stepVehicle(s, { dirX: 0, dirZ: -1, jump: false, pedalTap: false }, flatWorld, 0.05);
    expect(s.groundSpeed).toBeCloseTo(SCOOTER.SPEED_HYPER, 1);
  });

  it('Hedrick Grand Prix spawns 5 AI NPC opponents (6 racers), supports items, and awards 1st place win', () => {
    expect(STREET_RIVALS.length).toBe(5);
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
      expect(race.playerPlace()).toBeGreaterThanOrEqual(1);
      expect(race.playerPlace()).toBeLessThanOrEqual(6);

      // Verify banana trap item usage works
      race.heldItem = 'banana';
      expect(race.useItem(grid.x, grid.z, 0)).toBe('banana');
      expect(race.heldItem).toBeNull();

      // Pass every checkpoint ahead of the AI pack -> 1st place win!
      let finish = null;
      for (const cp of HEDRICK_CIRCUIT) {
        finish = race.update(0.1, cp.pos[0], cp.pos[1], () => {}, () => {});
      }
      expect(finish).not.toBeNull();
      expect(finish!.won).toBe(true);
      expect(finish!.place).toBe(1);
      expect(finish!.totalRacers).toBe(6);
      expect(finish!.newPinkSlip).toBe(true);
      expect(race.hasHyperUnlocked()).toBe(true);
      expect(race.phase).toBe('idle');
    } finally {
      race.dispose();
    }
  });
});
