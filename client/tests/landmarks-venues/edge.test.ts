// Adversarial / degenerate-input tests for the sports venues (review pass): bad data must fall back to the
// defaults instead of throwing or leaking NaN into collision, and nobody may ever be walled in.
import { describe, expect, it } from 'vitest';
import type { Building, Poi, XZ } from '../../../shared/types.ts';
import type { LandmarkModel } from '../../src/landmarks/types.ts';
import { pointInRing, ringBBox } from '../../src/landmarks/_venue_math.ts';
import * as V from '../../src/landmarks/_venue_index.ts';
import { contractProblems, pois, rosebowl, ucla } from './_data.ts';

const mkB = (fp: XZ[], centroid: XZ = fp[0] ?? [0, 0]): Building => ({ ...rosebowl.buildings[0], id: 'test/b', footprint: fp, holes: [], centroid, entrances: [] });
const mkP = (kind: string, ring: XZ[] | undefined, pos: XZ, name?: string): Poi => ({ ...pois[0], id: `test/${kind}`, kind, ring, pos, name, tags: {} } as Poi);
const circle = (r: number, n: number): XZ[] => Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r] as XZ);
const nanRing: XZ[] = Array.from({ length: 20 }, () => [NaN, NaN] as XZ);

const FACTORIES = { roseBowl: V.roseBowl, drake: V.drakeStadium, pauley: V.pauleyPavilion, jackie: V.jackieRobinsonStadium } as const;
const BAD_INPUTS: Record<string, { buildings: Building[]; pois: Poi[] }> = {
  'nothing': { buildings: [], pois: [] },
  'triangle footprint': { buildings: [mkB([[0, 0], [10, 0], [0, 10]])], pois: [] },
  'empty footprint': { buildings: [mkB([])], pois: [] },
  'zero-area footprint': { buildings: [mkB(Array.from({ length: 12 }, () => [5, 5] as XZ))], pois: [] },
  'tiny footprint': { buildings: [mkB(circle(5, 20))], pois: [] },
  'NaN footprint': { buildings: [mkB(nanRing, [NaN, NaN])], pois: [] },
  'degenerate pitch + track': { buildings: [], pois: [mkP('pitch', [[3, 3], [3, 3], [3, 3], [3, 3]], [3, 3]), mkP('track', Array.from({ length: 20 }, () => [1, 1] as XZ), [1, 1])] },
  'NaN pois': { buildings: [], pois: [mkP('pitch', [[NaN, 3], [3, NaN], [3, 3], [3, 3]], [NaN, 3]), mkP('track', nanRing, [NaN, NaN]), mkP('mast', undefined, [NaN, NaN]), mkP('x', undefined, [NaN, NaN], 'Home Plate'), mkP('y', undefined, [1, NaN], 'center field')] },
  'wrong zone data': { buildings: ucla.buildings.slice(0, 3), pois: pois.slice(0, 60) },
};

describe('venues: degenerate inputs', () => {
  for (const [vn, factory] of Object.entries(FACTORIES)) for (const [name, inp] of Object.entries(BAD_INPUTS)) {
    it(`${vn} survives "${name}"`, () => {
      const m = factory({ quality: 'phone', ...inp });
      expect(contractProblems(m)).toEqual([]);
      const p = m.plaque.pos;
      for (let i = 0; i < 400; i++) {
        const s = m.surfaceAt?.(p[0] + ((i % 20) - 10) * 9, p[2] + (Math.floor(i / 20) - 10) * 9);
        if (s !== undefined) expect(Number.isFinite(s)).toBe(true);
      }
      for (const bad of [NaN, Infinity, -Infinity, 1e12]) expect(m.surfaceAt?.(bad, bad)).toBeUndefined();
      expect(m.surfaceAt?.(NaN, 0)).toBeUndefined();
      // update() tolerates any dt / time and dispose() is idempotent
      for (const [dt, t] of [[0, 0], [1e9, 1e12], [-5, -5], [1 / 60, 3]]) m.update?.(dt, t);
      const flagsFinite = (): boolean => {
        let ok = true;
        m.group.traverse(o => { const g = (o as { geometry?: { getAttribute(n: string): { array: ArrayLike<number> } } }).geometry; if (o.name === 'venue-flags' && g) { const a = g.getAttribute('position').array; for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) ok = false; } });
        return ok;
      };
      expect(flagsFinite()).toBe(true);
      m.dispose(); m.dispose();
      expect(m.group.children).toHaveLength(0);
    });
  }

  it('NaN footprints fall back to exactly the no-data model', () => {
    const none = { quality: 'phone' as const, buildings: [], pois: [] };
    const bad = { quality: 'phone' as const, buildings: [mkB(nanRing, [NaN, NaN])], pois: [] };
    expect(JSON.stringify(V.roseBowlLayout(bad).sections)).toBe(JSON.stringify(V.roseBowlLayout(none).sections));
    expect(JSON.stringify(V.drakeLayout(bad).track)).toBe(JSON.stringify(V.drakeLayout(none).track));
    expect(JSON.stringify(V.pauleyLayout(bad).outer)).toBe(JSON.stringify(V.pauleyLayout(none).outer));
    expect(JSON.stringify(V.baseballLayout([NaN, 1], NaN).first)).toBe(JSON.stringify(V.baseballLayout().first));
  });
});

describe('venues: helper edge cases', () => {
  const L = V.roseBowlLayout(V.roseBowlInputFrom(rosebowl.buildings, pois, 'phone'));
  const gp = L.goalPosts[1];
  const at = (d: number, lat: number, y: number): [number, number, number] => [gp.base[0] + gp.out[0] * d + gp.axis[0] * lat, y, gp.base[2] + gp.out[1] * d + gp.axis[1] * lat];

  it('field goal: empty, single, NaN and repeated samples', () => {
    expect(V.judgeFieldGoal([], gp).reason).toBe('short');
    expect(V.judgeFieldGoal([at(-1, 0, 6)], gp).reason).toBe('short');
    expect(V.isFieldGoalGood([[NaN, NaN, NaN], at(-1, 0, 6), [NaN, 1, 2]], gp)).toBe(false);
    // NaN samples in the stream are skipped, the real crossing still counts
    expect(V.judgeFieldGoal([at(-5, 0, 6), [NaN, NaN, NaN], at(-1, 0, 6), at(1, 0, 6)], gp).good).toBe(true);
    // zero dt: identical consecutive samples, then a crossing
    expect(V.judgeFieldGoal([at(-1, 0, 6), at(-1, 0, 6), at(0, 0, 6), at(0, 0, 6)], gp).good).toBe(true);
    // only the FIRST crossing counts: under the bar, back out, then over it -> still 'under'
    expect(V.judgeFieldGoal([at(-1, 0, 1), at(1, 0, 1), at(-1, 0, 6), at(1, 0, 6)], gp).reason).toBe('under');
    // crossbar height itself is not good (must clear it), a hair above is
    expect(V.judgeFieldGoal([at(-1, 0, gp.crossbarY), at(1, 0, gp.crossbarY)], gp).good).toBe(false);
    expect(V.judgeFieldGoal([at(-1, 0, gp.crossbarY + 0.01), at(1, 0, gp.crossbarY + 0.01)], gp).good).toBe(true);
    // one giant step (huge dt) that jumps the whole stadium is still interpolated on the plane
    const far = V.judgeFieldGoal([at(-400, 0, 6), at(400, 0, 6)], gp);
    expect(far.good).toBe(true); expect(Math.abs(far.lateral)).toBeLessThan(1e-6);
    // left / right are the kicker's: facing along `out`, `axis` is on the right hand (x east, z south, seen from above)
    for (const g of L.goalPosts) {
      expect(g.axis[0]).toBeCloseTo(-g.out[1], 12); expect(g.axis[1]).toBeCloseTo(g.out[0], 12);
      expect((g.right[0] - g.left[0]) * g.axis[0] + (g.right[2] - g.left[2]) * g.axis[1]).toBeCloseTo(2 * g.halfWidth, 9);
    }
    expect(L.goalPosts[0].axis[0]).toBeGreaterThan(0.9);   // kicking north: right is east
    expect(L.goalPosts[1].axis[0]).toBeLessThan(-0.9);     // kicking south: right is west
    // the two posts judge opposite directions
    expect(V.isFieldGoalGood([at(-1, 0, 6), at(1, 0, 6)], L.goalPosts[0])).toBe(false);
  });

  it('sampleKick is bounded and deterministic for odd arguments', () => {
    expect(V.sampleKick([0, 0, 0], [1, 10, 1], 0, 5)).toHaveLength(6);
    expect(V.sampleKick([0, 0, 0], [1, 10, 1], 0.1, -3)).toHaveLength(0);
    expect(V.sampleKick([0, 1, 0], [0, 0, 0], 1 / 30, Infinity, 9.81, 0).length).toBeLessThan(40);
    expect(V.sampleKick([0, 1, 0], [0, 0, 0], 1 / 30, Infinity).length).toBeLessThanOrEqual(20001);
    expect(V.sampleKick([1, 2, 3], [4, 5, 6])).toEqual(V.sampleKick([1, 2, 3], [4, 5, 6]));
    // a 45 m kick down the middle from the field is good, the same kick 12 m wide is not
    const from = at(-41, 0, L.fieldY), v = 23;
    const kick = V.sampleKick(from, [gp.out[0] * v * 0.78, v * 0.62, gp.out[1] * v * 0.78], 1 / 60, 600, 9.81, L.fieldY);
    expect(V.judgeFieldGoal(kick, gp).reason).toBe('good');
    const wide = V.sampleKick(at(-41, 12, L.fieldY), [gp.out[0] * v * 0.78, v * 0.62, gp.out[1] * v * 0.78], 1 / 60, 600, 9.81, L.fieldY);
    expect(V.judgeFieldGoal(wide, gp).reason).toBe('wide-right');
  });

  it('rose bowl queries never throw on wild coordinates', () => {
    for (const [x, z] of [[NaN, 0], [0, NaN], [Infinity, 0], [1e9, -1e9], [L.frame.ox, L.frame.oz]]) {
      expect(() => V.roseBowlSurfaceAt(L, x, z)).not.toThrow();
      expect(V.roseBowlSectionAt(L, x, z)).toBeDefined();
      expect(() => V.roseBowlCoords(L, x, z)).not.toThrow();
      expect(typeof V.insideRoseBowl(L, x, z)).toBe('boolean');
    }
    expect(V.insideRoseBowl(L, NaN, NaN)).toBe(false);
    expect(V.roseBowlSurfaceAt(L, L.frame.ox, L.frame.oz)).toBe(L.fieldY);
    for (const phi of [-100, 0, 1e6, NaN]) for (const t of [-1, 0, 0.5, 1, 5]) expect(() => V.roseBowlPoint(L, phi, t)).not.toThrow();
    // roseBowlPoint / roseBowlCoords round trip and section lookup agree with the section list
    for (const s of L.sections) {
      expect(V.roseBowlSectionAt(L, s.seatPos[0], s.seatPos[2]).id).toBe(s.id);
      expect(V.roseBowlSectionAt(L, s.entrance[0], s.entrance[2]).id).toBe(s.id);
      const c = V.roseBowlCoords(L, s.seatPos[0], s.seatPos[2]), p = V.roseBowlPoint(L, c.phi, c.t);
      expect(Math.hypot(p[0] - s.seatPos[0], p[2] - s.seatPos[2])).toBeLessThan(0.05);
    }
    for (const d of [NaN, -5, Infinity]) expect(V.roseBowlLayout({ buildings: [], pois: [] }, { fieldDepth: d }).fieldY).toBe(0.12);
    expect(V.roseBowlLayout({ buildings: [], pois: [] }, { fieldDepth: 1e6 }).fieldDepth).toBe(30);
  });

  it('track helpers: wrap-around, out-of-range lanes and NaN', () => {
    const T = V.drakeLayout(V.drakeInputFrom(ucla.buildings, pois, 'phone')).track;
    const lap = V.laneLength(T, 1);
    const a = V.trackPoint(T, 1, 37), b = V.trackPoint(T, 1, 37 + 5 * lap), c = V.trackPoint(T, 1, 37 - 3 * lap);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-6);
    expect(Math.hypot(a[0] - c[0], a[1] - c[1])).toBeLessThan(1e-6);
    expect(V.trackPoint(T, 1, NaN)).toEqual(V.trackPoint(T, 1, 0));
    expect(V.trackPoint(T, 1, 1e12).every(Number.isFinite)).toBe(true);
    for (let lane = 1; lane <= T.lanes; lane++) for (let s = 0; s < lap; s += 7.3) { const p = V.trackPoint(T, lane, s); expect(V.laneAt(T, p[0], p[1])).toBe(lane); }
    expect(V.laneAt(T, NaN, 0)).toBe(0);
    expect(V.laneAt(T, T.frame.ox, T.frame.oz)).toBe(0);
    expect(V.laneAt(T, 1e9, 0)).toBe(0);
    expect(V.laneStagger(T, 1)).toBe(0);
    for (let lane = 2; lane <= T.lanes; lane++) expect(V.laneStagger(T, lane)).toBeGreaterThan(V.laneStagger(T, lane - 1));
    for (const ring of [[], Array.from({ length: 20 }, () => [1, 1] as XZ), Array.from({ length: 20 }, (_, i) => [i, 2 * i] as XZ), nanRing, circle(60, 40)]) {
      const t = V.fitTrack(ring, [NaN, 3]);
      expect(t.source).toBe('default');
      expect(Number.isFinite(t.frame.ox + t.frame.oz + t.straight + t.innerRadius)).toBe(true);
    }
    expect(V.fitTrack(null, [0, 0], 0).lanes).toBe(1);
  });
});

/** Grid flood fill with a 0.6 m step-up limit: every free cell must be able to walk out of the venue, and be reachable from outside. */
function walkability(m: LandmarkModel, pad: number, cell = 1): { trapped: number; unreachable: number; free: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const boxes = m.solids.map(s => ringBBox(s.ring));
  for (const b of boxes) { minX = Math.min(minX, b.minX); maxX = Math.max(maxX, b.maxX); minZ = Math.min(minZ, b.minZ); maxZ = Math.max(maxZ, b.maxZ); }
  minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
  const nx = Math.ceil((maxX - minX) / cell), nz = Math.ceil((maxZ - minZ) / cell);
  const H = new Float32Array(nx * nz), blocked = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = minX + (i + 0.5) * cell, z = minZ + (j + 0.5) * cell, k = j * nx + i, y = m.surfaceAt?.(x, z) ?? 0;
    H[k] = y;
    for (const [ox, oz] of [[0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]]) {
      const px = x + ox, pz = z + oz;
      for (let q = 0; q < m.solids.length && !blocked[k]; q++) {
        const b = boxes[q], s = m.solids[q];
        if (px < b.minX || px > b.maxX || pz < b.minZ || pz > b.maxZ) continue;
        if (y + 1 > s.bottom && y + 0.2 < s.top && pointInRing(px, pz, s.ring)) blocked[k] = 1;
      }
    }
  }
  const bfs = (reverse: boolean): Uint8Array => {
    const seen = new Uint8Array(nx * nz), q: number[] = [];
    for (let k = 0; k < nx * nz; k++) { const i = k % nx, j = (k - i) / nx; if ((i === 0 || j === 0 || i === nx - 1 || j === nz - 1) && !blocked[k]) { seen[k] = 1; q.push(k); } }
    while (q.length) {
      const k = q.pop()!, i = k % nx, j = (k - i) / nx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        const n = b * nx + a;
        if (seen[n] || blocked[n] || (reverse ? H[k] - H[n] : H[n] - H[k]) > 0.6) continue;
        seen[n] = 1; q.push(n);
      }
    }
    return seen;
  };
  const fwd = bfs(false), rev = bfs(true);
  let trapped = 0, unreachable = 0, free = 0;
  for (let k = 0; k < nx * nz; k++) { if (blocked[k]) continue; free++; if (!rev[k]) trapped++; if (!fwd[k]) unreachable++; }
  return { trapped, unreachable, free };
}

describe('venues: nobody is ever walled in (flood fill over surfaceAt + solids, 0.6 m step limit)', () => {
  it('Rose Bowl: every free cell can walk out and can be walked to, at grade and sunk', () => {
    const input = V.roseBowlInputFrom(rosebowl.buildings, pois, 'phone');
    for (const fieldDepth of [0, 6]) {
      const m = V.createRoseBowl(input, { fieldDepth });
      const w = walkability(m, 12);
      expect(w.free).toBeGreaterThan(50000);
      expect(w.trapped).toBe(0);
      expect(w.unreachable).toBe(0);
      m.dispose();
    }
  }, 60000);
  it('Drake and Jackie Robinson: no traps, everything reachable', () => {
    for (const m of [V.createDrakeStadium(V.drakeInputFrom(ucla.buildings, pois, 'phone')), V.createJackieRobinsonStadium({ quality: 'phone' })]) {
      const w = walkability(m, 30);
      expect(w.trapped, m.id).toBe(0);
      expect(w.unreachable, m.id).toBe(0);
      m.dispose();
    }
  }, 60000);
  it('Pauley: the shell blocks at ground level, but its roofs are never a trap', () => {
    const m = V.createPauleyPavilion(V.pauleyInputFrom(ucla.buildings, pois, 'phone'));
    const w = walkability(m, 12);
    expect(w.trapped).toBe(0);             // anyone standing on a roof can walk / drop off
    expect(w.unreachable).toBeGreaterThan(1000); // the roofs need a grapple (by design)
    m.dispose();
  });
});
