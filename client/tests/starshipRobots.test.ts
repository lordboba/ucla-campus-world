import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PolyGraph } from '../src/ambient/walkGraph.ts';
import {
  STARSHIP_COUNT, STARSHIP_MAX_SPEED, STARSHIP_MIN_SPEED, STARSHIP_SPAWN_MAX_R, STARSHIP_SPAWN_MIN_R,
  StarshipFleet, advanceCursor, buildManifest, bumpCheck, bumpRobot, cursorPose, isRollable, makeRobot, needsRespawn,
  pickNextNode, pickRespawnNode, placeRobot, shouldYield, smoothYaw, starshipRng, stepRobot,
  type ManifestDorm, type ManifestVenue, type PathCursor,
} from '../src/mount/starshipRobots.ts';

const world = (f: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../public/world/${f}`, import.meta.url)), 'utf8'));
const venues = (world('dining.json') as { venues: ManifestVenue[] }).venues;
const dorms = (world('dorms.json') as { dorms: ManifestDorm[] }).dorms;

type P = [number, number];
/** A connected grid of sidewalks every 20 m over -100..100, plus one staircase spur off the origin. */
function grid(): PolyGraph {
  const lines: Array<{ id: string; kind: string; width: number; points: P[] }> = [];
  for (let k = -100; k <= 100; k += 20) {
    lines.push({ id: `h${k}`, kind: 'footway', width: 3, points: [[-100, k], [100, k]] });
    lines.push({ id: `v${k}`, kind: 'footway', width: 3, points: [[k, -100], [k, 100]] });
  }
  lines.push({ id: 'stairs', kind: 'steps', width: 2, points: [[0, 0], [8, 8]] });
  return PolyGraph.build(lines, { maxSeg: 10, cost: (p) => (p.kind === 'steps' ? 1.5 : 1) });
}
const flat = (): number => 0;

describe('Starship manifests', () => {
  it('names a real dining venue and a real Hill residence hall, deterministically per robot', () => {
    const names = new Set(dorms.filter((d) => d.onHill && d.inZone).map((d) => d.name));
    const kitchens = new Set(venues.flatMap((v) => [v.shortName ?? v.name, v.name]));
    for (let i = 0; i < STARSHIP_COUNT; i++) {
      const m = buildManifest(i, venues, dorms);
      expect(m).not.toBeNull();
      expect(names.has(m!.dorm)).toBe(true);
      expect(kitchens.has(m!.venue)).toBe(true);
      expect(m!.items[0]).not.toBe(m!.items[1]);
      expect(m!.text.startsWith(`Starship #${String(i + 1).padStart(2, '0')}: Delivering `)).toBe(true);
      expect(m!.text).not.toContain('—');
      expect(buildManifest(i, venues, dorms)).toEqual(m);
    }
    const texts = new Set(Array.from({ length: STARSHIP_COUNT }, (_, i) => buildManifest(i, venues, dorms)!.text));
    expect(texts.size).toBeGreaterThan(STARSHIP_COUNT / 2);
  });

  it('returns null when there is nothing to deliver', () => {
    expect(buildManifest(0, [], dorms)).toBeNull();
    expect(buildManifest(0, venues, [])).toBeNull();
  });
});

describe('Starship path following', () => {
  it('never takes a staircase and keeps going straight more often than not', () => {
    const g = grid();
    const origin = g.nearest(0, 0, 1);
    let stairsEdges = 0;
    for (let k = g.adjStart[origin]; k < g.adjStart[origin + 1]; k++) if (!isRollable(g, k)) stairsEdges++;
    expect(stairsEdges).toBe(1);
    const rand = starshipRng(7);
    const west = g.nearest(-10, 0, 1);
    for (let i = 0; i < 50; i++) {
      const nb = pickNextNode(g, origin, west, rand);
      expect(Math.hypot(g.x[nb] - 8, g.z[nb] - 8)).toBeGreaterThan(1);   // not up the stairs
      expect(nb).not.toBe(west);
    }
  });

  it('advances along edges by the distance asked and stays on the graph', () => {
    const g = grid(), rand = starshipRng(3);
    const a = g.nearest(-100, -100, 1), b = g.nearest(-90, -100, 1);
    const c: PathCursor = { from: a, to: b, along: 0, len: 10 };
    const pose = { x: 0, z: 0, yaw: 0 };
    advanceCursor(g, c, 4, rand);
    cursorPose(g, c, 0, pose);
    expect(pose.x).toBeCloseTo(-96, 3);
    expect(pose.z).toBeCloseTo(-100, 3);
    expect(pose.yaw).toBeCloseTo(-Math.PI / 2, 3);   // heading +x
    for (let i = 0; i < 200; i++) {
      expect(advanceCursor(g, c, 3.3, rand)).toBe(true);
      cursorPose(g, c, 0, pose);
      const onLine = Math.min(...[-100, -80, -60, -40, -20, 0, 20, 40, 60, 80, 100].map((k) => Math.min(Math.abs(pose.x - k), Math.abs(pose.z - k))));
      expect(onLine).toBeLessThan(1e-3);
    }
  });

  it('smooths the heading the short way round', () => {
    const y = smoothYaw(3.0, -3.0, 5, 0.05);
    expect(y > 3.0 || y < -3.0).toBe(true);
  });

  it('robots cruise at 1.5 to 2.2 m/s with spinning wheels and heights from groundAt', () => {
    const g = grid(), rand = starshipRng(11), ev = { startedWaiting: false };
    for (let i = 0; i < STARSHIP_COUNT; i++) {
      const r = makeRobot(i, null);
      expect(r.cruise).toBeGreaterThanOrEqual(STARSHIP_MIN_SPEED);
      expect(r.cruise).toBeLessThanOrEqual(STARSHIP_MAX_SPEED);
      expect(placeRobot(r, g, g.nearest(40, 40, 1), rand)).toBe(true);
      let moved = 0, px = r.x, pz = r.z;
      for (let k = 0; k < 200; k++) {
        stepRobot(r, g, 0.05, 1000, 1000, (x, z) => 0.01 * x + 2, rand, ev);
        moved += Math.hypot(r.x - px, r.z - pz); px = r.x; pz = r.z;
        expect(r.y).toBeCloseTo(0.01 * r.x + 2, 5);
      }
      expect(r.speed).toBeCloseTo(r.cruise, 3);
      expect(moved).toBeGreaterThan(r.cruise * 10 * 0.6);
      expect(moved).toBeLessThan(r.cruise * 10 * 1.2);
      expect(r.wheel).toBeLessThan(0);
    }
  });
});

describe('Starship yielding and bumps', () => {
  it('yields only to a player in front within 3 m, with hysteresis', () => {
    // yaw 0 faces -z
    expect(shouldYield(0, 0, 0, 0, -2.5)).toBe(true);
    expect(shouldYield(0, 0, 0, 0, -3.2)).toBe(false);
    expect(shouldYield(0, 0, 0, 0, -3.2, true)).toBe(true);
    expect(shouldYield(0, 0, 0, 0, 2)).toBe(false);      // behind
    expect(shouldYield(0, 0, 0, 2, -1)).toBe(false);     // beside
  });

  it('stops for the player, reports it once, and resumes when the way is clear', () => {
    const g = grid(), rand = starshipRng(5), ev = { startedWaiting: false };
    const r = makeRobot(0, null);
    const a = g.nearest(-100, 0, 1), b = g.nearest(-90, 0, 1);
    r.lane = 0;
    r.cursor = { from: a, to: b, along: 0, len: 10 }; r.active = true; r.x = -100; r.z = 0; r.yaw = -Math.PI / 2;
    let starts = 0;
    for (let k = 0; k < 60; k++) { stepRobot(r, g, 0.05, -97.5, 0, flat, rand, ev); if (ev.startedWaiting) starts++; }
    expect(starts).toBe(1);
    expect(r.waiting).toBe(true);
    expect(r.speed).toBe(0);
    const stoppedAt = r.x;
    for (let k = 0; k < 60; k++) stepRobot(r, g, 0.05, 500, 500, flat, rand, ev);
    expect(r.waiting).toBe(false);
    expect(r.x).toBeGreaterThan(stoppedAt + 1);
  });

  it('only a fast rider moving into a robot bumps it, and it bounces then recovers', () => {
    expect(bumpCheck(0, 0, -0.8, 0, 2, 0)).toBeNull();      // too slow
    expect(bumpCheck(0, 0, -2, 0, 8, 0)).toBeNull();        // too far
    expect(bumpCheck(0, 0, -0.8, 0, -8, 0)).toBeNull();     // moving away
    const hit = bumpCheck(0, 0, -0.8, 0.1, 8, 0)!;
    expect(hit).not.toBeNull();
    expect(hit.nx).toBeGreaterThan(0.9);

    const g = grid(), rand = starshipRng(9), ev = { startedWaiting: false };
    const r = makeRobot(1, null);
    expect(placeRobot(r, g, g.nearest(40, 40, 1), rand)).toBe(true);
    bumpRobot(r, hit);
    let maxHop = 0, maxOff = 0;
    for (let k = 0; k < 40; k++) { stepRobot(r, g, 0.05, 500, 500, flat, rand, ev); maxHop = Math.max(maxHop, r.hop); maxOff = Math.max(maxOff, Math.hypot(r.ox, r.oz)); }
    expect(maxHop).toBeGreaterThan(0.1);
    expect(maxOff).toBeGreaterThan(0.3);
    for (let k = 0; k < 200; k++) stepRobot(r, g, 0.05, 500, 500, flat, rand, ev);
    expect(r.hop).toBe(0);
    expect(r.stun).toBe(0);
    expect(Math.hypot(r.ox, r.oz)).toBeLessThan(0.1);
    expect(r.speed).toBeGreaterThan(1);
  });
});

describe('Starship respawn', () => {
  it('recycles robots beyond 150 m onto rollable nodes in a ring around the player, spaced apart', () => {
    expect(needsRespawn(0, 0, 151, 0)).toBe(true);
    expect(needsRespawn(0, 0, 100, 0)).toBe(false);
    const g = grid(), rand = starshipRng(21);
    const taken: Array<{ x: number; z: number }> = [];
    for (let i = 0; i < 6; i++) {
      const n = pickRespawnNode(g, 0, 0, rand, { minComp: 1, taken });
      expect(n).toBeGreaterThanOrEqual(0);
      const x = g.x[n], z = g.z[n], d = Math.hypot(x, z);
      expect(d).toBeGreaterThanOrEqual(STARSHIP_SPAWN_MIN_R * 0.8);
      expect(d).toBeLessThanOrEqual(STARSHIP_SPAWN_MAX_R + 20);
      for (const t of taken) expect(Math.hypot(t.x - x, t.z - z)).toBeGreaterThanOrEqual(12);
      taken.push({ x, z });
    }
    expect(pickRespawnNode(g, 5000, 5000, rand)).toBe(-1);   // nothing near: no spawn
  });
});

describe('StarshipFleet view', () => {
  it('draws active robots as instanced parts (six wheels each) and disposes cleanly', () => {
    const fleet = new StarshipFleet(4);
    const g = grid(), rand = starshipRng(1);
    const robots = [0, 1, 2, 3].map((i) => makeRobot(i, null));
    expect(placeRobot(robots[0], g, g.nearest(0, 20, 1), rand)).toBe(true);
    expect(placeRobot(robots[2], g, g.nearest(20, 0, 1), rand)).toBe(true);
    fleet.sync(robots, 1);
    const counts = Object.fromEntries(fleet.group.children.map((c) => [c.name, (c as unknown as { count: number }).count]));
    expect(counts['starship:body']).toBe(2);
    expect(counts['starship:flag']).toBe(2);
    expect(counts['starship:wheels']).toBe(12);
    expect(fleet.group.children.length).toBe(6);
    expect(fleet.group.children.every((c) => c.visible)).toBe(true);
    // none out: every part hidden (a zero-instance InstancedMesh still costs a draw)
    for (const r of robots) r.active = false;
    fleet.sync(robots, 2);
    expect(fleet.group.children.some((c) => c.visible)).toBe(false);
    fleet.dispose();
  });
});
