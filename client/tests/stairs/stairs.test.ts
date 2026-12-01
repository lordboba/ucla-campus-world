// The stair abstraction (src/stairs): step count / rise maths, railing sides from OSM tags (and the documented
// defaults), landings, the walkable height function, rail collision, the plan's skip rules and the geometry builder.
import { describe, expect, it } from 'vitest';
import type { StairWay } from '../../../shared/types.ts';
import { addStair, buildStairMeshes } from '../../src/stairs/build.ts';
import { coveredWayIds, railSpecForFlight, railSpecs } from '../../src/stairs/adapter.ts';
import { coveredFraction, landmarkCoverBoxes, planStairs, skipReason } from '../../src/stairs/plan.ts';
import {
  DEFAULT_WIDTH, IDEAL_RISER, LANDING_DEPTH, MAX_RISERS_PER_FLIGHT, MIN_TREAD, layoutFlights, nosingAtS, resolveStair, stairHeightAtS,
} from '../../src/stairs/spec.ts';
import { RAIL_END_GAP, railSolids, stairSurfaceAt, StairIndex } from '../../src/stairs/surface.ts';
import { GeomBuilder } from '../../src/pois/geom.ts';
import { CollisionGrid } from '../../src/world/collision.ts';

/** A straight way along +x from (0,0) to (len,0); ground rises `rise` m from x=0 to x=len (flat beyond). */
const way = (tags: Record<string, string> = {}, len = 10, id = 'way/1'): StairWay => ({ id, zone: 'ucla', line: [[0, 0], [len, 0]], length: len, tags, connects: [1, 1] });
const slope = (rise: number, len = 10) => (x: number) => (Math.max(0, Math.min(len, x)) / len) * rise;
const spec = (tags: Record<string, string> = {}, rise = 2, len = 10) => resolveStair(way(tags, len), (x) => slope(rise, len)(x)).spec!;

describe('step count and rise', () => {
  it('derives the risers from the terrain rise at ~16 cm and marks it defaulted', () => {
    const s = spec({}, 1.6);
    expect(s.rise).toBeCloseTo(1.6, 5);
    expect(s.steps).toBe(Math.round(1.6 / IDEAL_RISER));
    expect(s.riser * s.steps).toBeCloseTo(s.rise, 6);
    expect(s.defaulted).toContain('steps');
    expect(s.y1 - s.y0).toBeCloseTo(1.6, 5);
  });
  it('uses step_count when it is plausible for the rise and run', () => {
    const s = spec({ step_count: '12' }, 2);
    expect(s.steps).toBe(12);
    expect(s.defaulted).not.toContain('steps');
  });
  it('rejects an implausible step_count (riser > 26 cm) and derives instead', () => {
    const s = spec({ step_count: '3' }, 2);
    expect(s.steps).toBe(Math.round(2 / IDEAL_RISER));
    expect(s.defaulted).toContain('steps');
  });
  it('never packs treads shallower than the minimum', () => {
    const s = spec({}, 2.4, 2.5);   // would want 15 risers on 2.5 m
    expect(s.tread).toBeGreaterThanOrEqual(MIN_TREAD - 1e-9);
  });
  it('orients bottom -> top by the terrain, else by incline, else as drawn', () => {
    const down = resolveStair(way({}), (x) => 2 - slope(2)(x)).spec!;
    expect(down.reversed).toBe(true);
    expect(down.run[0]).toEqual([10, 0]);
    expect(down.orientedBy).toBe('terrain');
    const flatDown = resolveStair(way({ incline: 'down' }), () => 0).spec!;
    expect([flatDown.reversed, flatDown.orientedBy]).toEqual([true, 'incline']);
    const flat = resolveStair(way({}), () => 0).spec!;
    expect([flat.reversed, flat.orientedBy]).toEqual([false, 'drawn']);
  });
  it('drops a "flight" steeper than any real stair (terrain step at a wall)', () => {
    const r = resolveStair(way({}, 1), (x) => (x > 0.5 ? 3 : 0));
    expect(r.spec).toBeNull();
    expect(r.reason).toMatch(/steeper/);
  });
});

describe('railings from OSM tags', () => {
  const sides = (s: ReturnType<typeof spec>) => [s.railing.left, s.railing.centre, s.railing.right];
  it('handrail=yes => both sides; handrail=no => none', () => {
    expect(sides(spec({ handrail: 'yes' }))).toEqual([true, false, true]);
    expect(spec({ handrail: 'yes' }).railing.source).toBe('yes');
    expect(sides(spec({ handrail: 'no' }))).toEqual([false, false, false]);
    expect(spec({ handrail: 'no' }).defaulted).not.toContain('railing');
  });
  it('handrail:left / :right / :center are used as tagged', () => {
    expect(sides(spec({ 'handrail:left': 'yes' }))).toEqual([true, false, false]);
    expect(sides(spec({ 'handrail:right': 'yes', 'handrail:left': 'no' }))).toEqual([false, false, true]);
    expect(sides(spec({ 'handrail:center': 'yes' }))).toEqual([false, true, false]);
    expect(sides(spec({ 'handrail:centre': 'yes', 'handrail:left': 'yes' }))).toEqual([true, true, false]);
    expect(spec({ 'handrail:left': 'yes' }).railing.source).toBe('sides');
  });
  it('left / right are relative to the way as drawn: swapped when the run is reversed', () => {
    const s = resolveStair(way({ 'handrail:left': 'yes' }), (x) => 2 - slope(2)(x)).spec!;  // drawn downhill
    expect(s.reversed).toBe(true);
    expect([s.railing.left, s.railing.right]).toEqual([false, true]);
  });
  it('untagged: both sides when more than 3 risers (defaulted), none for a short step', () => {
    const tall = spec({}, 1.0);
    expect([tall.railing.left, tall.railing.right, tall.railing.source]).toEqual([true, true, 'default']);
    expect(tall.defaulted).toContain('railing');
    const short = spec({}, 0.3);
    expect(short.steps).toBeLessThan(4);
    expect([short.railing.left, short.railing.right]).toEqual([false, false]);
  });
  it('a centre rail when wider than 4 m (defaulted part with handrail=yes)', () => {
    const wide = spec({ handrail: 'yes', width: '6' });
    expect(sides(wide)).toEqual([true, true, true]);
    expect(wide.defaulted).toContain('railing.centre');
    expect(spec({ handrail: 'yes' }).width).toBe(DEFAULT_WIDTH);
    expect(spec({ width: '5' }, 2).railing.centre).toBe(true);
  });
  it('rail style: timber on wood / unpaved steps, steel pipe otherwise', () => {
    expect(spec({ surface: 'wood', handrail: 'yes' }).railing.style).toBe('timber');
    expect(spec({ surface: 'concrete', handrail: 'yes' }).railing.style).toBe('pipe');
  });
  it('side ramp from ramp:bicycle=yes; ramp=separate is not drawn', () => {
    expect(spec({ 'ramp:bicycle': 'yes' }).ramp).toMatchObject({ kind: 'bicycle', side: 'right' });
    expect(spec({ ramp: 'separate' }).ramp).toBeNull();
    expect(spec({ tactile_paving: 'yes' }).tactile).toBe(true);
  });
});

describe('landings', () => {
  it('splits long flights into flights of at most 16 risers with landings', () => {
    const s = spec({}, 6, 20);  // ~38 risers
    expect(s.flights.length).toBe(Math.ceil(s.steps / MAX_RISERS_PER_FLIGHT));
    expect(s.landings.length).toBe(s.flights.length - 1);
    expect(s.flights.reduce((n, f) => n + f.risers, 0)).toBe(s.steps);
    for (const f of s.flights) expect(f.risers).toBeLessThanOrEqual(MAX_RISERS_PER_FLIGHT);
    for (const l of s.landings) expect(l.s1 - l.s0).toBeCloseTo(LANDING_DEPTH, 6);
    // contiguous along the run, ending at the top
    expect(s.flights[s.flights.length - 1].s1).toBeCloseTo(s.length, 6);
  });
  it('keeps a single flight when the run is too short for landings', () => {
    const l = layoutFlights(5, 20, 0, 0.16);
    expect(l.flights.length).toBe(1);
    expect(l.landings.length).toBe(0);
  });
});

describe('fitting to the terrain', () => {
  it('raises treads where the ground bulges above the straight pitch, keeping risers climbable and monotone', () => {
    // an S-shaped bank: steep in the middle, so the ground is above the straight line in the upper half
    const bulge = (x: number) => 3 * (1 - Math.cos((Math.PI * Math.max(0, Math.min(10, x))) / 10)) / 2 + (x > 5 ? 0.6 * Math.sin((Math.PI * (x - 5)) / 5) : 0);
    const s = resolveStair(way({}), (x) => bulge(x)).spec!;
    const cap = Math.max(s.riser, 0.2);
    s.treads.forEach((q, i) => expect(q.y).toBeGreaterThanOrEqual(Math.min(bulge((q.s0 + q.s1) / 2) + 0.039, s.y1, s.y0 + (i + 1) * cap) - 1e-9));
    expect(s.treads[0].y - s.y0).toBeLessThanOrEqual(cap + 1e-9);
    for (let i = 1; i < s.treads.length; i++) {
      expect(s.treads[i].y).toBeGreaterThanOrEqual(s.treads[i - 1].y);
      expect(s.treads[i].y - s.treads[i - 1].y).toBeLessThanOrEqual(Math.max(s.riser, 0.2) + 1e-9);
    }
    expect(s.treads[s.treads.length - 1].s1).toBeCloseTo(s.length, 6);
  });
  it('a cross slope / bump at the bottom never makes the first riser unclimbable (review: way/44674443)', () => {
    const r = resolveStair({ id: 'way/x', line: [[0, 0], [10, 0]], tags: {} }, (x, z) => 0.33 * x + 0.5 * z).spec!;
    const cap = Math.max(r.riser, 0.2);
    expect(r.treads[0].y - r.y0).toBeLessThanOrEqual(cap + 1e-9);
    for (let i = 1; i < r.treads.length; i++) expect(r.treads[i].y - r.treads[i - 1].y).toBeLessThanOrEqual(cap + 1e-9);
    expect(r.treads[r.treads.length - 1].y).toBeCloseTo(r.y1, 9);
  });
  it('rail prisms follow the bends of the line (review: chords cut corners)', () => {
    const r = resolveStair({ id: 'way/b', line: [[0, 0], [5, 0], [5, 5]], tags: { handrail: 'yes' } }, (x, z) => (x + z) * 0.2).spec!;
    const g = new CollisionGrid(4);
    for (const q of railSolids(r)) g.add(q.ring, undefined, q.bottom, q.top, 1);
    for (let k = 0.5; k < 9.5; k += 0.25) {
      const p = k < 5 ? { x: k, z: 0 } : { x: 5, z: k - 5 };
      const y = stairHeightAtS(r, k);
      expect(g.resolveCircle({ ...p }, 0.4, y), `blocked on the centre line at s=${k}`).toBe(false);
    }
  });
  it('on an even slope the treads keep the nominal even risers', () => {
    const s = spec({}, 2, 10);
    s.treads.forEach((q, i) => expect(q.y).toBeCloseTo(s.y0 + (i + 1) * s.riser, 6));
  });
});

describe('walkable height function', () => {
  it('climbs monotonically from the first riser to the top in even risers, level on landings', () => {
    const s = spec({}, 6, 20);
    let prev = -Infinity, maxStep = 0;
    for (let x = 0.01; x < s.length; x += 0.05) {
      const y = stairSurfaceAt(s, x, 0)!;
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
      if (prev > -Infinity) maxStep = Math.max(maxStep, y - prev);
      prev = y;
    }
    expect(maxStep).toBeLessThanOrEqual(Math.max(s.riser, 0.2) + 1e-6);
    expect(s.maxRiser).toBeLessThanOrEqual(Math.max(s.riser, 0.2) + 1e-6);
    expect(stairSurfaceAt(s, s.length - 0.01, 0)).toBeCloseTo(s.y1, 6);
    const l = s.landings[0];
    expect(stairSurfaceAt(s, (l.s0 + l.s1) / 2, 0)).toBeCloseTo(l.y, 6);
    expect(stairHeightAtS(s, l.s0 + 0.01)).toBeCloseTo(l.y, 6);
  });
  it('is only claimed on the flight: not beyond the ends, not beside it', () => {
    const s = spec({}, 2);
    expect(stairSurfaceAt(s, -0.3, 0)).toBeUndefined();
    expect(stairSurfaceAt(s, s.length + 0.3, 0)).toBeUndefined();
    expect(stairSurfaceAt(s, 5, s.width / 2 + 0.2)).toBeUndefined();
    expect(stairSurfaceAt(s, 5, s.width / 2 - 0.1)).toBeDefined();
  });
  it('the index returns the highest surface reachable from the feet height', () => {
    const idx = new StairIndex();
    const s = spec({}, 2);
    idx.add(s);
    const y = idx.surfaceAt(5, 0)!;
    expect(y).toBeCloseTo(stairHeightAtS(s, 5), 6);
    expect(idx.surfaceAt(5, 0, y - 2)).toBeUndefined();     // far below: overhead, not floor
    expect(idx.surfaceAt(5, 0, y - 0.1)).toBeCloseTo(y, 6);
    expect(idx.specAt(5, 0)).toBe(s);
  });
  it('a wheelchair-width side ramp is walked as a smooth slope', () => {
    const s = spec({ 'ramp:wheelchair': 'yes', width: '4' }, 2);
    const y = stairSurfaceAt(s, 5, s.width / 2 - 0.2)!;
    expect(y).toBeGreaterThan(s.y0 + s.rise * 0.4);
    expect(y).toBeLessThan(s.y0 + s.rise * 0.6);
  });
});

describe('rail collision', () => {
  it('rails block crossing the railed side but leave the open ends and unrailed sides free', () => {
    const s = spec({ 'handrail:left': 'yes' }, 2);
    const solids = railSolids(s);
    expect(solids.length).toBeGreaterThan(0);
    const g = new CollisionGrid(4);
    for (const r of solids) g.add(r.ring, undefined, r.bottom, r.top, 1);
    const y = stairHeightAtS(s, 5);
    // left of +x travel is -z (x east, z south): the rail line sits at z = -(width/2 - inset)
    const left = { x: 5, z: -s.width / 2 + 0.1 };
    expect(g.resolveCircle(left, 0.3, y)).toBe(true);
    const right = { x: 5, z: s.width / 2 - 0.1 };
    expect(g.resolveCircle(right, 0.3, y)).toBe(false);
    // the ends: no wall across the entry
    expect(g.resolveCircle({ x: 0.05, z: 0 }, 0.3, s.y0)).toBe(false);
    expect(g.resolveCircle({ x: s.length - 0.05, z: 0 }, 0.3, s.y1)).toBe(false);
    for (const r of solids) for (const p of r.ring) expect(p[0]).toBeGreaterThanOrEqual(RAIL_END_GAP - 1e-6);
    // rails stand over the nosing line
    expect(Math.max(...solids.map((r) => r.top))).toBeCloseTo(nosingAtS(s, s.length - RAIL_END_GAP) + 0.9, 1);
  });
  it('handrail=no => no solids', () => {
    expect(railSolids(spec({ handrail: 'no' }))).toEqual([]);
  });
});

describe('plan: what is built', () => {
  const lm = { slug: 'janss', zone: 'ucla' as const, buildingId: null, solids: [[-1, 11, -2, 2, 5] as [number, number, number, number, number]], ramps: [] };
  it('skips stairs inside buildings, indoor / underground ways and landmark-covered stairs', () => {
    const covers = landmarkCoverBoxes([lm], 'ucla');
    expect(coveredFraction(way().line, covers[0].boxes)).toBe(1);
    expect(skipReason(way(), covers)).toMatch(/landmark model janss/);
    expect(skipReason({ ...way(), buildingId: 'way/9' }, [])).toMatch(/inside building/);
    expect(skipReason(way({ tunnel: 'building_passage' }), [])).toMatch(/tunnel/);
    expect(skipReason(way({ layer: '-1' }), [])).toMatch(/below ground/);
    expect(skipReason(way(), [])).toBeUndefined();
    const d = planStairs({ stairs: [way(), way({}, 10, 'way/2')] }, 'ucla', slope(2), []);
    expect(d.map((x) => !!x.spec)).toEqual([true, true]);
  });
  it('building-bound landmarks cover only their ramps, not their solids', () => {
    const covers = landmarkCoverBoxes([{ ...lm, buildingId: 'way/5' }], 'ucla');
    expect(covers[0].boxes).toEqual([]);
  });
});

describe('geometry', () => {
  it('builds treads, rails and landings; railed flights cost more than bare ones; one mesh per chunk', () => {
    const ground = (x: number) => slope(4, 20)(x);
    const bare = new GeomBuilder(), railed = new GeomBuilder();
    addStair(bare, spec({ handrail: 'no' }, 4, 20), { ground });
    addStair(railed, spec({ handrail: 'yes' }, 4, 20), { ground });
    expect(bare.triangles).toBeGreaterThan(20);
    expect(railed.triangles).toBeGreaterThan(bare.triangles);
    expect(bare.pos.every(Number.isFinite)).toBe(true);
    const m = buildStairMeshes([spec({ handrail: 'yes' }, 4, 20), spec({}, 1, 10)], { ground });
    expect(m.meshes).toBe(1);
    expect(m.triangles).toBe(railed.triangles + (() => { const b = new GeomBuilder(); addStair(b, spec({}, 1, 10), { ground }); return b.triangles; })());
    m.dispose();
  });
  it('the phone preset drops the mid rail', () => {
    const ground = (x: number) => slope(4, 20)(x);
    const a = new GeomBuilder(), b = new GeomBuilder();
    addStair(a, spec({ handrail: 'yes' }, 4, 20), { ground });
    addStair(b, spec({ handrail: 'yes' }, 4, 20), { ground, phone: true });
    expect(b.triangles).toBeLessThan(a.triangles);
  });
});

describe('adapter onto the exterior layer flights (rails only)', () => {
  const flight = { line: [[0, 0], [10, 0]] as [number, number][], bottomY: 1, topY: 3, steps: 12, width: 3 };
  const w = (tags: Record<string, string>, line: [number, number][] = [[0, 0], [10, 0]]) => ({ id: 'way/7', zone: 'ucla' as const, line, length: 10, tags, connects: [1, 1] as [number, number] });
  it('makes a rails-only spec on THEIR geometry, sides from the OSM tags', () => {
    const s = railSpecForFlight(flight, w({ 'handrail:left': 'yes' }), 0)!;
    expect(s.railsOnly).toBe(true);
    expect([s.y0, s.y1, s.steps, s.width]).toEqual([1 + 0.04, 3 + 0.04, 12, 3].map((v, i) => (i < 2 ? expect.closeTo(v, 2) : v)));
    expect([s.railing.left, s.railing.right]).toEqual([true, false]);
    expect(s.defaulted).not.toContain('width');
  });
  it('swaps left / right when the OSM way runs opposite to the flight', () => {
    const s = railSpecForFlight(flight, w({ 'handrail:left': 'yes' }, [[10, 0], [0, 0]]), 0)!;
    expect([s.railing.left, s.railing.right]).toEqual([false, true]);
  });
  it('rails-only specs draw no treads; skipped / plug flights get nothing; covered ids exclude skipped stairs', () => {
    const a = new GeomBuilder(), b = new GeomBuilder();
    addStair(a, railSpecForFlight(flight, w({ handrail: 'no' }), 0)!, { ground: () => 0 });
    expect(a.triangles).toBe(0);
    addStair(b, railSpecForFlight(flight, w({ handrail: 'yes' }), 0)!, { ground: () => 0 });
    expect(b.triangles).toBeGreaterThan(0);
    expect(railSpecForFlight({ ...flight, skip: true }, w({}), 0)).toBeNull();
    expect([...coveredWayIds([{ id: 'st1', osm: ['way/7'], flights: [flight] }, { id: 'st2', osm: ['way/8'], flights: [{ ...flight, skip: true }] }])]).toEqual(['way/7']);
    expect(railSpecs([{ id: 'st1', osm: ['way/7'], flights: [flight, flight] }], [w({ handrail: 'yes' })])).toHaveLength(2);
  });
});
