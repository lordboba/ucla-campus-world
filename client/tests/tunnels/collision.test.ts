import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../../src/player/controller.ts';
import { buildTunnelCollision } from '../../src/tunnels/collision.ts';
import { buildTunnelLayout } from '../../src/tunnels/layout.ts';
import { fixtureFile, mulberry, real } from './_real.ts';

// The player controller moves in sub-steps of at most MAX_STEP = 0.3 m and calls
// collider.resolveCircle(pos, PLAYER_RADIUS, feetY) after each one (client/src/player/controller.ts).
const MAX_STEP = 0.3;

describe('tunnel collision world (published file)', () => {
  const { layout, collider, decor, nav } = real();

  it('has one prism per wall, each at least 8 cm thick and never sticking into another tunnel', () => {
    expect(collider.grid.polys.length).toBe(layout.walls.length + decor.obstacles.length);
    expect(decor.obstacles.length).toBe(decor.stamps.length + decor.chamberProps.length);
    for (const w of layout.walls) {
      expect(w.thickness).toBeGreaterThanOrEqual(0.08);
      const mx = (w.ax + w.bx) / 2, mz = (w.az + w.bz) / 2, y = (w.ay + w.by) / 2;
      if (w.thickness > 0.1 && Math.hypot(w.bx - w.ax, w.bz - w.az) > 0.3) expect(layout.insideWalkable(mx + w.nx * w.thickness, mz + w.nz * w.thickness, y, y + w.h)).toBe(false);
    }
  });

  it('keeps a seeded random-walk bot inside the tunnels for 40 000 steps (never in the void)', () => {
    const rnd = mulberry(20240611);
    const starts = ['tn069', 'tn008', 'tn147', 'tn001', 'tn117', 'tn022', 'tn041', 'tn164'];
    let steps = 0, pushes = 0, maxClimb = 0;
    const visited = new Set<string>();
    for (const id of starts) {
      const sp = layout.standPoint(layout.nodeIndex.get(id)!);
      const p = { x: sp.x, z: sp.z };
      let y = sp.y, heading = rnd() * Math.PI * 2;
      collider.resolveCircle(p, PLAYER_RADIUS, y);
      for (let i = 0; i < 5000; i++) {
        // wander: mostly keep going, sometimes turn sharply, sometimes sprint (several sub-steps per frame)
        heading += (rnd() - 0.5) * 0.5;
        if (rnd() < 0.02) heading += (rnd() - 0.5) * Math.PI * 2;
        const sub = rnd() < 0.3 ? 2 : 1;
        for (let k = 0; k < sub; k++) {
          const before = { x: p.x, z: p.z };
          p.x += Math.cos(heading) * MAX_STEP; p.z += Math.sin(heading) * MAX_STEP;
          if (collider.resolveCircle(p, PLAYER_RADIUS, y)) { pushes++; if (Math.hypot(p.x - before.x, p.z - before.z) < 0.05) heading += Math.PI * (0.5 + rnd()); }
          const floor = layout.floorAt(p.x, p.z, y);
          if (!Number.isFinite(floor)) throw new Error(`bot left the tunnels at ${p.x.toFixed(2)}, ${p.z.toFixed(2)} (start ${id}, step ${i})`);
          maxClimb = Math.max(maxClimb, Math.abs(floor - y));
          y = floor; steps++;
        }
        if (i % 50 === 0) { const loc = nav.locate(p.x, p.z, y); if (loc?.segmentId) visited.add(loc.segmentId); }
      }
    }
    expect(steps).toBeGreaterThanOrEqual(40000);
    expect(pushes).toBeGreaterThan(1000);       // it really did run into walls
    expect(visited.size).toBeGreaterThan(20);   // and really did get around
    expect(maxClimb).toBeLessThan(0.4);         // floor change per 0.3 m sub-step (the steepest stair is ~1.15)
  });

  it('a bot can walk every segment in both directions, so every access node is reachable from every other', () => {
    // 1) physically walk each segment a->b and b->a with the controller's stepping
    const walk = (from: number, to: number, pts: [number, number][]): boolean => {
      const sp = layout.standPoint(from, 0.6);
      const p = { x: sp.x, z: sp.z };
      let y = sp.y;
      const goal = layout.standPoint(to, 0.6);
      const targets = [...pts.slice(1, -1), [goal.x, goal.z] as [number, number]];
      let ti = 0;
      for (let i = 0; i < 4000; i++) {
        const t = targets[ti];
        const dx = t[0] - p.x, dz = t[1] - p.z, d = Math.hypot(dx, dz);
        if (d < 0.7) { if (++ti >= targets.length) return true; continue; }
        p.x += (dx / d) * MAX_STEP; p.z += (dz / d) * MAX_STEP;
        collider.resolveCircle(p, PLAYER_RADIUS, y);
        const floor = layout.floorAt(p.x, p.z, y);
        if (!Number.isFinite(floor)) return false;
        y = floor;
      }
      return false;
    };
    const failed: string[] = [];
    for (const s of layout.segs) {
      const pts = s.pts as [number, number][];
      if (!walk(s.a, s.b, pts)) failed.push(`${s.seg.id} a->b`);
      if (!walk(s.b, s.a, pts.slice().reverse())) failed.push(`${s.seg.id} b->a`);
    }
    expect(failed).toEqual([]);
    // 2) the graph those segments form connects every pair of access nodes
    const exits = nav.exits;
    expect(exits.length).toBe(79);
    for (const a of [exits[0], exits[17], exits[40], exits[78]]) {
      for (const b of exits) expect(nav.shortestPath(a, b), `${a} -> ${b}`).not.toBeNull();
    }
  });

  it('follows a long route between two far-apart exits with the controller stepping (portal to basement door)', () => {
    const path = nav.shortestPath('tn001', 'tn164')!;
    expect(path.length).toBeGreaterThan(1200);
    const sp = layout.standPoint(layout.nodeIndex.get('tn001')!);
    const p = { x: sp.x, z: sp.z };
    let y = sp.y, walked = 0;
    const way: [number, number][] = [];
    path.segments.forEach((sid, i) => {
      const s = layout.segs[layout.segIndex.get(sid)!];
      const forward = s.seg.a === path.nodes[i];
      const pts = forward ? s.pts : s.pts.slice().reverse();
      for (const q of pts.slice(1)) way.push(q as [number, number]);
    });
    const end = layout.standPoint(layout.nodeIndex.get('tn164')!, 0.8);
    way[way.length - 1] = [end.x, end.z];
    let wi = 0;
    for (let i = 0; i < 20000 && wi < way.length; i++) {
      const t = way[wi], dx = t[0] - p.x, dz = t[1] - p.z, d = Math.hypot(dx, dz);
      if (d < 0.7) { wi++; continue; }
      p.x += (dx / d) * MAX_STEP; p.z += (dz / d) * MAX_STEP;
      collider.resolveCircle(p, PLAYER_RADIUS, y);
      y = layout.floorAt(p.x, p.z, y);
      expect(Number.isFinite(y)).toBe(true);
      walked += MAX_STEP;
    }
    expect(wi).toBe(way.length);
    expect(walked).toBeGreaterThan(path.length * 0.9);
    expect(walked).toBeLessThan(path.length * 1.2);
  });

  it('camera cast is stopped by walls and by the ceiling', () => {
    const s = layout.segs.find((q) => q.seg.id === 'ts047')!; // a straight trunk
    const a = s.stations[0], b = s.stations[s.stations.length - 1];
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, y = (a.y + b.y) / 2;
    const dx = (b.x - a.x) / s.length, dz = (b.z - a.z) / s.length;
    // sideways into the wall
    const side = collider.segmentCast(mx, mz, mx - dz * 6, mz + dx * 6, y + 1.5, y + 1.5);
    expect(side * 6).toBeGreaterThan(s.halfW - 0.05);
    expect(side * 6).toBeLessThan(s.halfW + 0.05);
    // along the bore, level: free
    expect(collider.segmentCast(mx, mz, mx + dx * 6, mz + dz * 6, y + 1.5, y + 1.5)).toBe(1);
    // along the bore but rising through the ceiling: cut short
    expect(collider.segmentCast(mx, mz, mx + dx * 6, mz + dz * 6, y + 1.5, y + 5)).toBeLessThan(0.5);
  });
});

describe('tunnel collision (fixture)', () => {
  it('walls have real vertical extent: a walker at another level is not blocked', () => {
    const layout = buildTunnelLayout(fixtureFile());
    const col = buildTunnelCollision(layout);
    const p = { x: 20, z: 1.45 };
    expect(col.resolveCircle(p, 0.4, -5)).toBe(true);
    expect(p.z).toBeLessThan(1.5 - 0.39);
    const q = { x: 20, z: 1.45 };
    expect(col.resolveCircle(q, 0.4, 4)).toBe(false); // 9 m above that tunnel
    expect(col.floorAt(20, 0)).toBe(-5);
    expect(Number.isNaN(col.floorAt(20, 30))).toBe(true);
  });
});
