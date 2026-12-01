// Return points: extra shuttle stops right outside the two stadiums, so the way back to campus is never far
// ("make it easier to get back to campus when you're at the Rose Bowl, outside the doors"). They are ordinary bus
// stops as far as everything else is concerned: the client appends them to Zone.busStops when a zone is loaded
// (client/src/world/loader.ts: stop sign, label, E -> destination picker, map dots) and the server counts them as
// real stops for bus arrivals / boarding (server/src/worldAnchors.ts), so both always agree. Zone coordinates
// (x east, z south). Kept here rather than in the generated world/<zone>.json so the pipeline output is untouched.
// Rose Bowl: on the perimeter concourse at the stadium MODEL's gates — the mouths of its tunnels on the facade ring
// (tools/blender/buildings/rose_bowl.py: 28 bays, each tunnel runs level from the facade to the cross-aisle; in the
// manifest client/src/world/landmarks/rose_bowl.json they are `tunnels`: centre lines, `b` = the mouth at the rim). One stop per gate cluster — the north and east fence gates (their tunnels on the axes), the four diagonals
// and the west side — each 9-12 m straight out of a mouth and 4-6 m aside of the walking line, so it is the first thing
// seen on the way out; the south main entrance keeps the zone's own shuttle stop ('synthetic/rosebowl-shuttle' at (0, 171.3)).
// Every position was checked in the built game against the scene's collider and ground (e2e/return.cjs repeats it):
// on the levelled pad, no wall / column / fence / kiosk building within 6 m, the shuttle's standing place (3 m towards
// the nearest road, 11 m long) free, in line of sight of its gate, reachable on foot from the arrival stop, and
// 10-25 m from the ring road the ambient buses dwell on.
//   id          tunnel mouth (x, z)   out of the gate / aside
//   north       (4.8, -131.4)         10 m / 5 m    (the two north tunnels, north fence gate)
//   northeast   (85.3, -66.5)         10 m / 6 m
//   east        (101.4, 11.9)          9 m / 5 m    (between the two east tunnels, east fence gate)
//   southeast   (78.3, 88.0)          11 m / 5 m
//   southwest   (-63.8, 106.2)        11 m / 4 m    (the first gate south of the pavilion)
//   west        —                     behind the Terry Donahue Pavilion, north of its entry tower, 7 m clear of the
//                                     pavilion's back on the outer apron. The pavilion bridges the concourse on piers
//                                     (an arcade 5 m clear): the five west tunnels (19-23) run out beneath it, so the
//                                     stop is a short walk under the arcade from their mouths. There is no west fence
//                                     gate: the entry tower stands in the fence line (manifest `blocks`, `gates`).
//   northwest   (-89.0, -91.0)        11 m / 6 m
// Jackie Robinson Stadium: behind home plate at the grandstand entrance (open grass by the access road, 10 m clear all
// round); the zone's own shuttle stop is in the car park.
import type { BusStop, ZoneId } from './types.ts';

export const RETURN_STOPS: Readonly<Partial<Record<ZoneId, ReadonlyArray<BusStop>>>> = {
  rosebowl: [
    { id: 'return/rosebowl-north', name: 'Rose Bowl North Gate (Campus Shuttle)', pos: [10.0, -141.4], routes: [] },
    { id: 'return/rosebowl-northeast', name: 'Rose Bowl Northeast Gate (Campus Shuttle)', pos: [96.9, -67.0], routes: [] },
    { id: 'return/rosebowl-east', name: 'Rose Bowl East Gate (Campus Shuttle)', pos: [111.0, 8.0], routes: [] },
    { id: 'return/rosebowl-southeast', name: 'Rose Bowl Southeast Gate (Campus Shuttle)', pos: [89.2, 93.3], routes: [] },
    { id: 'return/rosebowl-southwest', name: 'Rose Bowl Southwest Gate (Campus Shuttle)', pos: [-73.0, 113.5], routes: [] },
    { id: 'return/rosebowl-west', name: 'Rose Bowl West Gate (Campus Shuttle)', pos: [-130.7, -30.6], routes: [] },
    { id: 'return/rosebowl-northwest', name: 'Rose Bowl Northwest Gate (Campus Shuttle)', pos: [-101.2, -94.0], routes: [] },
  ],
  jrs: [
    { id: 'return/jrs-gate', name: 'Jackie Robinson Stadium Gate (Campus Shuttle)', pos: [-10.0, 82.0], routes: [] },
  ],
};

/** Zones a "Back to campus" action exists for (every zone that is not the campus). */
export const RETURN_ZONES: readonly ZoneId[] = ['rosebowl', 'jrs'];
