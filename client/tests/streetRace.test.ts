import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildRaceTrack, circuitLength, cornerSpeedLimit, HEDRICK_CIRCUIT, HEDRICK_RACE_START, HedrickStreetRace, projectOnTrack, sampleCircuit, STREET_RIVALS } from '../src/mount/streetRace.ts';
import { buildRoadGraph, sampleRoadRoute } from '../src/bus/roadRouter.ts';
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

  const zone = JSON.parse(readFileSync(fileURLToPath(new URL('../public/world/ucla.json', import.meta.url)), 'utf8')) as { roads: Parameters<typeof buildRoadGraph>[0] };
  const graph = buildRoadGraph(zone.roads);

  it('the race line follows the real roads from the start through every checkpoint back to the finish', () => {
    const track = buildRaceTrack(graph);
    expect(track.points[0]).toEqual(HEDRICK_RACE_START);
    const last = HEDRICK_CIRCUIT[HEDRICK_CIRCUIT.length - 1]!.pos;
    expect(track.points[track.points.length - 1]).toEqual(last);
    // more vertices than the 12 checkpoint corners: it bends with the streets
    expect(track.points.length).toBeGreaterThan(HEDRICK_CIRCUIT.length + 10);
    for (const cp of HEDRICK_CIRCUIT) expect(track.points.some((p) => p[0] === cp.pos[0] && p[1] === cp.pos[1])).toBe(true);
    // corners ask for less speed than straights
    let lo = Infinity, hi = 0;
    for (let d = 0; d < track.totalMeters; d += 20) { const v = cornerSpeedLimit(track, d, 0.9, 16); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    expect(lo).toBeLessThan(hi);
  });

  it('rivals ride the player\'s own scooter on the road line, never faster than its top speed, and finish', () => {
    for (const engine of ['electric', 'v8'] as const) {
      const race = new HedrickStreetRace(() => 0, graph);
      try {
        const grid = race.start(engine);
        const top = engine === 'v8' ? SCOOTER.V8_GEARS[SCOOTER.V8_GEARS.length - 1]! : SCOOTER.SPEED_HYPER;
        let maxSpeed = 0, maxOff = 0, done = false;
        const hint = new Map<string, number>();
        for (let i = 0; i < 20 * 200 && !done; i++) {
          // the player sits on the grid (so the race doesn't end on them)
          const fin = race.update(0.05, grid.x, grid.z, () => {}, () => {});
          if (fin) done = true;
          for (const r of race.racerPositions()) {
            const h = projectOnTrack(race.track, r.x, r.z, hint.get(r.name) ?? 0);
            hint.set(r.name, h);
            const on = sampleRoadRoute(race.track, h);
            if (h > 30 && h < race.track.totalMeters - 5) maxOff = Math.max(maxOff, Math.hypot(on.x - r.x, on.z - r.z));
          }
          for (const s of race.rivalSpeeds()) maxSpeed = Math.max(maxSpeed, s);
        }
        expect(done).toBe(true);
        expect(maxSpeed).toBeLessThanOrEqual(top + 0.01);
        expect(maxSpeed).toBeGreaterThan(top * 0.8);
        expect(maxOff).toBeLessThan(4.5);
      } finally {
        race.dispose();
      }
    }
  });

  it('place counts who is really ahead on the road, not which checkpoint you last touched', () => {
    const race = new HedrickStreetRace(() => 0, graph);
    try {
      const grid = race.start('electric');
      for (let i = 0; i < 40; i++) race.update(0.1, grid.x, grid.z, () => {}, () => {});
      // let the rivals get going for 3 s while the player waits on the grid: last place
      for (let i = 0; i < 60; i++) race.update(0.05, grid.x, grid.z, () => {}, () => {});
      expect(race.playerPlace()).toBe(6);
      // the player is 60 m further down the road than any rival (but hasn't reached a checkpoint yet): 1st
      const lead = Math.max(...race.racerPositions().map((r) => projectOnTrack(race.track, r.x, r.z, 0, 400)));
      const p = sampleRoadRoute(race.track, lead + 60);
      race.update(0.05, p.x, p.z, () => {}, () => {});
      expect(race.cpIndex).toBe(0);
      expect(race.playerPlace()).toBe(1);
    } finally {
      race.dispose();
    }
  });
});
