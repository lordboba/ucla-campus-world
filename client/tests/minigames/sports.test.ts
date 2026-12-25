import { describe, expect, it } from 'vitest';
import {
  ballparkFromSite, contactFromQuality, DEFAULT_BALLPARK, DERBY, DERBY_MAX_SCORE, DerbyGame, derbyPoints, FIELD_GOAL, FIELD_GOAL_MAX_SCORE, FieldGoalGame, fgIdealAim, fgKickFlight, FREE_THROW, FREE_THROW_MAX_SCORE,
  FreeThrowGame, heatLevel, HOOP, idealShotInput, judgeWithDoink, makeFgKicks, makePitch, mulberry32, pitchPosition, pitchRead, resolveSwing, simulateBattedBall, simulateShot, wallDistance, windForKick, type BallparkSite, type FgEvent, type FreeThrowEvent } from '../../../shared/minigames.ts';
import { judgeKick, KICK, kickAtDistance, simulateKick } from '../../../shared/quests/kick.ts';
import { world } from './_data.ts';

const LINE = { x: 0, z: 4.19 };

describe('free throw: ball physics', () => {
  it('the ideal input swishes from every spot, also while sliding', () => {
    for (const s of [...FREE_THROW.spots, { x: 1.5, z: 4.6, vx: 1.8 }, { x: -2.2, z: 4.6, vx: -2 }]) {
      const i = idealShotInput(s);
      const sim = simulateShot(s, i.power, i.aim);
      expect(sim.made, JSON.stringify(s)).toBe(true);
      expect(sim.swish).toBe(true);
      expect(sim.events.filter((e) => e.kind === 'made')).toHaveLength(1);
    }
  });
  it('too soft falls short, too hard flies long, wide misses', () => {
    for (const [p, a] of [[0.2, 0], [0, 0], [1, 0.9], [0.5, 1], [0.5, -1]] as const) expect(simulateShot(LINE, p, a).made, `${p},${a}`).toBe(false);
    const short = simulateShot(LINE, 0.15, 0);
    expect(short.events[0]!.kind).toBe('floor');
  });
  it('rim and backboard bounces happen and can still drop', () => {
    let rimIn = 0, bank = 0, rimOut = 0;
    for (let p = 0.3; p <= 0.9; p += 0.005) {
      const s = simulateShot(LINE, p, 0);
      if (s.made && s.rimHits > 0) rimIn++;
      if (s.made && s.boardHits > 0) bank++;
      if (!s.made && s.rimHits > 0) rimOut++;
    }
    expect(rimIn).toBeGreaterThan(0); expect(bank).toBeGreaterThan(0); expect(rimOut).toBeGreaterThan(0);
  });
  it('fuzz: finite, never gains energy, terminates, never tunnels through the board or the floor', () => {
    const rng = mulberry32(5);
    let made = 0;
    for (let i = 0; i < 300; i++) {
      // odd i: hostile spots (under the hoop, far out) and out-of-range power / aim; even i: playable shots
      const wild = i % 2 === 1;
      const spot = wild ? { x: (rng() - 0.5) * 12, z: rng() * 8 + 0.05, vx: (rng() - 0.5) * 6 } : { x: (rng() - 0.5) * 9, z: 1.5 + rng() * 5, vx: (rng() - 0.5) * 4 };
      const s = wild ? simulateShot(spot, rng() * 1.4 - 0.2, rng() * 3 - 1.5) : simulateShot(spot, rng(), rng() * 2 - 1);
      expect(s.energyRatio).toBeLessThanOrEqual(1 + 1e-6);
      expect(s.duration).toBeLessThanOrEqual(4.6);
      if (s.made) { made++; expect(s.events.some((e) => e.kind === 'made')).toBe(true); }
      expect(s.swish && (s.rimHits > 0 || s.boardHits > 0)).toBe(false);
      for (let k = 0; k < s.path.length; k++) if (!Number.isFinite(s.path[k]!)) throw new Error('NaN in path');
      let lowest = Infinity;
      for (let k = 0; k < s.path.length; k += 3) {
        lowest = Math.min(lowest, s.path[k + 1]!);
        if (k >= 3 && !wild) {
          // no sample-to-sample crossing of the board plane inside the board rectangle (either direction)
          const z0 = s.path[k - 1]!, z1 = s.path[k + 2]!, mid = HOOP.boardZ - 0.02;
          if ((z0 - mid) * (z1 - mid) < 0) {
            const u = (mid - z0) / (z1 - z0);
            const cx = s.path[k - 3]! + (s.path[k]! - s.path[k - 3]!) * u, cy = s.path[k - 2]! + (s.path[k + 1]! - s.path[k - 2]!) * u;
            expect(Math.abs(cx) < HOOP.boardHalfW - 0.1 && cy > HOOP.boardBottom + 0.1 && cy < HOOP.boardTop - 0.1, `through the board at ${cx.toFixed(2)}, ${cy.toFixed(2)}`).toBe(false);
          }
        }
      }
      expect(lowest).toBeGreaterThanOrEqual(HOOP.ballRadius - 1e-3);
      expect(Number.isFinite(s.resolveT) && s.resolveT > 0 && s.resolveT <= s.duration).toBe(true);
    }
    expect(made).toBeGreaterThan(5);
  });
});

describe('free throw: the 60-second game', () => {
  function play(seed: number, perfect: boolean): { g: FreeThrowGame; events: FreeThrowEvent[] } {
    const g = new FreeThrowGame(seed); const events: FreeThrowEvent[] = [];
    g.start();
    for (let i = 0; i < 70 * 60 && !g.done; i++) {
      if (g.canShoot) { const s = idealShotInput(g.spot); g.shoot(perfect ? s.power : 0.05, s.aim); }
      events.push(...g.update(1 / 60));
    }
    return { g, events };
  }
  it('perfect shooting: phases, streak multipliers, buzzer, result', () => {
    const { g, events } = play(3, true);
    expect(g.done).toBe(true);
    expect(events.filter((e) => e.kind === 'phase').map((e) => (e as { phase: string }).phase)).toEqual(['line', 'spots', 'moving']);
    expect(events.filter((e) => e.kind === 'buzzer')).toHaveLength(1);
    expect(events.filter((e) => e.kind === 'countdown')).toHaveLength(5);
    expect(g.made).toBe(g.shots); expect(g.bestStreak).toBe(g.shots);
    const made = events.filter((e): e is Extract<FreeThrowEvent, { kind: 'made' }> => e.kind === 'made');
    expect(made[0]!.points).toBe(3);                       // 2 + swish, no multiplier yet
    expect(made[2]).toMatchObject({ heat: 1, heatChanged: true, points: 6 });
    expect(made[5]).toMatchObject({ heat: 2, heatChanged: true, points: 9 });
    expect(g.score).toBe(made.reduce((s, e) => s + e.points, 0));
    expect(g.score).toBeLessThanOrEqual(FREE_THROW_MAX_SCORE);   // the server bound holds for flawless play
    const r = g.result();
    expect(r).toMatchObject({ activityId: 'free-throw', completed: true, medal: 'gold', scoreKind: 'points' });
    expect(r.stats[1]!.value).toBe('100%');
    expect(g.shoot(0.5, 0)).toBeNull();                    // after the buzzer
  });
  it('misses reset the streak; cooldown limits the rate; same seed, same game', () => {
    const { g, events } = play(3, false);
    expect(g.made).toBe(0); expect(g.score).toBe(0); expect(g.result().medal).toBeNull();
    expect(g.shots).toBeLessThanOrEqual(Math.ceil(FREE_THROW.durationS / FREE_THROW.cooldownS) + 1);
    expect(events.some((e) => e.kind === 'miss')).toBe(true);
    expect(play(9, true).g.score).toBe(play(9, true).g.score);
    expect([heatLevel(2), heatLevel(3), heatLevel(6)]).toEqual([0, 1, 2]);
    // three makes, then a miss: the streak is gone, the best streak stays
    const mix = new FreeThrowGame(3); mix.start();
    for (let i = 0, shots = 0, after = 0; i < 60 * 40 && after < 300; i++) {   // 5 s for the last ball to come down
      if (shots === 4) after++;
      else if (mix.canShoot) { const s = idealShotInput(mix.spot); mix.shoot(shots < 3 ? s.power : 0.05, s.aim); shots++; }
      mix.update(1 / 60);
    }
    expect([mix.made, mix.streak, mix.bestStreak]).toEqual([3, 0, 3]);
    const fresh = new FreeThrowGame(1);
    expect(fresh.shoot(0.5, 0)).toBeNull();                // not started
    expect(fresh.result(false)).toMatchObject({ completed: false, medal: null });
  });
});

describe('home-run derby', () => {
  it('distance grows monotonically with contact quality', () => {
    let prev = 0;
    for (let q = 0; q <= 1.0001; q += 0.05) { const d = simulateBattedBall(contactFromQuality(q)).distanceM; expect(d).toBeGreaterThan(prev); prev = d; }
    expect(simulateBattedBall(contactFromQuality(1)).distanceFt).toBeGreaterThan(455);
    expect(simulateBattedBall(contactFromQuality(1)).distanceFt).toBeLessThan(540);
    expect(simulateBattedBall(contactFromQuality(0.5)).kind).toBe('in-play');
    // the best physically possible ball (any launch angle / pitch speed) stays under the server score bound
    let bestFt = 0;
    for (let launch = 10; launch <= 62; launch += 2) for (const pitchSpeed of [20, 38.5, 45]) {
      const c = contactFromQuality(1, 0, 0, pitchSpeed, 0); c.launchDeg = launch;
      const b = simulateBattedBall(c);
      bestFt = Math.max(bestFt, b.distanceFt);
      expect(derbyPoints(b, 99) * DERBY.pitches).toBeLessThanOrEqual(DERBY_MAX_SCORE);
    }
    expect(bestFt).toBeLessThan(600);
  });
  it('drag: shorter than a vacuum flight; home run only over the wall; foul outside the lines', () => {
    const c = contactFromQuality(1);
    const vac = (c.exitSpeed ** 2 * Math.sin((2 * c.launchDeg * Math.PI) / 180)) / DERBY.gravity;
    const b = simulateBattedBall(c);
    expect(b.distanceM).toBeLessThan(vac * 0.75);
    expect(b).toMatchObject({ kind: 'home-run', moonshot: true });
    expect(b.wallClearM).toBeGreaterThan(0);
    const tall = simulateBattedBall(c, { ...DEFAULT_BALLPARK, wallHeightM: 60 });
    expect(tall.kind).toBe('in-play');
    expect(tall.distanceM).toBeLessThanOrEqual(DEFAULT_BALLPARK.centerFieldM + 0.5);    // stops at the wall
    expect(simulateBattedBall(contactFromQuality(1, DERBY.timingWindowS * 0.95)).kind).toBe('foul');
    const liner = contactFromQuality(1); liner.launchDeg = 8;
    expect(simulateBattedBall(liner).kind).toBe('in-play');
    expect(wallDistance(DEFAULT_BALLPARK, 0)).toBe(DEFAULT_BALLPARK.centerFieldM);
    expect(wallDistance(DEFAULT_BALLPARK, 45)).toBeCloseTo(DEFAULT_BALLPARK.foulLineM, 5);
    expect(wallDistance(DEFAULT_BALLPARK, -20)).toBe(wallDistance(DEFAULT_BALLPARK, 20));
  });
  it('timing pulls / pushes the ball, bat height sets the launch angle, misses whiff', () => {
    const p = makePitch(2, mulberry32(4));
    const sq = resolveSwing(p, p.T, p.cx, p.cy)!;
    expect(sq.quality).toBeCloseTo(1, 6); expect(sq.sprayDeg).toBeCloseTo(0, 6);
    expect(resolveSwing(p, p.T - 0.05, p.cx, p.cy)!.sprayDeg).toBeLessThan(-10);      // early = left field
    expect(resolveSwing(p, p.T + 0.05, p.cx, p.cy)!.sprayDeg).toBeGreaterThan(10);
    expect(resolveSwing(p, p.T, p.cx, p.cy - 0.1)!.launchDeg).toBeGreaterThan(sq.launchDeg);   // under the ball = lifted
    expect(resolveSwing(p, p.T, p.cx, p.cy + 0.1)!.launchDeg).toBeLessThan(sq.launchDeg);
    expect(resolveSwing(p, p.T + 0.2, p.cx, p.cy)).toBeNull();
    expect(resolveSwing(p, p.T, p.cx + 0.4, p.cy)).toBeNull();
    expect(resolveSwing(p, NaN, 0, 0)).toBeNull();
    expect(resolveSwing(p, p.T - 0.04, p.cx + 0.1, p.cy)!.quality).toBeLessThan(resolveSwing(p, p.T - 0.02, p.cx + 0.05, p.cy)!.quality);
  });
  it('pitches: arrive at the plate inside the zone, break late, get harder', () => {
    const rng = mulberry32(11);
    const diff: number[] = [];
    for (let i = 0; i < DERBY.pitches; i++) {
      const p = makePitch(i, rng);
      const end = pitchPosition(p, p.T);
      expect(end[0]).toBeCloseTo(p.cx, 5); expect(end[1]).toBeCloseTo(p.cy, 5); expect(end[2]).toBeCloseTo(0, 5);
      expect(Math.abs(p.cx)).toBeLessThanOrEqual(DERBY.zone.halfW); expect(p.cy).toBeGreaterThanOrEqual(DERBY.zone.low); expect(p.cy).toBeLessThanOrEqual(DERBY.zone.high);
      expect(pitchPosition(p, 0)[2]).toBeCloseTo(DERBY.moundM, 5);
      const early = pitchRead(p, p.T * 0.3), late = pitchRead(p, p.T);
      expect(Math.hypot(late.x - p.cx, late.y - p.cy)).toBeLessThan(1e-9);
      expect(Math.hypot(early.x - p.cx, early.y - p.cy)).toBeCloseTo(Math.hypot(p.bx, p.by) * (1 - 0.027), 2);
      diff.push(p.difficulty);
    }
    expect(diff[0]).toBeLessThan(0.2);
    expect(diff.slice(5).reduce((a, b) => a + b, 0)).toBeGreaterThan(diff.slice(0, 5).reduce((a, b) => a + b, 0));
  });
  it('a full derby: perfect swings, takes, scoring, park dimensions from the real site file', () => {
    const site = world<BallparkSite>('jrs-site.json');
    const dims = ballparkFromSite(site);
    expect(dims.centerFieldM).toBeCloseTo(121.6, 1); expect(dims.foulLineM).toBeCloseTo(101.5, 1);
    expect(ballparkFromSite(null)).toEqual(DEFAULT_BALLPARK);
    const g = new DerbyGame(77, dims);
    g.start();
    let landed = 0;
    for (let i = 0; i < 240 * 200 && !g.done; i++) {
      if (g.phase === 'pitch' && g.pitch && !g.swung && g.index % 2 === 0 && g.pitchT >= g.pitch.T) { g.setBat(g.pitch.cx, g.pitch.cy); g.swing(); }
      for (const e of g.update(1 / 240)) if (e.kind === 'landed') landed++;
    }
    expect(g.done).toBe(true);
    expect(g.homeRuns).toBe(5); expect(landed).toBe(5); expect(g.bestStreak).toBe(1);     // every other pitch was taken
    expect(g.score).toBeGreaterThan(5 * 200);
    expect(g.result()).toMatchObject({ completed: true, activityId: 'home-run-derby' });
    expect(g.swing()).toBeNull();
    const hr = simulateBattedBall(contactFromQuality(1));
    expect(derbyPoints(hr, 3)).toBe(derbyPoints(hr, 1) + 50);
    expect(derbyPoints(null, 0)).toBe(0);
  });
});

describe('field goal challenge (wraps shared/quests kick physics)', () => {
  const calm = { x: 0, z: 0 };
  it('uses the shared flight: outcomes equal judgeKick except for the added doinks', () => {
    const rng = mulberry32(8);
    let doinks = 0;
    for (let i = 0; i < 3000; i++) {
      const kick = makeFgKicks(i, { x: rng() * 10 - 5, z: rng() * 6 - 3 })[i % 5]!;
      const p = rng(), a = rng() * 2 - 1;
      const f = fgKickFlight(p, a, kick.wind);
      expect(f).toEqual(simulateKick(p, FIELD_GOAL.elevationDeg, a, kick.wind));
      const j = judgeWithDoink(f, kick.goal);
      if (j.outcome === 'doink-in' || j.outcome === 'doink-out') { doinks++; expect(j.cross).not.toBeNull(); }
      else expect(j.outcome).toBe(judgeKick(f, kick.goal));
    }
    expect(doinks).toBeGreaterThan(5);
  });
  it('doinks: just inside the upright bounces in, just outside bounces out; the crossbar too', () => {
    const goal = makeFgKicks(1, calm)[1]!.goal;
    const find = (want: (x: number, y: number) => boolean): string => {
      for (let p = 0.3; p <= 1; p += 0.002) for (let a = -0.5; a <= 0.5; a += 0.002) { const f = fgKickFlight(p, a, calm); const c = kickAtDistance(f, goal.distance); if (c && want(c.x, c.y)) return judgeWithDoink(f, goal).outcome; }
      return 'none';
    };
    const half = goal.width / 2;
    expect(find((x, y) => y > 5 && x > half - 0.15 && x < half - 0.02)).toBe('doink-in');
    expect(find((x, y) => y > 5 && x > half + 0.02 && x < half + 0.15)).toBe('doink-out');
    expect(find((x, y) => Math.abs(x) < 1 && y > goal.crossbarHeight + 0.02 && y < goal.crossbarHeight + 0.15)).toBe('doink-in');
    expect(find((x, y) => Math.abs(x) < 1 && y < goal.crossbarHeight - 0.02 && y > goal.crossbarHeight - 0.15)).toBe('doink-out');
    expect(find((x, y) => Math.abs(x) < 0.5 && y > 6)).toBe('good');
  });
  it('wind from the weather is rotated into the kicker frame', () => {
    const w = windForKick(5, 270, 0);                 // from the west, kicking north: blows to the right
    expect(w.x).toBeCloseTo(5, 5); expect(w.z).toBeCloseTo(0, 5);
    expect(windForKick(5, 0, 0).z).toBeCloseTo(-5, 5);            // from the north = headwind
    expect(windForKick(5, 180, 0).z).toBeCloseTo(5, 5);
    expect(windForKick(5, 270, Math.PI / 2).z).toBeCloseTo(-5, 5); // yaw +90 deg faces west: a west wind is in your face
    expect(windForKick(99, 90, 0).x).toBeCloseTo(-KICK.maxWind, 5);
    expect(windForKick(null, null, 0)).toEqual({ x: 0, z: 0 });
  });
  it('five kicks from increasing distances; min power rises; the last one is the pressure kick', () => {
    const kicks = makeFgKicks(5, { x: 3, z: -1 });
    expect(kicks.map((k) => k.yards)).toEqual([20, 28, 36, 44, 52]);
    for (let i = 1; i < kicks.length; i++) expect(kicks[i]!.minPower).toBeGreaterThan(kicks[i - 1]!.minPower);
    expect(kicks.map((k) => k.pressure)).toEqual([false, false, false, false, true]);
    for (const k of kicks) { const a = fgIdealAim(k, k.minPower + 0.15); expect(a).toBeLessThan(0); expect(judgeWithDoink(fgKickFlight(k.minPower + 0.15, a, k.wind), k.goal).outcome).toBe('good'); }
    expect(makeFgKicks(5, { x: 3, z: -1 })).toEqual(kicks);
  });
  it('the meter game: press through aim / power / accuracy, score, streak, pressure double', () => {
    const g = new FieldGoalGame(4, { x: 2, z: 0 });
    const events: FgEvent[] = [];
    g.start();
    for (let i = 0; i < 60 * 120 && !g.done; i++) {
      const k = g.kick!;
      if (g.phase === 'aim') { g.setAim(fgIdealAim(k, k.minPower + 0.2)); g.press(); }
      else if (g.phase === 'power' && g.phaseT > 0.12 && g.powerMeter >= k.minPower + 0.2) g.press();
      else if (g.phase === 'accuracy' && g.phaseT > 0.12 && Math.abs(g.needle) < 0.05) g.press();
      events.push(...g.update(1 / 120));
    }
    expect(g.done).toBe(true); expect(g.made).toBe(5);
    expect(g.score).toBe(FIELD_GOAL_MAX_SCORE);
    expect(events.filter((e) => e.kind === 'judged')).toHaveLength(5);
    expect(g.attempts[4]!.points).toBe(2 * (100 + 52 * 5 + 4 * 20));
    expect(g.result()).toMatchObject({ medal: 'gold', completed: true });
    const lazy = new FieldGoalGame(4);
    lazy.start(); lazy.press(); lazy.update(0.2); lazy.press();          // power ~0.27: short of everything
    expect(lazy.power).toBeLessThan(0.3);
    lazy.update(0.2); lazy.press();
    for (let i = 0; i < 600 && lazy.phase !== 'result'; i++) lazy.update(1 / 60);
    expect(lazy.attempt!.good).toBe(false); expect(lazy.score).toBe(0);
    const b = lazy.ballAt(0.5); expect(b[1]).toBeGreaterThan(0);
  });
});

describe('games under frame spikes, spammed buttons and bad weather data', () => {
  it('free throw: a huge frame time is clamped (0.25 s per update), the round still ends at the buzzer under the score bound', () => {
    const g = new FreeThrowGame(5);
    g.update(1);
    expect(g.t).toBe(0);                                 // not started
    g.start();
    let guard = 0;
    while (!g.done && guard++ < 2000) {
      if (g.canShoot) { const i = idealShotInput(g.spot); g.shoot(i.power, i.aim); }
      g.update(1e6);
    }
    expect(guard).toBeGreaterThan(FREE_THROW.durationS / 0.25 - 2);
    expect(g.done).toBe(true);
    expect(g.score).toBeLessThanOrEqual(FREE_THROW_MAX_SCORE);
  });
  it('derby: fuzzed swings give home runs only fair and over the wall; spammed swings still end after exactly 10 pitches', () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 300; i++) {
      const p = makePitch(Math.floor(rng() * 12) - 1, rng);
      const c = resolveSwing(p, p.T + (rng() - 0.5) * 0.4, p.cx + (rng() - 0.5) * 0.8, p.cy + (rng() - 0.5) * 0.8);
      if (!c) continue;
      expect(c.quality).toBeGreaterThanOrEqual(0); expect(c.quality).toBeLessThanOrEqual(1);
      const b = simulateBattedBall(c);
      if (b.kind === 'home-run') { expect(Math.abs(c.sprayDeg)).toBeLessThanOrEqual(DERBY.fairDeg); expect(b.wallClearM).toBeGreaterThanOrEqual(0); }
    }
    const g = new DerbyGame(3);
    g.swing(); g.update(1);
    expect(g.phase).toBe('idle');
    g.start();
    let guard = 0, landed = 0, takes = 0;
    while (!g.done && guard++ < 5000) {
      g.swing(); g.swing();
      for (const e of g.update(1e9)) { if (e.kind === 'landed') landed++; if (e.kind === 'take') takes++; }
    }
    expect(g.done).toBe(true);
    expect(g.index).toBe(DERBY.pitches);
    expect(landed + takes).toBe(DERBY.pitches);
    expect(g.score).toBeLessThanOrEqual(DERBY_MAX_SCORE);
  });
  it('field goal: non-finite wind from the weather feed is neutralised', () => {
    const g = new FieldGoalGame(11, { x: NaN, z: Infinity });
    for (const k of g.kicks) expect(Number.isFinite(k.wind.x) && Number.isFinite(k.wind.z) && Number.isFinite(k.minPower)).toBe(true);
  });
});
