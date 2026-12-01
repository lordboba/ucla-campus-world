import { describe, expect, it } from 'vitest';
import { classOutWave, classWave, lateShare, mealRush, quarterWeek, termPhase, laTime, TR_STARTS } from '../../src/life/schedule.ts';
import { laMs } from './_data.ts';

describe('class-change waves (registrar time blocks)', () => {
  it('MWF: peaks in the minutes before the hour and is quiet mid-class', () => {
    for (let h = 8; h <= 17; h++) {
      expect(classWave(h - 5 / 60, 1)).toBe(1);          // :55 Monday
      expect(classWave(h + 25 / 60, 3)).toBe(0);         // :25 Wednesday mid-class
      expect(classOutWave(h + 51 / 60, 5)).toBeGreaterThan(0.5); // :51 Friday, class just let out (50-minute classes)
    }
    expect(classWave(6.9, 1)).toBe(0);
  });
  it('TR follows the 75-minute blocks', () => {
    for (const st of TR_STARTS) expect(classWave(st - 4 / 60, 2)).toBe(1);
    expect(classWave(9.5 - 4 / 60, 1)).toBe(0);           // 9:26 Monday: no MWF start at 9:30
    expect(classOutWave(9.25 + 2 / 60, 4)).toBeGreaterThan(0.5); // 9:17 Thursday: 8:00-9:15 just ended
  });
  it('weekends have no waves; lateness only right after a start', () => {
    expect(classWave(9.95, 0)).toBe(0); expect(classWave(9.95, 6)).toBe(0);
    expect(lateShare(10 + 2 / 60, 1)).toBeGreaterThan(0.5);
    expect(lateShare(10.5, 1)).toBeLessThan(0.1);
  });
});

describe('meals', () => {
  it('peaks at breakfast, lunch, dinner and late night; nothing at 4 am or 3 pm', () => {
    expect(mealRush(8.5)).toMatchObject({ meal: 'breakfast' });
    expect(mealRush(12.5).meal).toBe('lunch');
    expect(mealRush(18.5).meal).toBe('dinner');
    expect(mealRush(22.5).meal).toBe('lateNight');
    expect(mealRush(4).amount).toBe(0);
    expect(mealRush(15.2).amount).toBe(0);
  });
});

describe('quarter weeks (2026-27 registrar calendar)', () => {
  it('maps dates to weeks and phases', () => {
    expect(quarterWeek(2026, 9, 24)).toBe(0);
    expect(termPhase(2026, 9, 25)).toBe('move-in');
    expect(quarterWeek(2026, 9, 28)).toBe(1);
    expect(termPhase(2026, 10, 27)).toBe('midterms');     // week 5
    expect(termPhase(2026, 12, 2)).toBe('normal');        // week 10: last week of instruction
    expect(termPhase(2026, 12, 8)).toBe('finals');        // week 11
    expect(quarterWeek(2026, 12, 9)).toBe(11);
    expect(termPhase(2026, 12, 25)).toBe('break');
    expect(termPhase(2027, 1, 5)).toBe('normal');
    expect(termPhase(2027, 5, 10)).toBe('midterms');
    expect(quarterWeek(2030, 1, 10)).toBeNull();
  });
  it('reads the real LA wall clock (DST-aware)', () => {
    const t = laTime(laMs(2026, 12, 2, 9.5));
    expect(t.weekday).toBe(3); expect(t.hour).toBeCloseTo(9.5, 5); expect(t.day).toBe(2);
    const summer = laTime(Date.UTC(2027, 6, 1, 16));     // 9 am PDT
    expect(summer.hour).toBeCloseTo(9, 5);
  });
});
