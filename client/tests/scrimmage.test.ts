import { describe, expect, it } from 'vitest';
import { ballAt, PLAY_PERIOD, poseAt, scrimmageRoster, SNAP_AT, type ScrimmagePose } from '../src/rosebowl/scrimmage.ts';

const pose = (): ScrimmagePose => ({ u: 0, v: 0, dir: 0, speed: 0 });

describe('Game Day scrimmage', () => {
  const roster = scrimmageRoster();
  it('fields two full teams', () => {
    expect(roster.filter((p) => p.team === 'home')).toHaveLength(11);
    expect(roster.filter((p) => p.team === 'away')).toHaveLength(11);
  });
  it('loops without a jump and nobody outruns a sprinter', () => {
    for (const p of roster) {
      const a = poseAt(p, 0, pose()), b = poseAt(p, PLAY_PERIOD - 1e-6, pose());
      expect(Math.hypot(a.u - b.u, a.v - b.v)).toBeLessThan(0.05);
      for (let t = 0; t < PLAY_PERIOD; t += 0.1) expect(poseAt(p, t, pose()).speed).toBeLessThan(11);
    }
  });
  it('stays on the field (120 x 53 yd around a line 15 m behind midfield)', () => {
    for (const p of roster) for (let t = 0; t < PLAY_PERIOD; t += 0.25) {
      const q = poseAt(p, t, pose());
      expect(Math.abs(q.u - 15)).toBeLessThan(54);
      expect(Math.abs(q.v)).toBeLessThan(24);
    }
  });
  it('the ball goes from the quarterback to the receiver through the air', () => {
    expect(ballAt(roster, SNAP_AT, pose()).h).toBeLessThan(1.5);
    expect(ballAt(roster, SNAP_AT + 2.8, pose()).h).toBeGreaterThan(3);
    const wr = poseAt(roster.find((p) => p.role === 'WR1')!, SNAP_AT + 4, pose());
    expect(ballAt(roster, SNAP_AT + 4, pose()).u).toBeCloseTo(wr.u, 5);
  });
});
