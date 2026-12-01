import { describe, expect, it } from 'vitest';
import {
  base64ToBytes, BestRunStore, BEST_RUN_KEY, bytesToBase64, decodeGhost, encodeGhost, formatDelta, formatRunTime, ghostCheckpointTimes, GhostRecorder, GHOST_LIMITS,
  medalFor, RunTimer, sampleGhost, startOwnGhostRace, startSharedGhostRace, type Checkpoint3, type GhostFrame,
} from '../../../shared/replay.ts';
import { MemoryStore } from './_data.ts';

/** A lively one-minute run: swinging arcs at up to ~35 m/s with grapple anchors changing every 2 s. */
function run(seconds: number, hz = 10): GhostFrame[] {
  const out: GhostFrame[] = [];
  for (let i = 0; i <= seconds * hz; i++) {
    const t = i / hz;
    const hooked = Math.floor(t / 2) % 2 === 0;
    out.push({
      pos: [30 * t + 12 * Math.sin(t * 1.3), 25 + 10 * Math.sin(t * 0.9), -8 * t + 20 * Math.cos(t * 0.7)],
      yaw: (t * 0.8) % (Math.PI * 2), anim: hooked ? 'swing' : 'fall',
      grapple: hooked ? [30 * Math.floor(t / 2) * 2 + 40, 60, -8 * t] : null,
    });
  }
  return out;
}

describe('base64', () => {
  it('round-trips every length and rejects junk', () => {
    for (let n = 0; n < 40; n++) {
      const b = new Uint8Array(n).map((_, i) => (i * 37 + n * 11) & 255);
      expect([...base64ToBytes(bytesToBase64(b))!]).toEqual([...b]);
    }
    expect(base64ToBytes('abc')).toBeNull();
    expect(base64ToBytes('ab$=')).toBeNull();
    expect(base64ToBytes('=abc')).toBeNull();
  });
});

describe('ghost encode / decode', () => {
  const frames = run(60);
  const text = encodeGhost(frames, 60_000);
  const g = decodeGhost(text)!;

  it('round-trips positions within 2 cm, yaw within 1 degree, anim and grapple state exactly; deterministic, under 10 kB per minute', () => {
    expect(encodeGhost(run(60), 60_000)).toBe(text);
    expect(text.length).toBeLessThan(GHOST_LIMITS.budgetBytesPerMinute);
    expect(text.length).toBeGreaterThan(4000);
    expect(g).not.toBeNull();
    expect(g.count).toBe(frames.length);
    expect(g.totalMs).toBe(60_000);
    let worst = 0, worstYaw = 0, worstAnchor = 0;
    frames.forEach((f, i) => {
      worst = Math.max(worst, Math.abs(g.x[i]! - f.pos[0]), Math.abs(g.y[i]! - f.pos[1]), Math.abs(g.z[i]! - f.pos[2]));
      let dy = Math.abs(g.yaw[i]! - f.yaw); if (dy > Math.PI) dy = Math.PI * 2 - dy;
      worstYaw = Math.max(worstYaw, dy);
      expect(g.hooked[i]).toBe(f.grapple ? 1 : 0);
      if (f.grapple) worstAnchor = Math.max(worstAnchor, Math.abs(g.gx[i]! - f.grapple[0]), Math.abs(g.gy[i]! - f.grapple[1]), Math.abs(g.gz[i]! - f.grapple[2]));
    });
    expect(worst).toBeLessThan(0.02);          // closed-loop quantisation: no drift over 600 samples
    expect(worstYaw).toBeLessThan((Math.PI / 180) * 1);
    expect(worstAnchor).toBeLessThan(0.25);
  });

  it('interpolates between samples (position lerp, shortest-arc yaw) and clamps at the ends', () => {
    const a = sampleGhost(g, 1000), b = sampleGhost(g, 1100), mid = sampleGhost(g, 1050);
    for (let k = 0; k < 3; k++) expect(mid.pos[k]).toBeCloseTo((a.pos[k]! + b.pos[k]!) / 2, 4);
    const wrap = decodeGhost(encodeGhost([{ pos: [0, 0, 0], yaw: 6.2 }, { pos: [1, 0, 0], yaw: 0.1 }], 100))!;
    const y = sampleGhost(wrap, 50).yaw;
    expect(Math.min(Math.abs(y - 6.2), Math.abs(y - (6.2 + 0.1 + 0.083) / 1))).toBeLessThan(0.2);   // goes through 2*pi, not back through pi
    expect(Math.abs(Math.sin(y))).toBeLessThan(0.2);
    expect(sampleGhost(g, -5).pos[0]).toBeCloseTo(g.x[0]!, 5);
    const end = sampleGhost(g, 9e9);
    expect(end.done).toBe(true);
    expect(end.pos[0]).toBeCloseTo(g.x[g.count - 1]!, 5);
    // reusing the output object allocates nothing new
    const out = sampleGhost(g, 500);
    expect(sampleGhost(g, 700, out)).toBe(out);
  });
});

describe('GhostRecorder', () => {
  it('samples at 10 Hz whatever the frame rate, and keeps the closing frame', () => {
    const rec = (fps: number): string => {
      const r = new GhostRecorder();
      for (let i = 0; i <= 3 * fps; i++) { const t = i / fps; r.push(t * 1000, { pos: [t * 20, 5, 0], yaw: 0, anim: 'run' }); }
      return r.finish(3000);
    };
    const a = decodeGhost(rec(60))!, b = decodeGhost(rec(144))!, c = decodeGhost(rec(23))!;
    expect(a.count).toBe(31);
    for (const g of [b, c]) for (let i = 0; i < 30; i++) expect(g.x[i]).toBeCloseTo(a.x[i]!, 1);
    const r = new GhostRecorder();
    r.push(0, { pos: [0, 0, 0], yaw: 0 }); r.push(160, { pos: [16, 0, 0], yaw: 0 });
    const g = decodeGhost(r.finish())!;
    expect(g.count).toBe(3);
    expect(g.x[1]).toBeCloseTo(10, 1);       // interpolated onto t = 100 ms
    expect(g.x[2]).toBeCloseTo(16, 1);       // the closing frame
  });
});

describe('checkpoints, splits, medals', () => {
  const cps: Checkpoint3[] = [0, 1, 2, 3].map((i) => ({ pos: [i * 100, 20, 0], radius: 8 }));
  const straight = (speed: number, seconds: number): GhostFrame[] => Array.from({ length: seconds * 10 + 1 }, (_, i) => ({ pos: [-20 + (speed * i) / 10, 20, 0] as [number, number, number], yaw: 0 }));

  it('ghostCheckpointTimes finds each crossing in order, swept between samples', () => {
    const g = decodeGhost(encodeGhost(straight(35, 10), 10_000))!;
    const t = ghostCheckpointTimes(g, cps);
    expect(t).toHaveLength(4);
    for (let i = 1; i < 4; i++) expect(t[i]! - t[i - 1]!).toBeGreaterThan(2500);
    expect(t[1]! - t[0]!).toBeLessThan(3100);
    // a ghost that skips ring 2 stops being counted there
    const skip = straight(35, 10).map((f) => (f.pos[0] > 150 && f.pos[0] < 250 ? { ...f, pos: [f.pos[0], 20, 60] as [number, number, number] } : f));
    expect(ghostCheckpointTimes(decodeGhost(encodeGhost(skip, 10_000))!, cps)).toHaveLength(2);
  });

  it('RunTimer starts at the first gate, reports splits with +/- deltas and freezes at the finish', () => {
    const timer = new RunTimer(cps, [0, 3000, 6000, 9000]);
    const got: { index: number; ms: number; delta: number | null }[] = [];
    for (let i = 0; i <= 700; i++) { const t = i * 16; got.push(...timer.update([-20 + 0.03 * t, 20, 0], 5000 + t)); }
    expect(got.map((s) => s.index)).toEqual([0, 1, 2, 3]);
    expect(got[0]).toMatchObject({ ms: 0, delta: null });
    expect(got[1]!.ms).toBeGreaterThan(3200); expect(got[1]!.ms).toBeLessThan(3500);
    expect(got[1]!.delta).toBe(got[1]!.ms - 3000);
    expect(timer.finished).toBe(true);
    expect(timer.elapsed(9e9)).toBe(timer.finishedMs);
    expect(timer.update([999, 20, 0], 9e9)).toHaveLength(0);
    timer.reset();
    expect(timer.started).toBe(false);
    // out of order: ring 2 before ring 1 does nothing
    timer.update([0, 20, 0], 0); timer.update([200, 80, 0], 10); timer.update([200, 20, 0], 20);
    expect(timer.next).toBe(1);
  });

  it('medals and formatting', () => {
    const m = { goldMs: 30_000, silverMs: 40_000, bronzeMs: 60_000 };
    expect([medalFor(30_000, m), medalFor(30_001, m), medalFor(59_000, m), medalFor(61_000, m), medalFor(NaN, m)]).toEqual(['gold', 'silver', 'bronze', 'finisher', 'finisher']);
    expect(formatRunTime(67_420)).toBe('1:07.42');
    expect(formatRunTime(-1)).toBe('--:--.--');
    expect(formatDelta(-300)).toBe('-0.30'); expect(formatDelta(1240)).toBe('+1.24');
  });
});

describe('BestRunStore + race flows', () => {
  const cps: Checkpoint3[] = [{ pos: [0, 0, 0], radius: 5 }, { pos: [100, 0, 0], radius: 5 }];
  const ghost = encodeGhost(Array.from({ length: 80 }, (_, i) => ({ pos: [-30 + i * 2, 0, 0] as [number, number, number], yaw: 0 })), 5000);

  it('keeps only improvements, persists versioned, survives corrupt and foreign data', () => {
    const mem = new MemoryStore();
    const s = new BestRunStore(mem);
    expect(s.submit({ courseId: 'c1', ms: 9000, splits: [0, 9000], medal: 'bronze', ghost, at: 1 })).toMatchObject({ improved: true, previous: null });
    expect(s.submit({ courseId: 'c1', ms: 9500, splits: [0, 9500], medal: 'bronze', at: 2 }).improved).toBe(false);
    expect(s.submit({ courseId: 'c1', ms: 8000, splits: [0, 8000], medal: 'silver', ghost: 'not a ghost', at: 3 }).previous!.ms).toBe(9000);
    const again = new BestRunStore(mem);
    expect(again.get('c1')).toMatchObject({ ms: 8000, medal: 'silver' });
    expect(again.get('c1')!.ghost).toBeUndefined();            // an undecodable ghost is never stored
    mem.setItem(BEST_RUN_KEY, JSON.stringify({ v: 999, runs: [{ courseId: 'x', ms: 1, splits: [] }] }));
    expect(new BestRunStore(mem).list()).toHaveLength(0);
    mem.setItem(BEST_RUN_KEY, '{oops');
    expect(new BestRunStore(mem).list()).toHaveLength(0);
    mem.setItem(BEST_RUN_KEY, JSON.stringify({ v: 1, runs: [{ courseId: 'ok', ms: 5000, splits: [0, 5000], ghost: 'zzz', medal: 'platinum' }, { courseId: '', ms: 5, splits: [] },
      { courseId: 'neg', ms: -1, splits: [] }, { courseId: 'nan', ms: 1e3, splits: [NaN] }, 7, null] }));
    const hostile = new BestRunStore(mem);
    expect(hostile.list().map((r) => r.courseId)).toEqual(['ok']);
    expect(hostile.get('ok')!.ghost).toBeUndefined(); expect(hostile.get('ok')!.medal).toBe('finisher');
    expect(new BestRunStore(null).submit({ courseId: 'm', ms: 5, splits: [], medal: 'gold', at: 0 }).improved).toBe(true);   // memory only
    // storage that throws on every access still works in memory
    const mem2 = new BestRunStore({ getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { /* nothing */ } });
    expect(mem2.submit({ courseId: 'x', ms: 1000, splits: [0, 1000], medal: 'gold', at: 1 }).improved).toBe(true);
    expect(mem2.submit({ courseId: 'x', ms: 1000, splits: [0, 1000], medal: 'gold', at: 2 }).improved).toBe(false);
    expect(mem2.submit({ courseId: 'x', ms: NaN, splits: [], medal: 'gold', at: 2 }).improved).toBe(false);
  });

  it('own-best race needs a stored ghost; shared race derives splits and the start offset from the ghost', () => {
    const s = new BestRunStore(new MemoryStore());
    expect(startOwnGhostRace(s, 'c1')).toBeNull();
    s.submit({ courseId: 'c1', ms: 5000, splits: [0, 5000], medal: 'gold', ghost, at: 1 });
    const own = startOwnGhostRace(s, 'c1')!;
    expect(own).toMatchObject({ source: 'own-best', ms: 5000, offsetMs: 0, splits: [0, 5000] });
    const shared = startSharedGhostRace(ghost, 'Ada', cps, 5000)!;
    expect(shared.source).toBe('shared');
    expect(shared.offsetMs).toBeGreaterThan(1000);             // the ghost needs a moment to reach the start gate
    expect(shared.splits[0]).toBe(0);
    expect(shared.splits[1]).toBeGreaterThan(4500);
    expect(startSharedGhostRace('garbage', 'x', cps)).toBeNull();
  });
});
