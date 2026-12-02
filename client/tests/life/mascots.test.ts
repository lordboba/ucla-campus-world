import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { XZ } from '../../../shared/types.ts';
import { FIELD_LEN, FIELD_WID } from '../../src/rosebowl/model.ts';
import {
  ACT_SECONDS, DWELL, MASCOTS, STOP_ORDER, TOUR_EPOCH, WALK_SPEED, mascotAt, mascotStops, planTour, routeBetween, roseBowlStop,
  scheduledAct, tourTime, untilStop, type MascotPlan, type StopData,
} from '../../src/life/mascots.ts';
import { MASCOT_LINES } from '../../src/life/data/lines/mascots.ts';
import { uclaPois, uclaWalk, uclaZone } from './_data.ts';

const LANDMARKS = fileURLToPath(new URL('../../src/world/landmarks/', import.meta.url));
const manifest = (slug: string): Record<string, unknown> => JSON.parse(readFileSync(LANDMARKS + slug + '.json', 'utf8'));
/** Landmark solids of the UCLA zone, [x0, x1, z0, z1, top], from the manifests. */
const uclaSolids = (): number[][] => readdirSync(LANDMARKS).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(LANDMARKS + f, 'utf8')) as { zone?: string; solids?: number[][] })
  .filter((m) => (m.zone ?? 'ucla') === 'ucla').flatMap((m) => m.solids ?? []);
const roseFrame = (): { centre: XZ; u: XZ; v: XZ } => manifest('rose_bowl').frame as { centre: XZ; u: XZ; v: XZ };

let blockedFn: ((x: number, z: number) => boolean) | null = null;
const blocked = (x: number, z: number): boolean => {
  if (!blockedFn) {
    const walk = uclaWalk(), solids = uclaSolids(), stairs = uclaPois().filter((p) => p.kind === 'stairs').map((p) => p.pos);
    blockedFn = (px, pz) => walk.buildings.inside(px, pz) || solids.some((s) => px >= s[0] && px <= s[1] && pz >= s[2] && pz <= s[3])
      || stairs.some((p) => Math.abs(p[0] - px) < 3 && Math.abs(p[1] - pz) < 3);
  }
  return blockedFn(x, z);
};
const data = (): StopData => ({ pois: uclaPois(), buildings: uclaZone().buildings, roseBowl: roseFrame(), fieldWidth: FIELD_WID });
let plan: MascotPlan | null = null;
const tour = (): MascotPlan => (plan ??= planTour(mascotStops(data(), blocked)!, (a, b) => routeBetween(uclaWalk(), a, b)));

describe('Joe and Josie Bruin: stops read from the world data', () => {
  it('finds all four stops near the places they are named for', () => {
    const s = mascotStops(data(), blocked)!;
    expect(s).toBeTruthy();
    const poi = (name: string) => uclaPois().find((p) => p.name === name)!.pos;
    const bld = (re: RegExp) => uclaZone().buildings.find((b) => re.test(b.name ?? ''))!.centroid;
    expect(Math.hypot(s.bear.x - poi('Bruin Bear')[0], s.bear.z - poi('Bruin Bear')[1])).toBeLessThan(14);
    const quad = [(bld(/^Royce Hall$/)[0] + bld(/^Powell Library$/)[0]) / 2, (bld(/^Royce Hall$/)[1] + bld(/^Powell Library$/)[1]) / 2];
    expect(Math.hypot(s.royce.x - quad[0], s.royce.z - quad[1])).toBeLessThan(25);
    const wooden = poi('John R. Wooden'), pauley = bld(/Pauley Pavilion/);
    expect(Math.hypot(s.pauley.x - wooden[0], s.pauley.z - wooden[1])).toBeLessThan(20);
    expect(s.pauley.z).toBeLessThan(pauley[1]);                // north (-z) of the arena
    expect(s.rosebowl.zone).toBe('rosebowl');
  });

  it('every campus stop is on open, walkable ground: off footprints, landmark solids and stairs, next to the walk graph', () => {
    const s = mascotStops(data(), blocked)!, g = uclaWalk().graph;
    for (const id of ['bear', 'royce', 'pauley'] as const) {
      const p = s[id];
      for (const def of MASCOTS) {
        const m = mascotAt(tour(), def, TOUR_EPOCH + tour().legs.find((l) => l.kind === 'dwell' && l.stop === id)!.t0 + 1);
        expect(m.stop, id).toBe(id);
        expect(blocked(m.x, m.z), `${def.id} at ${id}`).toBe(false);
      }
      const n = g.nearest(p.x, p.z, 40, uclaWalk().minComp);
      expect(n, id).toBeGreaterThanOrEqual(0);
      expect(Math.hypot(g.x[n] - p.x, g.z[n] - p.z), id).toBeLessThan(30);
    }
  });

  it('the Rose Bowl stop is on the field beside the west sideline (or the student section, when the data has one)', () => {
    const f = roseFrame(), s = roseBowlStop(f, FIELD_WID, null);
    const u = (s.x - f.centre[0]) * f.u[0] + (s.z - f.centre[1]) * f.u[1], v = (s.x - f.centre[0]) * f.v[0] + (s.z - f.centre[1]) * f.v[1];
    expect(u).toBeLessThan(-FIELD_WID / 2);                   // west of the field
    expect(u).toBeGreaterThan(-FIELD_WID / 2 - 6);            // but on the field level, not in the stands
    expect(Math.abs(v)).toBeLessThan(FIELD_LEN / 2);
    // facing the stands they stand in front of (west)
    expect(-Math.sin(s.yaw) * f.u[0] + -Math.cos(s.yaw) * f.u[1]).toBeLessThan(-0.9);
    // a student section east of midfield moves them to the east sideline, level with it
    const e = roseBowlStop(f, FIELD_WID, [40, 20]);
    expect((e.x - f.centre[0]) * f.u[0] + (e.z - f.centre[1]) * f.u[1]).toBeGreaterThan(FIELD_WID / 2);
    // and the stadium's walls / blocks do not cover the spot
    const walls = (manifest('rose_bowl').walls as Array<{ a: XZ; b: XZ; thickness: number }>);
    for (const w of walls) {
      const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], l2 = dx * dx + dz * dz;
      const t = Math.max(0, Math.min(1, ((s.x - w.a[0]) * dx + (s.z - w.a[1]) * dz) / l2));
      expect(Math.hypot(s.x - w.a[0] - dx * t, s.z - w.a[1] - dz * t)).toBeGreaterThan(1.5);
    }
  });
});

describe('Joe and Josie Bruin: the tour schedule', () => {
  it('walks real walk-graph routes between the campus stops, starting and ending at the stops', () => {
    const p = tour(), walks = p.legs.filter((l) => l.kind === 'walk');
    expect(walks.map((l) => l.kind === 'walk' && `${l.from}>${l.to}`)).toEqual(['bear>royce', 'royce>pauley']);
    for (const l of walks) {
      if (l.kind !== 'walk') continue;
      const a = p.stops[l.from], b = p.stops[l.to], xz = l.path.xz, n = xz.length / 2;
      expect(routeBetween(uclaWalk(), a, b), `${l.from}>${l.to}`).toBeTruthy();
      expect(Math.hypot(xz[0] - a.x, xz[1] - a.z)).toBeLessThan(0.01);
      expect(Math.hypot(xz[(n - 1) * 2] - b.x, xz[(n - 1) * 2 + 1] - b.z)).toBeLessThan(0.01);
      expect(l.path.len).toBeLessThan(3 * Math.hypot(a.x - b.x, a.z - b.z) + 60);
      // sampled every metre, the route never enters a building footprint
      for (let s = 0; s < l.path.len; s += 1) {
        const m = mascotAt(p, MASCOTS[0], TOUR_EPOCH + l.t0 + s / WALK_SPEED);
        expect(uclaWalk().buildings.inside(m.x, m.z), `${l.from}>${l.to} at ${s} m`).toBe(false);
      }
    }
    expect(p.period).toBeGreaterThan(Object.values(DWELL).reduce((a, b) => a + b, 0));
  });

  it('is a pure function of the shared clock: two clients agree, and the tour repeats every period', () => {
    const a = planTour(mascotStops(data(), blocked)!, (x, y) => routeBetween(uclaWalk(), x, y));
    const b = tour();
    expect(a.period).toBeCloseTo(b.period, 6);
    for (let k = 0; k < 60; k++) {
      const t = 1_800_000_000 + k * 97.3;
      for (const def of MASCOTS) {
        const ma = mascotAt(a, def, t), mb = mascotAt(b, def, t), mc = mascotAt(b, def, t + b.period);
        expect([ma.zone, ma.x, ma.z, ma.act]).toEqual([mb.zone, mb.x, mb.z, mb.act]);
        expect(mc.x).toBeCloseTo(mb.x, 3); expect(mc.z).toBeCloseTo(mb.z, 3);
      }
    }
  });

  it('visits the stops in order, side by side at a stop and Josie a step behind Joe on the way', () => {
    const p = tour(), seen: string[] = [];
    for (let u = 0; u < p.period; u += 5) {
      const joe = mascotAt(p, MASCOTS[0], TOUR_EPOCH + u), josie = mascotAt(p, MASCOTS[1], TOUR_EPOCH + u);
      expect(joe.zone).toBe(josie.zone);
      const d = Math.hypot(joe.x - josie.x, joe.z - josie.z);
      expect(d, `t ${u}`).toBeLessThan(2.5);
      expect(d, `t ${u}`).toBeGreaterThan(0.3);
      if (joe.stop && seen[seen.length - 1] !== joe.stop) seen.push(joe.stop);
    }
    expect(seen).toEqual([...STOP_ORDER]);
    expect(tourTime(p, TOUR_EPOCH - 1)).toBeCloseTo(p.period - 1, 6);
  });

  it('scheduled acts: a fair share of waves, cheers and dances, the 8-clap together at the Rose Bowl, nothing cut short', () => {
    const counts: Record<string, number> = {};
    for (let slot = 0; slot < 400; slot++) for (const id of ['joe', 'josie'] as const) {
      const a = scheduledAct('royce', slot, id); counts[a] = (counts[a] ?? 0) + 1;
    }
    for (const a of ['idle', 'wave', 'cheer', 'dance-bounce']) expect(counts[a], a).toBeGreaterThan(40);
    expect(scheduledAct('rosebowl', 3, 'joe')).toBe('eight-clap');
    expect(scheduledAct('rosebowl', 3, 'josie')).toBe('eight-clap');
    const p = tour(), leg = p.legs.find((l) => l.kind === 'dwell' && l.stop === 'rosebowl')!;
    const joe = mascotAt(p, MASCOTS[0], TOUR_EPOCH + leg.t0 + 2), josie = mascotAt(p, MASCOTS[1], TOUR_EPOCH + leg.t0 + 2);
    expect([joe.act, josie.act]).toEqual(['eight-clap', 'eight-clap']);
    expect(joe.actT).toBeCloseTo(josie.actT, 6);
    for (let u = 0; u < p.period; u += 0.5) {
      const m = mascotAt(p, MASCOTS[1], TOUR_EPOCH + u);
      if (m.act !== 'idle' && m.act !== 'walk') expect(m.actT).toBeLessThan(ACT_SECONDS[m.act]);
    }
  });

  it('untilStop counts down to the next visit and is 0 during it', () => {
    const p = tour(), leg = p.legs.find((l) => l.kind === 'dwell' && l.stop === 'pauley')!;
    expect(untilStop(p, 'pauley', TOUR_EPOCH + leg.t0 + 10)).toBe(0);
    expect(untilStop(p, 'pauley', TOUR_EPOCH + leg.t0 - 30)).toBeCloseTo(30, 6);
    expect(untilStop(p, 'pauley', TOUR_EPOCH + leg.t1 + 5)).toBeCloseTo(p.period - (leg.t1 - leg.t0) - 5, 6);
  });
});

describe('Joe and Josie Bruin: lines', () => {
  it('has greetings per mascot and stop, short plain lines', () => {
    for (const def of MASCOTS) {
      const bank = MASCOT_LINES[def.id];
      for (const id of STOP_ORDER) expect(bank.greet[id]?.length, `${def.id} ${id}`).toBeGreaterThan(1);
      for (const k of ['wave', 'high-five', 'eight-clap'] as const) expect(bank.react[k].length).toBeGreaterThan(0);
      for (const l of [...Object.values(bank.greet).flat(), ...Object.values(bank.react).flat()]) {
        expect(l.length).toBeLessThanOrEqual(90);
        expect(l).not.toMatch(/—/);
      }
    }
  });
});
