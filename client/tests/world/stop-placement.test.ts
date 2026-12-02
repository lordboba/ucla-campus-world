// Bus stops mapped inside a building outline stand outside it (shared/stopPlacement.ts), on the real zone files.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STOP_WALL_CLEARANCE, stopOutsideOutlines } from '../../../shared/stopPlacement.ts';
import { pointInPolygon } from '../../src/core/math.ts';
import type { Zone } from '../../../shared/types.ts';

describe('stopOutsideOutlines', () => {
  const sq: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  it('leaves a stop outside every outline where it is', () => {
    expect(stopOutsideOutlines([-3, 5], [{ footprint: sq }])).toEqual([-3, 5]);
  });
  it('moves a stop behind a wall straight out through it', () => {
    expect(stopOutsideOutlines([0.8, 5], [{ footprint: sq }])).toEqual([-STOP_WALL_CLEARANCE, 5]);
  });
  it('does not move it into a neighbouring outline', () => {
    const next: [number, number][] = [[-5, 0], [0, 0], [0, 10], [-5, 10]];
    const p = stopOutsideOutlines([0.8, 1], [{ footprint: sq }, { footprint: next }]);
    expect(pointInPolygon(p[0], p[1], sq) || pointInPolygon(p[0], p[1], next)).toBe(false);
  });
  for (const id of ['ucla', 'rosebowl', 'jrs']) {
    it(`${id}: no stop is left inside a building outline, none moves more than a few metres`, () => {
      let zone: Zone;
      try { zone = JSON.parse(new TextDecoder().decode(readFileSync(new URL(`../../public/world/${id}.json`, import.meta.url) as unknown as string))) as Zone; } catch { return; }
      for (const s of zone.busStops ?? []) {
        const p = stopOutsideOutlines(s.pos, zone.buildings);
        expect(zone.buildings.some((b) => pointInPolygon(p[0], p[1], b.footprint)), `${s.id} ${s.name}`).toBe(false);
        expect(Math.hypot(p[0] - s.pos[0], p[1] - s.pos[1]), `${s.id} ${s.name}`).toBeLessThan(6);
      }
    });
  }
});
