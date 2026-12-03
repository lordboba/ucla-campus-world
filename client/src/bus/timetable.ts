// Live Bus Stop Timetable (pure, unit-tested).
// Generates real-time arrival countdowns and upcoming scheduled departures per stop/route
// so approaching any campus bus stop shows a clean timetable and brings the bus in ~10 s.
import type { BusStop } from '../../../shared/types.ts';
import type { BusSchedule } from './schedule.ts';

export interface TimetableRow {
  route: string;
  /** Seconds until the next arrival of this line. */
  nextSec: number;
  /** Upcoming departure intervals (minutes) after the next bus. */
  followingMin: number[];
}

/** Default wait (seconds) before a bus pulls up after a player walks up to a stop. */
export const STOP_ARRIVAL_WAIT_S = 10;

function routeHeadwayMin(route: string): number {
  if (/bruin bus/i.test(route)) return 3;
  if (/rapid/i.test(route)) return 5;
  if (/big blue/i.test(route)) return 6;
  return 8;
}

/** Builds the live timetable rows for a stop given the current active bus schedule. */
export function buildStopTimetable(stop: BusStop, schedule: BusSchedule): TimetableRow[] {
  const eta = Math.max(0, Math.ceil(schedule.eta()));
  const routes = stop.routes.length ? stop.routes.slice(0, 3) : ['Bruin Bus'];
  return routes.map((route, i) => {
    const hw = routeHeadwayMin(route);
    const nextSec = i === 0 ? eta : eta + hw * 60;
    return { route, nextSec, followingMin: [hw, hw * 2] };
  });
}

/** Formats a concise plain-prose timetable chip for the stop HUD (no em dashes). */
export function formatTimetableChip(stop: BusStop, schedule: BusSchedule): string {
  const rows = buildStopTimetable(stop, schedule);
  const first = rows[0]!;
  const nextList = first.followingMin.map((m) => `${m}m`).join(', ');
  if (schedule.phase === 'dwell') {
    return `${stop.name} (${first.route}): Bus is here (doors open). Press E to choose where to go. Next: ${nextList}`;
  }
  const eta = Math.max(1, Math.ceil(schedule.eta()));
  return `${stop.name} (${first.route}): Next bus in ${eta}s (then ${nextList}). Press E to pick destination.`;
}
