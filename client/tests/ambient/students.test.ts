import { describe, expect, it } from 'vitest';
import { classRush, dayShare, studentSchedule, BUDGETS, type AmbientState } from '../../src/ambient/state.ts';
import { S_FREE, S_WALK, StudentSim } from '../../src/ambient/students.ts';
import { uclaWalk } from './_data.ts';

const st = (hourLA: number, over: Partial<AmbientState> = {}, rain = 0): AmbientState => ({
  hourLA, isWeekend: false, monthLA: 3, quality: 'laptop', weather: { condition: rain > 0 ? 'rain' : 'clear', precipMmH: rain }, ...over,
});
const BRUIN_WALK = { px: -120, pz: 2 };

function run(sim: StudentSim, seconds: number, hour: number, frame = BRUIN_WALK, rain = 0, each?: () => void): void {
  const sched = studentSchedule(st(hour, {}, rain), sim.capacity);
  for (let t = 0; t < seconds; t += 0.1) { sim.update(0.1, frame, sched); each?.(); }
}

describe('population scheduling (pure)', () => {
  it('class-change rush is tied to the real clock: :50-:00 on weekdays in class hours', () => {
    expect(classRush(9 + 55 / 60)).toBe(1);
    expect(classRush(9 + 50 / 60)).toBeCloseTo(1, 5);
    expect(classRush(9 + 48.5 / 60)).toBeGreaterThan(0);
    expect(classRush(9 + 48.5 / 60)).toBeLessThan(1);
    expect(classRush(10 + 2 / 60)).toBeGreaterThan(0);       // tail while people are still arriving
    expect(classRush(10 + 5 / 60)).toBe(0);
    expect(classRush(15.25)).toBe(0);
    expect(classRush(23 + 55 / 60)).toBe(0);                   // no classes at midnight
    expect(classRush(6 + 55 / 60)).toBe(0);
    expect(classRush(9 + 55 / 60, true)).toBe(0);              // weekend
  });

  it('rush > mid-afternoon > late night; pool caps and presets hold', () => {
    const rush = studentSchedule(st(9 + 55 / 60)), pm3 = studentSchedule(st(15.25)), pm11 = studentSchedule(st(23)), am3 = studentSchedule(st(3));
    expect(rush.target).toBe(BUDGETS.laptop.students);
    expect(rush.rush).toBe(1);
    expect(pm3.target).toBeGreaterThan(pm11.target * 3);
    expect(pm3.target).toBeLessThan(rush.target);
    expect(pm11.target).toBeLessThanOrEqual(4);
    expect(am3.target).toBeGreaterThanOrEqual(1);              // a lone night owl
    expect(rush.speedMul).toBeGreaterThan(pm3.speedMul);
    expect(studentSchedule(st(15.25, { quality: 'desktop' })).target).toBeGreaterThan(pm3.target);
    expect(studentSchedule(st(9.92, { quality: 'phone' })).target).toBeLessThanOrEqual(8);
    expect(studentSchedule(st(9.92), 0).target).toBe(0);
    expect(studentSchedule(st(15.25, { isWeekend: true })).target).toBeLessThan(pm3.target);
    for (let h = 0; h < 24; h += 0.25) { expect(dayShare(h)).toBeGreaterThan(0); expect(dayShare(h)).toBeLessThanOrEqual(1); }
  });

  it('rain: far fewer people, umbrellas out, everyone hurries, nobody lingers', () => {
    const dry = studentSchedule(st(14.5)), wet = studentSchedule(st(14.5, {}, 5)), drizzle = studentSchedule(st(14.5, { weather: { condition: 'drizzle', precipMmH: 0.3 } }));
    expect(wet.target).toBeLessThan(dry.target * 0.6);
    expect(wet.umbrella).toBeGreaterThan(0.6);
    expect(drizzle.umbrella).toBeGreaterThan(0);
    expect(drizzle.umbrella).toBeLessThan(wet.umbrella);
    expect(dry.umbrella).toBe(0);
    expect(wet.speedMul).toBeGreaterThan(1.2);
    expect(wet.linger).toBe(0);
    expect(dry.linger).toBeGreaterThan(0);
  });
});

describe('student pool on the real walk graph', () => {
  it('trip planning is deterministic for a seed and differs between seeds', () => {
    const a = new StudentSim(uclaWalk(), 30, 5), b = new StudentSim(uclaWalk(), 30, 5), c = new StudentSim(uclaWalk(), 30, 6);
    run(a, 20, 9.92); run(b, 20, 9.92); run(c, 20, 9.92);
    expect(a.active).toBe(b.active);
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    expect(Array.from(a.z)).toEqual(Array.from(b.z));
    for (let i = 0; i < 30; i++) expect(a.routeOf(i)).toEqual(b.routeOf(i));
    expect(Array.from(a.x)).not.toEqual(Array.from(c.x));
  });

  it('fills to the target, routes are contiguous graph walks to real destinations', () => {
    const walk = uclaWalk(), sim = new StudentSim(walk, 30, 9);
    run(sim, 15, 9.92);
    expect(sim.active).toBe(30);
    let withDest = 0;
    for (let i = 0; i < sim.capacity; i++) {
      if (sim.state[i] !== S_WALK) continue;
      const r = sim.routeOf(i);
      expect(r.length).toBeGreaterThanOrEqual(2);
      for (let k = 1; k < r.length; k++) expect(walk.graph.edgeWidth(r[k - 1], r[k])).toBeGreaterThan(0);
      if (sim.dest[i] >= 0) { withDest++; expect(walk.dests[sim.dest[i]].node).toBe(r[r.length - 1]); }
    }
    expect(withDest).toBeGreaterThan(12);
  });

  it('walkers stay on the paths, out of buildings and inside the active radius for minutes', () => {
    const walk = uclaWalk(), sim = new StudentSim(walk, 30, 3);
    let worstOff = 0, inside = 0, worstDist = 0, samples = 0;
    run(sim, 180, 9.92, BRUIN_WALK, 0, () => {
      for (let i = 0; i < sim.capacity; i++) {
        if (sim.state[i] !== S_WALK || sim.fade[i] < 1) continue;
        samples++;
        worstOff = Math.max(worstOff, sim.offPath(i));
        if (walk.buildings.inside(sim.x[i], sim.z[i])) inside++;
        worstDist = Math.max(worstDist, Math.hypot(sim.x[i] - BRUIN_WALK.px, sim.z[i] - BRUIN_WALK.pz));
      }
    });
    expect(samples).toBeGreaterThan(20_000);
    expect(inside).toBe(0);
    expect(worstOff).toBeLessThan(14);       // lane offset; up to a bench's distance right after standing up
    expect(worstDist).toBeLessThanOrEqual(136);
    expect(sim.spawned).toBeGreaterThan(30);  // trips end at doors and people are replaced
  });

  it('never blocks the player: walkers step aside instead of standing on the player', () => {
    const walk = uclaWalk(), sim = new StudentSim(walk, 30, 4);
    let closest = Infinity;
    // the player stands on the centre line of Bruin Walk
    const n = walk.graph.nearest(-150, 2, 10, 40), frame = { px: walk.graph.x[n], pz: walk.graph.z[n] };
    run(sim, 240, 9.92, frame, 0, () => {
      for (let i = 0; i < sim.capacity; i++) if (sim.state[i] === S_WALK) closest = Math.min(closest, Math.hypot(sim.x[i] - frame.px, sim.z[i] - frame.pz));
    });
    expect(closest).toBeLessThan(6);          // people do pass close by ...
    expect(closest).toBeGreaterThan(0.45);    // ... but nobody walks through the player
  });

  it('spawn/despawn hysteresis: small target changes cause no churn, big drops retire gradually, leaving the area recycles', () => {
    const sim = new StudentSim(uclaWalk(), 30, 2);
    const sched = studentSchedule(st(15.25), 30);
    const frame = { ...BRUIN_WALK };
    const step = (seconds: number): void => { for (let t = 0; t < seconds; t += 0.1) sim.update(0.1, frame, sched); };
    // (a walker can arrive at a door on the very tick we look, so "full" is the target give or take two; never above)
    const full = (target: number): void => { expect(sim.active).toBeLessThanOrEqual(target); expect(sim.active).toBeGreaterThanOrEqual(target - 2); };
    sched.target = 20; step(15);
    full(20);
    // target dips by the tolerated surplus: nobody is retired
    const retiredBefore = sim.retired;
    sched.target = 18; step(5);
    expect(sim.retired).toBe(retiredBefore);
    expect(sim.active).toBeGreaterThanOrEqual(18);
    // back up: tops up to exactly the target, never above
    sched.target = 24; step(15);
    full(24);
    // a big drop (night falls / rain starts): retirement is gradual (at most ~2 per second), not a mass vanish
    sched.target = 6;
    const before = sim.active; step(1);
    expect(before - sim.active).toBeLessThanOrEqual(4);
    step(120);
    expect(sim.active).toBeLessThanOrEqual(6 + 2);
    // teleport far away: everyone beyond the despawn radius is recycled and the new area fills up
    frame.px = 165; frame.pz = -150;     // Royce quad
    sched.target = 20; step(0.1);
    for (let i = 0; i < sim.capacity; i++) if (sim.state[i] !== S_FREE) expect(Math.hypot(sim.x[i] - frame.px, sim.z[i] - frame.pz)).toBeLessThanOrEqual(136);
    step(10);
    full(20);
  });

  it('with a known view direction, regular spawns appear outside the near view cone', () => {
    const sim = new StudentSim(uclaWalk(), 30, 8), sched = studentSchedule(st(15.25), 30);
    const frame = { ...BRUIN_WALK, viewYaw: Math.PI / 2 };    // looking west along Bruin Walk
    for (let t = 0; t < 3; t += 0.1) sim.update(0.1, frame, sched);   // warm fill (allowed inside the view)
    const seen = new Uint8Array(30);
    for (let i = 0; i < 30; i++) seen[i] = sim.state[i];
    let checked = 0;
    for (let t = 0; t < 120; t += 0.1) {
      sim.update(0.1, frame, sched);
      for (let i = 0; i < 30; i++) {
        if (seen[i] === S_FREE && sim.state[i] === S_WALK && sim.fade[i] < 0.3) {
          const dx = sim.x[i] - frame.px, dz = sim.z[i] - frame.pz, d = Math.hypot(dx, dz), cos = -dx / d;   // forward = west
          // a fresh walker is either a door spawn (any direction, >= 12 m) or out of the near cone
          if (d < 60 && cos > 0.5) expect(sim.dest[i]).toBeGreaterThanOrEqual(-1);
          expect(d).toBeGreaterThan(11);
          checked++;
        }
        seen[i] = sim.state[i];
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('nearby students wave back; far ones do not', () => {
    const sim = new StudentSim(uclaWalk(), 30, 5);
    run(sim, 20, 9.92);
    let near = 0;
    for (let i = 0; i < 30; i++) if (sim.state[i] !== S_FREE && Math.hypot(sim.x[i] - BRUIN_WALK.px, sim.z[i] - BRUIN_WALK.pz) <= 10) near++;
    expect(sim.wave(BRUIN_WALK.px, BRUIN_WALK.pz)).toBe(near);
    let waving = 0;
    for (let i = 0; i < 30; i++) if (sim.waveT[i] > 0) waving++;
    expect(waving).toBe(near);
    expect(sim.wave(5000, 5000)).toBe(0);
    run(sim, 3, 9.92);
    for (let i = 0; i < 30; i++) expect(sim.waveT[i]).toBe(0);
  });

  it('a zero-capacity pool (NPCs switched off) is inert', () => {
    const sim = new StudentSim(uclaWalk(), 0, 1);
    run(sim, 2, 9.92);
    expect(sim.active).toBe(0);
  });
});
