import { describe, expect, it } from 'vitest';
import type { XZ } from '../../shared/types.ts';
import {
  bearingDeg, bearingToCompass, cellKey, closestTOnSegment, distSqToSegment, lerpAngle, lonLatToXZ, pointInPolygon, pointInRing,
  ringCentroid, ringSignedArea, segmentIntersectT, wrapAngle, xzToLonLat, yawToBearingDeg, mulberry32, hashString,
} from '../src/core/math.ts';

const square: XZ[] = [[0, 0], [10, 0], [10, 10], [0, 10]];

describe('polygon helpers', () => {
  it('signed area and centroid', () => {
    expect(ringSignedArea(square)).toBe(100);
    expect(ringSignedArea([...square].reverse())).toBe(-100);
    expect(ringCentroid(square)).toEqual([5, 5]);
    expect(ringCentroid([[1, 1], [1, 1]])).toEqual([1, 1]);
  });
  it('point in ring / polygon with holes', () => {
    expect(pointInRing(5, 5, square)).toBe(true);
    expect(pointInRing(11, 5, square)).toBe(false);
    expect(pointInRing(-0.01, 5, square)).toBe(false);
    const hole: XZ[] = [[4, 4], [6, 4], [6, 6], [4, 6]];
    expect(pointInPolygon(5, 5, square, [hole])).toBe(false);
    expect(pointInPolygon(2, 2, square, [hole])).toBe(true);
  });
  it('concave ring', () => {
    const L: XZ[] = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
    expect(pointInRing(2, 8, L)).toBe(true);
    expect(pointInRing(8, 8, L)).toBe(false);
  });
  it('segments', () => {
    expect(closestTOnSegment(5, 3, 0, 0, 10, 0)).toBeCloseTo(0.5);
    expect(closestTOnSegment(-5, 3, 0, 0, 10, 0)).toBe(0);
    expect(distSqToSegment(5, 3, 0, 0, 10, 0)).toBeCloseTo(9);
    expect(distSqToSegment(13, 4, 0, 0, 10, 0)).toBeCloseTo(25);
    expect(segmentIntersectT(0, 0, 10, 0, 5, -5, 5, 5)).toBeCloseTo(0.5);
    expect(segmentIntersectT(0, 0, 10, 0, 5, 1, 5, 5)).toBe(-1);
    expect(segmentIntersectT(0, 0, 10, 0, 0, 1, 10, 1)).toBe(-1);
  });
});

describe('angles and bearings', () => {
  it('wrap and lerp across the seam', () => {
    expect(wrapAngle(Math.PI * 3)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI * 2.5)).toBeCloseTo(-Math.PI / 2);
    expect(wrapAngle(lerpAngle(3.0, -3.0, 0.5))).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(0, 1, 0.25)).toBeCloseTo(0.25);
  });
  it('bearings: north is -z, east is +x', () => {
    expect(bearingDeg(0, 0, 0, -10)).toBeCloseTo(0);
    expect(bearingDeg(0, 0, 10, 0)).toBeCloseTo(90);
    expect(bearingDeg(0, 0, 0, 10)).toBeCloseTo(180);
    expect(bearingDeg(0, 0, -10, 0)).toBeCloseTo(270);
    expect(yawToBearingDeg(0)).toBeCloseTo(0);
    expect(yawToBearingDeg(Math.PI / 2)).toBeCloseTo(270); // positive yaw turns west
    expect(bearingToCompass(44)).toBe('NE');
    expect(bearingToCompass(359)).toBe('N');
  });
});

describe('projection', () => {
  const origin = { lat: 34.0689, lon: -118.4452 };
  it('matches the shared/types.ts formula and round-trips', () => {
    const [x, z] = lonLatToXZ(origin.lon + 0.01, origin.lat + 0.01, origin);
    expect(x).toBeCloseTo(0.01 * Math.cos((origin.lat * Math.PI) / 180) * 111320, 6);
    expect(z).toBeCloseTo(-0.01 * 110540, 6);
    expect(z).toBeLessThan(0); // north is -z
    const ll = xzToLonLat(x, z, origin);
    expect(ll.lon).toBeCloseTo(origin.lon + 0.01, 9);
    expect(ll.lat).toBeCloseTo(origin.lat + 0.01, 9);
  });
});

describe('determinism', () => {
  it('mulberry32 is reproducible and in [0,1)', () => {
    const a = mulberry32(42), b = mulberry32(42);
    for (let i = 0; i < 100; i++) { const v = a(); expect(v).toBe(b()); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); }
    expect(hashString('way/1')).not.toBe(hashString('way/2'));
  });
});

describe('cellKey', () => {
  it('gives distinct small-integer keys to distinct cells, negative coordinates included', () => {
    const seen = new Set<number>();
    for (const c of [-16384, -16383, -1000, -1, 0, 1, 1000, 16383]) {
      for (const d of [-16384, -16383, -1000, -1, 0, 1, 1000, 16383]) {
        const k = cellKey(c, d);
        expect(Number.isInteger(k) && k >= 0 && k < 2 ** 30, `${c},${d}`).toBe(true);
        seen.add(k);
      }
    }
    expect(seen.size).toBe(64);
  });
});
