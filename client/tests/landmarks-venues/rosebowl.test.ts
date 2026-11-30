import { describe, expect, it } from 'vitest';
import {
  FOOTBALL, ROSE_BOWL_BUILDING_ID, ROSE_BOWL_SECTION_COUNT, ROSE_BOWL_TRIANGLE_BUDGET, createRoseBowl, insideRoseBowl, isFieldGoalGood,
  judgeFieldGoal, roseBowl, roseBowlCoords, roseBowlInputFrom, roseBowlLayout, roseBowlPoint, roseBowlSectionAt, roseBowlSurfaceAt, sampleKick,
} from '../../src/landmarks/_venue_index.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { distToRing, pointInRing, YD } from '../../src/landmarks/_venue_math.ts';
import { QUALITIES, groupBox, boxInside, building, contractProblems, geometryHash, meshCount, pois, rosebowl, solidContaining } from './_data.ts';

const input = (q: QualityPreset = 'desktop') => roseBowlInputFrom(rosebowl.buildings, pois, q);
const footprint = building(rosebowl, ROSE_BOWL_BUILDING_ID).footprint;
const L = roseBowlLayout(input());
const surf = (x: number, z: number) => roseBowlSurfaceAt(L, x, z);

describe('Rose Bowl layout from real OSM geometry', () => {
  it('finds the stadium, the pitch and the mast POIs in the zone data', () => {
    const i = input();
    expect(i.buildings.map(b => b.id)).toEqual([ROSE_BOWL_BUILDING_ID]);
    expect(i.pois.some(p => p.kind === 'pitch')).toBe(true);
    expect(i.pois.filter(p => p.kind === 'mast').length).toBeGreaterThanOrEqual(4);
  });

  it('fits a plausible bowl: field outline inside rim, long axis roughly north-south', () => {
    expect(L.ao).toBeGreaterThan(95); expect(L.ao).toBeLessThan(118);
    expect(L.bo).toBeGreaterThan(118); expect(L.bo).toBeLessThan(140);
    expect(L.ai).toBeGreaterThan(40); expect(L.ai).toBeLessThan(60);
    expect(L.bi).toBeGreaterThan(60); expect(L.bi).toBeLessThan(80);
    expect(L.ni).toBeGreaterThan(2.5);          // the field-level outline is a rounded rectangle
    expect(L.no).toBeCloseTo(2, 1);             // the rim is an ellipse
    expect(Math.abs(L.frame.ux)).toBeGreaterThan(0.95);
    expect(L.rimY - L.fieldY).toBeCloseTo(20, 6);
    expect(L.fieldDepth).toBe(0);
  });

  it('keeps the outer wall on the real footprint (inside it, or within 6 m of its edge)', () => {
    let worst = 0;
    for (let i = 0; i < 360; i++) {
      // walk outwards along a ray until surfaceAt ends: that is the wall
      const a = (i / 360) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
      let r = 60;
      while (surf(L.frame.ox + dx * (r + 0.5), L.frame.oz + dz * (r + 0.5)) !== undefined) r += 0.5;
      const x = L.frame.ox + dx * r, z = L.frame.oz + dz * r;
      if (!pointInRing(x, z, footprint)) worst = Math.max(worst, distToRing(x, z, footprint));
    }
    expect(worst).toBeLessThan(6);
  });

  it('has 28 numbered sections in clockwise order', () => {
    expect(L.sections).toHaveLength(ROSE_BOWL_SECTION_COUNT);
    expect(L.sections.map(s => s.id)).toEqual(Array.from({ length: 28 }, (_, i) => String(i + 1)));
    // compass bearings advance clockwise (S -> W -> N -> E) by roughly 360/28 degrees per section
    let total = 0;
    for (let i = 0; i < 28; i++) {
      const d = (L.sections[(i + 1) % 28].angle - L.sections[i].angle + Math.PI * 4) % (Math.PI * 2);
      expect(d).toBeGreaterThan(0.08); expect(d).toBeLessThan(0.45);
      total += d;
    }
    expect(total).toBeCloseTo(Math.PI * 2, 6);
    expect(L.sections[0].gate[2]).toBeGreaterThan(L.frame.oz + 100);   // south end
    expect(L.sections[6].gate[0]).toBeLessThan(L.frame.ox - 80);       // west side
    expect(L.sections[13].gate[2]).toBeLessThan(L.frame.oz - 100);     // north end
    expect(L.sections[20].gate[0]).toBeGreaterThan(L.frame.ox + 80);   // east side
  });

  it('puts every entrance, seat and gate on a walkable surface inside the stadium', () => {
    for (const s of L.sections) {
      for (const [name, p] of [['entrance', s.entrance], ['seat', s.seatPos], ['gate', s.gate]] as const) {
        const y = surf(p[0], p[2]);
        expect(y, `${name} ${s.id}`).toBeDefined();
        expect(p[1], `${name} ${s.id}`).toBeCloseTo(y!, 6);
        expect(insideRoseBowl(L, p[0], p[2]), `${name} ${s.id}`).toBe(true);
        expect(pointInRing(p[0], p[2], footprint) || distToRing(p[0], p[2], footprint) < 2, `${name} ${s.id} in footprint`).toBe(true);
      }
      expect(s.seatPos[1]).toBeGreaterThan(L.fieldY + 1); expect(s.seatPos[1]).toBeLessThan(L.rimY);
      expect(s.entrance[1]).toBeGreaterThan(L.fieldY + 6); expect(s.entrance[1]).toBeLessThan(L.rimY);
      expect(s.gate[1]).toBeLessThan(1);
      expect(roseBowlSectionAt(L, s.seatPos[0], s.seatPos[2]).id).toBe(s.id);
      expect(roseBowlSectionAt(L, s.entrance[0], s.entrance[2]).id).toBe(s.id);
      expect(roseBowlSectionAt(L, s.gate[0], s.gate[2]).id).toBe(s.id);
    }
  });

  it('gives a continuous walk gate -> tunnel stairs -> portal -> seat level -> field (no ledge above 0.6 m)', () => {
    for (const s of L.sections) {
      let prev = surf(s.gate[0], s.gate[2])!;
      // up the tunnel: monotonic climb from the gate to the portal
      for (let i = 1; i <= 80; i++) {
        const t = i / 80, y = surf(s.gate[0] + (s.entrance[0] - s.gate[0]) * t, s.gate[2] + (s.entrance[2] - s.gate[2]) * t);
        expect(y, `tunnel ${s.id}`).toBeDefined();
        expect(y!).toBeGreaterThanOrEqual(prev - 0.15);     // the portal sits just below the top of the stairs
        expect(y! - prev).toBeLessThan(0.6);
        prev = y!;
      }
      // down the rake from the portal to midfield
      for (let i = 1; i <= 240; i++) {
        const t = i / 240, y = surf(s.entrance[0] + (L.frame.ox - s.entrance[0]) * t, s.entrance[2] + (L.frame.oz - s.entrance[2]) * t);
        expect(y, `rake ${s.id}`).toBeDefined();
        expect(y!).toBeLessThanOrEqual(prev + 1e-6);
        expect(prev - y!).toBeLessThan(0.6);
        prev = y!;
      }
      expect(prev).toBeCloseTo(L.fieldY, 6);
    }
  });

  it('surfaceAt rises monotonically up the stands from the field edge to the rim', () => {
    const step = (Math.PI * 2) / 28;
    for (let k = 0; k < 28; k++) for (const off of [0.08, 0.25, 0.75, 0.92]) {
      const phi = (k + off) * step;                                   // seat lines between the tunnels
      let prev = -Infinity;
      for (let i = 0; i <= 200; i++) {
        const p = roseBowlPoint(L, phi, (i / 200) * 0.999);
        expect(surf(p[0], p[2])).toBeCloseTo(p[1], 9);
        expect(p[1]).toBeGreaterThanOrEqual(prev - 1e-9);
        expect(p[1] - prev < 0.25 || i === 0).toBe(true);
        prev = p[1];
        const c = roseBowlCoords(L, p[0], p[2]);
        expect(c.t).toBeCloseTo((i / 200) * 0.999, 4);
        if (i > 0) expect(Math.abs(c.phi - phi)).toBeLessThan(1e-3);
      }
      expect(prev).toBeCloseTo(L.rimY, 6);
      expect(roseBowlPoint(L, phi, 0)[1]).toBeCloseTo(L.fieldY, 4);
      expect(roseBowlPoint(L, phi, 0.5)[1]).toBeCloseTo(L.fieldY + (0.5 / L.tRim) * 20, 3);
    }
    // on a tunnel line the rake is followed up to the portal, then the stairs lead down to the gate
    for (let k = 0; k < 28; k++) {
      const phi = (k + 0.5) * step, e = roseBowlCoords(L, L.sections[k].entrance[0], L.sections[k].entrance[2]);
      expect(Math.abs(e.phi - phi)).toBeLessThan(1e-3);
      let prev = -Infinity;
      for (let t = 0; t < e.t; t += 0.01) { const y = roseBowlPoint(L, phi, t)[1]; expect(y).toBeGreaterThanOrEqual(prev); prev = y; }
      prev = Infinity;
      for (let t = e.t + 0.05; t < 0.999; t += 0.01) { const y = roseBowlPoint(L, phi, t)[1]; expect(y).toBeLessThan(prev); prev = y; }
      expect(prev).toBeLessThan(1.2);
    }
    // straight rays from midfield end at the wall: no surface beyond it
    for (let a = 0; a < 360; a += 7) {
      let ended = false;
      for (let r = 0; r < 190; r += 0.5) {
        const y = surf(L.frame.ox + Math.sin(a) * r, L.frame.oz + Math.cos(a) * r);
        if (y === undefined) ended = true; else expect(ended, 'no surface beyond the wall').toBe(false);
      }
      expect(ended).toBe(true);
    }
    expect(surf(L.frame.ox, L.frame.oz)).toBeCloseTo(L.fieldY, 9);
    expect(surf(L.frame.ox + 400, L.frame.oz)).toBeUndefined();
  });

  it('is identical for every quality preset and deterministic', () => {
    const ref = JSON.stringify(L.sections);
    for (const q of QUALITIES) expect(JSON.stringify(roseBowlLayout(roseBowlInputFrom(rosebowl.buildings, pois, q)).sections)).toBe(ref);
  });

  it('falls back to a default bowl without any data', () => {
    const d = roseBowlLayout({ buildings: [], pois: [] });
    expect(d.sections).toHaveLength(28);
    for (const s of d.sections) expect(roseBowlSurfaceAt(d, s.seatPos[0], s.seatPos[2])).toBeCloseTo(s.seatPos[1], 6);
  });

  it('can sink the field below grade', () => {
    const sunk = roseBowlLayout(input(), { fieldDepth: 6 });
    expect(sunk.fieldY).toBeCloseTo(0.12 - 6, 9);
    expect(sunk.rimY).toBeCloseTo(sunk.fieldY + 20, 9);
    for (const s of sunk.sections) {
      expect(s.gate[1]).toBeLessThan(1); expect(s.gate[1]).toBeGreaterThan(0);
      expect(roseBowlSurfaceAt(sunk, s.entrance[0], s.entrance[2])).toBeCloseTo(s.entrance[1], 6);
    }
    const m = createRoseBowl(input(), { fieldDepth: 6 });
    expect(m.terrainCeilingAt(sunk.frame.ox, sunk.frame.oz)).toBeCloseTo(sunk.fieldY - 0.25, 9);
    expect(m.terrainCeilingAt(sunk.frame.ox + 400, 0)).toBeUndefined();
    m.dispose();
  });
});

describe('field-goal helpers', () => {
  const [north, south] = L.goalPosts;
  it('places regulation goal posts on the end lines of the mapped pitch', () => {
    expect(Math.hypot(north.base[0] - south.base[0], north.base[2] - south.base[2])).toBeCloseTo(120 * YD, 6);
    for (const g of [north, south]) {
      expect(g.crossbarY - L.fieldY).toBeCloseTo(3.048, 6);
      expect(g.halfWidth * 2).toBeCloseTo(5.6388, 6);
      expect(g.uprightTopY - g.crossbarY).toBeCloseTo(9.144, 6);
      expect(Math.hypot(g.left[0] - g.right[0], g.left[2] - g.right[2])).toBeCloseTo(FOOTBALL.uprightGap, 6);
      expect(Math.hypot(...g.axis)).toBeCloseTo(1, 9); expect(Math.hypot(...g.out)).toBeCloseTo(1, 9);
      expect(g.axis[0] * g.out[0] + g.axis[1] * g.out[1]).toBeCloseTo(0, 9);
    }
    expect(north.base[2]).toBeLessThan(south.base[2]);
    expect(north.out[1]).toBeLessThan(0); expect(south.out[1]).toBeGreaterThan(0);
    // the real pitch polygon's short edges are the end lines
    const pitch = pois.find(p => p.id === 'way/119369552')!.ring!;
    const mids = [0, 1, 2, 3].map(i => [(pitch[i][0] + pitch[(i + 1) % 4][0]) / 2, (pitch[i][1] + pitch[(i + 1) % 4][1]) / 2]);
    for (const g of [north, south]) expect(Math.min(...mids.map(m => Math.hypot(m[0] - g.base[0], m[1] - g.base[2])))).toBeLessThan(1);
  });

  /** A kick taken `yards` in front of the goal, `lateral` metres off centre, aimed straight at the goal plane. */
  const kick = (post: typeof north, yards: number, speed: number, elevDeg: number, lateral = 0, aimLateral = lateral) => {
    const d = yards * YD;
    const ox = post.base[0] - post.out[0] * d + post.axis[0] * lateral, oz = post.base[2] - post.out[1] * d + post.axis[1] * lateral;
    const tx = post.base[0] + post.axis[0] * aimLateral, tz = post.base[2] + post.axis[1] * aimLateral;
    const hx = tx - ox, hz = tz - oz, hl = Math.hypot(hx, hz), e = (elevDeg * Math.PI) / 180;
    return sampleKick([ox, L.fieldY, oz], [(hx / hl) * speed * Math.cos(e), speed * Math.sin(e), (hz / hl) * speed * Math.cos(e)], 1 / 60, 600, 9.81, L.fieldY - 1);
  };

  it('judges good, under, wide and short kicks at both ends', () => {
    for (const post of [north, south]) {
      const good = judgeFieldGoal(kick(post, 30, 24, 38), post);
      expect(good.good).toBe(true); expect(good.reason).toBe('good'); expect(good.crossed).toBe(true);
      expect(Math.abs(good.lateral)).toBeLessThan(0.05); expect(good.clearance).toBeGreaterThan(0);
      expect(isFieldGoalGood(kick(post, 30, 24, 38), post)).toBe(true);

      const under = judgeFieldGoal(kick(post, 30, 45, 5), post);
      expect(under.good).toBe(false); expect(under.reason).toBe('under'); expect(under.clearance).toBeLessThan(0);

      const left = judgeFieldGoal(kick(post, 30, 24, 38, 0, -4), post), right = judgeFieldGoal(kick(post, 30, 24, 38, 0, 4), post);
      expect(left.reason).toBe('wide-left'); expect(left.lateral).toBeCloseTo(-4, 1);
      expect(right.reason).toBe('wide-right'); expect(right.lateral).toBeCloseTo(4, 1);
      expect(left.good || right.good).toBe(false);

      const short = judgeFieldGoal(kick(post, 55, 14, 40), post);
      expect(short.good).toBe(false); expect(short.reason).toBe('short'); expect(short.crossed).toBe(false);
    }
  });

  it('treats the uprights as edges and extending upwards without limit', () => {
    const just = north.halfWidth - 0.05, out = north.halfWidth + 0.05;
    expect(isFieldGoalGood(kick(north, 25, 24, 38, just), north)).toBe(true);
    expect(isFieldGoalGood(kick(north, 25, 24, 38, out), north)).toBe(false);
    const moon = judgeFieldGoal(kick(north, 20, 30, 60), north);
    expect(moon.good).toBe(true);
    expect(moon.point![1]).toBeGreaterThan(north.uprightTopY);       // over the top of the uprights still counts
  });

  it('ignores balls coming from behind the goal, and needs at least two samples', () => {
    const fwd = kick(north, 30, 24, 38);
    expect(isFieldGoalGood([...fwd].reverse(), north)).toBe(false);
    expect(isFieldGoalGood([], north)).toBe(false);
    expect(isFieldGoalGood([fwd[0]], north)).toBe(false);
    // a kick towards the north goal never scores at the south goal
    expect(judgeFieldGoal(fwd, south).reason).toBe('short');
  });

  it('interpolates the crossing between coarse samples', () => {
    const b = north.base, o = north.out;
    const p0: [number, number, number] = [b[0] - o[0] * 10, north.crossbarY - 2, b[2] - o[1] * 10];
    const p1: [number, number, number] = [b[0] + o[0] * 10, north.crossbarY + 4, b[2] + o[1] * 10];
    const r = judgeFieldGoal([p0, p1], north);
    expect(r.crossed).toBe(true); expect(r.clearance).toBeCloseTo(1, 6); expect(r.lateral).toBeCloseTo(0, 6); expect(r.good).toBe(true);
  });
});

describe('Rose Bowl model', () => {
  it('stays within the triangle budget of every preset with few draw calls', () => {
    for (const q of QUALITIES) {
      const m = createRoseBowl(roseBowlInputFrom(rosebowl.buildings, pois, q));
      expect(m.stats.triangles, q).toBeLessThanOrEqual(ROSE_BOWL_TRIANGLE_BUDGET[q]);
      expect(m.stats.triangles, q).toBeGreaterThan(2000);
      expect(m.stats.lowTriangles, q).toBeLessThanOrEqual(400);
      expect(meshCount(m), q).toBeLessThanOrEqual(6);
      expect(contractProblems(m), q).toEqual([]);
      m.dispose();
    }
    expect(ROSE_BOWL_TRIANGLE_BUDGET.desktop).toBeLessThanOrEqual(40000);
  });

  it('is deterministic, fits the footprint and exposes the quest data', () => {
    const a = createRoseBowl(input()), b = createRoseBowl(input());
    expect(geometryHash(a)).toBe(geometryHash(b));
    expect(a.sections).toEqual(L.sections);
    expect(a.goalPosts).toEqual(L.goalPosts);
    expect(a.replaces).toEqual([ROSE_BOWL_BUILDING_ID]);
    // light masts are real OSM nodes up to ~14 m outside the mapped outline, hence the margin
    expect(boxInside(a, footprint, 20)).toBe(true);
    for (const s of a.solids) for (const p of s.ring) expect(pointInRing(p[0], p[1], footprint) || distToRing(p[0], p[1], footprint) < 20).toBe(true);
    // nothing solid stands on a seat, a portal or in a gate
    for (const s of a.sections) for (const p of [s.entrance, s.seatPos, s.gate]) expect(solidContaining(a.solids, p[0], p[1], p[2]), `section ${s.id}`).toBeUndefined();
    expect(a.surfaceAt!(a.plaque.pos[0], a.plaque.pos[2])).toBeUndefined();
    expect(solidContaining(a.solids, ...a.plaque.pos)).toBeUndefined();
    expect(a.grapplePoints.length).toBeGreaterThan(12);
    expect(a.surfaceAt!(L.sections[4].seatPos[0], L.sections[4].seatPos[2])).toBeCloseTo(L.sections[4].seatPos[1], 9);
    a.dispose(); b.dispose(); b.dispose();
  });

  it('animates flags in place and works as a plain LandmarkFactory', () => {
    const m = roseBowl(input('laptop'));
    expect(m.update).toBeTypeOf('function');
    const before = geometryHash(m);
    m.update!(0.016, 1.234);
    expect(geometryHash(m)).not.toBe(before);
    expect(m.id).toBe('rose-bowl');
    m.dispose();
  });
});

describe('rosebowl: gameplay data does not depend on the quality preset', () => {
  it('solids, plaque and surfaceAt agree between phone, laptop and desktop', () => {
    const ms = QUALITIES.map(q => createRoseBowl(roseBowlInputFrom(rosebowl.buildings, pois, q)));
    const ref = ms[2];
    const box = groupBox(ref);
    for (const m of ms) {
      expect(JSON.stringify(m.solids)).toBe(JSON.stringify(ref.solids));
      expect(m.plaque).toEqual(ref.plaque);
      expect(m.lodDistance).toBe(ref.lodDistance);
      for (let x = box.min.x - 5; x <= box.max.x + 5; x += 9.7) for (let z = box.min.z - 5; z <= box.max.z + 5; z += 9.7) expect(m.surfaceAt!(x, z)).toBe(ref.surfaceAt!(x, z));
    }
    for (const m of ms) m.dispose();
  });
});
