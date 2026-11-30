import { describe, expect, it } from 'vitest';
import {
  BASEBALL, JACKIE_ROBINSON_TRIANGLE_BUDGET, baseballLayout, baseballSurfaceAt, createJackieRobinsonStadium, fenceDistance, jackieRobinsonStadium,
} from '../../src/landmarks/_venue_index.ts';
import type { Building, Poi, XZ } from '../../../shared/types.ts';
import { FT, pointInRing } from '../../src/landmarks/_venue_math.ts';
import { QUALITIES, groupBox, boxInside, contractProblems, geometryHash, meshCount, solidContaining } from './_data.ts';

const dist = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const HOME: XZ = [120, -340];

describe('regulation baseball geometry', () => {
  for (const [name, home, facing] of [['default', [0, 0], -Math.PI / 4], ['north', HOME, 0], ['odd', [-55.5, 12.25], 2.1]] as const) {
    it(`diamond dimensions (${name})`, () => {
      const L = baseballLayout(home as XZ, facing);
      const ninety = 90 * FT;
      expect(ninety).toBeCloseTo(27.432, 9);
      expect(dist(L.home, L.first)).toBeCloseTo(ninety, 9);
      expect(dist(L.first, L.second)).toBeCloseTo(ninety, 9);
      expect(dist(L.second, L.third)).toBeCloseTo(ninety, 9);
      expect(dist(L.third, L.home)).toBeCloseTo(ninety, 9);
      expect(dist(L.home, L.second)).toBeCloseTo(ninety * Math.SQRT2, 9);
      expect(dist(L.first, L.third)).toBeCloseTo(ninety * Math.SQRT2, 9);
      // pitcher's plate: 60 ft 6 in from the back point of home plate, on the home -> second line
      expect(dist(L.home, L.pitchersPlate)).toBeCloseTo(60.5 * FT, 9);
      expect(60.5 * FT).toBeCloseTo(18.4404, 9);
      expect(dist(L.home, L.pitchersPlate) + dist(L.pitchersPlate, L.second)).toBeCloseTo(dist(L.home, L.second), 9);
      expect(dist(L.mound, L.pitchersPlate)).toBeCloseTo(1.5 * FT, 9);
      // foul lines: 330 ft, at right angles, through first / third base
      expect(dist(L.home, L.foulPoleRight)).toBeCloseTo(330 * FT, 9);
      expect(dist(L.home, L.foulPoleLeft)).toBeCloseTo(330 * FT, 9);
      const r: XZ = [L.foulPoleRight[0] - L.home[0], L.foulPoleRight[1] - L.home[1]], l: XZ = [L.foulPoleLeft[0] - L.home[0], L.foulPoleLeft[1] - L.home[1]];
      expect(r[0] * l[0] + r[1] * l[1]).toBeCloseTo(0, 6);
      expect(dist(L.home, L.first) + dist(L.first, L.foulPoleRight)).toBeCloseTo(330 * FT, 9);
      expect(dist(L.home, L.third) + dist(L.third, L.foulPoleLeft)).toBeCloseTo(330 * FT, 9);
      // first base is on the batter's right when looking at centre field
      const fwd: XZ = [L.second[0] - L.home[0], L.second[1] - L.home[1]], f1: XZ = [L.first[0] - L.home[0], L.first[1] - L.home[1]];
      expect(fwd[0] * f1[1] - fwd[1] * f1[0]).toBeGreaterThan(0);       // +90 degrees clockwise seen from above (x east, z south)
      expect(Math.atan2(-fwd[0], -fwd[1])).toBeCloseTo(Math.atan2(Math.sin(facing), Math.cos(facing)), 9);
      expect(L.home).toEqual([home[0], home[1]]);
    });
  }

  it('outfield fence: 330 down the lines, 365 in the alleys, 395 to centre', () => {
    expect(fenceDistance(0) / FT).toBeCloseTo(395, 6);
    expect(fenceDistance(Math.PI / 4) / FT).toBeCloseTo(330, 6);
    expect(fenceDistance(-Math.PI / 4) / FT).toBeCloseTo(330, 6);
    expect(Math.abs(fenceDistance(Math.PI / 8) / FT - 365)).toBeLessThan(1);
    expect(fenceDistance(0.3)).toBeCloseTo(fenceDistance(-0.3), 12);
    let prev = Infinity;
    for (let a = 0; a <= Math.PI / 4 + 1e-9; a += 0.01) { expect(fenceDistance(a)).toBeLessThanOrEqual(prev); prev = fenceDistance(a); }
    const L = baseballLayout(HOME, 0);
    expect(L.markers.map(m => m.feet)).toEqual([330, 365, 395, 365, 330]);
    expect(dist(L.fence[0], L.foulPoleRight)).toBeLessThan(1e-9);
    expect(dist(L.fence[L.fence.length - 1], L.foulPoleLeft)).toBeLessThan(1e-9);
    for (const p of L.fence) { const d = dist(p, L.home); expect(d).toBeGreaterThanOrEqual(330 * FT - 1e-9); expect(d).toBeLessThanOrEqual(395 * FT + 1e-9); }
    // facing 0 = centre field due north of home plate
    expect(L.second[0]).toBeCloseTo(HOME[0], 9); expect(L.second[1]).toBeLessThan(HOME[1]);
    expect(L.first[0]).toBeGreaterThan(HOME[0]);
    expect(BASEBALL.basePath).toBeCloseTo(27.432, 9); expect(BASEBALL.moundDistance).toBeCloseTo(18.4404, 9); expect(BASEBALL.moundHeight).toBeCloseTo(0.254, 9);
  });

  it('surfaceAt: flat field, raised mound, raked stands behind the backstop, nothing beyond the fence', () => {
    const L = baseballLayout(HOME, 0);
    const at = (r: number, f: number) => baseballSurfaceAt(L, HOME[0] + r, HOME[1] - f);   // facing north: r east, f north
    expect(at(0, 0)).toBeCloseTo(L.fieldY, 9);
    expect(at(0, 100)).toBeCloseTo(L.fieldY, 9);
    expect(at(40, 60)).toBeCloseTo(L.fieldY, 9);
    expect(at(0, BASEBALL.moundCentre)).toBeCloseTo(L.fieldY + 0.254, 9);
    expect(at(0, BASEBALL.moundDistance)).toBeCloseTo(L.fieldY + 0.254, 9);          // the plate is on the mound's flat top
    expect(at(0, BASEBALL.moundCentre + BASEBALL.moundRadius + 0.01)).toBeCloseTo(L.fieldY, 9);
    expect(at(0, fenceDistance(0) - 1)).toBeCloseTo(L.fieldY, 9);
    expect(at(0, fenceDistance(0) + 1)).toBeUndefined();
    expect(at(0, -200)).toBeUndefined();
    for (const p of [L.first, L.second, L.third, L.pitchersPlate]) expect(baseballSurfaceAt(L, p[0], p[1])).toBeDefined();
    // straight back from home plate: field, then the stand rising monotonically, then nothing
    let prev = -Infinity, rows = 0;
    for (let d = BASEBALL.backstop + 0.1; d < BASEBALL.backstop + 12.9; d += 0.4) {
      const y = at(0, -d);
      expect(y).toBeDefined(); expect(y!).toBeGreaterThan(prev); prev = y!; rows++;
    }
    expect(rows).toBeGreaterThan(20);
    expect(prev).toBeGreaterThan(6);
    expect(at(0, -(BASEBALL.backstop - 0.5))).toBeCloseTo(L.fieldY, 9);
    // the stand follows both baselines symmetrically and ramps down to nothing at its ends
    for (const s of [10, 25, 40, 50]) {
      const o = 16 - 9 * (s / (330 * FT)) + 6, r = (s + o) * Math.SQRT1_2, f = (s - o) * Math.SQRT1_2;   // 6 m behind the wall
      const y = at(r, f);
      expect(y, `s=${s}`).toBeDefined();
      expect(at(-r, f)).toBeCloseTo(y!, 9);
      if (s <= 44) expect(y!).toBeCloseTo(1.3 + 6 * 0.45, 6); else expect(y!).toBeLessThan(1.3 + 6 * 0.45);
    }
    expect(at(60 * Math.SQRT1_2 + 12, 60 * Math.SQRT1_2 - 12)).toBeUndefined();     // beyond the end of the stand: open ground
    expect(L.fieldRing.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))).toBe(true);
    for (const p of L.fieldRing) expect(pointInRing(p[0], p[1], L.siteRing)).toBe(true);
  });
});

describe('Jackie Robinson Stadium model', () => {
  it('stays within budget on every preset (canvas-free under node)', () => {
    for (const q of QUALITIES) {
      const m = createJackieRobinsonStadium({ quality: q, home: HOME, facing: 0.6 });
      expect(m.stats.triangles, q).toBeLessThanOrEqual(JACKIE_ROBINSON_TRIANGLE_BUDGET[q]);
      expect(m.stats.triangles, q).toBeGreaterThan(700);
      expect(m.stats.lowTriangles, q).toBeLessThanOrEqual(300);
      expect(meshCount(m), q).toBeLessThanOrEqual(6);
      expect(contractProblems(m), q).toEqual([]);
      m.dispose();
    }
    expect(JACKIE_ROBINSON_TRIANGLE_BUDGET.desktop).toBeLessThanOrEqual(20000);
  });

  it('is deterministic, fits its generated site outline and honours an explicit site', () => {
    const a = createJackieRobinsonStadium({ quality: 'desktop', home: HOME, facing: 0.6 }), b = createJackieRobinsonStadium({ quality: 'desktop', home: HOME, facing: 0.6 });
    expect(geometryHash(a)).toBe(geometryHash(b));
    expect(boxInside(a, a.layout.siteRing, 5)).toBe(true);
    expect(a.layout.home).toEqual(HOME);
    const d = createJackieRobinsonStadium({ quality: 'phone' });
    expect(d.layout.home).toEqual([0, 0]);
    expect(d.layout.facing).toBeCloseTo(-Math.PI / 4, 9);                          // default: centre field to the north-east
    expect(d.layout.second[0]).toBeGreaterThan(0); expect(d.layout.second[1]).toBeLessThan(0);
    const custom = createJackieRobinsonStadium({ quality: 'phone', home: HOME, facing: 0, footprint: [[0, -500], [260, -500], [260, -300], [0, -300]], replaces: ['way/1'] });
    expect(custom.replaces).toEqual(['way/1']);
    a.dispose(); b.dispose(); d.dispose(); custom.dispose(); custom.dispose();
  });

  it('never fences the player in: bases, gates and the plaque are free of solids', () => {
    const m = createJackieRobinsonStadium({ quality: 'desktop', home: HOME, facing: 0 });
    const L = m.layout;
    for (const p of [L.home, L.first, L.second, L.third, L.pitchersPlate]) expect(solidContaining(m.solids, p[0], L.fieldY, p[1])).toBeUndefined();
    // a gate just past the end of each baseline stand (52 m down the line), 16 -> 7 m outside the foul line
    for (const s of [-1, 1]) {
      const along = 52 + 3.25, off = 16 - 9 * (along / (330 * FT));
      for (const o of [off - 1.5, off, off + 1.5]) {
        const r = s * (along + o) * Math.SQRT1_2, f = (along - o) * Math.SQRT1_2;
        expect(solidContaining(m.solids, HOME[0] + r, 0, HOME[1] - f), `gate side ${s} offset ${o}`).toBeUndefined();
      }
    }
    // but the outfield fence is solid
    const mid = L.fence[18];
    expect(solidContaining(m.solids, mid[0], 0.5, mid[1])).toBeDefined();
    expect(solidContaining(m.solids, ...m.plaque.pos)).toBeUndefined();
    expect(m.surfaceAt!(L.second[0], L.second[1])).toBeCloseTo(L.fieldY, 9);
    expect(m.grapplePoints.length).toBeGreaterThanOrEqual(10);
    m.update!(0.016, 3);
    m.dispose();
  });

  it('LandmarkFactory adapter resolves the site from POIs or a building', () => {
    const poi = (name: string, pos: XZ): Poi => ({ id: `synthetic/${name}`, kind: 'information', name, zone: 'ucla', pos });
    const m = jackieRobinsonStadium({ quality: 'phone', buildings: [], pois: [poi('Home Plate', [10, 20]), poi('Center Field', [10, -100])] }) as ReturnType<typeof createJackieRobinsonStadium>;
    expect(m.layout.home).toEqual([10, 20]);
    expect(m.layout.facing).toBeCloseTo(0, 9);
    expect(m.layout.second[1]).toBeLessThan(20);
    const bld: Building = { id: 'way/9', kind: 'stadium', footprint: [[-90, -90], [90, -90], [90, 90], [-90, 90]], height: 10, levels: 1, centroid: [0, 0], entrances: [[0, 90]] };
    const n = jackieRobinsonStadium({ quality: 'phone', buildings: [bld], pois: [] }) as ReturnType<typeof createJackieRobinsonStadium>;
    expect(n.replaces).toEqual(['way/9']);
    expect(pointInRing(0, 0, n.layout.fieldRing)).toBe(true);                       // park centred on the building
    const z = jackieRobinsonStadium({ quality: 'phone', buildings: [], pois: [] });
    expect(z.id).toBe('jackie-robinson-stadium');
    m.dispose(); n.dispose(); z.dispose();
  });
});

describe('baseball: gameplay data does not depend on the quality preset', () => {
  it('solids, plaque and surfaceAt agree between phone, laptop and desktop', () => {
    const ms = QUALITIES.map(q => createJackieRobinsonStadium({ quality: q, home: HOME, facing: 0.6 }));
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
