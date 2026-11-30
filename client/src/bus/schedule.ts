// Bus timetable for one stop — pure state machine (unit tested in tests/bus.test.ts).
//   away → arriving → dwell (doors open, boarding possible) → departing → away → …

export type BusPhase = 'away' | 'arriving' | 'dwell' | 'departing';

export const BUS_TIMES: Record<BusPhase, number> = { away: 16, arriving: 6, dwell: 14, departing: 6 };
const NEXT: Record<BusPhase, BusPhase> = { away: 'arriving', arriving: 'dwell', dwell: 'departing', departing: 'away' };

export class BusSchedule {
  phase: BusPhase = 'away';
  /** Seconds left in the current phase. */
  left: number;

  constructor(firstDelay = 2.5) { this.left = firstDelay; }

  /** Advance time; returns the new phase when it changed during this step, else null. */
  update(dt: number): BusPhase | null {
    this.left -= dt;
    if (this.left > 0) return null;
    this.phase = NEXT[this.phase];
    this.left += BUS_TIMES[this.phase];
    if (this.left <= 0) this.left = BUS_TIMES[this.phase];
    return this.phase;
  }

  /** 0 → 1 through the current phase. */
  get progress(): number { return Math.max(0, Math.min(1, 1 - this.left / BUS_TIMES[this.phase])); }

  /** Seconds until the doors are open at the stop (0 while they are). */
  eta(): number {
    switch (this.phase) {
      case 'dwell': return 0;
      case 'arriving': return this.left;
      case 'away': return this.left + BUS_TIMES.arriving;
      case 'departing': return this.left + BUS_TIMES.away + BUS_TIMES.arriving;
    }
  }

  /** Somebody is waiting: the next bus leaves the depot within maxWait seconds. */
  hurry(maxWait = 1.5): void {
    if (this.phase === 'away') this.left = Math.min(this.left, maxWait);
    else if (this.phase === 'departing') this.left = Math.min(this.left, 2.5);
  }

  /** Put a bus at the stop right now (used when the player arrives on it). */
  startDwell(seconds = BUS_TIMES.dwell): void { this.phase = 'dwell'; this.left = seconds; }

  /**
   * Bus position along its path relative to the stop in metres (negative = still approaching),
   * or null while no bus is on the road. Ease-out when arriving, ease-in when departing.
   */
  offset(approach: number, depart: number): number | null {
    const p = this.progress;
    switch (this.phase) {
      case 'away': return null;
      case 'arriving': return -approach * (1 - p) * (1 - p);
      case 'dwell': return 0;
      case 'departing': return depart * p * p;
    }
  }
}
