import { describe, expect, it } from 'vitest';
import type { Polyline, Zone } from '../../../shared/types.ts';
import { BuildingIndex, buildWalkGraph, PolyGraph } from '../../src/ambient/walkGraph.ts';
import { uclaPois, uclaWalk, uclaZone } from './_data.ts';

describe('walk graph from the real ucla.json', () => {
  it('builds a dense, deterministic network dominated by one connected component', () => {
    const { graph } = uclaWalk();
    expect(graph.nodeCount).toBeGreaterThan(8000);
    expect(graph.totalLength()).toBeGreaterThan(60_000);
    // component bookkeeping is consistent
    expect(graph.compSize.reduce((a, b) => a + b, 0)).toBe(graph.nodeCount);
    for (let i = 1; i < graph.compSize.length; i++) expect(graph.compSize[i]).toBeLessThanOrEqual(graph.compSize[i - 1]);
    expect(graph.compSize[0] / graph.nodeCount).toBeGreaterThan(0.7);
    // every edge joins two nodes of the same component; path edges are at most maxSeg long (door spurs up to 30 m)
    let long = 0, crossing = 0, tooLong = 0;
    for (let n = 0; n < graph.nodeCount; n++) {
      for (let k = graph.adjStart[n]; k < graph.adjStart[n + 1]; k++) {
        if (graph.comp[graph.adjNode[k]] !== graph.comp[n]) crossing++;
        if (!(graph.adjLen[k] <= 30.5)) tooLong++;
        if (graph.adjLen[k] > 10.5) long++;
      }
    }
    expect({ crossing, tooLong }).toEqual({ crossing: 0, tooLong: 0 });
    expect(long / graph.adjNode.length).toBeLessThan(0.03);
    const again = buildWalkGraph(uclaZone(), uclaPois());
    expect(again.graph.compSize).toEqual(graph.compSize);
    expect(again.dests.map((d) => d.node)).toEqual(uclaWalk().dests.map((d) => d.node));
  });

  it('nodes, edge midpoints and named destinations stay outside building footprints; destinations sit on usable components', () => {
    const { graph, dests, buildings, minComp } = uclaWalk();
    let bad = 0;
    for (let n = 0; n < graph.nodeCount; n++) {
      if (buildings.inside(graph.x[n], graph.z[n])) bad++;
      for (let k = graph.adjStart[n]; k < graph.adjStart[n + 1]; k++) {
        const m = graph.adjNode[k];
        if (buildings.inside((graph.x[n] + graph.x[m]) / 2, (graph.z[n] + graph.z[m]) / 2)) bad++;
      }
    }
    expect(bad).toBe(0);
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
});

describe('PolyGraph / BuildingIndex on fixtures', () => {
  const line = (id: string, pts: [number, number][], width = 2.5, kind = 'footway'): Polyline => ({ id, kind, width, points: pts });
  it('welds shared points, subdivides long segments, labels components and drops nodes inside footprints (not holes or roofs)', () => {
    const g = PolyGraph.build([line('a', [[0, 0], [30, 0]]), line('b', [[30, 0], [30, 20]]), line('c', [[100, 100], [105, 100]])], { maxSeg: 10 });
    expect(g.nodeCount).toBe(4 + 2 + 2);          // 0,10,20,30 + 2 more on b + island
    expect(g.compSize).toEqual([6, 2]);
    expect(g.comp[g.nearest(100, 100, 1)]).toBe(1);
    expect(g.nearest(100, 100, 5, 3)).toBe(-1);    // island filtered by min component size
    expect(g.totalLength()).toBeCloseTo(55, 3);
    // footprints: nodes and edges that hit one are dropped; holes and roofs stay walkable
    const b = (id: string, kind: string, x0: number, holes?: [number, number][][]): Zone['buildings'][number] => ({
      id, kind, footprint: [[x0, -5], [x0 + 10, -5], [x0 + 10, 5], [x0, 5]], holes, height: 10, levels: 3, centroid: [x0 + 5, 0], entrances: [],
    });
    const idx = new BuildingIndex([b('solid', 'yes', 10), b('roof', 'roof', 40), b('court', 'yes', 70, [[[72, -3], [78, -3], [78, 3], [72, 3]]])]);
    expect(idx.inside(15, 0)).toBe(true);
    expect(idx.inside(45, 0)).toBe(false);
    expect(idx.inside(75, 0)).toBe(false);
    expect(idx.inside(71, 0)).toBe(true);
    const g2 = PolyGraph.build([line('p', [[0, 0], [60, 0]])], { maxSeg: 5, reject: (x, z) => idx.inside(x, z) });
    for (let n = 0; n < g2.nodeCount; n++) expect(idx.inside(g2.x[n], g2.z[n])).toBe(false);
    expect(g2.compSize.length).toBe(2);             // the building splits the path in two
  });
});
