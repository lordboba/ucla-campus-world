// Bus timetable for one stop — pure state machine (unit tested in tests/bus.test.ts).
//   away → arriving → dwell (doors open, boarding possible) → departing → away → …

export type BusPhase = 'away' | 'arriving' | 'dwell' | 'departing';

export const BUS_TIMES: Record<BusPhase, number> = { away: 16, arriving: 6, dwell: 14, departing: 6 };
const NEXT: Record<BusPhase, BusPhase> = { away: 'arriving', arriving: 'dwell', dwell: 'departing', departing: 'away' };

export class BusSchedule {
  phase: BusPhase = 'away';
  /** Seconds left in the current phase. */
  left: number;
  /** Length of the current phase (BUS_TIMES, or shorter after call()/startDwell()). */
  len: number;
  /** The current arrival was called by a rider (call()): short and from close by. */
  hurried = false;

  constructor(firstDelay = 2.5) { this.left = firstDelay; this.len = Math.max(firstDelay, 1e-6); }

  /** Advance time; returns the new phase when it changed during this step, else null. */
  update(dt: number): BusPhase | null {
    this.left -= dt;
    if (this.left > 0) return null;
    this.phase = NEXT[this.phase];
    this.len = BUS_TIMES[this.phase];
    this.left += this.len;
    if (this.left <= 0) this.left = this.len;
    if (this.phase !== 'dwell') this.hurried = false;
    return this.phase;
  }

  /** 0 → 1 through the current phase. */
  get progress(): number { return Math.max(0, Math.min(1, 1 - this.left / this.len)); }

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

  /**
   * A rider chose a destination: the bus pulls up within `arrival` seconds (a short, hurried approach —
   * see offset()'s caller), unless it is already at the stop or closer than that.
   */
  call(arrival: number): void {
    if (this.phase === 'dwell') return;
    if (this.phase === 'arriving' && this.left <= arrival) return;
    this.phase = 'arriving'; this.len = this.left = Math.max(1e-3, arrival); this.hurried = true;
  }

  /** Put a bus at the stop right now (used when the player arrives on it). */
  startDwell(seconds = BUS_TIMES.dwell): void { this.phase = 'dwell'; this.len = this.left = seconds; }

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
