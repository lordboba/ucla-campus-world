import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Polyline, Zone } from '../../shared/types.ts';
import { BUS_BAYS, buildBusPath, kerbOffsetFor, nearestRoadPoint, samplePath } from '../src/bus/path.ts';
import { RETURN_STOPS } from '../../shared/returnPoints.ts';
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
  it('Rose Bowl West Gate: the shuttle stands square in its bay outside the fence, not 5.5 m from the sign across the fence line', () => {
    const zone = load('rosebowl');
    const stop = RETURN_STOPS.rosebowl!.find((s) => s.id === 'return/rosebowl-west')!;
    const bay = BUS_BAYS[stop.id];
    const path = buildBusPath(stop.pos, zone.roads, 60, 70, undefined, bay);
    const at = samplePath(path, path.stopS);
    expect([at.x, at.z]).toEqual([-144.575, -5.25]);
    // facing north along the stadium's axis (yaw 0 = north, + = west), the doors (right-hand side) towards the stadium
    expect(at.yaw).toBeCloseTo(Math.atan2(0.1268, 0.9919), 6);
    // the 3 x 13 m bay of the brief: every corner of the 2.55 x 11 m bus is inside it
    const BAY: [number, number][] = [[-145.2, 1.4], [-142.3, 1.0], [-143.9, -11.9], [-146.9, -11.5]];
    const inside = (x: number, z: number): boolean => { let c = false; for (let i = 0, j = 3; i < 4; j = i++) if ((BAY[i][1] > z) !== (BAY[j][1] > z) && x < ((BAY[j][0] - BAY[i][0]) * (z - BAY[i][1])) / (BAY[j][1] - BAY[i][1]) + BAY[i][0]) c = !c; return c; };
    const fx = -Math.sin(at.yaw), fz = -Math.cos(at.yaw), rx = -fz, rz = fx;
    for (const [f, r] of [[5.5, 1.275], [5.5, -1.275], [-5.5, 1.275], [-5.5, -1.275]]) expect(inside(at.x + fx * f + rx * r, at.z + fz * f + rz * r), `corner ${f}/${r}`).toBe(true);
    // it halts 29 m from the sign, and nowhere on its run along the lane outside the fence does its middle come within
    // 9 m of whoever waits there (body: 7.7 m clear; it used to halt 5.5 m away, across the fence line)
    expect(Math.hypot(at.x - stop.pos[0], at.z - stop.pos[1])).toBeGreaterThan(25);
    for (let s = 0; s <= path.total; s += 0.5) { const p = samplePath(path, s); expect(Math.hypot(p.x - stop.pos[0], p.z - stop.pos[1]), `s=${s}`).toBeGreaterThan(9); }
    // straight through the bay; a usable run in and out; the sign and the landing keep facing the stop's own road
    expect(samplePath(path, path.stopS - 6).yaw).toBeCloseTo(at.yaw, 6);
    expect(samplePath(path, path.stopS + 6).yaw).toBeCloseTo(at.yaw, 6);
    expect(path.stopS).toBeGreaterThanOrEqual(29.9);
    expect(path.total - path.stopS).toBeGreaterThanOrEqual(29.9);
    for (let i = 1; i < path.points.length; i++) expect(path.cum[i]).toBeGreaterThan(path.cum[i - 1]);
    expect(path.toRoad).toEqual(buildBusPath(stop.pos, zone.roads, 10, 10).toRoad);
    // only that stop has a bay: every other stop keeps the kerb / plaza offset
    expect(Object.keys(BUS_BAYS)).toEqual(['return/rosebowl-west']);
    for (const other of RETURN_STOPS.rosebowl!) {
      if (other.id === stop.id) continue;
      const p = buildBusPath(other.pos, zone.roads, 60, 70, undefined, BUS_BAYS[other.id]), h = samplePath(p, p.stopS);
      expect(Math.hypot(h.x - other.pos[0], h.z - other.pos[1]), other.id).toBeCloseTo(kerbOffsetFor(nearestRoadPoint(other.pos, zone.roads)?.dist), 2);
    }
    // a bay without any road: straight in and out along its axis
    const lone = buildBusPath([0, 0], [], 40, 40, undefined, { pos: [20, 0], dir: [0, -2] }), mid = samplePath(lone, lone.stopS);
    expect([mid.x, mid.z, lone.stopS, lone.total]).toEqual([20, 0, 40, 80]);
    expect(mid.yaw).toBeCloseTo(0, 9);
  });
});
