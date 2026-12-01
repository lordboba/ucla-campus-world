// Meal-period logic (pure, no DOM / three.js): which period a venue is serving at a given instant in
// America/Los_Angeles, and when it next opens. Hours come from world/dining.json (DiningHours).

import type { DiningHours, MealPeriod, MealPeriodId } from '../../../shared/dining.ts';

export const PERIOD_LABEL: Record<MealPeriodId, string> = {
  'breakfast': 'Breakfast', 'brunch': 'Brunch', 'lunch': 'Lunch', 'dinner': 'Dinner', 'late-night': 'Late Night', 'all-day': 'Open',
};

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
let fmt: Intl.DateTimeFormat | null = null;

/** Wall-clock parts of an instant in Los Angeles: day of week (0 = Sunday) and minutes since midnight. */
export function laClock(ms: number): { dow: number; minutes: number } {
  fmt ??= new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let dow = 0, h = 0, m = 0;
  for (const p of fmt.formatToParts(new Date(ms))) {
    if (p.type === 'weekday') dow = Math.max(0, DOW.indexOf(p.value));
    else if (p.type === 'hour') h = Number(p.value) % 24;
    else if (p.type === 'minute') m = Number(p.value);
  }
  return { dow, minutes: h * 60 + m };
}

export function parseHM(s: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}

/** "17:00" -> "5:00 pm", "24:00" / "26:00" -> "midnight" / "2:00 am". */
export function formatHM(min: number): string {
  const t = ((min % 1440) + 1440) % 1440;
  if (t === 0) return 'midnight';
  if (t === 720) return 'noon';
  const h = Math.floor(t / 60), m = t % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

const isWeekend = (dow: number): boolean => dow === 0 || dow === 6;
export function periodsFor(hours: DiningHours, dow: number): MealPeriod[] { return isWeekend(((dow % 7) + 7) % 7) ? hours.weekend : hours.weekday; }

export interface VenueStatus {
  open: boolean;
  /** Period being served (null when closed). */
  period: MealPeriodId | null;
  /** Minutes until the current period ends (open) or until the next opening (closed); null = no opening within a week. */
  minutesLeft: number | null;
  /** Next period to open (when closed), with its LA opening time and whether it is today. */
  next: { period: MealPeriodId; at: number; dayOffset: number } | null;
  /** Friendly one-liner for signs and toasts. */
  label: string;
}

/**
 * Status of a venue at instant `ms`. Periods closing after midnight ("26:00") count for the day they opened.
 */
export function venueStatus(hours: DiningHours, ms: number): VenueStatus {
  const { dow, minutes } = laClock(ms);
  // today's periods, then yesterday's that run past midnight
  const check: { p: MealPeriod; offset: number }[] = [];
  for (const p of periodsFor(hours, dow)) check.push({ p, offset: 0 });
  for (const p of periodsFor(hours, dow + 6)) if (parseHM(p.close) > 1440) check.push({ p, offset: -1440 });
  for (const { p, offset } of check) {
    const o = parseHM(p.open) + offset, c = parseHM(p.close) + offset;
    if (minutes >= o && minutes < c) {
      return { open: true, period: p.period, minutesLeft: c - minutes, next: null, label: `${PERIOD_LABEL[p.period]} until ${formatHM(c)}` };
    }
  }
  for (let day = 0; day < 8; day++) {
    const list = periodsFor(hours, dow + day).map((p) => ({ p, o: parseHM(p.open) })).filter((x) => Number.isFinite(x.o)).sort((a, b) => a.o - b.o);
    for (const { p, o } of list) {
      if (day === 0 && o <= minutes) continue;
      const wait = day * 1440 + o - minutes;
      const when = day === 0 ? `at ${formatHM(o)}` : day === 1 ? `tomorrow at ${formatHM(o)}` : `${DOW[(dow + day) % 7]} at ${formatHM(o)}`;
      return { open: false, period: null, minutesLeft: wait, next: { period: p.period, at: o, dayOffset: day }, label: `Closed — ${PERIOD_LABEL[p.period].toLowerCase()} opens ${when}` };
    }
  }
  return { open: false, period: null, minutesLeft: null, next: null, label: 'Closed' };
}

/** Today's schedule as text: "Breakfast 7:00 am–10:00 am · Lunch …". */
export function scheduleText(hours: DiningHours, ms: number): string {
  const { dow } = laClock(ms);
  const list = periodsFor(hours, dow);
  if (!list.length) return 'Closed today';
  return list.map((p) => `${PERIOD_LABEL[p.period]} ${formatHM(parseHM(p.open))}–${formatHM(parseHM(p.close))}`).join(' · ');
}
