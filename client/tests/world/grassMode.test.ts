import { describe, expect, it } from 'vitest';
import { resolveQuality } from '../../src/perf/settings.ts';
import { grassMode } from '../../src/world/groundDetail.ts';

describe('?grass= : ground cover kind (words) next to the lawn grass density (numbers)', () => {
  it('words pick the kind of ground cover; anything else is the flat default', () => {
    expect(grassMode('')).toBe('flat');
    expect(grassMode('?grass=flat')).toBe('flat');
    expect(grassMode('?prof&grass=shells')).toBe('shells');
    expect(grassMode('?grass=clumps')).toBe('clumps');
    expect(grassMode('?grass=nope')).toBe('flat');
    expect(grassMode('?grass=0.5')).toBe('flat');
  });
  it('a word leaves the density alone; a number still sets it', () => {
    const base = resolveQuality({ search: '?q=desktop', storage: null }).settings.grassDensity;
    expect(resolveQuality({ search: '?q=desktop&grass=shells', storage: null }).settings.grassDensity).toBe(base);
    expect(resolveQuality({ search: '?q=desktop&grass=0.5', storage: null }).settings.grassDensity).toBe(0.5);
  });
});
