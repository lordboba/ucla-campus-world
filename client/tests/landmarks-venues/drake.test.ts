import { describe, expect, it } from 'vitest';
import {
  DRAKE_BUILDING_ID, DRAKE_LANES, createDrakeStadium, drakeInputFrom, drakeLayout, drakeStadium,
  drakeSurfaceAt, fitTrack, laneLength, standHeight, trackPoint,
} from '../../src/landmarks/_venue_index.ts';
import type { XZ } from '../../../shared/types.ts';
import { pointInRing } from '../../src/landmarks/_venue_math.ts';
import { boxInside, building, geometryHash, pois, presetDifferences, solidContaining, ucla, walkability } from './_data.ts';

const input = (q: 'desktop' | 'phone' = 'desktop') => drakeInputFrom(ucla.buildings, pois, q);
const footprint = building(ucla, DRAKE_BUILDING_ID).footprint;
const L = drakeLayout(input());
const T = L.track;

describe('Betsy & Rafer Johnson Track fitted to the real outline', () => {
  it('recovers the oval from the mapped ring, rejecting the sprint chutes', () => {
    expect(T.source).toBe('fit');
    expect(T.fitRms).toBeLessThan(0.3);
    expect(T.lanes).toBe(DRAKE_LANES);
    expect(T.outerRadius).toBeGreaterThan(50.5); expect(T.outerRadius).toBeLessThan(52.5);
    expect(T.straight).toBeGreaterThan(69); expect(T.straight).toBeLessThan(73);
    // centre of the oval sits in the middle of the mapped infield pitch (Marshall Field), axis north-south
    expect(T.frame.ox).toBeCloseTo(-393.2, 0); expect(T.frame.oz).toBeCloseTo(-109.2, 0);
    expect(Math.abs(T.frame.ux)).toBeGreaterThan(0.999);
  });

  it('fits a synthetic oval with chutes and falls back when there is nothing to fit', () => {
    const R = 47.5, half = 42, cx = 100, cz = -50, pts: XZ[] = [];
    for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI; pts.push([cx - R * Math.cos(a), cz + half + R * Math.sin(a)]); }
    pts.push([cx + R, cz - half - 30], [cx + R - 10, cz - half - 30]);            // chute on the east straight
    for (let i = 1; i <= 12; i++) { const a = (i / 12) * Math.PI; pts.push([cx + R * Math.cos(a), cz - half - R * Math.sin(a)]); }
    const t = fitTrack(pts);
    expect(t.source).toBe('fit');
    expect(t.outerRadius).toBeCloseTo(R, 1); expect(t.straight).toBeCloseTo(2 * half, 1);
    expect(t.frame.ox).toBeCloseTo(cx, 1); expect(t.frame.oz).toBeCloseTo(cz, 1);
    expect(laneLength(t, 1)).toBeCloseTo(400, 6);
    const d = fitTrack(null, [5, 6]);
    expect(d.source).toBe('default');
    expect(laneLength(d, 1)).toBeCloseTo(400, 1);                                  // standard 84.39 m / 36.5 m oval
    expect(d.frame.ox).toBe(5);
    expect(fitTrack([[0, 0], [1, 0], [1, 1]]).source).toBe('default');
  });
});

describe('Drake Stadium layout', () => {
  it('puts a deep walkable grandstand on the west (home-straight) side inside the footprint', () => {
    expect(L.standSide).toBe(-1);
    expect(L.standMaxDepth).toBeGreaterThan(30);
    const f = T.frame;
    let checked = 0;
    for (let i = 1; i < L.stations.length - 1; i++) {
      const st = L.stations[i];
      // the stand spans whole bays between stations; its end stations are vertical end walls
      if (st.depth < 6 || L.stations[i - 1].depth === 0 || L.stations[i + 1].depth === 0) continue;
      let prev = -Infinity;
      for (let d = 0.2; d < st.depth - 0.5; d += 0.5) {
        const u = -(L.standFront + d), x = f.x(u, st.v), z = f.z(u, st.v);
        const y = drakeSurfaceAt(L, x, z);
        expect(y, `station ${st.v} depth ${d}`).toBeDefined();
        expect(y!).toBeCloseTo(standHeight(d), 6);
        expect(y!).toBeGreaterThan(prev);
        expect(pointInRing(x, z, footprint)).toBe(true);
        prev = y!;
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
    expect(standHeight(L.standMaxDepth)).toBeGreaterThan(12);
    expect(standHeight(0)).toBeLessThan(0.5);                                      // one step up from the apron
    // the east side has no stand: field level right up to the footprint edge, nothing beyond
    expect(drakeSurfaceAt(L, f.x(T.outerRadius - 1, 0), f.z(T.outerRadius - 1, 0))).toBeCloseTo(L.fieldY, 9);
    expect(drakeSurfaceAt(L, f.x(T.outerRadius + 30, 0), f.z(T.outerRadius + 30, 0))).toBeUndefined();
    expect(drakeSurfaceAt(L, f.x(-200, 0), f.z(-200, 0))).toBeUndefined();
  });

  it('falls back to a default track and stand without any data', () => {
    const d = drakeLayout({ buildings: [], pois: [] });
    expect(d.track.source).toBe('default');
    expect(d.standMaxDepth).toBeGreaterThan(10);
    const m = createDrakeStadium({ quality: 'laptop', buildings: [], pois: [] });
    expect(m.surfaceAt!(0, 0)).toBeCloseTo(d.fieldY, 9);
    m.dispose();
  });
});

describe('Drake Stadium model', () => {
  it('is deterministic, stays on the footprint and never fences the track in', () => {
    const a = createDrakeStadium(input()), b = drakeStadium(input());
    expect(geometryHash(a)).toBe(geometryHash(b));
    expect(a.replaces).toEqual([DRAKE_BUILDING_ID]);
    expect(boxInside(a, footprint, 10)).toBe(true);                               // real light masts stand ~4 m outside
    for (let lane = 1; lane <= 9; lane += 4) for (let s = 0; s < 400; s += 5) {
      const p = trackPoint(T, lane, s);
      expect(solidContaining(a.solids, p[0], L.fieldY, p[1])).toBeUndefined();
    }
    // from the track straight up the stand: no solid in the way of the front rows
    const f = T.frame;
    for (let d = -6; d < 12; d += 0.5) {
      const u = -(L.standFront + d), x = f.x(u, 0), z = f.z(u, 0), y = a.surfaceAt!(x, z)!;
      expect(solidContaining(a.solids, x, y, z), `d=${d}`).toBeUndefined();
    }
    expect(solidContaining(a.solids, ...a.plaque.pos)).toBeUndefined();
    expect(a.update).toBeTypeOf('function');
    a.update!(0.016, 2);
    a.dispose(); b.dispose(); a.dispose();
  });

  it('nobody is walled in (flood fill over surfaceAt + solids, 0.6 m step limit) and gameplay data is the same on every preset', () => {
    const m = createDrakeStadium(input('phone'));
    const w = walkability(m, 30);
    expect(w.trapped).toBe(0);
    expect(w.unreachable).toBe(0);
    m.dispose();
    expect(presetDifferences((q) => createDrakeStadium(drakeInputFrom(ucla.buildings, pois, q)))).toEqual([]);
  }, 60000);
});
