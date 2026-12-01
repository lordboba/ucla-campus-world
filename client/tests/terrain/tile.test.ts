import { describe, expect, it } from 'vitest';
import {
  buildTerrainTile, edgeLodError, extractTileHeights, lodIndices, lodVertexCount, selectLod, distanceToTile,
  skirtDepthForEdge, surfaceHeightAt, tileLayout, tileParams,
} from '../../src/terrain/index.ts';
import type { TileGeometryData, TileRect } from '../../src/terrain/index.ts';
import type { Heightfield } from '../../../shared/terrain.ts';
import { allFinite, syntheticHeightfield, uclaTerrain } from './helpers.ts';

const LODS = [1, 2, 4];

function build(hf: Heightfield, rect: TileRect, step: number, extra = {}): TileGeometryData {
  return buildTerrainTile(extractTileHeights(hf, rect), tileParams(hf, rect, step, { lodSteps: LODS, ...extra }));
}

/** Surface vertex indices along an edge of a tile, in increasing x (N/S edges) or z (W/E edges). */
function edgeVerts(d: TileGeometryData, edge: 'n' | 's' | 'w' | 'e'): number[] {
  const out: number[] = [];
  if (edge === 'n' || edge === 's') { const j = edge === 'n' ? 0 : d.vertsZ - 1; for (let i = 0; i < d.vertsX; i++) out.push(j * d.vertsX + i); }
  else { const i = edge === 'w' ? 0 : d.vertsX - 1; for (let j = 0; j < d.vertsZ; j++) out.push(j * d.vertsX + i); }
  return out;
}

/** Height of a tile's edge polyline at parameter s (x for N/S edges, z for W/E). */
function edgeHeightAt(d: TileGeometryData, verts: number[], axis: 0 | 2, s: number): number {
  for (let k = 0; k < verts.length - 1; k++) {
    const a = verts[k] * 3, b = verts[k + 1] * 3;
    const s0 = d.positions[a + axis], s1 = d.positions[b + axis];
    if (s >= s0 - 1e-6 && s <= s1 + 1e-6) return d.positions[a + 1] + (d.positions[b + 1] - d.positions[a + 1]) * ((s - s0) / (s1 - s0));
  }
  throw new Error(`s=${s} outside edge`);
}

const hill = () => syntheticHeightfield((x, z) => 6 * Math.sin(x / 9) + 0.2 * z);

describe('lod helpers', () => {
  it('lodIndices keeps both ends at every stride; edge sag, skirt depth and tile distance maths', () => {
    expect(lodIndices(65, 4)).toEqual([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64]);
    expect(lodIndices(23, 4)).toEqual([0, 4, 8, 12, 16, 20, 22]);   // partial border tile: uneven last strip
    expect(lodIndices(2, 8)).toEqual([0, 1]);
    for (const n of [2, 23, 65]) for (const s of [1, 4, 8]) expect(lodIndices(n, s)).toHaveLength(lodVertexCount(n, s));

    expect(edgeLodError([0, 1, 2, 3, 4], 4)).toBeCloseTo(0, 12);
    expect(edgeLodError([0, 0, 3, 0, 0], 4)).toBeCloseTo(3, 12);
    expect(edgeLodError([0, 0, 3, 0, 0], 2)).toBeCloseTo(1.5, 12);  // kept nodes 0, 2, 4: nodes 1 and 3 sag by 1.5
    expect(edgeLodError([0, 0, 3, 0, 0], 1)).toBe(0);
    expect(skirtDepthForEdge([0, 2, 3, 0, 0], [1, 2, 4], 0.1)).toBeCloseTo(3 + 1.5 + 0.1, 12);   // err(4) = 3 (node 2), err(2) = 1.5 (node 3), err(1) = 0

    const t = { minX: 0, maxX: 10, minZ: 0, maxZ: 10 };
    expect(distanceToTile(t, 5, 3, 5, 3)).toBe(0);
    expect(distanceToTile(t, 13, 0, 14, 0)).toBeCloseTo(5, 12);
    expect(distanceToTile(t, 5, 12, 5, 0)).toBeCloseTo(12, 12);
  });

  it('selectLod picks by distance with hysteresis, never oscillates, and keeps the level for a NaN camera', () => {
    const d = [100, 300];
    const cases: Array<[number, number | undefined, number]> = [
      [50, undefined, 0], [100.1, undefined, 1], [1000, undefined, 2], [Infinity, undefined, 2],
      // hovering just past a threshold does not flip the level either way
      [105, 0, 0], [113, 0, 1], [95, 1, 1], [87, 1, 0], [2000, 0, 2], [10, 2, 0],
    ];
    for (const [dist, cur, want] of cases) expect(selectLod(dist, d, cur)).toBe(want);
    expect([selectLod(NaN, d, 1), selectLod(NaN, d, -1), selectLod(50, d, 7)]).toEqual([1, 2, 0]);
    for (let dist = 0; dist < 500; dist += 0.5) {
      for (let cur = 0; cur <= 2; cur++) {
        const next = selectLod(dist, d, cur);
        expect(selectLod(dist, d, next)).toBe(next);   // a fixed point after one step
      }
    }
  });
});

describe('tileLayout', () => {
  it('covers the grid exactly with shared border nodes (UCLA, and a NaN tile size)', () => {
    const ucla = uclaTerrain().heightfield;
    const synth = hill();
    for (const [hf, size] of [[ucla, 64], [synth, NaN]] as Array<[Heightfield, number]>) {
      const { tilesX, tilesZ, tiles } = tileLayout(hf, size);
      expect(tiles.length).toBeGreaterThan(0);
      expect(tiles).toHaveLength(tilesX * tilesZ);
      let cells = 0;
      for (const t of tiles) {
        cells += (t.nodesX - 1) * (t.nodesZ - 1);
        expect(t.nodesX).toBeGreaterThanOrEqual(2);
        expect(t.nodesZ).toBeGreaterThanOrEqual(2);
        if (t.ix > 0) expect(t.minX).toBe(tiles[t.index - 1].maxX);
        if (t.iz > 0) expect(t.minZ).toBe(tiles[t.index - tilesX].maxZ);
      }
      expect(cells).toBe((hf.cols - 1) * (hf.rows - 1));
      expect(tiles[0].minX).toBe(hf.minX);
      expect(tiles[tiles.length - 1].maxX).toBeCloseTo(hf.maxX, 9);
      expect(tiles[tiles.length - 1].maxZ).toBeCloseTo(hf.maxZ, 9);
    }
    expect(tileLayout(ucla, 64).tilesX).toBe(Math.ceil((ucla.cols - 1) / 64));
  });
});

describe('buildTerrainTile', () => {
  const hf = uclaTerrain().heightfield;
  const layout = tileLayout(hf, 64);

  it('builds the 2 x 2 minimum, treats a NaN stride as full detail and rejects malformed input', () => {
    const h = hill();
    const rect = tileLayout(h, 16).tiles[0];
    const nan = buildTerrainTile(extractTileHeights(h, rect), tileParams(h, rect, NaN, { lodSteps: [NaN, 2] }));
    expect(nan.vertsX).toBe(rect.nodesX);
    expect(allFinite(nan.positions) && nan.skirtDepth.every((d) => d > 0 && Number.isFinite(d))).toBe(true);
    const tiny = syntheticHeightfield((x) => x, { cols: 2, rows: 2 });
    const tr = tileLayout(tiny, 64).tiles;
    expect(tr).toHaveLength(1);
    const t = buildTerrainTile(extractTileHeights(tiny, tr[0]), tileParams(tiny, tr[0], 4));
    expect([t.surfaceVertexCount, t.surfaceIndexCount]).toEqual([4, 6]);
    expect(() => buildTerrainTile(new Float32Array(10), { nodesX: 5, nodesZ: 5, cellSize: 1, originX: 0, originZ: 0, step: 1 })).toThrow(/expected 49 heights/);
    expect(() => buildTerrainTile(new Float32Array(9), { nodesX: 1, nodesZ: 1, cellSize: 1, originX: 0, originZ: 0, step: 1 })).toThrow(/2x2/);
  });

  it('surface vertices sit exactly on the heightfield nodes and span the full tile (also partial border tiles); triangles face up', () => {
    const border = layout.tiles[layout.tilesX - 1];           // north-east corner tile, narrower than 64 cells
    expect(border.nodesX).toBeLessThan(65);
    for (const rect of [layout.tiles[5 * layout.tilesX + 6], border]) {
      for (const step of [1, 2, 4, 8]) {
        const d = build(hf, rect, step);
        const nv = d.positions.length / 3;
        expect(d.vertsX).toBe(lodVertexCount(rect.nodesX, step));
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let v = 0; v < d.surfaceVertexCount; v++) {
          const x = d.positions[v * 3], y = d.positions[v * 3 + 1], z = d.positions[v * 3 + 2];
          expect(Math.abs(y - hf.heightAt(x, z))).toBeLessThan(1e-4);
          expect(y).toBeGreaterThanOrEqual(d.minY - 1e-6);
          expect(y).toBeLessThanOrEqual(d.maxY + 1e-6);
          expect(d.uvs[v * 2]).toBeCloseTo(x / 8, 4);
          expect(d.uvs[v * 2 + 1]).toBeCloseTo(z / 8, 4);
          minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
        }
        expect([minX, maxX, minZ, maxZ]).toEqual([rect.minX, rect.maxX, rect.minZ, rect.maxZ].map((n) => Math.fround(n)));
        for (let i = 0; i < d.indices.length; i++) expect(d.indices[i]).toBeLessThan(nv);
        for (let i = 0; i < d.surfaceIndexCount; i += 3) {
          const a = d.indices[i] * 3, b = d.indices[i + 1] * 3, c = d.indices[i + 2] * 3;
          const ny = (d.positions[b + 2] - d.positions[a + 2]) * (d.positions[c] - d.positions[a])
            - (d.positions[b] - d.positions[a]) * (d.positions[c + 2] - d.positions[a + 2]);
          expect(ny).toBeGreaterThan(0);
        }
        for (let v = 0; v < nv; v++) {
          expect(Math.hypot(d.normals[v * 3], d.normals[v * 3 + 1], d.normals[v * 3 + 2])).toBeCloseTo(1, 5);
          expect(d.normals[v * 3 + 1]).toBeGreaterThan(0);
        }
      }
    }
  });

  it("vertex colours: 'natural' (the production default) is a 0..1 multiplier that darkens steep ground; 'height' tints by elevation; 'none' has none", () => {
    const colourOf = (fn: (x: number, z: number) => number, extra = {}): number[] => {
      const h = syntheticHeightfield(fn);
      const rect = tileLayout(h, 16).tiles[5];
      const d = build(h, rect, 1, extra);
      const v = Math.floor(d.surfaceVertexCount / 2);
      expect(Array.from(d.colors!).every((c) => c >= 0 && c <= 1.1)).toBe(true);
      return Array.from(d.colors!.slice(v * 3, v * 3 + 3));
    };
    const flat = colourOf(() => 0), steep = colourOf((x) => 1.2 * x);
    expect(flat[1]).toBeGreaterThan(0.85);
    expect(steep[1]).toBeLessThan(flat[1] - 0.1);
    const low = colourOf(() => 1, { colorMode: 'height', colorMinY: 0, colorMaxY: 10 });
    const high = colourOf(() => 9, { colorMode: 'height', colorMinY: 0, colorMaxY: 10 });
    expect(Math.abs(low[0] - high[0]) + Math.abs(low[1] - high[1]) + Math.abs(low[2] - high[2])).toBeGreaterThan(0.15);
    const h = hill();
    expect(build(h, tileLayout(h, 16).tiles[5], 1, { colorMode: 'none' }).colors).toBeNull();
  });

  it('normals match an analytic plane and the Heightfield normal', () => {
    const plane = syntheticHeightfield((x, z) => 0.3 * x - 0.2 * z);
    const rect = tileLayout(plane, 16).tiles[5];
    const d = build(plane, rect, 2);
    const inv = 1 / Math.hypot(0.3, 1, 0.2);
    const v = Math.floor(d.surfaceVertexCount / 2);
    expect(d.normals[v * 3]).toBeCloseTo(-0.3 * inv, 3);
    expect(d.normals[v * 3 + 1]).toBeCloseTo(inv, 3);
    expect(d.normals[v * 3 + 2]).toBeCloseTo(0.2 * inv, 3);
    // real data: the tile normal is the central difference over one cell either side
    const r2 = layout.tiles[4 * layout.tilesX + 7];
    const d2 = build(hf, r2, 1);
    const k = 20 * d2.vertsX + 31;
    const n = hf.normalAt(d2.positions[k * 3], d2.positions[k * 3 + 2], hf.cellSize);
    expect(d2.normals[k * 3]).toBeCloseTo(n[0], 4);
    expect(d2.normals[k * 3 + 1]).toBeCloseTo(n[1], 4);
    expect(d2.normals[k * 3 + 2]).toBeCloseTo(n[2], 4);
  });

  it('no cracks at equal LOD: shared-edge vertices (position and normal) are bit-identical between neighbours', () => {
    let edges = 0;
    for (const step of [1, 2, 4, 8]) {
      for (const idx of [0, 3 * layout.tilesX + 4, 6 * layout.tilesX + 7, 9 * layout.tilesX + 10, layout.tilesX * 2 - 2, (layout.tilesZ - 2) * layout.tilesX + 3]) {
        const a = layout.tiles[idx];
        const east = layout.tiles[idx + 1], south = layout.tiles[idx + layout.tilesX];
        const da = build(hf, a, step);
        for (const [nb, ea, eb] of [[east, 'e', 'w'], [south, 's', 'n']] as const) {
          const db = build(hf, nb, step);
          const va = edgeVerts(da, ea), vb = edgeVerts(db, eb);
          expect(va.length).toBe(vb.length);
          for (let k = 0; k < va.length; k++) {
            for (let c = 0; c < 3; c++) {
              expect(da.positions[va[k] * 3 + c]).toBe(db.positions[vb[k] * 3 + c]);
              expect(da.normals[va[k] * 3 + c]).toBe(db.normals[vb[k] * 3 + c]);
            }
            expect(da.uvs[va[k] * 2]).toBe(db.uvs[vb[k] * 2]);
            expect(da.colors![va[k] * 3]).toBe(db.colors![vb[k] * 3]);
          }
          edges++;
        }
      }
    }
    expect(edges).toBe(48);
  });

  it('skirts hang straight down from the perimeter by the reported depth and face outwards', () => {
    const rect = layout.tiles[6 * layout.tilesX + 7];
    const d = build(hf, rect, 2);
    const cx = (rect.minX + rect.maxX) / 2, cz = (rect.minZ + rect.maxZ) / 2;
    let v = d.surfaceVertexCount;
    const counts = [d.vertsX, d.vertsZ, d.vertsX, d.vertsZ];
    for (let e = 0; e < 4; e++) {
      expect(d.skirtDepth[e]).toBeGreaterThanOrEqual(0.1);
      for (let s = 0; s < counts[e]; s++, v += 2) {
        const top = v * 3, bot = (v + 1) * 3;
        expect(d.positions[bot]).toBe(d.positions[top]);
        expect(d.positions[bot + 2]).toBe(d.positions[top + 2]);
        expect(d.positions[top + 1] - d.positions[bot + 1]).toBeCloseTo(d.skirtDepth[e], 4);
        expect(Math.abs(d.positions[top + 1] - hf.heightAt(d.positions[top], d.positions[top + 2]))).toBeLessThan(1e-4);
        expect(d.positions[bot + 1]).toBeGreaterThanOrEqual(d.bottomY - 1e-6);
      }
    }
    expect(v).toBe(d.positions.length / 3);
    // every skirt triangle's geometric normal points away from the tile centre
    for (let i = d.surfaceIndexCount; i < d.indices.length; i += 3) {
      const a = d.indices[i] * 3, b = d.indices[i + 1] * 3, c = d.indices[i + 2] * 3;
      const p = d.positions;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
      const nx = uy * wz - uz * wy, nz = ux * wy - uy * wx;
      expect(Math.hypot(nx, nz)).toBeGreaterThan(0);
      expect(nx * (p[a] - cx) + nz * (p[a + 2] - cz)).toBeGreaterThan(0);
    }
  });

  it('skirts cover mixed LODs: along every shared edge the gap between any two LODs is no deeper than either skirt', () => {
    let checkedEdges = 0, worstGap = 0, worstSlack = Infinity;
    const cache = new Map<string, TileGeometryData>();
    const get = (rect: TileRect, step: number): TileGeometryData => {
      const key = `${rect.index}/${step}`;
      let d = cache.get(key);
      if (!d) { d = build(hf, rect, step); cache.set(key, d); }
      return d;
    };
    for (const a of layout.tiles) {
      const neighbours: Array<[TileRect | undefined, 'e' | 's', 'w' | 'n', 0 | 2, number, number]> = [
        [a.ix + 1 < layout.tilesX ? layout.tiles[a.index + 1] : undefined, 'e', 'w', 2, 1, 3],
        [a.iz + 1 < layout.tilesZ ? layout.tiles[a.index + layout.tilesX] : undefined, 's', 'n', 0, 2, 0],
      ];
      for (const [b, ea, eb, axis, depthA, depthB] of neighbours) {
        if (!b) continue;
        const nodes = axis === 0 ? a.nodesX : a.nodesZ;
        const start = axis === 0 ? a.minX : a.minZ;
        for (const sa of LODS) for (const sb of LODS) {
          if (sa === sb) continue;
          const da = get(a, sa), db = get(b, sb);
          // both tiles measured the same edge => same skirt depth
          expect(da.skirtDepth[depthA]).toBeCloseTo(db.skirtDepth[depthB], 6);
          const va = edgeVerts(da, ea), vb = edgeVerts(db, eb);
          for (let n = 0; n < nodes; n++) {
            const s = start + n * hf.cellSize;
            const gap = Math.abs(edgeHeightAt(da, va, axis, s) - edgeHeightAt(db, vb, axis, s));
            if (gap > worstGap) worstGap = gap;
            const slack = Math.min(da.skirtDepth[depthA], db.skirtDepth[depthB]) - gap;
            if (slack < worstSlack) worstSlack = slack;
          }
          checkedEdges++;
        }
      }
    }
    // 12 x 14 tiles => 11*14 + 12*13 = 310 shared edges, 6 ordered LOD pairs each
    expect(checkedEdges).toBe(310 * 6);
    expect(worstGap).toBeGreaterThan(0.5);        // real relief: without skirts there WOULD be visible cracks
    expect(worstSlack).toBeGreaterThan(0.05);     // ...and every one of them is covered with margin to spare
  });
});

describe('surfaceHeightAt (the rendered LOD 0 triangles)', () => {
  it('equals the nodes at nodes, the triangle planes inside cells, and clamps outside', () => {
    const hf = uclaTerrain().heightfield;
    // exact on a built full-detail tile: barycentric points of real triangles
    const rect = tileLayout(hf, 64).tiles[77];
    const tile = buildTerrainTile(extractTileHeights(hf, rect), tileParams(hf, rect, 1, { skirt: false, colorMode: 'none' }));
    const p = tile.positions, ix = tile.indices;
    let worst = 0;
    for (let i = 0; i < ix.length; i += 3 * 7) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3;
      for (const [u, v] of [[0.2, 0.3], [0.6, 0.3], [1 / 3, 1 / 3], [0.05, 0.9]]) {
        const w = 1 - u - v;
        const x = p[a] * w + p[b] * u + p[c] * v, y = p[a + 1] * w + p[b + 1] * u + p[c + 1] * v, z = p[a + 2] * w + p[b + 2] * u + p[c + 2] * v;
        worst = Math.max(worst, Math.abs(surfaceHeightAt(hf, x, z) - y));
      }
    }
    expect(worst).toBeLessThan(2e-3);   // float32 vertex positions
    expect(surfaceHeightAt(hf, hf.minX + 10 * hf.cellSize, hf.minZ + 7 * hf.cellSize)).toBeCloseTo(hf.nodeHeight(10, 7), 9);
    expect(surfaceHeightAt(hf, -1e9, 1e9)).toBeCloseTo(hf.heightAt(-1e9, 1e9), 9);
  });
});
