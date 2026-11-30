import { describe, expect, it } from 'vitest';
import { drapePolyline, drapeRing, mergeMeshData } from '../../src/terrain/index.ts';
import type { MeshData } from '../../src/terrain/index.ts';
import { drapeError, planArea, ringArea, syntheticHeightfield, uclaTerrain, uclaZone } from './helpers.ts';

function maxEdgeLength(m: MeshData): number {
  let max = 0;
  const p = m.positions;
  for (let i = 0; i < m.indices.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = m.indices[i + k] * 3, b = m.indices[i + ((k + 1) % 3)] * 3;
      max = Math.max(max, Math.hypot(p[a] - p[b], p[a + 2] - p[b + 2]));
    }
  }
  return max;
}

/** Undirected edge -> number of triangles using it. */
function edgeUse(m: MeshData): Map<string, number> {
  const use = new Map<string, number>();
  for (let i = 0; i < m.indices.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = m.indices[i + k], b = m.indices[i + ((k + 1) % 3)];
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      use.set(key, (use.get(key) ?? 0) + 1);
    }
  }
  return use;
}

function distToRing(x: number, z: number, rings: ReadonlyArray<ReadonlyArray<readonly [number, number]>>): number {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      best = Math.min(best, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
    }
  }
  return best;
}

describe('drapePolyline', () => {
  const hf = uclaTerrain().heightfield;

  it('builds a ribbon of the requested width with short segments, facing up', () => {
    const slope = syntheticHeightfield((x) => 0.25 * x);
    const m = drapePolyline([[-20, 0], [20, 0]], 4, slope, 2.5, { offset: 0.1 });
    // 40 m / 2.5 => 16 segments, 17 rows; width 4 > 2.5 => 2 strips, 3 columns
    expect(m.positions.length / 3).toBe(17 * 3);
    expect(m.indices.length).toBe(16 * 2 * 6);
    expect(planArea(m).allUp).toBe(true);
    expect(planArea(m).area).toBeCloseTo(40 * 4, 3);
    expect(maxEdgeLength(m)).toBeLessThanOrEqual(Math.hypot(2.5, 2) + 1e-6);
    for (let v = 0; v < m.positions.length / 3; v++) {
      const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2];
      expect(Math.abs(y - (0.25 * x + 0.1))).toBeLessThan(0.011);   // fixture heights are quantised to 1 cm
      expect(Math.abs(z)).toBeLessThanOrEqual(2 + 1e-6);
    }
    // heading east: u = 0 is the left (north, -z) edge; v runs along the line in widths
    expect(m.positions[2]).toBeCloseTo(-2, 6);
    expect(m.uvs[0]).toBe(0);
    expect(m.uvs[(17 * 3 - 1) * 2]).toBe(1);
    expect(m.uvs[(17 * 3 - 1) * 2 + 1]).toBeCloseTo(10, 5);
    // lit like the ground: normal of the plane y = 0.25 x
    const inv = 1 / Math.hypot(0.25, 1);
    expect(m.normals[3 * 20]).toBeCloseTo(-0.25 * inv, 3);
    expect(m.normals[3 * 20 + 1]).toBeCloseTo(inv, 3);
  });

  it('keeps the width through corners (miter) and ignores duplicate points', () => {
    const flat = syntheticHeightfield(() => 0);
    const m = drapePolyline([[0, 0], [0, 0], [10, 0], [10, 10]], 2, flat, 100);
    expect(m.positions.length / 3).toBe(3 * 2);
    // corner vertex pair at (10, 0): mitered to the diagonal, |offset| = half width * sqrt(2)
    const lx = m.positions[2 * 3], lz = m.positions[2 * 3 + 2];
    expect(Math.hypot(lx - 10, lz)).toBeCloseTo(Math.SQRT2, 5);
    expect(planArea(m).allUp).toBe(true);
    expect(drapePolyline([[1, 1]], 2, flat, 5).indices.length).toBe(0);
    expect(drapePolyline([[1, 1], [2, 2]], 0, flat, 5).indices.length).toBe(0);
  });

  it('follows the real UCLA terrain: every vertex on the ground + offset, lifted at most maxLift over bulges', () => {
    const zone = uclaZone();
    const offset = 0.06;
    let verts = 0, liftedVerts = 0;
    for (const road of zone.roads.slice(0, 60)) {
      const exact = drapePolyline(road.points, road.width, hf, 2.5, { offset, maxLift: 0 });
      const lifted = drapePolyline(road.points, road.width, hf, 2.5, { offset });
      expect(lifted.positions.length).toBe(exact.positions.length);
      for (let v = 0; v < exact.positions.length / 3; v++, verts++) {
        const y = hf.heightAt(exact.positions[v * 3], exact.positions[v * 3 + 2]) + offset;
        expect(Math.abs(exact.positions[v * 3 + 1] - y)).toBeLessThan(2e-3);   // float32 storage of world coordinates
        const lift = lifted.positions[v * 3 + 1] - exact.positions[v * 3 + 1];
        expect(lift).toBeGreaterThanOrEqual(0);
        expect(lift).toBeLessThanOrEqual(0.5 + 1e-4);
        if (lift > 1e-4) liftedVerts++;
      }
    }
    expect(verts).toBeGreaterThan(5000);
    expect(liftedVerts).toBeGreaterThan(0);
    expect(liftedVerts).toBeLessThan(verts);
  });

  it('the lift clears ground that bulges between vertices', () => {
    // a 1 m high, 2 m wide kerb-like ridge across a path sampled every 4 m: the ridge falls between two rows
    const ridge = syntheticHeightfield((x) => Math.max(0, 1 - Math.abs(x - 2)), { cellSize: 1, cols: 81, rows: 41, originX: -40, originZ: -20 });
    const exact = drapePolyline([[-8, 0], [8, 0]], 2, ridge, 4, { offset: 0.05, maxLift: 0 });
    const lifted = drapePolyline([[-8, 0], [8, 0]], 2, ridge, 4, { offset: 0.05 });
    const midY = (m: typeof exact, row: number): number => (m.positions[(row * 2) * 3 + 1] + m.positions[((row + 1) * 2) * 3 + 1]) / 2;
    // rows at x = -8, -4, 0, 4, 8; the ridge top (x = 2) is midway between rows 2 and 3
    expect(midY(exact, 2)).toBeCloseTo(0.05, 2);                 // buried 1 m under the ridge
    expect(midY(lifted, 2)).toBeCloseTo(0.05 + 0.5, 2);          // raised by the cap
    const tall = drapePolyline([[-8, 0], [8, 0]], 2, ridge, 4, { offset: 0.05, maxLift: 2 });
    expect(midY(tall, 2)).toBeGreaterThanOrEqual(1.05 - 1e-3);   // clears the ridge when allowed to
    expect(tall.positions[1]).toBeCloseTo(0.05, 2);              // untouched away from it
  });

  it('follows the real UCLA terrain between vertices within tolerance (all roads and paths)', () => {
    const zone = uclaZone();
    const offset = 0.06;
    const parts: MeshData[] = [];
    for (const line of [...zone.roads, ...zone.paths]) parts.push(drapePolyline(line.points, line.width, hf, 2.5, { offset }));
    const all = mergeMeshData(parts);
    const err = drapeError(all, hf, offset);
    expect(err.samples).toBeGreaterThan(500000);
    expect(err.mean).toBeLessThan(0.03);     // measured 0.020 m
    expect(err.p95).toBeLessThan(0.12);
    expect(err.max).toBeLessThan(2.5);       // measured 1.69 m, at a retaining wall the 2.5 m grid cannot resolve
    // coarser segments are cheaper and looser
    const coarse = mergeMeshData(zone.roads.map((r) => drapePolyline(r.points, r.width, hf, 6, { offset })));
    const fine = mergeMeshData(zone.roads.map((r) => drapePolyline(r.points, r.width, hf, 2.5, { offset })));
    expect(coarse.indices.length).toBeLessThan(fine.indices.length / 2);
    expect(drapeError(coarse, hf, offset).mean).toBeGreaterThan(drapeError(fine, hf, offset).mean);
  });
});

describe('drapeRing', () => {
  const hf = uclaTerrain().heightfield;

  it('triangulates a square without subdivision when it is small and flat', () => {
    const flat = syntheticHeightfield(() => 1);
    const m = drapeRing([[0, 0], [2, 0], [2, 2], [0, 2]], flat, { offset: 0.5 });
    expect(m.indices.length).toBe(6);
    expect(m.positions.length / 3).toBe(4);
    expect(planArea(m)).toEqual({ area: 4, allUp: true });
    expect(m.positions[1]).toBeCloseTo(1.5, 5);
    expect(m.normals[1]).toBeCloseTo(1, 6);
    expect(m.uvs[2]).toBeCloseTo(2 / 8, 6);
  });

  it('faces up for either winding, drops a closing point, and handles degenerate input', () => {
    const flat = syntheticHeightfield(() => 0);
    const cw = drapeRing([[0, 0], [0, 4], [4, 4], [4, 0], [0, 0]], flat);
    const ccw = drapeRing([[0, 0], [4, 0], [4, 4], [0, 4]], flat);
    expect(cw.positions.length / 3).toBe(ccw.positions.length / 3);
    expect(planArea(cw).allUp).toBe(true);
    expect(planArea(ccw).allUp).toBe(true);
    expect(drapeRing([[0, 0], [1, 1]], flat).indices.length).toBe(0);
    expect(drapeRing([[0, 0], [1, 1], [2, 2]], flat).indices.length).toBe(0);
  });

  it('splits every edge longer than maxEdge, conserves area and stays crack-free (no T-junctions)', () => {
    const flat = syntheticHeightfield(() => 0);
    const ring: Array<[number, number]> = [[-30, -20], [35, -22], [38, 5], [10, 2], [8, 24], [-28, 20]];   // concave
    const m = drapeRing(ring, flat, { maxEdge: 4 });
    expect(maxEdgeLength(m)).toBeLessThanOrEqual(4 + 1e-6);
    const { area, allUp } = planArea(m);
    expect(allUp).toBe(true);
    expect(area).toBeCloseTo(ringArea(ring), 2);
    // manifold: interior edges are shared by exactly two triangles, and edges used once lie on the ring outline
    const p = m.positions;
    let boundary = 0;
    for (const [key, n] of edgeUse(m)) {
      expect(n).toBeLessThanOrEqual(2);
      if (n === 1) {
        const [a, b] = key.split('-').map(Number);
        expect(distToRing((p[a * 3] + p[b * 3]) / 2, (p[a * 3 + 2] + p[b * 3 + 2]) / 2, [ring])).toBeLessThan(1e-3);
        boundary++;
      }
    }
    expect(boundary).toBeGreaterThan(ring.length);
  });

  it('respects holes', () => {
    const flat = syntheticHeightfield(() => 0);
    const outer: Array<[number, number]> = [[-20, -20], [20, -20], [20, 20], [-20, 20]];
    const hole: Array<[number, number]> = [[-5, -5], [5, -5], [5, 5], [-5, 5]];
    const m = drapeRing(outer, flat, { holes: [hole], maxEdge: 5 });
    expect(planArea(m).area).toBeCloseTo(1600 - 100, 3);
    expect(planArea(m).allUp).toBe(true);
    const p = m.positions;
    for (let i = 0; i < m.indices.length; i += 3) {
      const cx = (p[m.indices[i] * 3] + p[m.indices[i + 1] * 3] + p[m.indices[i + 2] * 3]) / 3;
      const cz = (p[m.indices[i] * 3 + 2] + p[m.indices[i + 1] * 3 + 2] + p[m.indices[i + 2] * 3 + 2]) / 3;
      expect(Math.abs(cx) < 5 && Math.abs(cz) < 5).toBe(false);
    }
    for (const [key, n] of edgeUse(m)) {
      if (n !== 1) continue;
      const [a, b] = key.split('-').map(Number);
      expect(distToRing((p[a * 3] + p[b * 3]) / 2, (p[a * 3 + 2] + p[b * 3 + 2]) / 2, [outer, hole])).toBeLessThan(1e-3);
    }
  });

  it('refines adaptively: dense on a bank, coarse on flat ground and on an even slope', () => {
    const bank = syntheticHeightfield((x) => (x < 0 ? 0 : x < 5 ? x * 0.8 : 4), { cols: 81, rows: 81, originX: -100, originZ: -100 });
    const ring: Array<[number, number]> = [[-60, -60], [60, -60], [60, 60], [-60, 60]];
    const adaptive = drapeRing(ring, bank, { maxEdge: 40, tolerance: 0.05 });
    const uniform = drapeRing(ring, bank, { maxEdge: 40, tolerance: 0 });
    expect(adaptive.indices.length).toBeGreaterThan(uniform.indices.length * 4);
    expect(drapeError(adaptive, bank, 0.04).max).toBeLessThan(0.6);
    expect(drapeError(uniform, bank, 0.04).max).toBeGreaterThan(1);
    const ramp = syntheticHeightfield((x, z) => 0.2 * x + 0.1 * z, { cols: 81, rows: 81, originX: -100, originZ: -100 });
    expect(drapeRing(ring, ramp, { maxEdge: 400, tolerance: 0.05 }).indices.length).toBe(6);
    // vertices near the bank are denser than far from it
    let near = 0, far = 0;
    for (let v = 0; v < adaptive.positions.length / 3; v++) { if (Math.abs(adaptive.positions[v * 3] - 2.5) < 10) near++; else far++; }
    expect(near).toBeGreaterThan(far);
  });

  it('follows the real UCLA terrain within tolerance (every non-grass area of the zone)', () => {
    const zone = uclaZone();
    const offset = 0.04;
    const parts: MeshData[] = [];
    let ringAreaSum = 0;
    for (const a of zone.areas) {
      if (a.kind === 'grass' || a.kind === 'forest') continue;
      const m = drapeRing(a.ring, hf, { offset });
      parts.push(m);
      ringAreaSum += ringArea(a.ring);
      for (let v = 0; v < m.positions.length / 3; v++) {
        expect(Math.abs(m.positions[v * 3 + 1] - offset - hf.heightAt(m.positions[v * 3], m.positions[v * 3 + 2]))).toBeLessThan(2e-3);
      }
    }
    const all = mergeMeshData(parts);
    expect(parts.length).toBeGreaterThan(100);
    expect(maxEdgeLength(all)).toBeLessThanOrEqual(10 + 1e-3);
    expect(planArea(all).allUp).toBe(true);
    expect(Math.abs(planArea(all).area - ringAreaSum) / ringAreaSum).toBeLessThan(0.01);   // self-touching OSM rings cost a little
    const err = drapeError(all, hf, offset);
    expect(err.mean).toBeLessThan(0.03);
    expect(err.p95).toBeLessThan(0.1);
    expect(err.max).toBeLessThan(2);
    expect(all.indices.length / 3).toBeLessThan(40000);
  });

  it('follows the largest lawn of the zone and stays within the triangle budget of its options', () => {
    const zone = uclaZone();
    const lawn = zone.areas.filter((a) => a.kind === 'grass').sort((a, b) => ringArea(b.ring) - ringArea(a.ring))[0];
    const fine = drapeRing(lawn.ring, hf);
    const cheap = drapeRing(lawn.ring, hf, { maxEdge: 20, minEdge: 5, tolerance: 0.25 });
    expect(cheap.indices.length).toBeLessThan(fine.indices.length / 2);
    expect(drapeError(fine, hf, 0.04).mean).toBeLessThan(0.04);
    expect(drapeError(cheap, hf, 0.04).mean).toBeLessThan(0.1);
    expect(planArea(fine).area).toBeCloseTo(planArea(cheap).area, 0);
    const capped = drapeRing(lawn.ring, hf, { maxTriangles: 500 });
    expect(capped.indices.length / 3).toBeLessThan(fine.indices.length / 3);
  });
});

describe('mergeMeshData', () => {
  it('concatenates buffers and rebases indices', () => {
    const flat = syntheticHeightfield(() => 0);
    const a = drapeRing([[0, 0], [2, 0], [2, 2], [0, 2]], flat);
    const b = drapeRing([[10, 0], [12, 0], [12, 2]], flat);
    const m = mergeMeshData([a, b]);
    expect(m.positions.length / 3).toBe(7);
    expect(m.indices.length).toBe(9);
    expect(Math.min(...m.indices.slice(6))).toBe(4);
    expect(m.positions[4 * 3]).toBeGreaterThanOrEqual(10);
    expect(mergeMeshData([]).indices.length).toBe(0);
  });
});
