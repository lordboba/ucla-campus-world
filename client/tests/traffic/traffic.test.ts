// Traffic signals: the deterministic cycle, where poles / heads / paint / signs go and which way they face, lamp switching.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SignalIntersection, StreetCrossing, StreetFurnitureFile } from '../../../shared/types.ts';
import { addPole, setLamp, type LampSlots } from '../../src/traffic/build.ts';
import { ALL_RED_S, CYCLE_S, GREEN_S, YELLOW_S, approachGroups, cycleTime, groupOfDir, lightAt, walkAt } from '../../src/traffic/cycle.ts';
import { placePedHeads, placePoles, placeSigns, placeStripes, rightOf } from '../../src/traffic/place.ts';
import { GeomBuilder } from '../../src/pois/geom.ts';

const cross: SignalIntersection = { id: 'signals/1', zone: 'ucla', center: [0, 0], nodes: [], approaches: [
  { dir: [1, 0], roadWidth: 10, roadId: 'way/1', inbound: true }, { dir: [0, 1], roadWidth: 8, roadId: 'way/2', inbound: true },
  { dir: [-1, 0], roadWidth: 10, roadId: 'way/1', inbound: true }, { dir: [0, -1], roadWidth: 8, roadId: 'way/2', inbound: false },
] };

describe('cycle', () => {
  it('groups approaches by axis', () => { expect(approachGroups(cross)).toEqual([0, 1, 0, 1]); });
  it('never shows green to both groups; all-red gaps between them; yellow before red', () => {
    for (let c = 0; c < CYCLE_S; c += 0.25) {
      const a = lightAt(0, c), b = lightAt(1, c);
      expect(a === 'green' && b === 'green').toBe(false);
      expect(a !== 'red' && b !== 'red').toBe(false);
    }
    expect(lightAt(0, GREEN_S - 0.1)).toBe('green');
    expect(lightAt(0, GREEN_S + 0.1)).toBe('yellow');
    expect(lightAt(0, GREEN_S + YELLOW_S + 0.1)).toBe('red');
    expect(lightAt(1, GREEN_S + YELLOW_S + 0.5)).toBe('red');                  // all-red gap
    expect(lightAt(1, GREEN_S + YELLOW_S + ALL_RED_S + 0.1)).toBe('green');
  });
  it('pedestrians crossing a road walk only while that road is red', () => {
    for (let c = 0; c < CYCLE_S; c += 0.25) for (const g of [0, 1]) if (walkAt(g, c) !== 'dont') expect(lightAt(g, c)).toBe('red');
    expect(groupOfDir(cross, [0.99, 0.1])).toBe(0);
  });
  it('is a deterministic function of the shared clock, offset per intersection', () => {
    expect(cycleTime('signals/1', 1000)).toBe(cycleTime('signals/1', 1000 + CYCLE_S));
    expect(cycleTime('signals/1', 1000)).not.toBe(cycleTime('signals/2', 1000));
  });
});

describe('placement', () => {
  it('one pole per INBOUND approach, on the right of the traffic it serves, head over the road facing the drivers', () => {
    const poles = placePoles(cross);
    expect(poles).toHaveLength(3);
    const east = poles.find((p) => p.approach === 0)!;
    // traffic from the east drives west (-x); its right is north (-z); the pole stands east of the centre, north of the road
    expect(east.pos[0]).toBeGreaterThan(4);
    expect(east.pos[1]).toBeLessThan(-5);
    expect(east.faces).toEqual([1, 0]);
    expect(Math.abs(east.head[1])).toBeLessThan(Math.abs(east.pos[1]));     // the arm reaches over the road
    expect(rightOf([0, -1])).toEqual([1, 0]);                              // walking north, right is east
  });
  it('pedestrian heads on both kerbs face across the road; zebra bars, lines, nothing when unmarked', () => {
    const c: StreetCrossing = { id: 'node/1', zone: 'ucla', pos: [0, 0], roadDir: [1, 0], roadWidth: 10, roadId: 'way/1', tags: { crossing: 'traffic_signals', 'crossing:markings': 'zebra' } };
    const h = placePedHeads(c);
    expect(h).toHaveLength(2);
    for (const q of h) expect(q.faces[1] * q.pos[1]).toBeLessThan(0);
    expect(placeStripes(c).length).toBeGreaterThanOrEqual(8);
    expect(placeStripes({ ...c, tags: { crossing: 'unmarked' } })).toEqual([]);
    expect(placeStripes({ ...c, tags: { crossing: 'uncontrolled', 'crossing:markings': 'lines' } })).toHaveLength(2);
    expect(placePedHeads({ ...c, tags: { crossing: 'uncontrolled' } })).toEqual([]);
  });
  it('a stop sign faces the drivers it addresses and stands on their right', () => {
    const [p] = placeSigns({ id: 'node/9', zone: 'ucla', kind: 'stop', pos: [0, 0], faces: [[0, 1]], roadWidth: 8, tags: {} });
    // drivers come from the south (+z) heading north: the sign faces south and stands east of the road
    expect(p.faces).toEqual([0, 1]);
    expect(p.pos[0]).toBeGreaterThan(4);
  });
});

describe('lamps', () => {
  it('switching a lamp rewrites only its own colours', () => {
    const b = new GeomBuilder(), l = new GeomBuilder(), slots: LampSlots = { start: [], lit: [] };
    const [r, , g] = addPole(b, l, slots, placePoles(cross)[0], () => 0);
    const geo = l.build(), col = geo.getAttribute('color').array as Float32Array;
    const before = Array.from(col);
    setLamp(col, slots, g, true);
    const s = slots.start[g] * 3;
    expect(col[s + 1]).toBeGreaterThan(0.9);
    expect(Array.from(col.slice(slots.start[r] * 3, slots.start[r] * 3 + 18))).toEqual(before.slice(slots.start[r] * 3, slots.start[r] * 3 + 18));
  });
});

describe('published street-furniture.json', () => {
  const f = JSON.parse(readFileSync(new URL('../../public/world/street-furniture.json', import.meta.url).pathname, 'utf8')) as StreetFurnitureFile;
  it('has the campus intersections with >= 2 approaches each, unit directions, crossings and signs', () => {
    const u = f.intersections.filter((i) => i.zone === 'ucla');
    expect(u.length).toBeGreaterThan(30);
    for (const i of u) { expect(i.approaches.length).toBeGreaterThanOrEqual(2); for (const a of i.approaches) expect(Math.hypot(a.dir[0], a.dir[1])).toBeCloseTo(1, 2); }
    expect(f.crossings.filter((c) => c.zone === 'ucla').length).toBeGreaterThan(300);
    expect(f.coverage.ucla['highway=traffic_signals']).toBe(80);
  });
});
