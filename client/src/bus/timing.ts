// Ride timeline (seconds, wall clock) — one place for the budget the owner asked for:
// pick a destination → stand at it in about 2 s inside a zone and about 3 s between zones,
// never waiting more than ~1.5 s for the bus. Unit tested in tests/busNetwork.test.ts.
//
//   [bus pulls up ≤ maxBusWait] → fadeOut → [seated on the bus, anim 'bus', banner: ride] → fadeOut → land → fadeIn
//
// Any key / tap skips what remains; the "Instant bus travel" setting skips all of it.

export const RIDE_TIMES = {
  /** Longest wait for the bus to pull up once a destination is chosen (it is called as soon as the picker opens). */
  maxBusWait: 0.8,
  /** Arrival animation when the bus is called (hurried): pulls up from HURRIED_APPROACH metres in this time. */
  hurriedArrival: 0.8,
  /** Fade to black when boarding / alighting. */
  fade: 0.2,
  /** Seated on the bus: a stop in the same zone. */
  localRide: 0.6,
  /** Seated on the bus: another zone (the freeway scene with the route sign). */
  zoneRide: 1.4,
  /** Fade back in at the destination (the player already stands there; counted anyway). */
  fadeIn: 0.2,
  /** After arriving, the bus waits this long with open doors before it pulls away. */
  arrivalDwell: 1.2,
} as const;

/** Metres the hurried bus travels while pulling up (ease-out). */
export const HURRIED_APPROACH = 22;

export type RideKind = 'local' | 'zone';

/** Worst-case seconds from choosing a destination to standing there with the screen visible (zone loading excluded). */
export function rideBudget(kind: RideKind, busWait: number = RIDE_TIMES.maxBusWait): number {
  const t = RIDE_TIMES;
  return Math.min(busWait, t.maxBusWait) + t.fade + (kind === 'local' ? t.localRide : t.zoneRide) + t.fade + t.fadeIn;
}
