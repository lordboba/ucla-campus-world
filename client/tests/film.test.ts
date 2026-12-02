import { describe, expect, it } from 'vitest';
import { anchorOf, ease, sampleKeys, type FilmKey } from '../src/debug/film.ts';

const keys: FilmKey[] = [
  { t: 0, pos: [0, 10, 0], at: [0, 0, 0], fov: 40 },
  { t: 2, pos: [10, 10, 0], at: [0, 0, 0], fov: 60 },
  { t: 4, pos: [20, 20, 0], at: [5, 0, 0] },
];

describe('film camera', () => {
  it('passes through the first and last keys', () => {
    expect(sampleKeys(keys, 0).pos).toEqual([0, 10, 0]);
    expect(sampleKeys(keys, 4).pos).toEqual([20, 20, 0]);
    expect(sampleKeys(keys, 99).at).toEqual([5, 0, 0]);
  });
  it('moves without jumps between frames', () => {
    let prev = sampleKeys(keys, 0).pos;
    for (let t = 1 / 30; t <= 4; t += 1 / 30) {
      const p = sampleKeys(keys, t).pos;
      expect(Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2])).toBeLessThan(1);
      prev = p;
    }
  });
  it('eases in and out', () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.1)).toBeLessThan(0.1);
  });
  it('finds anchors by building, path or area name', () => {
    const zone = {
      buildings: [{ name: 'Royce Hall', centroid: [1, 2] }],
      paths: [{ name: 'Janss Steps', points: [[0, 0], [4, 0]] }, { name: 'Janss Steps', points: [[0, 2], [4, 2]] }],
      areas: [{ name: 'Lawn', ring: [[0, 0], [2, 0], [2, 2], [0, 2]] }],
    } as unknown as Parameters<typeof anchorOf>[0];
    expect(anchorOf(zone, 'Royce Hall')).toEqual([1, 2]);
    expect(anchorOf(zone, 'Janss Steps')).toEqual([2, 1]);
    expect(anchorOf(zone, 'Lawn')).toEqual([1, 1]);
    expect(() => anchorOf(zone, 'Nowhere')).toThrow();
  });
});
