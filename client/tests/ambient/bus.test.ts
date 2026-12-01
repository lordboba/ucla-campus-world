import { describe, expect, it } from 'vitest';
import type { BusStop, Polyline } from '../../../shared/types.ts';
import { buildBusRoute, busAlong, busPhase, nextArrival, routePose, stopPoint, type BusPose } from '../../src/ambient/busTraffic.ts';
import { uclaZone } from './_data.ts';

const pose = (): BusPose => ({ x: 0, z: 0, yaw: 0, atStop: -1, moving: 0, s: 0 });
// a 400 x 200 m ring road with four stops
const ring: Polyline[] = [{ id: 'r', kind: 'tertiary', width: 7, points: [[0, 0], [400, 0], [400, 200], [0, 200], [0, 0]] }];
const stop = (id: string, x: number, z: number, routes = ['Bruin Bus U1']): BusStop => ({ id, name: id, pos: [x, z], routes });
const stops = [stop('n', 200, -4), stop('e', 404, 100), stop('s', 200, 204), stop('w', -4, 100), stop('n2', 215, 5), stop('far', 2000, 2000), stop('metro', 100, -4, ['Metro 2'])];

describe('bus timetable (fixture ring road)', () => {
  const route = buildBusRoute(ring, stops, { speed: 10, dwell: 10 })!;

  it('builds a closed loop through the shuttle stops (twin merged, null when nothing connects); the bus moves continuously and dwells at every stop', () => {
    expect(route).not.toBeNull();
    expect(route.stops.map((s) => s.id).sort()).toEqual(['e', 'n', 's', 'w']);
    expect(route.length).toBeCloseTo(1200, 0);
    expect(route.alias.get('n2')).toBe(route.alias.get('n'));
    expect(route.alias.has('far')).toBe(false);
    expect(route.alias.has('metro')).toBe(false);
    // 4 legs of 300 m at 10 m/s + 4 s accel/brake each + 4 dwells
    expect(route.period).toBeCloseTo(4 * (30 + 4) + 4 * 10, 3);
    for (let i = 1; i < route.stops.length; i++) expect(route.stops[i].arrive).toBeGreaterThan(route.stops[i - 1].arrive);
    for (let i = 1; i < route.stops.length; i++) expect(route.stops[i].s).toBeGreaterThan(route.stops[i - 1].s);
    // nothing to connect -> null
    expect(buildBusRoute([], stops)).toBeNull();
    expect(buildBusRoute(ring, [stops[0]])).toBeNull();
    expect(buildBusRoute(ring, [stop('a', 2000, 2000), stop('b', 3000, 3000)])).toBeNull();
    // motion: continuous, loops, dwells at every stop, never exceeds a sane speed
    const p = pose(), q = pose();
    let dwellSeen = new Set<number>(), maxStep = 0, prev = busAlong(route, 0, pose()).s;
    for (let t = 0.25; t <= route.period; t += 0.25) {
      busAlong(route, t % route.period, p);
      let d = p.s - prev; if (d < -route.length / 2) d += route.length;
      expect(d).toBeGreaterThanOrEqual(-1e-3);
      maxStep = Math.max(maxStep, d);
      if (p.atStop >= 0) { dwellSeen.add(p.atStop); expect(p.s).toBeCloseTo(route.stops[p.atStop].s, 3); expect(p.moving).toBe(0); }
      prev = p.s;
    }
    expect(dwellSeen.size).toBe(4);
    expect(maxStep / 0.25).toBeLessThan(10 * 1.6);                // eased legs peak at 1.5x the cruise speed
    // world pose: kerb side = right of travel, heading along the road
    routePose(route, route.stops[0].s + 5, 2, q);
    const centre = routePose(route, route.stops[0].s + 5, 0, pose());
    expect(Math.hypot(q.x - centre.x, q.z - centre.z)).toBeCloseTo(2, 5);
    const fx = -Math.sin(q.yaw), fz = -Math.cos(q.yaw);
    expect((q.x - centre.x) * -fz + (q.z - centre.z) * fx).toBeCloseTo(2, 4);   // offset is to the right of the heading
    const sp = stopPoint(route, 0);
    expect(Math.hypot(sp[0] - 200, sp[1])).toBeLessThan(12);
  });

  it('nextArrival agrees with the simulated buses: 0 exactly while one dwells there, counting down 1 s per second', () => {
    for (const count of [1, 2, 3]) {
      for (const st of route.stops) {
        let last = Infinity;
        for (let t = 1000; t < 1000 + route.period * 1.5; t += 0.5) {
          const a = nextArrival(route, st.id, count, t)!;
          let present = -1;
          for (let k = 0; k < count; k++) if (busAlong(route, busPhase(route, k, count, t), pose()).atStop === route.alias.get(st.id)) present = k;
          expect(a.seconds === 0).toBe(present >= 0);
          if (present >= 0) { expect(a.bus).toBe(present); expect(a.dwellLeft).toBeGreaterThan(0); expect(a.dwellLeft).toBeLessThanOrEqual(route.dwell); }
          else { expect(a.seconds).toBeLessThanOrEqual(route.period / count + 1e-6); if (last !== 0 && last !== Infinity) expect(last - a.seconds).toBeCloseTo(0.5, 5); }
          last = a.seconds;
        }
      }
    }
  });

  it('nextArrival edge cases: arrival instant, end of dwell, extreme times, bus count, twins, unserved stops', () => {
    for (const st of route.stops) {
      const at = nextArrival(route, st.id, 1, st.arrive)!;
      expect(at.seconds).toBe(0); expect(at.dwellLeft).toBeCloseTo(route.dwell, 3);   // doors just opened: the whole dwell is left
      const late = nextArrival(route, st.id, 1, st.arrive + route.dwell - 0.25)!;
      expect(late.seconds).toBe(0); expect(late.dwellLeft).toBeCloseTo(0.25, 2);
      expect(nextArrival(route, st.id, 1, st.arrive + route.dwell + 0.01)!.seconds).toBeGreaterThan(route.period - route.dwell - 1);
    }
    for (const t of [-1e6, 1.7e12]) {
      const a = nextArrival(route, 'n', 2, t)!;
      expect(a.seconds).toBeGreaterThanOrEqual(0); expect(a.seconds).toBeLessThanOrEqual(route.period);
      const p = routePose(route, busAlong(route, busPhase(route, 0, 2, t), pose()).s, 2, pose());
      expect(Math.max(Math.abs(p.x - 200), Math.abs(p.z - 100))).toBeLessThan(215);
    }
    const nan = nextArrival(route, 'n', 2, NaN);
    expect(nan === null || Number.isFinite(nan.seconds)).toBe(true);
    const worst = (count: number): number => { let w = 0; for (let t = 0; t < route.period; t += 1) w = Math.max(w, nextArrival(route, 's', count, t)!.seconds); return w; };
    expect(worst(2)).toBeLessThan(worst(1) * 0.6);
    expect(nextArrival(route, 'n2', 2, 1234)).toEqual(nextArrival(route, 'n', 2, 1234, { seconds: 0, bus: 0, dwellLeft: 0 }));
    expect(nextArrival(route, 'far', 2, 0)).toBeNull();
    expect(nextArrival(route, 'nope', 2, 0)).toBeNull();
    expect(nextArrival(route, 'n', 0, 0)).toBeNull();
  });
});

describe('bus route on the real ucla.json', () => {
  const zone = uclaZone();
  const route = buildBusRoute(zone.roads, zone.busStops, { bounds: { ...zone.bounds, ...zone.softBounds } })!;
  it('joins the real Bruin Bus stops into one loop on the road network', () => {
    expect(route).not.toBeNull();
    expect(route.stops.length).toBeGreaterThanOrEqual(8);
    expect(route.length).toBeGreaterThan(3000);
    expect(route.length).toBeLessThan(15000);
    const ids = new Set(zone.busStops.map((s) => s.id));
    for (const s of route.stops) expect(ids.has(s.id)).toBe(true);
    // every served stop is within 45 m (snap distance) + kerb of the loop where the bus halts
    for (let i = 0; i < route.stops.length; i++) {
      const real = zone.busStops.find((s) => s.id === route.stops[i].id)!, p = stopPoint(route, i, 0);
      expect(Math.hypot(p[0] - real.pos[0], p[1] - real.pos[1])).toBeLessThan(46);
    }
    // consecutive loop points are road-graph neighbours (<= 14 m + weld slack): the bus never leaves the road
    for (let i = 0; i < route.px.length; i++) {
      const j = (i + 1) % route.px.length;
      expect(Math.hypot(route.px[j] - route.px[i], route.pz[j] - route.pz[i])).toBeLessThan(15);
    }
    expect(nextArrival(route, route.stops[3].id, 2, Date.UTC(2026, 0, 1) / 1000)).not.toBeNull();
  });
});
