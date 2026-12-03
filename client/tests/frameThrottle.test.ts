// core/loop.ts FrameThrottle: the start screen's backdrop is drawn a few times a second while the features load.
import { describe, expect, it } from 'vitest';
import { FrameThrottle } from '../src/core/loop.ts';

describe('FrameThrottle', () => {
  it('draws the first tick, then at most once per interval', () => {
    const t = new FrameThrottle(250);
    const drawn: number[] = [];
    for (let k = 0; k < 60; k++) if (t.due(1 / 60, k * (1000 / 60)) !== null) drawn.push(k);
    // 1 s of 60 Hz ticks: frames 0, 15, 30, 45 (every 250 ms)
    expect(drawn).toEqual([0, 15, 30, 45]);
  });

  it('a drawn frame gets the dt of every tick since the last one', () => {
    const t = new FrameThrottle(250);
    expect(t.due(0.016, 0)).toBeCloseTo(0.016);
    let got: number | null = null;
    for (let k = 1; k <= 15; k++) got = t.due(1 / 60, k * (1000 / 60)) ?? got;
    expect(got).toBeCloseTo(15 / 60);
  });

  it('slow ticks (longer than the interval) each draw', () => {
    const t = new FrameThrottle(250);
    for (let k = 0; k < 5; k++) expect(t.due(0.3, k * 300)).toBeCloseTo(0.3);
  });

  it('reset: the next tick draws at once', () => {
    const t = new FrameThrottle(250);
    t.due(0.016, 1000);
    expect(t.due(0.016, 1016)).toBeNull();
    t.reset();
    expect(t.due(0.016, 1032)).toBeCloseTo(0.016);
  });
});
