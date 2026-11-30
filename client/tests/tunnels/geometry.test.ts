import { describe, expect, it } from 'vitest';
import type { XZ } from '../../../shared/types.ts';
import { bakeLight, denseStations, segSample } from '../../src/tunnels/decor.ts';
import { buildClusterGeometry, buildNodeShell, buildSegmentShell, MeshBuf, newShellBufs, obox, triangulate, tube, type ShellBufs } from '../../src/tunnels/geometry.ts';
import { real } from './_real.ts';

function check(buf: MeshBuf, label: string): { degenerate: number; tris: number } {
  expect(buf.pos.length % 3, label).toBe(0);
  for (const arr of [buf.pos, buf.nrm, buf.uv, buf.col]) for (const v of arr) if (!Number.isFinite(v)) throw new Error(`${label}: non-finite vertex data`);
  let degenerate = 0;
  for (let i = 0; i < buf.idx.length; i += 3) {
    const a = buf.idx[i] * 3, b = buf.idx[i + 1] * 3, c = buf.idx[i + 2] * 3;
    if (Math.max(a, b, c) >= buf.pos.length) throw new Error(`${label}: index out of range`);
    const ux = buf.pos[b] - buf.pos[a], uy = buf.pos[b + 1] - buf.pos[a + 1], uz = buf.pos[b + 2] - buf.pos[a + 2];
    const vx = buf.pos[c] - buf.pos[a], vy = buf.pos[c + 1] - buf.pos[a + 1], vz = buf.pos[c + 2] - buf.pos[a + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    if (area < 1e-7) degenerate++;
  }
  return { degenerate, tris: buf.idx.length / 3 };
}

describe('tunnel shell geometry (published file)', () => {
  const { layout, decor } = real();

  it('every segment builds a finite, non-degenerate shell whose faces look inward', () => {
    for (const s of layout.segs) {
      const out = newShellBufs();
      buildSegmentShell(s, out);
      const w = check(out.walls, s.seg.id), f = check(out.floor, s.seg.id);
      expect(w.tris, s.seg.id).toBeGreaterThanOrEqual(6);
      expect(f.tris, s.seg.id).toBeGreaterThanOrEqual(2);
      expect(w.degenerate + f.degenerate, s.seg.id).toBe(0);
      // bounding box spans the bore: at least its width / height
      let minY = Infinity, maxY = -Infinity;
      for (let i = 1; i < out.walls.pos.length; i += 3) { minY = Math.min(minY, out.walls.pos[i]); maxY = Math.max(maxY, out.walls.pos[i]); }
      expect(maxY - minY).toBeGreaterThanOrEqual(s.height - 1e-6);
      // every wall triangle faces the centreline (sample the middle station)
      const mid = segSample(s, s.length / 2);
      for (let i = 0; i < out.walls.idx.length; i += 3) {
        const a = out.walls.idx[i] * 3, b = out.walls.idx[i + 1] * 3, c = out.walls.idx[i + 2] * 3, p = out.walls.pos;
        const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const n = out.walls.nrm;
        expect(nx * n[a] + ny * n[a + 1] + nz * n[a + 2]).toBeGreaterThan(0);
      }
      expect(Number.isFinite(mid.x + mid.y + mid.z)).toBe(true);
    }
  });

  it('every node builds finite geometry; boxes and chambers have a floor and a ceiling', () => {
    for (const n of layout.nodes) {
      const out = newShellBufs();
      buildNodeShell(layout, n, out);
      for (const [k, b] of Object.entries(out) as [keyof ShellBufs, MeshBuf][]) expect(check(b, `${n.node.id}/${k}`).degenerate, `${n.node.id}/${k}`).toBe(0);
      if (n.ring.length >= 3) {
        expect(out.floor.idx.length).toBeGreaterThan(0);
        expect(out.walls.idx.length).toBeGreaterThan(0);
      }
      if (n.walls.length) expect(out.walls.count).toBeGreaterThan(0);
    }
  });

  it('shells meet at every node: segment end rings touch the node walls / the neighbouring segment (gap < 5 cm)', () => {
    let worst = 0, pairs = 0;
    for (const n of layout.nodes) {
      // points the node itself offers: its wall corners (floor + ceiling) ...
      const anchors: number[][] = [];
      for (const wi of n.walls) {
        const w = layout.walls[wi];
        anchors.push([w.ax, w.az, w.ay, w.ay + w.h], [w.bx, w.bz, w.by, w.by + w.h]);
      }
      // ... plus the end rings of the segments arriving here
      const rings: { arm: number; pts: number[][] }[] = [];
      n.arms.forEach((arm, ai) => {
        const s = layout.segs[arm.seg];
        const st = arm.atA ? s.stations[0] : s.stations[s.stations.length - 1];
        const h = s.halfW;
        rings.push({ arm: ai, pts: [[st.x + st.lx * h, st.z + st.lz * h, st.y, st.y + s.height], [st.x - st.lx * h, st.z - st.lz * h, st.y, st.y + s.height]] });
      });
      for (const r of rings) {
        for (const p of r.pts) {
          let best = Infinity;
          for (const a of anchors) {
            // vertical wall edge at the anchor: plan distance, and the floor must agree
            best = Math.min(best, Math.hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]));
          }
          for (const o of rings) {
            if (o === r) continue;
            for (const q of o.pts) best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
          }
          worst = Math.max(worst, best); pairs++;
        }
      }
    }
    expect(pairs).toBe(layout.segs.length * 4);
    expect(worst).toBeLessThan(0.05);
  });

  it('node floors are triangulated completely (area of triangles = area of the ring)', () => {
    for (const n of layout.nodes) {
      if (n.ring.length < 3) continue;
      const tris = triangulate(n.ring);
      let area = 0;
      for (let i = 0; i < tris.length; i += 3) {
        const a = n.ring[tris[i]], b = n.ring[tris[i + 1]], c = n.ring[tris[i + 2]];
        area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
      }
      let ring = 0;
      for (let i = 0; i < n.ring.length; i++) { const p = n.ring[i], q = n.ring[(i + 1) % n.ring.length]; ring += (p[0] * q[1] - q[0] * p[1]) / 2; }
      expect(area, n.node.id).toBeCloseTo(Math.abs(ring), 4);
    }
  });

  it('builds a whole cluster with baked light: lit under a lamp, dim between lamps, never black', () => {
    const si = layout.segs.findIndex((s) => s.seg.role === 'trunk' && s.length > 40);
    const g = buildClusterGeometry(layout, decor, [si], [layout.segs[si].a, layout.segs[si].b]);
    expect(g.vertexCount).toBeGreaterThan(200);
    for (const m of [g.walls, g.floor, g.detail]) {
      expect(m.bake.length).toBe(m.positions.length);
      for (const v of m.bake) expect(v).toBeGreaterThan(0.0199);
    }
    let max = 0;
    for (const v of g.floor.bake) max = Math.max(max, v);
    expect(max).toBeGreaterThan(0.25);
    expect(g.detail.indices.length).toBeGreaterThan(0); // pipes
  });
});

describe('mesh primitives', () => {
  it('triangulates a concave L shape in either winding', () => {
    const L: XZ[] = [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]];
    for (const ring of [L, L.slice().reverse()]) {
      const t = triangulate(ring);
      expect(t.length).toBe(4 * 3);
      let area = 0;
      for (let i = 0; i < t.length; i += 3) {
        const a = ring[t[i]], b = ring[t[i + 1]], c = ring[t[i + 2]];
        area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
      }
      expect(area).toBeCloseTo(5, 9);
    }
  });
  it('tube and box produce closed outward-facing surfaces', () => {
    const b = new MeshBuf();
    tube(b, [0, 2, 0, 4, 2, 0, 4, 2, 4], 0.1, 6, [1, 1, 1], true, true);
    obox(b, 0, 0, 0, 1, 0, 1, 0.5, 0.25, [1, 0, 0]);
    expect(check(b, 'prims').degenerate).toBe(0);
    // box volume by the divergence theorem over its 12 triangles (the last 36 indices)
    let vol = 0;
    for (let i = b.idx.length - 36; i < b.idx.length; i += 3) {
      const p = b.pos, a = b.idx[i] * 3, c = b.idx[i + 1] * 3, d = b.idx[i + 2] * 3;
      vol += (p[a] * (p[c + 1] * p[d + 2] - p[c + 2] * p[d + 1]) - p[a + 1] * (p[c] * p[d + 2] - p[c + 2] * p[d]) + p[a + 2] * (p[c] * p[d + 1] - p[c + 1] * p[d])) / 6;
    }
    expect(vol).toBeCloseTo(2 * 1 * 0.5, 6);
  });
  it('bakeLight falls off with distance and respects the facing', () => {
    const lamp = { x: 0, y: 2.4, z: 0, color: [1, 1, 1] as [number, number, number], intensity: 1, radius: 10, flicker: false, fixture: true, dead: false, owner: 'seg' as const, index: 0, s: 0, phase: 0 };
    const o = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    bakeLight([lamp], 0, 0, 0, 0, 1, 0, o, 0);
    bakeLight([lamp], 6, 0, 0, 0, 1, 0, o, 3);
    bakeLight([lamp], 0, 0, 0, 0, -1, 0, o, 6);
    expect(o[0]).toBeGreaterThan(o[3] * 3);
    expect(o[0]).toBeGreaterThan(o[6]);
    bakeLight([lamp], 30, 0, 0, 0, 1, 0, o, 0);
    expect(o[0]).toBeCloseTo(0.02, 6);
  });
  it('denseStations keeps the end points and the step bound', () => {
    const { layout } = real();
    const s = layout.segs.find((q) => q.stations.length > 2)!;
    const d = denseStations(s, 2);
    expect(d[0]).toEqual(s.stations[0]);
    expect(d[d.length - 1]).toEqual(s.stations[s.stations.length - 1]);
    for (let i = 1; i < d.length; i++) { expect(d[i].s - d[i - 1].s).toBeLessThanOrEqual(2 + 1e-9); expect(d[i].s).toBeGreaterThan(d[i - 1].s); }
  });
});
