import { describe, expect, it } from 'vitest';
import type { Polyline, Zone } from '../../../shared/types.ts';
import { BuildingIndex, buildWalkGraph, isGroundBuilding, PolyGraph } from '../../src/ambient/walkGraph.ts';
import { uclaPois, uclaWalk, uclaZone } from './_data.ts';

function pointInRing(x: number, z: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

describe('walk graph from the real ucla.json', () => {
  it('builds a dense network dominated by one connected component', () => {
    const { graph } = uclaWalk();
    expect(graph.nodeCount).toBeGreaterThan(8000);
    expect(graph.totalLength()).toBeGreaterThan(60_000);
    // component bookkeeping is consistent
    expect(graph.compSize.reduce((a, b) => a + b, 0)).toBe(graph.nodeCount);
    for (let i = 1; i < graph.compSize.length; i++) expect(graph.compSize[i]).toBeLessThanOrEqual(graph.compSize[i - 1]);
    expect(graph.compSize[0] / graph.nodeCount).toBeGreaterThan(0.7);
    // every edge joins two nodes of the same component; path edges are at most maxSeg long (door spurs up to 30 m)
    let long = 0;
    for (let n = 0; n < graph.nodeCount; n++) {
      for (let k = graph.adjStart[n]; k < graph.adjStart[n + 1]; k++) {
        expect(graph.comp[graph.adjNode[k]]).toBe(graph.comp[n]);
        expect(graph.adjLen[k]).toBeLessThanOrEqual(30.5);
        if (graph.adjLen[k] > 10.5) long++;
      }
    }
    expect(long / graph.adjNode.length).toBeLessThan(0.03);
  });

  it('has no node inside a ground-level building footprint (independent brute-force check)', () => {
    const { graph } = uclaWalk(), zone = uclaZone();
    const solid = zone.buildings.filter(isGroundBuilding).map((b) => {
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (const p of b.footprint) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
      return { b, minX, minZ, maxX, maxZ };
    });
    let bad = 0;
    for (let n = 0; n < graph.nodeCount; n++) {
      const x = graph.x[n], z = graph.z[n];
      for (const s of solid) {
        if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
        if (pointInRing(x, z, s.b.footprint) && !(s.b.holes ?? []).some((h) => pointInRing(x, z, h))) { bad++; break; }
      }
    }
    expect(bad).toBe(0);
  });

  it('edge midpoints do not cut through buildings either', () => {
    const { graph, buildings } = uclaWalk();
    let bad = 0;
    for (let n = 0; n < graph.nodeCount; n++) for (let k = graph.adjStart[n]; k < graph.adjStart[n + 1]; k++) {
      const m = graph.adjNode[k];
      if (buildings.inside((graph.x[n] + graph.x[m]) / 2, (graph.z[n] + graph.z[m]) / 2)) bad++;
    }
    expect(bad).toBe(0);
  });

  it('snaps named destinations onto usable components, outside every footprint', () => {
    const { graph, dests, buildings, minComp } = uclaWalk();
    const kinds = new Set(dests.map((d) => d.kind));
    for (const k of ['classroom', 'building', 'bench', 'cafe', 'stop']) expect(kinds.has(k as never)).toBe(true);
    expect(dests.filter((d) => d.kind === 'classroom').length).toBeGreaterThan(50);
    for (const d of dests) {
      expect(graph.compSize[graph.comp[d.node]]).toBeGreaterThanOrEqual(minComp);
      expect(buildings.inside(d.x, d.z)).toBe(false);
    }
    expect(dests.some((d) => d.name === 'Royce Hall')).toBe(true);
    expect(dests.some((d) => d.name === 'Powell Library')).toBe(true);
  });

  it('routes along Bruin Walk: contiguous, deterministic, allocation-free A*', () => {
    const { graph } = uclaWalk();
    const a = graph.nearest(-94, 0, 15, 40), b = graph.nearest(-400, 19, 15, 40);
    expect(a).toBeGreaterThanOrEqual(0); expect(b).toBeGreaterThanOrEqual(0);
    const out = new Int32Array(256), again = new Int32Array(256);
    const n = graph.findPath(a, b, out);
    expect(n).toBeGreaterThan(20);
    expect(out[0]).toBe(a); expect(out[n - 1]).toBe(b);
    let len = 0;
    for (let i = 1; i < n; i++) { const w = graph.edgeWidth(out[i - 1], out[i]); expect(w).toBeGreaterThan(0); len += Math.hypot(graph.x[out[i]] - graph.x[out[i - 1]], graph.z[out[i]] - graph.z[out[i - 1]]); }
    // Bruin Walk is nearly straight: the route is not much longer than the crow flies
    const crow = Math.hypot(graph.x[a] - graph.x[b], graph.z[a] - graph.z[b]);
    expect(len).toBeLessThan(crow * 1.25);
    expect(graph.findPath(a, b, again)).toBe(n);
    expect(Array.from(again.subarray(0, n))).toEqual(Array.from(out.subarray(0, n)));
    // truncation keeps the first nodes; other components are unreachable
    const short = new Int32Array(8);
    expect(graph.findPath(a, b, short)).toBe(8);
    expect(Array.from(short)).toEqual(Array.from(out.subarray(0, 8)));
    const other = Array.from(graph.comp).findIndex((c) => c !== graph.comp[a]);
    if (other >= 0) expect(graph.findPath(a, other, out)).toBe(0);
  });

  it('is deterministic', () => {
    const w1 = uclaWalk(), w2 = buildWalkGraph(uclaZone(), uclaPois());
    expect(w2.graph.nodeCount).toBe(w1.graph.nodeCount);
    expect(w2.graph.compSize).toEqual(w1.graph.compSize);
    expect(w2.dests.map((d) => d.node)).toEqual(w1.dests.map((d) => d.node));
  });
});

describe('PolyGraph / BuildingIndex on fixtures', () => {
  const line = (id: string, pts: [number, number][], width = 2.5, kind = 'footway'): Polyline => ({ id, kind, width, points: pts });
  it('welds shared points, subdivides long segments and labels components', () => {
    const g = PolyGraph.build([line('a', [[0, 0], [30, 0]]), line('b', [[30, 0], [30, 20]]), line('c', [[100, 100], [105, 100]])], { maxSeg: 10 });
    expect(g.nodeCount).toBe(4 + 2 + 2);          // 0,10,20,30 + 2 more on b + island
    expect(g.compSize).toEqual([6, 2]);
    expect(g.comp[g.nearest(100, 100, 1)]).toBe(1);
    expect(g.nearest(100, 100, 5, 3)).toBe(-1);    // island filtered by min component size
    expect(g.totalLength()).toBeCloseTo(55, 3);
  });
  it('drops nodes and edges that hit a footprint; holes and roofs stay walkable', () => {
    const b = (id: string, kind: string, x0: number, holes?: [number, number][][]): Zone['buildings'][number] => ({
      id, kind, footprint: [[x0, -5], [x0 + 10, -5], [x0 + 10, 5], [x0, 5]], holes, height: 10, levels: 3, centroid: [x0 + 5, 0], entrances: [],
    });
    const idx = new BuildingIndex([b('solid', 'yes', 10), b('roof', 'roof', 40), b('court', 'yes', 70, [[[72, -3], [78, -3], [78, 3], [72, 3]]])]);
    expect(idx.inside(15, 0)).toBe(true);
    expect(idx.inside(45, 0)).toBe(false);
    expect(idx.inside(75, 0)).toBe(false);
    expect(idx.inside(71, 0)).toBe(true);
    const g = PolyGraph.build([line('p', [[0, 0], [60, 0]])], { maxSeg: 5, reject: (x, z) => idx.inside(x, z) });
    for (let n = 0; n < g.nodeCount; n++) expect(idx.inside(g.x[n], g.z[n])).toBe(false);
    expect(g.compSize.length).toBe(2);             // the building splits the path in two
  });
});
