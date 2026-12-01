import { describe, expect, it } from 'vitest';
import { BIRD, birdAt, BirdSim, makeFlock, stepFlock } from '../../src/ambient/birds.ts';
import { Rng } from '../../src/ambient/rng.ts';
import { makeSquirrel, SQ, SquirrelSim, stepSquirrel, type Squirrel, type SquirrelState } from '../../src/ambient/squirrels.ts';

const FAR = 500;
function drive(q: Squirrel, seconds: number, px: number, pz: number, speed = 0, rand: () => number = () => 0.5, seen?: Set<SquirrelState>): void {
  for (let t = 0; t < seconds; t += 0.05) { stepSquirrel(q, 0.05, px, pz, speed, rand); seen?.add(q.state); }
}

describe('squirrel state machine', () => {
  it('forages and scurries around its home tree while the player is away, never into a blocked spot (building)', () => {
    const q = makeSquirrel(0, 0, 3), r = new Rng(1), seen = new Set<SquirrelState>(), blocked = (x: number): boolean => x > 2;
    let maxHome = 0;
    for (let t = 0; t < 120; t += 0.05) {
      stepSquirrel(q, 0.05, FAR, FAR, 0, () => r.next(), blocked); seen.add(q.state);
      maxHome = Math.max(maxHome, Math.hypot(q.x, q.z));
      expect(q.x).toBeLessThanOrEqual(2.2);
    }
    expect([...seen].sort()).toEqual(['forage', 'scurry']);
    expect(maxHome).toBeLessThanOrEqual(SQ.roam + 0.01);
    expect(q.h).toBe(0);
  });

  it('threat cycle: fast approach scares from further; alert -> flee -> climb -> perch while the player lingers; descends when clear, bolts back up', () => {
    const slow = makeSquirrel(0, 0, 1), fast = makeSquirrel(0, 0, 1);
    for (const s of [slow, fast]) { s.x = 0; s.z = 3; s.state = 'forage'; s.timer = 10; }
    stepSquirrel(slow, 0.05, 0, 3 + 11, 2, () => 0.5);
    stepSquirrel(fast, 0.05, 0, 3 + 11, 12, () => 0.5);
    expect(slow.state).toBe('forage');
    expect(fast.state).toBe('alert');

    const q = makeSquirrel(0, 0, 5); q.x = 5; q.z = 0; q.state = 'forage'; q.timer = 10;
    const seen = new Set<SquirrelState>();
    stepSquirrel(q, 0.05, 9, 0, 0, () => 0.5);                 // player 4 m away
    expect(q.state).toBe('alert');
    drive(q, 0.3, 9, 0, 0, undefined, seen);
    expect(q.state).toBe('alert');                              // freezes for a beat first
    drive(q, 0.2, 9, 0, 0, undefined, seen);
    expect(q.state).toBe('flee');
    drive(q, 4, 9, 0, 0, undefined, seen);
    expect(seen.has('climb')).toBe(true);
    expect(q.state).toBe('perch');
    expect(q.h).toBeCloseTo(SQ.perchHeight, 5);
    expect(Math.hypot(q.x, q.z)).toBeLessThanOrEqual(SQ.trunk + 0.01);   // on the trunk of its home tree
    drive(q, 30, 9, 0);
    expect(q.state).toBe('perch');                              // player still near: stays out of reach

    q.timer = 2.5;
    drive(q, 2.4, FAR, FAR);
    expect(q.state).toBe('perch');
    drive(q, 0.3, FAR, FAR);
    expect(q.state).toBe('descend');
    drive(q, 0.5, 2, 0);                                         // player walks back under the tree
    expect(['climb', 'perch']).toContain(q.state as SquirrelState);
    drive(q, 15, FAR, FAR);
    expect(q.h).toBe(0);
    expect(['forage', 'scurry']).toContain(q.state);
  });
});

describe('bird flocks', () => {
  it('cycles perched <-> circling; scatters on a fast swing-by or a walk-up, not on a distant stroll', () => {
    const f = makeFlock(3); f.on = true; f.ay = 8; f.timer = 1;
    const r = new Rng(2), seen: string[] = [];
    for (let t = 0; t < 120; t += 0.1) { const was = f.state; stepFlock(f, 0.1, FAR, 0, FAR, 0, () => r.next()); if (f.state !== was) seen.push(f.state); }
    expect(seen.slice(0, 3)).toEqual(['circling', 'perched', 'circling']);

    const calm = makeFlock(1), scared = makeFlock(1);
    for (const g of [calm, scared]) { g.on = true; g.ay = 8; g.timer = 100; }
    stepFlock(calm, 0.1, 10, 8, 0, 3, () => 0.5);                 // strolling 10 m away
    stepFlock(scared, 0.1, 10, 8, 0, BIRD.scareSpeed + 5, () => 0.5);
    expect(calm.state).toBe('perched');
    expect(scared.state).toBe('scatter');
    expect(scared.burst).toBeGreaterThan(0.9);
    const perchY = birdAt(scared, 0).y;
    for (let t = 0; t < 2; t += 0.1) stepFlock(scared, 0.1, FAR, 0, FAR, 0, () => 0.5);
    const up = birdAt(scared, 0);
    expect(up.y).toBeGreaterThan(perchY + 3);                     // burst upwards
    expect(up.flap).toBeGreaterThan(0.5);
    for (let t = 0; t < 12; t += 0.1) stepFlock(scared, 0.1, FAR, 0, FAR, 0, () => 0.5);
    expect(scared.state).toBe('circling');
    expect(scared.burst).toBe(0);
    stepFlock(calm, 0.1, 2, 8, 0, 1, () => 0.5);                  // walking right up to the perch also flushes them
    expect(calm.state).toBe('scatter');
  });

  it('birds are a pure function of the flock: distinct positions, continuous motion, perched cluster is tight', () => {
    const f = makeFlock(5); f.on = true; f.ax = 100; f.ay = 9; f.az = -50;
    const perched = [0, 1, 2, 3, 4].map((i) => ({ ...birdAt(f, i) }));
    for (const p of perched) expect(Math.hypot(p.x - 100, p.z + 50)).toBeLessThan(2.3);
    expect(new Set(perched.map((p) => p.x.toFixed(3))).size).toBe(5);
    f.state = 'circling'; f.air = 1;
    const a = { ...birdAt(f, 2) };
    stepFlock(f, 1 / 60, FAR, 0, FAR, 0, () => 0.5);
    const b = { ...birdAt(f, 2) };
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(0.5);
    expect(Math.hypot(a.x - 100, a.z + 50)).toBeGreaterThan(4);
  });
});

describe('critter pools', () => {
  it('home squirrels (one per tree, in a ring around the player, deterministic) and anchor flocks to nearby trees, counting scatters', () => {
    const trees: [number, number][] = [[40, 0], [0, 60], [-80, 10], [300, 300], [5, 5]];
    const a = new SquirrelSim(trees, 4, 7), b = new SquirrelSim(trees, 4, 7);
    for (let t = 0; t < 10; t += 0.1) { a.update(0.1, 0, 0, 0); b.update(0.1, 0, 0, 0); }
    expect(a.active).toBe(3);                                    // [300,300] too far, [5,5] too close (would pop into view)
    const homes = a.pool.filter((_, i) => a.isActive(i)).map((q) => `${q.homeX},${q.homeZ}`).sort();
    expect(new Set(homes).size).toBe(3);
    expect(a.pool.map((q) => [q.x, q.z])).toEqual(b.pool.map((q) => [q.x, q.z]));
    for (let t = 0; t < 2; t += 0.1) a.update(0.1, 300, 250, 0);  // player moves away: old homes are released
    expect(a.pool.filter((q, i) => a.isActive(i) && q.homeX !== 300).length).toBe(0);
    const sim = new BirdSim([[50, 0], [0, 70], [-60, -20]], 2, 6, () => 2, 3);
    for (let t = 0; t < 5; t += 0.1) sim.update(0.1, 0, 2, 0, 0);
    const on = sim.flocks.filter((f) => f.on);
    expect(on.length).toBe(2);
    expect(on[0].ay).toBeCloseTo(9.5, 5);                          // ground + tree height
    expect(Math.hypot(on[0].ax - on[1].ax, on[0].az - on[1].az)).toBeGreaterThan(25);
    sim.update(0.1, on[0].ax + 3, on[0].ay, on[0].az, 15);
    expect(sim.scatters).toBe(1);
  });
});
