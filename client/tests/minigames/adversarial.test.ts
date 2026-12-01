// Adversarial review tests: degenerate inputs, fuzzing, hostile payloads, long sweeps over seeds.
import { describe, expect, it } from 'vitest';
import {
  buildTunnelGraph, dashBot, dashCourse, DERBY, DERBY_MAX_SCORE, DerbyGame, FIELD_GOAL_MAX_SCORE, FieldGoalGame, FREE_THROW, FREE_THROW_MAX_SCORE, FreeThrowGame,
  generateDash, generateHunt, idealShotInput, makePitch, minPlausibleMs, mulberry32, resolveSwing, ScavengerHunt, simulateBattedBall, simulateShot, TunnelDash, validateRun,
  type TrialCourse,
} from '../../../shared/minigames.ts';
import {
  base64ToBytes, bytesToBase64, decodeGhost, encodeGhost, ghostCheckpointTimes, GHOST_LIMITS, GhostRecorder, RunTimer, sampleGhost, type GhostFrame,
} from '../../../shared/replay.ts';
import type { FactFile, TunnelFile } from '../../../shared/types.ts';
import { world } from './_data.ts';

const finite = (...v: number[]): boolean => v.every(Number.isFinite);

describe('adversarial: free throw', () => {
  it('degenerate spots (under the hoop, NaN, non-finite speed) never produce NaN; junk power / aim is neutral', () => {
    for (const spot of [{ x: 0, z: 0 }, { x: NaN, z: 4 }, { x: 0, z: 4, vx: Infinity }]) {
      const s = simulateShot(spot, 0.5, 0);
      expect(finite(s.resolveT, s.duration)).toBe(true);
      for (let k = 0; k < s.path.length; k++) expect(Number.isFinite(s.path[k]!)).toBe(true);
      const ideal = idealShotInput(spot);
      expect(finite(ideal.power, ideal.aim)).toBe(true);
    }
    expect(simulateShot({ x: 0, z: 4.19 }, NaN, Infinity).made).toBe(true);        // junk = neutral (power 0.5, aim 0)
  });
  it('game: zero / negative / NaN / huge dt, shooting before start and after the buzzer; score never beats the bound', () => {
    const g = new FreeThrowGame(5);
    expect(g.shoot(0.5, 0)).toBeNull();
    g.update(1);
    expect(g.t).toBe(0);
    g.start();
    for (const dt of [0, -1, NaN, Infinity]) { g.update(dt); expect(g.t).toBe(0); }
    let guard = 0;
    while (!g.done && guard++ < 2000) {
      if (g.canShoot) { const i = idealShotInput(g.spot); g.shoot(i.power, i.aim); }
      g.update(1e6);                                     // clamped to 0.25 s per call
    }
    expect(g.done).toBe(true);
    expect(g.shoot(0.5, 0)).toBeNull();
    expect(g.score).toBeLessThanOrEqual(FREE_THROW_MAX_SCORE);
    expect(g.made).toBeLessThanOrEqual(g.shots);
    expect(g.t).toBeGreaterThanOrEqual(FREE_THROW.durationS);
    expect(g.result().completed).toBe(true);
  });
});

describe('adversarial: derby', () => {
  it('fuzz swings: finite results, home runs only fair and over the wall, junk input is a whiff', () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 800; i++) {
      const p = makePitch(Math.floor(rng() * 12) - 1, rng);
      expect(finite(p.T, p.cx, p.cy, p.speed)).toBe(true);
      const c = resolveSwing(p, p.T + (rng() - 0.5) * 0.4, p.cx + (rng() - 0.5) * 0.8, p.cy + (rng() - 0.5) * 0.8);
      if (!c) continue;
      expect(c.quality).toBeGreaterThanOrEqual(0); expect(c.quality).toBeLessThanOrEqual(1);
      const b = simulateBattedBall(c);
      expect(finite(b.distanceM, b.landX, b.landZ, b.apexM)).toBe(true);
      for (let k = 0; k < b.path.length; k++) expect(Number.isFinite(b.path[k]!)).toBe(true);
      if (b.kind === 'home-run') { expect(Math.abs(c.sprayDeg)).toBeLessThanOrEqual(DERBY.fairDeg); expect(b.wallClearM).toBeGreaterThanOrEqual(0); }
    }
    const p = makePitch(0, mulberry32(1));
    expect(resolveSwing(p, p.T, Infinity, 0)).toBeNull();
  });
  it('game with junk dt and spammed swings always finishes after exactly 10 pitches', () => {
    const g = new DerbyGame(3);
    g.swing(); g.update(1);
    expect(g.phase).toBe('idle');
    g.start();
    for (const dt of [0, -5, NaN, Infinity]) g.update(dt);
    let guard = 0, landed = 0, takes = 0;
    while (!g.done && guard++ < 5000) {
      g.setBat(NaN, Infinity);
      g.swing(); g.swing();
      for (const e of g.update(1e9)) { if (e.kind === 'landed') landed++; if (e.kind === 'take') takes++; }
    }
    expect(g.done).toBe(true);
    expect(g.index).toBe(DERBY.pitches);
    expect(finite(g.batX, g.batY, g.score)).toBe(true);
    expect(landed + takes).toBe(DERBY.pitches);
    expect(g.score).toBeLessThanOrEqual(DERBY_MAX_SCORE);
  });
});

describe('adversarial: field goal', () => {
  it('junk wind / dt / aim; perfect play never beats FIELD_GOAL_MAX_SCORE', () => {
    for (const wind of [{ x: NaN, z: Infinity }, { x: 1e9, z: -1e9 }, { x: 0, z: 0 }, { x: 5, z: -3 }]) {
      const g = new FieldGoalGame(11, wind);
      for (const k of g.kicks) expect(finite(k.wind.x, k.wind.z, k.minPower)).toBe(true);
      g.press(); g.update(1);
      expect(g.phase).toBe('idle');
      g.start();
      let guard = 0;
      while (!g.done && guard++ < 4000) {
        g.setAim(NaN); g.nudgeAim(NaN);
        expect(Number.isFinite(g.aim)).toBe(true);
        g.press();
        g.update(guard % 3 === 0 ? NaN : 0.13);
      }
      expect(g.done).toBe(true);
      expect(g.attempts.length).toBe(5);
      expect(g.score).toBeLessThanOrEqual(FIELD_GOAL_MAX_SCORE);
      for (const a of g.attempts) { const p = g.ballAt(1); expect(finite(a.flight.range, a.points, p[0], p[1], p[2])).toBe(true); }
    }
  });
});

describe('adversarial: ghosts', () => {
  const frames = (n: number, f: (i: number) => [number, number, number]): GhostFrame[] => Array.from({ length: n }, (_, i) => ({ pos: f(i), yaw: i * 0.1, anim: 'run' }));
  it('fuzzed / hostile / truncated / oversized / wrong-version strings never throw and never decode to NaN', () => {
    const rng = mulberry32(4);
    const good = encodeGhost(frames(50, (i) => [i, 2, -i]), 5000);
    const bytes = base64ToBytes(good)!;
    for (let i = 0; i < 600; i++) {
      const b = bytes.slice(0, Math.max(0, Math.floor(rng() * (bytes.length + 8)) - 4 + (rng() < 0.5 ? bytes.length : 0)));
      for (let k = 0; k < 4; k++) if (b.length) b[Math.floor(rng() * b.length)] = Math.floor(rng() * 256);
      const g = decodeGhost(bytesToBase64(b));
      if (!g) continue;
      expect(g.count).toBeLessThanOrEqual(6000);
      for (let s = 0; s < g.count; s++) expect(finite(g.x[s]!, g.y[s]!, g.z[s]!, g.yaw[s]!)).toBe(true);
      const pose = sampleGhost(g, rng() * 1e7 - 1e3);
      expect(finite(...pose.pos, pose.yaw)).toBe(true);
    }
    const wrongVersion = bytes.slice(); wrongVersion[1] = 50;                       // 'G2': a format this build does not read
    for (const junk of [null, 5, {}, '', '====', 'G1', 'A'.repeat(GHOST_LIMITS.maxBase64 + 4), good + 'AAAA', good.slice(4), good.slice(0, -8), `H${good.slice(1)}`, bytesToBase64(wrongVersion), 'ÿÿÿÿ']) {
      expect(decodeGhost(junk)).toBeNull();
    }
    // a header that claims far more samples than it carries (6000 = the cap; 2^32-1 must be refused before anything is allocated)
    for (const n of [6000, 0xffffffff]) { const lie = bytes.slice(0, 24); new DataView(lie.buffer).setUint32(4, n, true); expect(decodeGhost(bytesToBase64(lie))).toBeNull(); }
  });
  it('edge-case ghosts: huge jumps stay closed-loop; empty and single-sample ghosts decode, sample and time', () => {
    const g = decodeGhost(encodeGhost(frames(40, (i) => [i % 2 ? 5000 : -5000, i * 3, 20_000 + i]), 4000))!;
    expect(g.count).toBe(40);
    // +-655 m per sample is the most a delta can carry: the decoder lags but must converge when the run settles
    const s = decodeGhost(encodeGhost(frames(60, (i) => (i < 5 ? [0, 0, 0] : [3000, 10, -3000])), 6000))!;
    expect(Math.abs(s.x[59]! - 3000)).toBeLessThan(0.03); expect(Math.abs(s.z[59]! + 3000)).toBeLessThan(0.03);
    const empty = decodeGhost(encodeGhost([], 0))!;
    expect(empty.count).toBe(0);
    expect(sampleGhost(empty, 100).done).toBe(true);
    expect(ghostCheckpointTimes(empty, [{ pos: [0, 0, 0], radius: 5 }])).toEqual([]);
    const one = decodeGhost(encodeGhost(frames(1, () => [1, 2, 3]), 0))!;
    const pose = sampleGhost(one, 1e9);
    expect(pose.pos[0]).toBeCloseTo(1, 1); expect(pose.done).toBe(true);
    expect(ghostCheckpointTimes(one, [{ pos: [1, 2, 3], radius: 1 }, { pos: [1, 2, 3], radius: 1 }])).toEqual([0, 0]);
  });
  it('recorder: junk frames, time going backwards, a long stall, overflow', () => {
    const r = new GhostRecorder();
    r.push(NaN, { pos: [0, 0, 0], yaw: 0 });
    r.push(-5, { pos: [0, 0, 0], yaw: 0 });
    r.push(0, { pos: [NaN, 0, 0], yaw: 0 });
    expect(r.count).toBe(0);
    expect(decodeGhost(r.finish())!.count).toBe(0);
    r.push(0, { pos: [0, 0, 0], yaw: NaN, anim: 'not-an-anim', grapple: [NaN, 0, 0] });
    r.push(500, { pos: [5, 0, 0], yaw: 0 });
    r.push(200, { pos: [99, 99, 99], yaw: 0 });            // backwards: ignored
    r.push(30_000, { pos: [10, 0, 0], yaw: 0 });           // tab was hidden for half a minute
    const g = decodeGhost(r.finish())!;
    expect(g.count).toBe(301);
    expect(g.x[5]!).toBeCloseTo(5, 1); expect(g.x[300]!).toBeCloseTo(10, 1);
    for (let i = 0; i < g.count; i++) expect(Math.abs(g.x[i]!)).toBeLessThan(11);
    const big = new GhostRecorder();
    big.push(0, { pos: [0, 0, 0], yaw: 0 }); big.push(1e9, { pos: [1, 0, 0], yaw: 0 });
    expect(big.full).toBe(true);
    expect(decodeGhost(big.finish())!.count).toBe(6000);
  });
  it('RunTimer: junk positions, zero-length moves, several gates in one frame, no double finish', () => {
    const cps = [{ pos: [0, 0, 0] as [number, number, number], radius: 2 }, { pos: [10, 0, 0] as [number, number, number], radius: 2 }, { pos: [20, 0, 0] as [number, number, number], radius: 2 }];
    const t = new RunTimer(cps, [0, 900, 2100]);
    expect(t.update([NaN, 0, 0], 0)).toEqual([]);
    expect(t.update([-50, 0, 0], NaN)).toEqual([]);
    expect(t.elapsed(1000)).toBe(0);
    t.update([-50, 0, 0], 0);
    const hits = t.update([50, 0, 0], 1000);             // sweeps through all three in one frame
    expect(hits.map((h) => h.index)).toEqual([0, 1, 2]);
    expect(t.finished).toBe(true);
    expect(t.finishedMs).toBe(200);
    expect(hits[2]!.delta).toBe(200 - 2100);
    expect(t.update([0, 0, 0], 2000)).toEqual([]);
    expect(t.elapsed(99_999)).toBe(200);
    // going backwards through the gates in one sweep must NOT count
    const back = new RunTimer(cps);
    back.update([50, 0, 0], 0);
    expect(back.update([-50, 0, 0], 1000).map((h) => h.index)).toEqual([0]);
  });
});

describe('adversarial: run validation', () => {
  const course: TrialCourse = {
    id: 'c', name: 'c', zone: 'ucla', lengthM: 300, medals: { goldMs: 20_000, silverMs: 30_000, bronzeMs: 40_000 },
    checkpoints: [0, 100, 200, 300].map((x) => ({ pos: [x, 20, 0] as [number, number, number], radius: 5 })),
  };
  const ghostAt = (speed: number, opts: { skip?: boolean; wait?: number } = {}): { ms: number; ghost: string } => {
    const fr: GhostFrame[] = [];
    const wait = opts.wait ?? 0;
    for (let i = 0; ; i++) {
      const x = Math.max(0, (i - wait) / 10) * speed;
      // the "skip" run swerves 30 m wide of the third ring (smoothly: no speed or teleport flag)
      fr.push({ pos: [x, 20, opts.skip && x > 100 ? 30 * Math.sin((Math.PI * (x - 100)) / 200) : 0], yaw: 0, anim: 'swing' });
      if (x >= 300) break;
    }
    const g = decodeGhost(encodeGhost(fr, 0))!;
    const t = ghostCheckpointTimes(g, course.checkpoints);
    const ms = t.length === 4 ? t[3]! - t[0]! : Math.round(((fr.length - 1 - wait) * 100));
    return { ms, ghost: encodeGhost(fr, ms) };
  };
  it('accepts honest speeds up to the limit (also after waiting in the start gate), rejects anything faster or a ring missed', () => {
    expect(validateRun(course, ghostAt(20))).toBeNull();
    expect(validateRun(course, ghostAt(37))).toBeNull();
    // waiting INSIDE the start gate: the clock of RunTimer starts on first contact, so does the ghost check
    expect(validateRun(course, ghostAt(20, { wait: 30 }))).toBeNull();
    expect(validateRun(course, ghostAt(60))).not.toBeNull();
    expect(validateRun(course, ghostAt(120))).not.toBeNull();
    expect(validateRun(course, { ms: minPlausibleMs(course) - 1 })).toBe('faster than possible');
    expect(validateRun(course, ghostAt(20, { skip: true }))).toMatch(/misses checkpoint 3/);
    // courses without a start and a finish gate accept nothing
    expect(validateRun({ ...course, checkpoints: [] }, { ms: 5000 })).not.toBeNull();
    expect(validateRun({ ...course, checkpoints: course.checkpoints.slice(0, 1) }, { ms: 5000 })).not.toBeNull();
  });
});

describe('adversarial: scavenger hunt', () => {
  const facts = world<FactFile>('facts.json');
  it('a one-place fact file with junk dt and plaques read twice', () => {
    const one: FactFile = { generatedAt: '', sources: [], places: [facts.places.find((p) => facts.facts.some((f) => f.placeId === p.id) && p.zone === 'ucla')!], facts: facts.facts };
    const plan = generateHunt(one, 1, { length: 20 })!;
    expect(plan.stops.length).toBe(1);
    const h = new ScavengerHunt(plan); h.start();
    for (const dt of [NaN, -1, Infinity, 1e9]) h.update(dt, [NaN, NaN]);
    expect(h.t).toBeLessThanOrEqual(1);
    expect(h.readPlaque('nope').ok).toBe(false);
    expect(h.readPlaque(plan.stops[0]!.placeId).ok).toBe(true);
    expect(h.done).toBe(true);
    expect(h.readPlaque(plan.stops[0]!.placeId).ok).toBe(false);
    expect(h.hint(null)).toBeNull();
    expect(h.score).toBeLessThanOrEqual(h.maxScore);
  });
});

describe('adversarial: tunnel dash', () => {
  const g = buildTunnelGraph(world<TunnelFile>('tunnels.json'));
  it('60 seeds, both variants, 0-3 stamps: every skilled bot run finishes and its ghost passes the server checks', () => {
    let checked = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const plan = generateDash(g, seed * 104729, { variant: seed % 2 ? 'normal' : 'lights-out', stamps: seed % 4 })!;
      expect(plan).not.toBeNull();
      expect(plan.legs.length).toBe((seed % 4) + 1);
      const ids = [plan.startNode, ...plan.legs.map((l) => l.targetNode)];
      expect(new Set(ids).size).toBe(ids.length);
      for (const l of plan.legs) expect(l.pathM).toBeGreaterThan(0);
      if (seed % 3) continue;
      const d = new TunnelDash(g, plan), rec = new GhostRecorder(), rng = mulberry32(seed), st = { at: '', path: [] as [number, number][], visits: new Map<string, number>() };
      d.start();
      for (let i = 0; i < 60 * 900 && !d.done; i++) {
        const dir = dashBot(d, 1, rng, st);
        d.move(dir[0], dir[1], 1 / 60);
        d.update(1 / 60);
        rec.push(d.ms, { pos: [d.pos[0], d.y + 1, d.pos[1]], yaw: d.yaw, anim: 'run' });
      }
      expect(d.done).toBe(true);
      expect(validateRun(dashCourse(g, plan), { ms: d.finishedMs!, ghost: rec.finish(d.finishedMs!) })).toBeNull();
      checked++;
    }
    expect(checked).toBe(20);
  });
  it('junk movement and dt never move the runner out of the tunnels or produce NaN', () => {
    const d = new TunnelDash(g, generateDash(g, 5)!); d.start();
    const rng = mulberry32(8);
    for (let i = 0; i < 3000; i++) {
      d.move(i % 50 === 0 ? NaN : (rng() - 0.5) * 1e6, (rng() - 0.5) * 4, i % 7 === 0 ? 1e6 : 1 / 30);
      d.update(i % 11 === 0 ? NaN : 1 / 30);
      d.setPosition(NaN, 0);
      expect(finite(d.pos[0], d.pos[1], d.ms, d.travelled, d.y)).toBe(true);
    }
    let best = Infinity;
    for (const p of g.pieces) { const dx = p.bx - p.ax, dz = p.bz - p.az, l2 = dx * dx + dz * dz; let k = l2 > 0 ? ((d.pos[0] - p.ax) * dx + (d.pos[1] - p.az) * dz) / l2 : 0; k = Math.max(0, Math.min(1, k)); best = Math.min(best, Math.hypot(d.pos[0] - p.ax - dx * k, d.pos[1] - p.az - dz * k)); }
    expect(best).toBeLessThan(4);
  });
});
