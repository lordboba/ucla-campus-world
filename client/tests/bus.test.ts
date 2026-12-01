import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Polyline, Zone } from '../../shared/types.ts';
import { buildBusPath, kerbOffsetFor, nearestRoadPoint, samplePath } from '../src/bus/path.ts';
import { BUS_TIMES, BusSchedule } from '../src/bus/schedule.ts';

const road = (points: [number, number][], kind = 'tertiary', id = 'r'): Polyline => ({ id, kind, width: 7, points });
const load = (name: string): Zone => JSON.parse(readFileSync(fileURLToPath(new URL(`../public/world/${name}.json`, import.meta.url)), 'utf8')) as Zone;

describe('bus schedule', () => {
  it('cycles away → arriving → dwell → departing → away', () => {
    const s = new BusSchedule(2);
    const seen: string[] = [];
    for (let t = 0; t < 2 + BUS_TIMES.arriving + BUS_TIMES.dwell + BUS_TIMES.departing + 1; t += 0.1) { const c = s.update(0.1); if (c) seen.push(c); }
    expect(seen).toEqual(['arriving', 'dwell', 'departing', 'away']);
  });
  it('eta counts down to the doors opening and is 0 while dwelling', () => {
    const s = new BusSchedule(3);
    expect(s.eta()).toBeCloseTo(3 + BUS_TIMES.arriving, 6);
    s.update(3.5);
    expect(s.phase).toBe('arriving');
    expect(s.eta()).toBeCloseTo(BUS_TIMES.arriving - 0.5, 6);
    s.update(BUS_TIMES.arriving);
    expect(s.phase).toBe('dwell');
    expect(s.eta()).toBe(0);
  });
  it('hurry shortens the wait, startDwell puts a bus at the stop', () => {
    const s = new BusSchedule(100);
    s.hurry(1.5);
    expect(s.left).toBe(1.5);
    s.startDwell(5);
    expect(s.phase).toBe('dwell');
    expect(s.offset(60, 70)).toBe(0);
    expect(s.update(5.01)).toBe('departing');
  });
  it('offset eases in to the stop and out again; null while away', () => {
    const s = new BusSchedule(1);
    expect(s.offset(60, 70)).toBeNull();
    s.update(1.0001);
    const offs: number[] = [];
    for (let i = 0; i < 20; i++) { offs.push(s.offset(60, 70)!); s.update(BUS_TIMES.arriving / 20 - 1e-6); }
    expect(offs[0]).toBeCloseTo(-60, 0);
    for (let i = 1; i < offs.length; i++) expect(offs[i]).toBeGreaterThan(offs[i - 1]);
    // decelerating: steps shrink
    expect(offs[1] - offs[0]).toBeGreaterThan(offs[19] - offs[18]);
    s.startDwell(0.01); s.update(0.02);
    expect(s.phase).toBe('departing');
    s.update(BUS_TIMES.departing / 2);
    expect(s.offset(60, 70)!).toBeGreaterThan(0);
    expect(s.offset(60, 70)!).toBeLessThan(35);
  });
});

describe('bus path', () => {
  it('prefers real streets over service lanes unless much closer', () => {
    const hit = nearestRoadPoint([0, 0], [road([[-50, 4], [50, 4]], 'service', 's'), road([[-50, -10], [50, -10]], 'tertiary', 't')])!;
    expect(hit.road.id).toBe('t');
    expect(hit.dist).toBeCloseTo(10, 6);
  });
  it('stops KERB_OFFSET from the stop with the stop on the right-hand side', () => {
    for (const pts of [[[-200, 10], [200, 10]], [[200, 10], [-200, 10]], [[-200, -10], [200, -10]], [[5, -200], [5, 200]]] as [number, number][][]) {
      const path = buildBusPath([0, 0], [road(pts)], 60, 70);
      const at = samplePath(path, path.stopS), ahead = samplePath(path, path.stopS + 1);
      expect(Math.hypot(at.x, at.z)).toBeCloseTo(kerbOffsetFor(nearestRoadPoint([0, 0], [road(pts)])!.dist), 3);
      const dx = ahead.x - at.x, dz = ahead.z - at.z;
      // right of heading (dx, dz) is (-dz, dx); the stop (origin) must be on that side
      expect(-dz * -at.x + dx * -at.z).toBeGreaterThan(0);
      expect(path.stopS).toBeCloseTo(60, 3);
      expect(path.total).toBeCloseTo(130, 3);
      expect(at.yaw).toBeCloseTo(Math.atan2(-dx, -dz), 6);
    }
  });
  it('extends short ways and survives zones without roads', () => {
    const short = buildBusPath([0, 0], [road([[-5, 6], [5, 6]])], 60, 70);
    expect(short.stopS).toBeGreaterThanOrEqual(29.9);
    expect(short.total - short.stopS).toBeGreaterThanOrEqual(29.9);
    const none = buildBusPath([10, 10], [], 60, 70);
    expect(none.total).toBeGreaterThan(50);
    const p = samplePath(none, none.stopS);
    expect(Math.hypot(p.x - 10, p.z - 10)).toBeCloseTo(kerbOffsetFor(undefined), 3);
  });
  it('far road: straight run on the road side of the stop, parallel to the road', () => {
    const path = buildBusPath([0, 0], [road([[-100, -80], [100, -80]])], 60, 70);
    const at = samplePath(path, path.stopS), ahead = samplePath(path, path.stopS + 5);
    expect(at.x).toBeCloseTo(0, 6);
    expect(at.z).toBeCloseTo(-kerbOffsetFor(80), 6); // towards the road (north)
    expect(ahead.z).toBeCloseTo(at.z, 6);            // parallel to it
    expect(ahead.x).toBeGreaterThan(at.x);           // heading east keeps the stop (to the south) on the right
    expect(path.toRoad[1]).toBeCloseTo(-1, 6);
  });
  it('follows bends: the path is the road polyline shifted by one constant offset', () => {
    const r = road([[-80, 0], [0, 0], [60, 60]]);
    const path = buildBusPath([-20, 4], [r], 60, 70);
    // the bus halts KERB_OFFSET north of the stop, i.e. 1 m south of the road point (-20, 0) nearest to the stop
    const at = samplePath(path, path.stopS);
    expect([at.x, at.z]).toEqual([-20, 1]);
    for (let s = 0; s <= path.total; s += 5) {
      const p = samplePath(path, s);
      expect(nearestRoadPoint([p.x, p.z - 1], [r])!.dist, `s=${s}`).toBeLessThan(1e-9);
    }
    // heading east before the bend, south-east after it (yaw 0 = north, PI/2 = west)
    expect(samplePath(path, 5).yaw).toBeCloseTo(-Math.PI / 2, 9);
    expect(samplePath(path, path.total - 5).yaw).toBeCloseTo(-3 * Math.PI / 4, 9);
    expect(path.total).toBeCloseTo(130, 9);
  });
  it('real data: every bus stop in both zones gets a usable path', () => {
    for (const name of ['ucla', 'rosebowl']) {
      const zone = load(name);
      expect(zone.busStops.length).toBeGreaterThan(0);
      for (const stop of zone.busStops) {
        const path = buildBusPath(stop.pos, zone.roads, 60, 70);
        const at = samplePath(path, path.stopS);
        expect(Math.hypot(at.x - stop.pos[0], at.z - stop.pos[1])).toBeCloseTo(kerbOffsetFor(nearestRoadPoint(stop.pos, zone.roads)?.dist), 2);
        expect(path.stopS).toBeGreaterThanOrEqual(29.9);
        expect(path.total - path.stopS).toBeGreaterThanOrEqual(29.9);
      }
    }
  });
});
