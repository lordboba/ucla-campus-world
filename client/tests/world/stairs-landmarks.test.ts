// Outdoor stairs vs landmark models: flights that a landmark's own ramps cover are left to the landmark.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { skipFlightsOnRamps, type StairsFile } from '../../src/world/stairs.ts';
import { landmarkRampRects } from '../../src/world/stairSkips.ts';
import { loadZoneLandmarks } from '../../src/world/landmarks.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

const load = (): StairsFile => JSON.parse(readFileSync(fileURLToPath(new URL('../../public/world/ucla.stairs.json', import.meta.url)), 'utf8')) as StairsFile;
const stair = (f: StairsFile, id: string) => f.stairs.find((s) => s.id === id)!;

describe('outdoor stairs under landmark models', () => {
  it('the published file bakes the skips of Powell (st121) and the flights stay skipped', () => {
    const file = load();
    expect(stair(file, 'st121').flights.map((f) => !!f.skip)).toEqual([true, true]);
    skipFlightsOnRamps(file, landmarkRampRects('ucla'));
    expect(stair(file, 'st121').flights.every((f) => f.skip)).toBe(true);
  });

  it('Janss Steps (st114, 3 flights) and the flight in Kerckhoff\'s north porch (st111) are skipped at load', () => {
    const file = load();
    expect(stair(file, 'st114').flights.map((f) => !!f.skip)).toEqual([false, false, false]);
    const before = file.stairs.flatMap((s) => s.flights).filter((f) => f.skip).length;
    const n = skipFlightsOnRamps(file, landmarkRampRects('ucla'));
    expect(stair(file, 'st114').flights.map((f) => !!f.skip)).toEqual([true, true, true]);
    const porch = stair(file, 'st111').flights.filter((f) => Math.abs(f.line[0][0] - 34.66) < 0.05 && Math.abs(f.line[0][1] - 35.93) < 0.05);
    expect(porch).toHaveLength(1);
    expect(porch[0].skip).toBe(true);
    // few others: only flights that really lie on a landmark's ramps (later models bring their own steps too)
    expect(n).toBeGreaterThanOrEqual(4);
    expect(n).toBeLessThanOrEqual(12);
    expect(file.stairs.flatMap((s) => s.flights).filter((f) => f.skip).length).toBe(before + n);
    // the other flights of st111 are ordinary campus stairs
    expect(stair(file, 'st111').flights.filter((f) => !f.skip).length).toBe(stair(file, 'st111').flights.length - 1);
  });

  it('no ramps, nothing skipped; a zone without landmarks has no rectangles', () => {
    const file = load();
    expect(skipFlightsOnRamps(file, [])).toBe(0);
    expect(landmarkRampRects('nowhere')).toEqual([]);
  });
});
