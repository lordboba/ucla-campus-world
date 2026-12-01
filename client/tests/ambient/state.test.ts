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
  it('sprinklers at dawn when dry, steam on cold mornings, bounded rain amount, night ramp', () => {
    const cases: [string, number, number, number][] = [   // label, value, min, max
      ['sprinklers 06:00', +sprinklersOn(st(6)), 1, 1],
      ['sprinklers 04:30', +sprinklersOn(st(4.5)), 0, 0],
      ['sprinklers 09:00', +sprinklersOn(st(9)), 0, 0],
      ['sprinklers in rain', +sprinklersOn(st(6, { condition: 'rain', precipMmH: 1 })), 0, 0],
      ['sprinklers in drizzle', +sprinklersOn(st(6, { condition: 'drizzle', precipMmH: 0 })), 0, 0],
      ['steam cold morning', steamStrength(st(7, { tempC: 6 })), 0.9, 1],
      ['steam cool morning', steamStrength(st(7, { tempC: 12 })), 1e-6, 1 - 1e-6],
      ['steam warm morning', steamStrength(st(7, { tempC: 20 })), 0, 0],
      ['steam cold afternoon', steamStrength(st(14, { tempC: 6 })), 0, 0],
      ['steam unknown temperature', steamStrength(st(7)), 0, 0],
      ['rain when clear', rainAmount({ condition: 'clear', precipMmH: 0 }), 0, 0],
      ['rain capped', rainAmount({ condition: 'rain', precipMmH: 50 }), 1, 1],
      ['night at noon', nightAmount(12), 0, 0],
      ['night at 23', nightAmount(23), 1, 1],
      ['night at 3', nightAmount(3), 1, 1],
      ['dusk at 18', nightAmount(18), 1e-6, 1 - 1e-6],
    ];
    for (const [label, v, lo, hi] of cases) { expect(v, label).toBeGreaterThanOrEqual(lo); expect(v, label).toBeLessThanOrEqual(hi); }
    expect(rainAmount({ condition: 'drizzle', precipMmH: 0.2 })).toBeLessThan(rainAmount({ condition: 'thunderstorm', precipMmH: 0.2 }));
  });

  it('drift follows the real month, wind and rain; the wind vector points where the air moves', () => {
    expect([5, 6, 7, 11].map((m) => driftPlan(st(12, {}, m)).kind)).toEqual(['jacaranda', 'jacaranda', 'leaves', 'autumn']);
    const calm = driftPlan(st(12, { windSpeedMs: 0.5 }, 5)).density, windy = driftPlan(st(12, { windSpeedMs: 10 }, 5)).density;
    expect(windy).toBeGreaterThan(calm);
    expect(windy).toBeLessThanOrEqual(1);
    expect(driftPlan(st(12, { windSpeedMs: 10, condition: 'rain', precipMmH: 3 }, 5)).density).toBeLessThan(windy * 0.5);
    const west = windVector({ condition: 'clear', precipMmH: 0, windSpeedMs: 5, windDirDeg: 270 });   // FROM the west -> blows east (+x)
    expect(west.x).toBeCloseTo(5, 5); expect(west.z).toBeCloseTo(0, 5);
    const north = windVector({ condition: 'clear', precipMmH: 0, windSpeedMs: 4, windDirDeg: 0 });    // FROM the north -> blows south (+z)
    expect(north.x).toBeCloseTo(0, 5); expect(north.z).toBeCloseTo(4, 5);
  });
});

describe('sprinkler heads', () => {
  it('fixture: inside lawns, a few metres from the edge, capped per lawn, skipping non-grass; real zone: plenty, none in a building, deterministic', () => {
    const sq = (id: string, kind: Area['kind'], x: number, size: number): Area => ({ id, kind, ring: [[x, 0], [x + size, 0], [x + size, size], [x, size]] });
    const spots = sprinklerSpots([sq('big', 'grass', 0, 200), sq('small', 'grass', 300, 12), sq('tiny', 'grass', 400, 5), sq('lot', 'parking', 500, 200)]);
    const inBig = spots.filter((p) => p[0] < 250), inSmall = spots.filter((p) => p[0] >= 300 && p[0] < 350);
    expect(inBig.length).toBe(4);
    for (const p of inBig) { expect(p[0]).toBeGreaterThanOrEqual(4); expect(p[0]).toBeLessThanOrEqual(196); }
    expect(inSmall.length).toBe(1);                                  // falls back to the centre
    expect(spots.filter((p) => p[0] >= 400).length).toBe(0);         // too small / not grass
    expect(sprinklerSpots([sq('big', 'grass', 0, 200)], () => true)).toEqual([]);

    const zone = uclaZone(), walk = uclaWalk(), blocked = (x: number, z: number): boolean => walk.buildings.inside(x, z);
    const a = sprinklerSpots(zone.areas, blocked);
    expect(a.length).toBeGreaterThan(40);
    expect(sprinklerSpots(zone.areas, blocked)).toEqual(a);
    for (const p of a) expect(blocked(p[0], p[1])).toBe(false);
  });
});

// Regression: after the Rose Bowl became a landmark model the Game Day crowd floated 0.5-2 m above the drawn rows.
describe('game-day crowd height', () => {
  it('sits on the stadium surface when the stand supplies heightAt, else on the y0 + rise ramp', async () => {
    const { GameDayView } = await import('../../src/ambient/effectsView.ts');
    const stand = { cx: 0, cz: 0, rx: 40, rz: 60, depth: 30, rise: 20, y0: 1, a0: 0.1, a1: 1.4 };
    const ys = (day: Parameters<InstanceType<typeof GameDayView>['set']>[0]): number[] => {
      const v = new GameDayView(200, { value: 0 }); v.set(day);
      let pts: { geometry: { getAttribute(n: string): { count: number; getY(i: number): number } } } | undefined;
      v.group.traverse((o) => { if ((o as { isPoints?: boolean }).isPoints) pts = o as never; });
      const p = pts!.geometry.getAttribute('position');
      return Array.from({ length: p.count }, (_, i) => p.getY(i));
    };
    const real = ys({ stands: [stand], heightAt: () => 7 });
    expect(real.length).toBeGreaterThan(10);
    expect(real.every((y) => Math.abs(y - 7.9) < 1e-6)).toBe(true);
    const ramp = ys({ stands: [stand] });
    expect(Math.max(...ramp) - Math.min(...ramp)).toBeGreaterThan(10);
  });
});
