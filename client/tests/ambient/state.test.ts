import { describe, expect, it } from 'vitest';
import type { Area } from '../../../shared/types.ts';
import { sprinklerSpots } from '../../src/ambient/spots.ts';
import { ambientStateAt, driftPlan, isRaining, laClock, nightAmount, rainAmount, sprinklersOn, steamStrength, windVector, type AmbientState } from '../../src/ambient/state.ts';
import { uclaWalk, uclaZone } from './_data.ts';

const st = (hourLA: number, w: Partial<AmbientState['weather']> = {}, monthLA = 3): AmbientState =>
  ({ hourLA, monthLA, isWeekend: false, quality: 'laptop', weather: { condition: 'clear', precipMmH: 0, ...w } });

describe('real LA clock', () => {
  it('converts epoch time to Los Angeles wall time across DST', () => {
    const summer = laClock(Date.UTC(2026, 5, 15, 16, 55, 0));      // PDT = UTC-7 -> 9:55, a Monday in June
    expect(summer.hourLA).toBeCloseTo(9 + 55 / 60, 5);
    expect(summer.monthLA).toBe(6); expect(summer.isWeekend).toBe(false);
    const winter = laClock(Date.UTC(2026, 0, 10, 7, 30, 0));       // PST = UTC-8 -> Fri Jan 9, 23:30
    expect(winter.hourLA).toBeCloseTo(23.5, 5);
    expect(winter.monthLA).toBe(1); expect(winter.isWeekend).toBe(false);
    expect(laClock(Date.UTC(2026, 0, 10, 20, 0, 0)).isWeekend).toBe(true);   // Saturday noon
    expect(laClock(Date.UTC(2026, 0, 10, 8, 0, 0)).hourLA).toBeCloseTo(0, 5); // midnight is 0, not 24
    const s = ambientStateAt(Date.UTC(2026, 5, 15, 16, 55, 0), { condition: 'rain', precipMmH: 2 }, 'desktop');
    expect(s.quality).toBe('desktop'); expect(s.monthLA).toBe(6); expect(isRaining(s.weather)).toBe(true);
  });
});

describe('effect scheduling', () => {
  it('sprinklers run in the early morning only, never in the rain', () => {
    expect(sprinklersOn(st(6))).toBe(true);
    expect(sprinklersOn(st(4.5))).toBe(false);
    expect(sprinklersOn(st(9))).toBe(false);
    expect(sprinklersOn(st(6, { condition: 'rain', precipMmH: 1 }))).toBe(false);
    expect(sprinklersOn(st(6, { condition: 'drizzle', precipMmH: 0 }))).toBe(false);
  });
  it('steam needs a cold morning', () => {
    expect(steamStrength(st(7, { tempC: 6 }))).toBeGreaterThan(0.9);
    expect(steamStrength(st(7, { tempC: 20 }))).toBe(0);
    expect(steamStrength(st(14, { tempC: 6 }))).toBe(0);
    expect(steamStrength(st(7))).toBe(0);                          // unknown temperature
    expect(steamStrength(st(7, { tempC: 12 }))).toBeGreaterThan(0);
    expect(steamStrength(st(7, { tempC: 12 }))).toBeLessThan(1);
  });
  it('jacaranda blossom in May and June by the real date, autumn colours in the fall', () => {
    expect(driftPlan(st(12, {}, 5)).kind).toBe('jacaranda');
    expect(driftPlan(st(12, {}, 6)).kind).toBe('jacaranda');
    expect(driftPlan(st(12, {}, 7)).kind).toBe('leaves');
    expect(driftPlan(st(12, {}, 11)).kind).toBe('autumn');
    expect(driftPlan(st(12, {}, 5)).colorA).toBe(0x8f6fd6);
    const calm = driftPlan(st(12, { windSpeedMs: 0.5 }, 5)).density, windy = driftPlan(st(12, { windSpeedMs: 10 }, 5)).density;
    expect(windy).toBeGreaterThan(calm);
    expect(windy).toBeLessThanOrEqual(1);
    expect(driftPlan(st(12, { windSpeedMs: 10, condition: 'rain', precipMmH: 3 }, 5)).density).toBeLessThan(windy * 0.5);
  });
  it('wind vector points where the air moves; rain amount is bounded; headlights follow the night', () => {
    const west = windVector({ condition: 'clear', precipMmH: 0, windSpeedMs: 5, windDirDeg: 270 });   // FROM the west -> blows east (+x)
    expect(west.x).toBeCloseTo(5, 5); expect(west.z).toBeCloseTo(0, 5);
    const north = windVector({ condition: 'clear', precipMmH: 0, windSpeedMs: 4, windDirDeg: 0 });    // FROM the north -> blows south (+z)
    expect(north.x).toBeCloseTo(0, 5); expect(north.z).toBeCloseTo(4, 5);
    expect(rainAmount({ condition: 'clear', precipMmH: 0 })).toBe(0);
    expect(rainAmount({ condition: 'rain', precipMmH: 50 })).toBe(1);
    expect(rainAmount({ condition: 'drizzle', precipMmH: 0.2 })).toBeLessThan(rainAmount({ condition: 'thunderstorm', precipMmH: 0.2 }));
    expect(nightAmount(12)).toBe(0); expect(nightAmount(23)).toBe(1); expect(nightAmount(3)).toBe(1);
    expect(nightAmount(18)).toBeGreaterThan(0); expect(nightAmount(18)).toBeLessThan(1);
  });
});

describe('sprinkler heads', () => {
  it('fixture: heads are inside lawns, a few metres from the edge, capped per lawn, skipping non-grass', () => {
    const sq = (id: string, kind: Area['kind'], x: number, size: number): Area => ({ id, kind, ring: [[x, 0], [x + size, 0], [x + size, size], [x, size]] });
    const spots = sprinklerSpots([sq('big', 'grass', 0, 200), sq('small', 'grass', 300, 12), sq('tiny', 'grass', 400, 5), sq('lot', 'parking', 500, 200)]);
    const inBig = spots.filter((p) => p[0] < 250), inSmall = spots.filter((p) => p[0] >= 300 && p[0] < 350);
    expect(inBig.length).toBe(4);
    for (const p of inBig) { expect(p[0]).toBeGreaterThanOrEqual(4); expect(p[0]).toBeLessThanOrEqual(196); }
    expect(inSmall.length).toBe(1);                                  // falls back to the centre
    expect(spots.filter((p) => p[0] >= 400).length).toBe(0);         // too small / not grass
    expect(sprinklerSpots([sq('big', 'grass', 0, 200)], () => true)).toEqual([]);
  });
  it('real zone: plenty of heads, none inside a building, deterministic', () => {
    const zone = uclaZone(), walk = uclaWalk(), blocked = (x: number, z: number): boolean => walk.buildings.inside(x, z);
    const a = sprinklerSpots(zone.areas, blocked), b = sprinklerSpots(zone.areas, blocked);
    expect(a.length).toBeGreaterThan(40);
    expect(a).toEqual(b);
    for (const p of a) expect(blocked(p[0], p[1])).toBe(false);
  });
});
