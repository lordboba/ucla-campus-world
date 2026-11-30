// Adversarial / edge-case tests: degenerate inputs, NaN and huge time steps, empty data, determinism,
// population accounting, and the whole AmbientLife facade running headless (three.js objects need no WebGL).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AmbientLife, type AmbientFrame, type AmbientState } from '../../src/ambient/index.ts';
import { buildBusRoute, busAlong, busPhase, nextArrival, routePose } from '../../src/ambient/busTraffic.ts';
import { BirdSim, birdAt } from '../../src/ambient/birds.ts';
import { SquirrelSim } from '../../src/ambient/squirrels.ts';
import { studentSchedule } from '../../src/ambient/state.ts';
import { S_FREE, StudentSim } from '../../src/ambient/students.ts';
import { buildWalkGraph } from '../../src/ambient/walkGraph.ts';
import type { BusStop, Polyline, Zone } from '../../../shared/types.ts';
import { uclaPois, uclaWalk, uclaZone } from './_data.ts';

const state = (hourLA: number, rain = 0): AmbientState => ({
  hourLA, isWeekend: false, monthLA: 5, quality: 'desktop',
  weather: { condition: rain > 0 ? 'rain' : 'clear', precipMmH: rain, tempC: 8, windSpeedMs: 4, windDirDeg: 260 },
});
const EMPTY = { paths: [], roads: [], buildings: [], areas: [], trees: [], busStops: [] } as unknown as Zone;
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 900);
const frameAt = (px: number, pz: number, st: AmbientState, nowMs = 1_700_000_000_000): AmbientFrame =>
  ({ px, py: 0, pz, playerSpeed: 0, viewYaw: Math.PI / 2, camera, viewportHeight: 800, state: st, nowMs });

function countActive(sim: StudentSim): number { let n = 0; for (let i = 0; i < sim.capacity; i++) if (sim.state[i] !== S_FREE) n++; return n; }
function allFinite(sim: StudentSim): boolean {
  for (let i = 0; i < sim.capacity; i++) {
    if (sim.state[i] === S_FREE) continue;
    if (![sim.x[i], sim.z[i], sim.yaw[i], sim.phase[i], sim.walkAmt[i], sim.sitAmt[i], sim.fade[i]].every(Number.isFinite)) return false;
  }
  return true;
}

describe('student pool: adversarial', () => {
  it('two pools with the same seed and inputs stay bit-identical for minutes (full determinism)', () => {
    const a = new StudentSim(uclaWalk(), 40, 9), b = new StudentSim(uclaWalk(), 40, 9);
    const sched = studentSchedule(state(9 + 55 / 60), 40);
    for (let t = 0; t < 1200; t++) {
      const f = { px: -120 + t * 0.05, pz: 2, viewYaw: Math.PI / 2 };
      a.update(1 / 20, f, sched); b.update(1 / 20, f, sched);
    }
    expect(a.active).toBeGreaterThan(10);
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    expect(Array.from(a.z)).toEqual(Array.from(b.z));
    expect(Array.from(a.state)).toEqual(Array.from(b.state));
  });

  it('`active` always equals the number of live slots and never exceeds the capacity, through rush, rain, night and teleports', () => {
    const sim = new StudentSim(uclaWalk(), 30, 4);
    const spots: [number, number][] = [[-120, 2], [160, -200], [-250, 60], [0, 400], [5000, 5000], [-120, 2]];
    let step = 0;
    for (const [hour, rain] of [[9.92, 0], [15, 0], [15, 6], [23.5, 0], [3, 0], [11.9, 0]] as [number, number][]) {
      const sched = studentSchedule(state(hour, rain), 30);
      for (let t = 0; t < 400; t++, step++) {
        const p = spots[Math.floor(step / 300) % spots.length];
        sim.update(0.1, { px: p[0], pz: p[1], viewYaw: step * 0.01 }, sched);
        expect(sim.active).toBe(countActive(sim));
        expect(sim.active).toBeLessThanOrEqual(30);
      }
      expect(allFinite(sim)).toBe(true);
    }
  });

  it('survives zero, negative, huge and NaN time steps and a NaN player position without NaNs or runaway state', () => {
    const sim = new StudentSim(uclaWalk(), 20, 2);
    const sched = studentSchedule(state(12), 20);
    const f = { px: -120, pz: 2 };
    for (let t = 0; t < 200; t++) sim.update(0.1, f, sched);
    expect(sim.active).toBeGreaterThan(3);
    for (const dt of [0, -1, NaN, Infinity, 30, 1e6]) sim.update(dt, f, sched);
    expect(allFinite(sim)).toBe(true);
    expect(sim.active).toBe(countActive(sim));
    sim.update(0.1, { px: NaN, pz: NaN }, sched);
    sim.update(0.1, { px: Infinity, pz: 0, viewYaw: NaN }, sched);
    expect(allFinite(sim)).toBe(true);
    for (let t = 0; t < 200; t++) sim.update(0.1, f, sched);
    expect(allFinite(sim)).toBe(true);
    expect(sim.active).toBeGreaterThan(3);     // recovers after the garbage frames
  });

  it('a 10 s hitch never throws a walker off its route or into a wall', () => {
    const walk = uclaWalk(), sim = new StudentSim(walk, 30, 6);
    const sched = studentSchedule(state(9.92), 30), f = { px: -120, pz: 2 };
    for (let t = 0; t < 300; t++) sim.update(0.1, f, sched);
    for (let k = 0; k < 20; k++) {
      sim.update(10, f, sched);
      for (let i = 0; i < sim.capacity; i++) {
        if (sim.state[i] === S_FREE) continue;
        expect(walk.buildings.inside(sim.x[i], sim.z[i])).toBe(false);
        expect(sim.offPath(i)).toBeLessThan(12);
      }
    }
  });

  it('empty and tiny graphs are inert, not crashes', () => {
    const none = buildWalkGraph({ paths: [], buildings: [] });
    const sim = new StudentSim(none, 10, 1);
    for (let t = 0; t < 50; t++) sim.update(0.1, { px: 0, pz: 0 }, studentSchedule(state(12), 10));
    expect(sim.active).toBe(0);
    // one short path, below minComp: nobody may spawn (and nothing may loop forever)
    const tiny = buildWalkGraph({ paths: [{ kind: 'footway', width: 2, points: [[0, 0], [30, 0]] } as Polyline], buildings: [] });
    const sim2 = new StudentSim(tiny, 10, 1);
    for (let t = 0; t < 200; t++) sim2.update(0.1, { px: 0, pz: 0 }, studentSchedule(state(12), 10));
    expect(sim2.active).toBe(0);
    // a lone long path with no destinations at all: walkers stroll and stay on it
    const line = buildWalkGraph({ paths: [{ kind: 'footway', width: 3, points: [[-400, 0], [400, 0]] } as Polyline], buildings: [] }, [], { minComp: 2 });
    const sim3 = new StudentSim(line, 10, 1);
    for (let t = 0; t < 600; t++) sim3.update(0.1, { px: 0, pz: 0 }, studentSchedule(state(12), 10));
    expect(sim3.active).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) if (sim3.state[i] !== S_FREE) expect(Math.abs(sim3.z[i])).toBeLessThan(3);
  });
});

describe('critters: adversarial', () => {
  it('squirrels and birds tolerate no trees, NaN/huge steps and a teleporting player', () => {
    const sq0 = new SquirrelSim([], 4), b0 = new BirdSim([], 2, 5, () => 0);
    for (let t = 0; t < 50; t++) { sq0.update(0.1, 0, 0, 0); b0.update(0.1, 0, 0, 0, 0); }
    expect(sq0.active).toBe(0);
    const trees: [number, number][] = []; for (let i = 0; i < 40; i++) trees.push([Math.cos(i) * (30 + i * 2), Math.sin(i) * (30 + i * 2)]);
    const sq = new SquirrelSim(trees, 6, 3), birds = new BirdSim(trees, 3, 7, () => 2, 5);
    for (let t = 0; t < 1500; t++) {
      const px = t % 500 === 0 ? 9000 : Math.sin(t * 0.01) * 60, pz = Math.cos(t * 0.013) * 60, dt = t % 97 === 0 ? 5 : 0.05;
      sq.update(dt, px, pz, t % 200 < 20 ? 12 : 1); birds.update(dt, px, 2, pz, t % 200 < 20 ? 12 : 1);
      let n = 0;
      for (let i = 0; i < sq.pool.length; i++) {
        if (!sq.isActive(i)) continue; n++;
        const q = sq.pool[i];
        expect(Number.isFinite(q.x + q.z + q.h + q.yaw)).toBe(true);
        expect(q.h).toBeGreaterThanOrEqual(0); expect(q.h).toBeLessThanOrEqual(3.6001);
        expect(Math.hypot(q.x - q.homeX, q.z - q.homeZ)).toBeLessThan(8);   // never strays from its tree
      }
      expect(n).toBe(sq.active);
      for (const f of birds.flocks) if (f.on) for (let i = 0; i < birds.perFlock; i++) { const p = birdAt(f, i); expect(Number.isFinite(p.x + p.y + p.z + p.yaw)).toBe(true); expect(p.y).toBeGreaterThan(2); }
    }
  });
});

describe('bus timetable: adversarial', () => {
  const ring: Polyline[] = [{ kind: 'tertiary', width: 7, points: [[-200, -200], [200, -200], [200, 200], [-200, 200], [-200, -200]] } as Polyline];
  const stop = (id: string, x: number, z: number): BusStop => ({ id, name: id, pos: [x, z], routes: ['Bruin Bus 1'] } as unknown as BusStop);
  const route = buildBusRoute(ring, [stop('a', 0, -205), stop('b', 205, 0), stop('c', 0, 205), stop('d', -205, 0)]);

  it('answers at the exact arrival instant, for negative / huge / NaN times and for zero buses', () => {
    expect(route).not.toBeNull();
    const r = route!;
    for (const s of r.stops) {
      const at = nextArrival(r, s.id, 1, s.arrive)!;
      expect(at.seconds).toBe(0); expect(at.dwellLeft).toBeCloseTo(r.dwell, 3);   // doors just opened: the whole dwell is left
      const late = nextArrival(r, s.id, 1, s.arrive + r.dwell - 0.25)!;
      expect(late.seconds).toBe(0); expect(late.dwellLeft).toBeCloseTo(0.25, 2);
      const gone = nextArrival(r, s.id, 1, s.arrive + r.dwell + 0.01)!;
      expect(gone.seconds).toBeGreaterThan(r.period - r.dwell - 1);
    }
    expect(nextArrival(r, 'a', 0, 10)).toBeNull();
    for (const t of [-1e6, -0.001, 1.7e9, 1.7e12]) {
      const a = nextArrival(r, 'a', 2, t)!;
      expect(a.seconds).toBeGreaterThanOrEqual(0); expect(a.seconds).toBeLessThanOrEqual(r.period);
      const pose = { x: 0, z: 0, yaw: 0, atStop: -1, moving: 0, s: 0 };
      busAlong(r, busPhase(r, 0, 2, t), pose); routePose(r, pose.s, 2.2, pose);
      expect(Number.isFinite(pose.x + pose.z + pose.yaw)).toBe(true);
      expect(Math.max(Math.abs(pose.x), Math.abs(pose.z))).toBeLessThan(215);
    }
    const nan = nextArrival(r, 'a', 2, NaN);
    expect(nan === null || Number.isFinite(nan.seconds)).toBe(true);
  });

  it('a bus that reports "at the stop" really is within a few metres of that stop point', () => {
    const r = route!, pose = { x: 0, z: 0, yaw: 0, atStop: -1, moving: 0, s: 0 };
    const pos: Record<string, [number, number]> = { a: [0, -205], b: [205, 0], c: [0, 205], d: [-205, 0] };
    for (let t = 0; t < r.period; t += 0.5) {
      busAlong(r, busPhase(r, 0, 1, t), pose);
      if (pose.atStop < 0) continue;
      routePose(r, pose.s, 2.2, pose);
      const p = pos[r.stops[pose.atStop].id];
      expect(Math.hypot(pose.x - p[0], pose.z - p[1])).toBeLessThan(16);
      expect(nextArrival(r, r.stops[pose.atStop].id, 1, t)!.seconds).toBe(0);
    }
  });
});

describe('AmbientLife facade (headless)', () => {
  it('runs on an empty zone, with garbage time steps, and disposes twice', () => {
    const amb = new AmbientLife({ zone: EMPTY, quality: 'desktop', groundAt: () => 0 });
    for (const dt of [0.016, 0, -1, NaN, 1e9]) amb.update(dt, frameAt(0, 0, state(6)));
    expect(amb.counters.students).toBe(0);
    expect(amb.nextArrival('nope')).toBeNull();
    expect(amb.busAtStop('nope')).toBe(false);
    expect(amb.servedStops()).toEqual([]);
    expect(amb.playerWaved()).toBe(0);
    const room = amb.populateRoom([], 5); expect(room.count).toBe(0); room.dispose();
    amb.setGameDay({ stands: [] }); amb.setGameDay(null);
    amb.dispose(); amb.dispose();
    amb.update(0.016, frameAt(0, 0, state(6)));   // no-op after dispose
  });

  it('real zone, every preset: counters stay within budget and the time uniform stays finite after a NaN step', () => {
    for (const quality of ['phone', 'laptop', 'desktop'] as const) {
      const amb = new AmbientLife({ zone: uclaZone(), pois: uclaPois(), quality, groundAt: (x, z) => Math.sin(x * 0.03) * 3 + Math.cos(z * 0.04) * 2 });
      const st = { ...state(9 + 55 / 60), quality };
      for (let t = 0; t < 400; t++) amb.update(t === 100 ? NaN : 0.05, frameAt(-120 + t * 0.1, 2, st, 1_700_000_000_000 + t * 50));
      const c = amb.counters;
      expect(c.students).toBeLessThanOrEqual(amb.budget.students);
      expect(c.students).toBeGreaterThan(quality === 'phone' ? 0 : 8);
      expect(c.squirrels).toBeLessThanOrEqual(amb.budget.squirrels);
      expect(c.drawCalls).toBeLessThanOrEqual(13);
      expect(Number.isFinite(c.rush + c.studentTarget + c.drift)).toBe(true);
      const mesh = amb.group.getObjectByName('ambient-students') as THREE.Mesh;
      const pos = (mesh.geometry as THREE.InstancedBufferGeometry).getAttribute('aPos').array as Float32Array;
      for (let i = 0; i < c.students * 4; i++) expect(Number.isFinite(pos[i])).toBe(true);
      // the served stops answer; the default clock is the last frame's
      const ids = amb.servedStops(); expect(ids.length).toBeGreaterThan(3);
      for (const id of ids) { const a = amb.nextArrival(id)!; expect(a.seconds).toBeGreaterThanOrEqual(0); expect(a.seconds).toBeLessThanOrEqual(amb.busRoute!.period); }
      amb.dispose();
    }
  });

  it('nextArrival before the first update uses the wall clock, not the epoch', () => {
    const amb = new AmbientLife({ zone: uclaZone(), quality: 'laptop', groundAt: () => 0 });
    const id = amb.servedStops()[0], now = Date.now();
    const a = { ...amb.nextArrival(id)! }, b = { ...amb.nextArrival(id, now)! };
    expect(Math.abs(a.seconds - b.seconds)).toBeLessThan(2);
    amb.dispose();
  });
});
