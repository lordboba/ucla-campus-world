import { describe, expect, it } from 'vitest';
import { distSqToSegment } from '../../src/core/math.ts';
import { buildTunnelLayout, TunnelLayout } from '../../src/tunnels/layout.ts';
import { ceilingAt, profileWalls } from '../../src/tunnels/profile.ts';
import { fixtureFile, real, realFile } from './_real.ts';

describe('tunnel layout (published file)', () => {
  const { layout } = real();

  it('lays out the whole file without warnings', () => {
    expect(layout.warnings).toEqual([]);
    expect(layout.nodes.length).toBe(realFile.nodes.length);
    expect(layout.segs.length).toBe(realFile.segments.length);
    expect(layout.nodes.filter((n) => n.chamber).length).toBe(4);
  });

  it('every segment has sane stations: finite, strictly advancing, ending at its node heights', () => {
    for (const s of layout.segs) {
      expect(s.stations.length).toBeGreaterThanOrEqual(2);
      expect(s.length).toBeGreaterThan(0.2);
      for (let i = 0; i < s.stations.length; i++) {
        const st = s.stations[i];
        for (const v of [st.x, st.z, st.lx, st.lz, st.y, st.s]) expect(Number.isFinite(v)).toBe(true);
        if (i > 0) expect(st.s).toBeGreaterThan(s.stations[i - 1].s);
        expect(Math.hypot(st.lx, st.lz)).toBeGreaterThan(0.99);
        expect(Math.hypot(st.lx, st.lz)).toBeLessThan(2.3);
      }
      expect(s.stations[0].y).toBeCloseTo(layout.nodes[s.a].y, 9);
      expect(s.stations[s.stations.length - 1].y).toBeCloseTo(layout.nodes[s.b].y, 9);
      for (const l of s.spanLen) expect(l).toBeGreaterThan(0.04);
    }
  });

  it('wall edges form closed loops: every wall end meets another wall end within 5 cm (plan and floor height)', () => {
    const ends: { x: number; z: number; y: number; top: number }[] = [];
    for (const w of layout.walls) { ends.push({ x: w.ax, z: w.az, y: w.ay, top: w.ay + w.h }, { x: w.bx, z: w.bz, y: w.by, top: w.by + w.h }); }
    let worst = 0;
    for (let i = 0; i < ends.length; i++) {
      let best = Infinity;
      for (let j = 0; j < ends.length; j++) {
        if (j === i || j === (i ^ 1)) continue; // not itself, not the other end of the same wall
        const d = Math.hypot(ends[i].x - ends[j].x, ends[i].z - ends[j].z, ends[i].y - ends[j].y);
        if (d < best) best = d;
      }
      worst = Math.max(worst, best);
    }
    expect(worst).toBeLessThan(0.05);
  });

  it('the boundary of the walkable space is completely covered by walls (sampled every 20 cm, no gap > 5 cm)', () => {
    let samples = 0, uncovered = 0;
    const nearWall = (x: number, z: number, y: number): boolean => {
      for (const w of layout.walls) {
        if (y < Math.min(w.ay, w.by) - 0.5 || y > Math.max(w.ay, w.by) + w.h) continue;
        if (distSqToSegment(x, z, w.ax, w.az, w.bx, w.bz) < 0.05 * 0.05) return true;
      }
      return false;
    };
    for (const p of layout.pieces) {
      const n = p.ring.length;
      let cx = 0, cz = 0;
      for (const q of p.ring) { cx += q[0] / n; cz += q[1] / n; }
      for (let i = 0; i < n; i++) {
        const a = p.ring[i], b = p.ring[(i + 1) % n];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 1e-6) continue;
        // outward normal of this edge (away from the piece centroid)
        let nx = (b[1] - a[1]) / len, nz = -(b[0] - a[0]) / len;
        if ((cx - a[0]) * nx + (cz - a[1]) * nz > 0) { nx = -nx; nz = -nz; }
        const steps = Math.max(1, Math.ceil(len / 0.2));
        for (let k = 0; k <= steps; k++) {
          const t = Math.min(0.999, Math.max(0.001, k / steps));
          const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
          const y = TunnelLayout.pieceFloor(p, x - nx * 0.01, z - nz * 0.01);
          samples++;
          // just outside this piece: either another piece continues there (a mouth) or a wall must be here
          const open = layout.insideWalkable(x + nx * 0.03, z + nz * 0.03, y - 0.6, y + 0.6);
          if (!open && !nearWall(x, z, y)) uncovered++;
        }
      }
    }
    expect(samples).toBeGreaterThan(50000);
    expect(uncovered).toBe(0);
  });

  it('walls bound the walkable space: inside is walkable, 3 cm behind the wall is not', () => {
    let bad = 0, n = 0;
    for (const w of layout.walls) {
      const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
      if (len < 0.2) continue;
      for (const t of [0.25, 0.5, 0.75]) {
        const x = w.ax + (w.bx - w.ax) * t, z = w.az + (w.bz - w.az) * t, y = w.ay + (w.by - w.ay) * t;
        n++;
        if (!layout.insideWalkable(x - w.nx * 0.03, z - w.nz * 0.03, y - 0.5, y + 0.5)) bad++;
        if (layout.insideWalkable(x + w.nx * 0.03, z + w.nz * 0.03, y - 0.5, y + 0.5)) bad++;
      }
    }
    expect(n).toBeGreaterThan(1500);
    expect(bad).toBe(0);
  });

  it('floorAt is continuous along every segment (centre and near both walls), ramps included', () => {
    let maxStep = 0, checked = 0;
    for (const s of layout.segs) {
      const pts = s.pts;
      for (const off of [0, 0.8, -0.8]) {
        let prev = NaN;
        for (let k = 0; k + 1 < pts.length; k++) {
          const a = pts[k], b = pts[k + 1];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len;
          const lat = off * s.halfW;
          // stay clear of the node centres themselves when offset (a chamber / box corner may be elsewhere)
          for (let d = off === 0 ? 0.01 : s.halfW + 0.3; d <= len - (off === 0 ? 0.01 : s.halfW + 0.3); d += 0.05) {
            const x = a[0] + dx * d + dz * lat, z = a[1] + dz * d - dx * lat;
            const y = layout.floorAt(x, z, Number.isFinite(prev) ? prev : layout.nodes[s.a].y);
            if (!Number.isFinite(y)) { if (off === 0) throw new Error(`void on the centreline of ${s.seg.id} at ${x.toFixed(2)},${z.toFixed(2)}`); prev = NaN; continue; }
            if (Number.isFinite(prev)) maxStep = Math.max(maxStep, Math.abs(y - prev));
            prev = y; checked++;
          }
          if (off !== 0) prev = NaN; // offsets are discontinuous in plan at bends
        }
      }
      // 1 cm inside each end (the node point of a dead end lies exactly on its cap wall)
      const n = pts.length - 1;
      const l0 = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]), l1 = Math.hypot(pts[n][0] - pts[n - 1][0], pts[n][1] - pts[n - 1][1]);
      expect(Math.abs(layout.floorAt(pts[0][0] + ((pts[1][0] - pts[0][0]) / l0) * 0.01, pts[0][1] + ((pts[1][1] - pts[0][1]) / l0) * 0.01, layout.nodes[s.a].y) - layout.nodes[s.a].y)).toBeLessThan(0.02);
      expect(Math.abs(layout.floorAt(pts[n][0] - ((pts[n][0] - pts[n - 1][0]) / l1) * 0.01, pts[n][1] - ((pts[n][1] - pts[n - 1][1]) / l1) * 0.01, layout.nodes[s.b].y) - layout.nodes[s.b].y)).toBeLessThan(0.02);
    }
    expect(checked).toBeGreaterThan(300000);
    // 5 cm of travel never changes the floor by more than 5 cm x the steepest stair (slope < 1.3)
    expect(maxStep).toBeLessThan(0.05 * 1.3 + 1e-6);
  });

  it('only the short links up to real underpasses are steep enough to become stairs', () => {
    const stairs = layout.segs.filter((s) => s.stairs).map((s) => s.seg.id).sort();
    expect(stairs).toEqual(['ts039', 'ts075', 'ts128']);
    for (const s of layout.segs) expect(s.slope).toBeLessThan(1.3);
  });

  it('every access node and dead end has its feature on a wall; chambers keep their size', () => {
    for (const n of layout.nodes) {
      if (n.node.kind === 'access' || n.node.kind === 'deadend') {
        expect(n.featureWall, n.node.id).toBeGreaterThanOrEqual(0);
        const w = layout.walls[n.featureWall], f = w.feature!;
        const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
        expect(f.u - f.width / 2).toBeGreaterThanOrEqual(-1e-6);
        expect(f.u + f.width / 2).toBeLessThanOrEqual(len + 1e-6);
        expect(f.height).toBeLessThan(w.h);
      }
      if (n.node.kind === 'chamber') {
        const xs = n.ring.map((p) => p[0]), zs = n.ring.map((p) => p[1]);
        expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(n.node.size![0], 6);
        expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(n.node.size![1], 6);
        expect(n.ceil).toBe(n.node.size![2]);
      }
    }
    const kinds = new Set(layout.nodes.filter((n) => n.node.kind === 'deadend').map((n) => layout.walls[n.featureWall].feature!.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(3); // variety, chosen deterministically
    const again = buildTunnelLayout(realFile);
    expect(again.nodes.map((n) => (n.featureWall >= 0 ? again.walls[n.featureWall].feature!.kind : ''))).toEqual(layout.nodes.map((n) => (n.featureWall >= 0 ? layout.walls[n.featureWall].feature!.kind : '')));
  });
});

describe('tunnel layout (fixture)', () => {
  const layout = buildTunnelLayout(fixtureFile());
  it('builds a mitred T junction box as wide as its widest arm', () => {
    expect(layout.warnings).toEqual([]);
    const j = layout.node('j');
    const xs = j.ring.map((p) => p[0]), zs = j.ring.map((p) => p[1]);
    expect(Math.min(...xs)).toBeCloseTo(40 - 1.2, 6); expect(Math.max(...xs)).toBeCloseTo(40 + 1.2, 6);
    expect(Math.min(...zs)).toBeCloseTo(-1.5, 6); expect(Math.max(...zs)).toBeCloseTo(1.5, 6);
    expect(j.walls.length).toBe(1); // only the far side of the T is a wall, the other three sides are mouths
  });
  it('ramps the link up to the real underpass and reports void outside', () => {
    expect(layout.floorAt(100, 0)).toBeGreaterThan(-5.5);
    expect(layout.floorAt(100, 0)).toBeLessThan(0);
    expect(layout.floorAt(135, 0)).toBe(0);
    expect(Number.isNaN(layout.floorAt(100, 50))).toBe(true);
    expect(layout.insideWalkable(20, 0)).toBe(true);
    expect(layout.insideWalkable(20, 1.6)).toBe(false);
  });
  it('gives a stand point inside the network facing into it', () => {
    const sp = layout.standPoint(layout.nodeIndex.get('a')!);
    expect(layout.insideWalkable(sp.x, sp.z)).toBe(true);
    expect(sp.yaw).toBeCloseTo(-Math.PI / 2, 6); // facing east (+x) = yaw -90 deg
  });
});

describe('bore profile', () => {
  it('vault is lower at the sides and exactly `height` at the crown; rectangle is flat', () => {
    expect(ceilingAt(1.5, 2.6, true, 0)).toBeCloseTo(2.6, 9);
    expect(ceilingAt(1.5, 2.6, true, 1.5)).toBeCloseTo(1.7, 9);
    expect(ceilingAt(1.2, 2.6, false, 1.1)).toBe(2.6);
    for (const vaulted of [true, false]) {
      const strips = profileWalls(1.5, 2.6, vaulted);
      // consecutive strips share their end points: the outline is one continuous line
      for (let i = 0; i + 1 < strips.length; i++) {
        const a = strips[i][strips[i].length - 1], b = strips[i + 1][0];
        expect(Math.hypot(a.u - b.u, a.v - b.v)).toBeLessThan(1e-9);
      }
      expect(strips[0][0]).toMatchObject({ u: 1.5, v: 0 });
      expect(strips[strips.length - 1][1]).toMatchObject({ u: -1.5, v: 0 });
    }
  });
});
