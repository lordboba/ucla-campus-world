// Return points: extra shuttle stops right outside the two stadiums, so the way back to campus is never far
// ("make it easier to get back to campus when you're at the Rose Bowl, outside the doors"). They are ordinary bus
// stops as far as everything else is concerned: the client appends them to Zone.busStops when a zone is loaded
// (client/src/world/loader.ts: stop sign, label, E -> destination picker, map dots) and the server counts them as
// real stops for bus arrivals / boarding (server/src/worldAnchors.ts), so both always agree. Zone coordinates
// (x east, z south). Kept here rather than in the generated world/<zone>.json so the pipeline output is untouched.
// Rose Bowl: outside the gates of the stadium model — the bowl frame (pitch centre (-3.1, -2.65), long axis 7.3°
// west of north) at 1.2 x the facade ellipse, at the bearings where the concourse opens; the south entrance already
// has the zone's own shuttle stop ('synthetic/rosebowl-shuttle' at (0, 171.3)).
// Jackie Robinson Stadium: behind home plate at the grandstand entrance; the zone's own shuttle stop is in the car park.
import type { BusStop, ZoneId } from './types.ts';

export const RETURN_STOPS: Readonly<Partial<Record<ZoneId, ReadonlyArray<BusStop>>>> = {
  rosebowl: [
    { id: 'return/rosebowl-east', name: 'Rose Bowl East Gate (Campus Shuttle)', pos: [116.0, 13.1], routes: [] },
    { id: 'return/rosebowl-north', name: 'Rose Bowl North Gate (Campus Shuttle)', pos: [7.0, -148.8], routes: [] },
    { id: 'return/rosebowl-northwest', name: 'Rose Bowl Northwest Gate (Campus Shuttle)', pos: [-115.3, -60.6], routes: [] },
    { id: 'return/rosebowl-west', name: 'Rose Bowl West Gate (Campus Shuttle)', pos: [-122.2, -2.9], routes: [] },
    { id: 'return/rosebowl-southwest', name: 'Rose Bowl Southwest Gate (Campus Shuttle)', pos: [-96.9, 81.8], routes: [] },
  ],
  jrs: [
    { id: 'return/jrs-gate', name: 'Jackie Robinson Stadium Gate (Campus Shuttle)', pos: [-10.0, 82.0], routes: [] },
  ],
};

/** Zones a "Back to campus" action exists for (every zone that is not the campus). */
export const RETURN_ZONES: readonly ZoneId[] = ['rosebowl', 'jrs'];
