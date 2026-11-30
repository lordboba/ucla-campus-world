import { describe, expect, it } from 'vitest';
import {
  DRAKE_BUILDING_ID, DRAKE_LANES, DRAKE_TRACK_ID, DRAKE_TRIANGLE_BUDGET, createDrakeStadium, drakeInputFrom, drakeLayout, drakeStadium,
  drakeSurfaceAt, fitTrack, laneAt, laneLength, laneMeasureRadius, laneStagger, standHeight, trackPoint,
} from '../../src/landmarks/_venue_index.ts';
import type { XZ } from '../../../shared/types.ts';
import { pointInRing } from '../../src/landmarks/_venue_math.ts';
import { QUALITIES, groupBox, boxInside, building, contractProblems, geometryHash, meshCount, pois, solidContaining, ucla } from './_data.ts';

const input = (q = 'desktop' as const) => drakeInputFrom(ucla.buildings, pois, q);
const footprint = building(ucla, DRAKE_BUILDING_ID).footprint;
const ring = pois.find(p => p.id === DRAKE_TRACK_ID)!.ring!;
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

  it('lane 1 is a 400 m lap', () => {
    // geometry alone, with a textbook 1.22 m lane: nine lanes inside the fitted outer edge
    const raw = 2 * T.straight + 2 * Math.PI * (T.outerRadius - 9 * 1.22 + 0.3);
    expect(Math.abs(raw - 400)).toBeLessThan(5);
    // calibrated lane width keeps the lanes believable and makes lane 1 exact
    expect(T.laneWidth).toBeGreaterThan(1.05); expect(T.laneWidth).toBeLessThan(1.3);
    expect(laneLength(T, 1)).toBeCloseTo(400, 6);
    expect(T.innerRadius + T.lanes * T.laneWidth).toBeCloseTo(T.outerRadius, 9);
    for (let n = 2; n <= 9; n++) {
      expect(laneLength(T, n)).toBeGreaterThan(laneLength(T, n - 1));
      expect(laneStagger(T, n)).toBeCloseTo(2 * Math.PI * (laneMeasureRadius(T, n) - laneMeasureRadius(T, 1)), 9);
    }
    expect(laneStagger(T, 1)).toBe(0);
    expect(laneStagger(T, 2)).toBeGreaterThan(6.5); expect(laneStagger(T, 2)).toBeLessThan(7.5);
  });

  it('every lane lies on the real mapped track surface', () => {
    for (let lane = 1; lane <= 9; lane++) {
      const lap = laneLength(T, lane);
      for (let s = 0; s < lap; s += 2.5) {
        const p = trackPoint(T, lane, s);
        expect(pointInRing(p[0], p[1], ring), `lane ${lane} @ ${s}`).toBe(true);
        expect(pointInRing(p[0], p[1], footprint), `lane ${lane} @ ${s}`).toBe(true);
        expect(laneAt(T, p[0], p[1])).toBe(lane);
        expect(drakeSurfaceAt(L, p[0], p[1])).toBeCloseTo(L.fieldY, 9);
      }
    }
    expect(laneAt(T, T.frame.ox, T.frame.oz)).toBe(0);
  });

  it('trackPoint is an arc-length parametrisation that closes after one lap', () => {
    for (const lane of [1, 5, 9]) {
      const lap = laneLength(T, lane);
      const a = trackPoint(T, lane, 0), b = trackPoint(T, lane, lap), c = trackPoint(T, lane, -lap * 2);
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-6);
      expect(Math.hypot(a[0] - c[0], a[1] - c[1])).toBeLessThan(1e-6);
      let len = 0, prev = a;
      for (let s = 0.5; s <= lap + 1e-9; s += 0.5) {
        const p = trackPoint(T, lane, s);
        const d = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
        expect(d).toBeGreaterThan(0.499); expect(d).toBeLessThan(0.5001);
        len += d; prev = p;
      }
      expect(len).toBeGreaterThan(lap - 0.6); expect(len).toBeLessThanOrEqual(lap + 1e-6);
    }
    // the finish line is at the south end of the west straight, runners go counter-clockwise (south first)
    const f = trackPoint(T, 1, 0), g = trackPoint(T, 1, 20);
    expect(f[0]).toBeLessThan(T.frame.ox - 35); expect(f[1]).toBeGreaterThan(T.frame.oz + 30);
    expect(g[1]).toBeGreaterThan(f[1]); expect(g[0]).toBeGreaterThan(f[0]);
    const out: XZ = [0, 0];
    expect(trackPoint(T, 3, 123, out)).toBe(out);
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

  it('uses the mapped Marshall Field rectangle for the infield pitch', () => {
    expect(L.pitch.hu * 2).toBeGreaterThan(60); expect(L.pitch.hu * 2).toBeLessThan(66);
    expect(L.pitch.hv * 2).toBeGreaterThan(100); expect(L.pitch.hv * 2).toBeLessThan(110);
    expect(Math.hypot(L.pitch.cu, L.pitch.cv)).toBeLessThan(2);
  });

  it('is independent of the quality preset and works without any data', () => {
    for (const q of QUALITIES) expect(JSON.stringify(drakeLayout(drakeInputFrom(ucla.buildings, pois, q)).stations)).toBe(JSON.stringify(L.stations));
    const d = drakeLayout({ buildings: [], pois: [] });
    expect(d.track.source).toBe('default');
    expect(d.standMaxDepth).toBeGreaterThan(10);
    const m = createDrakeStadium({ quality: 'laptop', buildings: [], pois: [] });
    expect(contractProblems(m)).toEqual([]);
    expect(m.surfaceAt!(0, 0)).toBeCloseTo(d.fieldY, 9);
    m.dispose();
  });
});

describe('Drake Stadium model', () => {
  it('stays within budget on every preset', () => {
    for (const q of QUALITIES) {
      const m = createDrakeStadium(drakeInputFrom(ucla.buildings, pois, q));
      expect(m.stats.triangles, q).toBeLessThanOrEqual(DRAKE_TRIANGLE_BUDGET[q]);
      expect(m.stats.triangles, q).toBeGreaterThan(1200);
      expect(m.stats.lowTriangles, q).toBeLessThanOrEqual(300);
      expect(meshCount(m), q).toBeLessThanOrEqual(6);
      expect(contractProblems(m), q).toEqual([]);
      m.dispose();
    }
    expect(DRAKE_TRIANGLE_BUDGET.desktop).toBeLessThanOrEqual(20000);
  });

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
});

describe('drake: gameplay data does not depend on the quality preset', () => {
  it('solids, plaque and surfaceAt agree between phone, laptop and desktop', () => {
    const ms = QUALITIES.map(q => createDrakeStadium(drakeInputFrom(ucla.buildings, pois, q)));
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
