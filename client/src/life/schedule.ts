// Time-of-day / time-of-term schedule of campus life. Pure functions of the REAL Los Angeles clock (see RESEARCH.md
// for what is verified): class-change waves (MWF 50-minute classes on the hour, TR 75-minute blocks), meal peaks on
// the Hill, the quarter week (midterms / finals), night. Everything is a deterministic function of the epoch time,
// so every client derives the same crowd.

import { smoothstep } from '../ambient/rng.ts';

export interface LaTime {
  /** Fractional LA hour 0..24. */
  hour: number;
  /** 0 Sunday .. 6 Saturday (LA local). */
  weekday: number;
  year: number; month: number; day: number;
}

const FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', hour12: false, year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short',
});
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function laTime(nowMs: number): LaTime {
  let h = 0, m = 0, s = 0, wd = 1, y = 2026, mo = 1, d = 1;
  for (const p of FMT.formatToParts(new Date(nowMs))) {
    if (p.type === 'hour') h = Number(p.value) % 24; else if (p.type === 'minute') m = Number(p.value);
    else if (p.type === 'second') s = Number(p.value); else if (p.type === 'weekday') wd = WD[p.value] ?? 1;
    else if (p.type === 'year') y = Number(p.value); else if (p.type === 'month') mo = Number(p.value); else if (p.type === 'day') d = Number(p.value);
  }
  return { hour: h + m / 60 + s / 3600, weekday: wd, year: y, month: mo, day: d };
}

// ------------------------------------------------------------------ class changes

/** Start hours of the TR 75-minute blocks (registrar time blocks). */
export const TR_STARTS = [8, 9.5, 11, 12.5, 14, 15.5] as const;
/** MWF 50-minute classes: start on the hour 8 am .. 5 pm. */
export const MWF_FIRST = 8, MWF_LAST = 17;

function bump(min: number, a: number, peak0: number, peak1: number, b: number): number {
  if (min <= a || min >= b) return 0;
  if (min < peak0) return smoothstep(a, peak0, min);
  if (min <= peak1) return 1;
  return 1 - smoothstep(peak1, b, min);
}

/**
 * 0..1 "heading to class" wave: rises 12 minutes before a start, peaks over the last ~8 minutes and fades 4 minutes
 * after it (stragglers run). MWF: every hour 8..17; TR: the 75-minute block starts. Weekends: 0.
 */
export function classWave(hour: number, weekday: number): number {
  if (weekday === 0 || weekday === 6) return 0;
  const tr = weekday === 2 || weekday === 4;
  const starts: readonly number[] = tr ? TR_STARTS : MWF_HOURS;
  let w = 0;
  for (const st of starts) {
    const min = (hour - st) * 60;   // minutes relative to the start (negative before)
    w = Math.max(w, bump(min, -12, -8, 0, 4));
  }
  return w;
}
const MWF_HOURS: number[] = []; for (let h = MWF_FIRST; h <= MWF_LAST; h++) MWF_HOURS.push(h);

/** 0..1 "class just let out" wave (people pour out of doors): MWF at :50, TR at the block end. */
export function classOutWave(hour: number, weekday: number): number {
  if (weekday === 0 || weekday === 6) return 0;
  const tr = weekday === 2 || weekday === 4;
  let w = 0;
  if (tr) for (const st of TR_STARTS) w = Math.max(w, bump((hour - st - 1.25) * 60, -1, 0, 4, 9));
  else for (const st of MWF_HOURS) w = Math.max(w, bump((hour - st) * 60 - 50, -1, 0, 4, 9));
  return w;
}

/** 0..1 share of the "to class" walkers who are running late: minutes 0..5 after a start. */
export function lateShare(hour: number, weekday: number): number {
  if (weekday === 0 || weekday === 6) return 0;
  const tr = weekday === 2 || weekday === 4;
  const starts: readonly number[] = tr ? TR_STARTS : MWF_HOURS;
  for (const st of starts) { const min = (hour - st) * 60; if (min >= -1.5 && min < 6) return 0.85; if (min >= -4 && min < -1.5) return 0.25; }
  return 0.04;
}

// ------------------------------------------------------------------ meals, night, daylight

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'lateNight' | null;
/** Approximate meal peaks (crowd density only; the verified dining window is 7 a.m. - 2 a.m.). */
export const MEALS: ReadonlyArray<{ meal: Exclude<Meal, null>; from: number; to: number }> = [
  { meal: 'breakfast', from: 7.5, to: 9.5 }, { meal: 'lunch', from: 11.5, to: 13.5 },
  { meal: 'dinner', from: 17, to: 20 }, { meal: 'lateNight', from: 21, to: 24 },
];
/** 0..1 how strongly people are heading to / from the dining halls now, and which meal. */
export function mealRush(hour: number): { meal: Meal; amount: number } {
  for (const m of MEALS) {
    const a = smoothstep(m.from - 0.4, m.from + 0.2, hour) * (1 - smoothstep(m.to - 0.3, m.to + 0.3, hour));
    if (a > 0) return { meal: m.meal, amount: m.meal === 'lateNight' ? a * 0.6 : a };
  }
  return { meal: null, amount: 0 };
}

/** Population curve of the academic core (share 0..1), weekday. Night is nearly empty, the Hill is not. */
const CORE = [0.03, 0.02, 0.01, 0.01, 0.01, 0.03, 0.08, 0.25, 0.55, 0.7, 0.75, 0.85, 0.8, 0.75, 0.72, 0.68, 0.6, 0.5, 0.4, 0.33, 0.25, 0.18, 0.1, 0.06];
const HILL = [0.25, 0.15, 0.06, 0.03, 0.02, 0.03, 0.08, 0.3, 0.45, 0.4, 0.35, 0.4, 0.5, 0.4, 0.35, 0.4, 0.5, 0.65, 0.75, 0.7, 0.65, 0.6, 0.5, 0.35];
const curve = (c: readonly number[], hour: number): number => {
  const h = ((hour % 24) + 24) % 24, i = Math.floor(h), f = h - i;
  return c[i] + (c[(i + 1) % 24] - c[i]) * f;
};
export function coreShare(hour: number, weekday: number): number { return curve(CORE, hour) * (weekday === 0 || weekday === 6 ? 0.35 : 1); }
export function hillShare(hour: number, weekday: number): number { return curve(HILL, hour) * (weekday === 0 || weekday === 6 ? 1.1 : 1); }

/** Late night (10 pm .. 3 am). */
export function isLateNight(hour: number): boolean { return hour >= 22 || hour < 3; }
/** Daylight-ish hours for outdoor play (courts, tours, film crews). */
export function daylight(hour: number): number { return smoothstep(6.5, 8, hour) * (1 - smoothstep(18.5, 19.5, hour)); }

// ------------------------------------------------------------------ quarter weeks (registrar 2026-27 calendar)

/** Instruction start (Monday of week 1, or the first day for fall) and the Friday of finals week. Month is 1-based. */
export const QUARTERS: ReadonlyArray<{ name: string; week1Monday: [number, number, number]; finalsEnd: [number, number, number] }> = [
  // Fall 2026: instruction begins Thu Sep 24 (week 0), week 1 Monday Sep 28, finals Dec 7-11
  { name: 'Fall 2026', week1Monday: [2026, 9, 28], finalsEnd: [2026, 12, 11] },
  { name: 'Winter 2027', week1Monday: [2027, 1, 4], finalsEnd: [2027, 3, 19] },
  { name: 'Spring 2027', week1Monday: [2027, 3, 29], finalsEnd: [2027, 6, 11] },
];
const dayNum = (y: number, m: number, d: number): number => Math.floor(Date.UTC(y, m - 1, d) / 86400000);

/** Week of the quarter (0 = fall's Thursday start, 1..10 instruction, 11 finals) or null outside a quarter / unknown year. */
export function quarterWeek(y: number, m: number, d: number): number | null {
  const n = dayNum(y, m, d);
  for (const q of QUARTERS) {
    const w1 = dayNum(...q.week1Monday), end = dayNum(...q.finalsEnd);
    if (n >= w1 - 4 && n <= end + 1) return n < w1 ? 0 : Math.min(11, Math.floor((n - w1) / 7) + 1);
  }
  return null;
}
export type TermPhase = 'move-in' | 'midterms' | 'finals' | 'normal' | 'break';
export function termPhase(y: number, m: number, d: number): TermPhase {
  const w = quarterWeek(y, m, d);
  if (w === null) return 'break';
  if (w === 0) return 'move-in';
  if (w >= 11) return 'finals';   // finals week only (week 10 is the last week of instruction)
  if (w >= 4 && w <= 7) return 'midterms';
  return 'normal';
}
