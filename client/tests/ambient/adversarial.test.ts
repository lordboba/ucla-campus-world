// Adversarial / edge-case tests: degenerate inputs, NaN and huge time steps, empty data, population accounting, and the whole AmbientLife facade running headless (three.js objects need no WebGL).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AmbientLife, type AmbientFrame, type AmbientState } from '../../src/ambient/index.ts';
import { BirdSim, birdAt } from '../../src/ambient/birds.ts';
import { SquirrelSim } from '../../src/ambient/squirrels.ts';
import { studentSchedule } from '../../src/ambient/state.ts';
import { S_FREE, StudentSim } from '../../src/ambient/students.ts';
import { buildWalkGraph } from '../../src/ambient/walkGraph.ts';
import type { Polyline, Zone } from '../../../shared/types.ts';
import { uclaPois, uclaWalk, uclaZone } from './_data.ts';

const state = (hourLA: number, rain = 0): AmbientState => ({
  hourLA, isWeekend: false, monthLA: 5, quality: 'desktop',
  weather: { condition: rain > 0 ? 'rain' : 'clear', precipMmH: rain, tempC: 8, windSpeedMs: 4, windDirDeg: 260 },
});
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
  it('rush, rain, night, teleports, hitches and garbage inputs: accounting holds, state stays finite, walkers stay on route', () => {
    const walk = uclaWalk(), sim = new StudentSim(walk, 30, 4);
    const spots: [number, number][] = [[-120, 2], [160, -200], [-250, 60], [0, 400], [5000, 5000], [-120, 2]];
    const check = (): void => {
      expect(sim.active).toBe(countActive(sim));
      expect(sim.active).toBeLessThanOrEqual(30);
      expect(allFinite(sim)).toBe(true);
    };
    let step = 0;
    for (const [hour, rain] of [[9.92, 0], [15, 0], [15, 6], [23.5, 0], [3, 0], [11.9, 0]] as [number, number][]) {
      const sched = studentSchedule(state(hour, rain), 30);
      for (let t = 0; t < 400; t++, step++) {
        const p = spots[Math.floor(step / 300) % spots.length];
        sim.update(0.1, { px: p[0], pz: p[1], viewYaw: step * 0.01 }, sched);
      }
      check();
    }
    expect(sim.active).toBeGreaterThan(3);
    const sched = studentSchedule(state(9.92), 30), f = { px: -120, pz: 2 };
    for (const dt of [0, -1, NaN, Infinity, 1e6]) sim.update(dt, f, sched);
    sim.update(0.1, { px: NaN, pz: NaN }, sched);
    sim.update(0.1, { px: Infinity, pz: 0, viewYaw: NaN }, sched);
    check();
    for (let t = 0; t < 300; t++) sim.update(0.1, f, sched);
    expect(sim.active).toBeGreaterThan(3);     // recovers after the garbage frames
    // a 10 s hitch never throws a walker off its route or into a wall
    for (let k = 0; k < 20; k++) {
      sim.update(10, f, sched);
      for (let i = 0; i < sim.capacity; i++) {
        if (sim.state[i] === S_FREE) continue;
        expect(walk.buildings.inside(sim.x[i], sim.z[i])).toBe(false);
        expect(sim.offPath(i)).toBeLessThan(12);
      }
    }
    check();
  });

  it('empty and tiny graphs and a zero-capacity pool are inert, not crashes', () => {
    const off = new StudentSim(uclaWalk(), 0, 1);
    for (let t = 0; t < 20; t++) off.update(0.1, { px: -120, pz: 2 }, studentSchedule(state(9.92), 0));
    expect(off.active).toBe(0);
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
    // a wide walk hugging walls on both sides: the lane offset never carries a walker through a wall
    const wall = (id: string, z0: number): Zone['buildings'][number] =>
      ({ id, kind: 'yes', footprint: [[-390, z0], [390, z0], [390, z0 + 10], [-390, z0 + 10]], height: 10, levels: 3, centroid: [0, z0 + 5], entrances: [] });
    const alley = buildWalkGraph({ paths: [{ kind: 'footway', width: 10, points: [[-400, 0], [400, 0]] } as Polyline], buildings: [wall('n', -11.5), wall('s', 1.5)] }, [], { minComp: 2 });
    const sim4 = new StudentSim(alley, 20, 3);
    for (let t = 0; t < 900; t++) {
      sim4.update(0.1, { px: 0, pz: 0 }, studentSchedule(state(12), 20));
      for (let i = 0; i < 20; i++) if (sim4.state[i] !== S_FREE) expect(alley.buildings.inside(sim4.x[i], sim4.z[i])).toBe(false);
    }
    expect(sim4.active).toBeGreaterThan(5);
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
      if (t % 5) continue;                         // simulate every step, check every fifth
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

describe('AmbientLife facade (headless)', () => {
  it('real zone, every preset: wall-clock arrivals before the first update, counters within budget, finite after a NaN step', () => {
    for (const quality of ['phone', 'laptop', 'desktop'] as const) {
      const amb = new AmbientLife({ zone: uclaZone(), pois: uclaPois(), quality, groundAt: (x, z) => Math.sin(x * 0.03) * 3 + Math.cos(z * 0.04) * 2 });
      // before the first update nextArrival uses the wall clock, not the epoch
      const first = amb.servedStops()[0], w = { ...amb.nextArrival(first)! }, now = { ...amb.nextArrival(first, Date.now())! };
      expect(Math.abs(w.seconds - now.seconds)).toBeLessThan(2);
      const st = { ...state(9 + 55 / 60), quality };
      for (let t = 0; t < 200; t++) amb.update(t === 100 ? NaN : 0.05, frameAt(-120 + t * 0.1, 2, st, 1_700_000_000_000 + t * 50));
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
});
