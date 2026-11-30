// Adversarial edge cases (review pass): degenerate / hostile inputs must never hang, throw unexpectedly, or put
// NaN into a vertex buffer; results must be deterministic.
import { describe, expect, it } from 'vitest';
import {
  TerrainMesh, TerrainTileBuilder, buildPlinth, buildTerrainTile, computeBuildingGround, drapePolyline, drapeRing,
  extractTileHeights, flatTerrain, loadTerrain, lodIndices, lodVertexCount, mergeMeshData, raycastTerrain,
  renderHillshade, seatBuilding, selectLod, surfaceHeightAt, tileLayout, tileParams,
} from '../../src/terrain/index.ts';
import type { MeshData } from '../../src/terrain/index.ts';
import { planArea, sameBytes, syntheticHeightfield, uclaTerrain } from './helpers.ts';

function allFinite(a: ArrayLike<number>): boolean {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
}
function validMesh(m: MeshData): void {
  expect(allFinite(m.positions)).toBe(true);
  expect(allFinite(m.normals)).toBe(true);
  expect(allFinite(m.uvs)).toBe(true);
  const n = m.positions.length / 3;
  expect(m.normals.length).toBe(n * 3);
  expect(m.uvs.length).toBe(n * 2);
  expect(m.indices.length % 3).toBe(0);
  let inRange = true;
  for (let i = 0; i < m.indices.length; i++) if (!(m.indices[i] < n)) inRange = false;
  expect(inRange).toBe(true);
}
const hill = () => syntheticHeightfield((x, z) => 6 * Math.sin(x / 9) + 0.2 * z);

describe('raycastTerrain edge cases', () => {
  it('terminates for unbounded / non-finite rays', () => {
    const hf = hill();
    const top = hf.meta.maxY + 5;
    // level ray above everything, infinite range: used to march forever
    expect(raycastTerrain(hf, 0, top, 0, 1, 0, 0, Infinity)).toBeNull();
    // level ray BELOW the highest ground leaving the grid over a low edge: never hits, must still return
    const low = syntheticHeightfield((x) => (x < 0 ? 10 : 0));
    expect(raycastTerrain(low, 20, 5, 0, 1, 0, 0, Infinity)).toBeNull();
    expect(raycastTerrain(hf, NaN, 5, 0, 1, 0, 0, 100)).toBeNull();
    expect(raycastTerrain(hf, 0, top, 0, NaN, -1, 0, 100)).toBeNull();
    expect(raycastTerrain(hf, 0, top, 0, 0, 0, 0, 100)).toBeNull();
    expect(raycastTerrain(hf, 0, top, 0, 0, -1, 0, -5)).toBeNull();
    expect(raycastTerrain(hf, 0, top, 0, 0, -1, 0, NaN)).toBeNull();
    // downward with infinite range does hit
    const hit = raycastTerrain(hf, 0, top, 0, 0.3, -1, 0.1, Infinity);
    expect(hit).not.toBeNull();
    expect(Math.abs(hit!.y - hf.heightAt(hit!.x, hit!.z))).toBeLessThan(1e-9);
  });

  it('hit points lie on the ray and on the ground; a zero / negative step falls back to the default', () => {
    const hf = uclaTerrain().heightfield;
    let hits = 0;
    for (let k = 0; k < 200; k++) {
      const ox = -600 + (k * 37) % 1100, oz = -700 + (k * 91) % 1500;
      const oy = hf.heightAt(ox, oz) + 1.7;
      const a = k * 0.7, dx = Math.cos(a), dz = Math.sin(a), dy = -0.05 - (k % 5) * 0.05;
      const hit = raycastTerrain(hf, ox, oy, oz, dx, dy, dz, 300, undefined, k % 2 ? 0 : -1);
      if (!hit) continue;
      hits++;
      const len = Math.hypot(dx, dy, dz);
      expect(hit.distance).toBeGreaterThan(0);
      expect(hit.distance).toBeLessThanOrEqual(300);
      expect(Math.abs(ox + (dx / len) * hit.distance - hit.x)).toBeLessThan(1e-6);
      // on the ray within the bisection tolerance
      expect(Math.abs(oy + (dy / len) * hit.distance - hit.y)).toBeLessThan(0.01);
      // nothing along the way was underground (sampled finer than the march)
      for (let t = 0.3; t < hit.distance - 0.3; t += 0.3) {
        expect(oy + (dy / len) * t - hf.heightAt(ox + (dx / len) * t, oz + (dz / len) * t)).toBeGreaterThan(-0.35);
      }
    }
    expect(hits).toBeGreaterThan(150);
  });

  it('is deterministic and reuses the out object', () => {
    const hf = uclaTerrain().heightfield;
    const out = { x: 0, y: 0, z: 0, distance: 0 };
    const a = raycastTerrain(hf, 0, 40, 0, 1, -0.4, 0.2, 500, out);
    expect(a).toBe(out);
    const copy = { ...out };
    expect(raycastTerrain(hf, 0, 40, 0, 1, -0.4, 0.2, 500)).toEqual(copy);
  });
});

describe('surfaceHeightAt (the rendered LOD 0 triangles)', () => {
  it('equals the nodes at nodes, the triangle planes inside cells, and never strays far from the bilinear sampler', () => {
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
    // clamped outside, NaN-safe
    expect(surfaceHeightAt(hf, -1e9, 1e9)).toBeCloseTo(hf.heightAt(-1e9, 1e9), 9);
    expect(Number.isFinite(surfaceHeightAt(hf, NaN, NaN))).toBe(true);
    const flat = flatTerrain('ucla').heightfield;
    expect(surfaceHeightAt(flat, 12, -7)).toBe(0);
  });
});

describe('tile builder edge cases', () => {
  it('sanitises the stride: 0, negative, NaN, fractional and oversized strides all give a valid tile', () => {
    const hf = hill();
    const rect = tileLayout(hf, 16).tiles[0];
    for (const step of [0, -3, NaN, 2.7, 1e9, Infinity]) {
      const t = buildTerrainTile(extractTileHeights(hf, rect), tileParams(hf, rect, step, { lodSteps: [step, 1, NaN] }));
      expect(allFinite(t.positions)).toBe(true);
      expect(allFinite(t.normals)).toBe(true);
      expect(t.skirtDepth.every((d) => Number.isFinite(d) && d > 0)).toBe(true);
      expect(t.vertsX).toBe(lodVertexCount(rect.nodesX, step));
      expect(t.vertsX).toBe(lodIndices(rect.nodesX, step).length);
      expect(t.vertsX).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < t.indices.length; i++) expect(t.indices[i]).toBeLessThan(t.positions.length / 3);
    }
    expect(lodVertexCount(17, NaN)).toBe(17);
    expect(lodVertexCount(17, 1e9)).toBe(2);
  });

  it('smallest tile (2 x 2 nodes), non-square tiles and tileLayout with silly tile sizes', () => {
    const tiny = syntheticHeightfield((x) => x, { cols: 2, rows: 2 });
    const l = tileLayout(tiny, 64);
    expect(l.tiles).toHaveLength(1);
    const t = buildTerrainTile(extractTileHeights(tiny, l.tiles[0]), tileParams(tiny, l.tiles[0], 4));
    expect(t.surfaceVertexCount).toBe(4);
    expect(t.surfaceIndexCount).toBe(6);
    const hf = hill();
    for (const cells of [0, -1, NaN, 0.4, 1e9]) {
      const lay = tileLayout(hf, cells);
      expect(lay.tiles.length).toBeGreaterThan(0);
      expect(lay.tiles.length).toBe(lay.tilesX * lay.tilesZ);
      let cellsCovered = 0;
      for (const r of lay.tiles) { expect(r.nodesX).toBeGreaterThanOrEqual(2); expect(r.nodesZ).toBeGreaterThanOrEqual(2); cellsCovered += (r.nodesX - 1) * (r.nodesZ - 1); }
      expect(cellsCovered).toBe((hf.cols - 1) * (hf.rows - 1));
    }
    expect(() => buildTerrainTile(new Float32Array(9), { nodesX: 1, nodesZ: 1, cellSize: 1, originX: 0, originZ: 0, step: 1 })).toThrow();
  });

  it('is deterministic', () => {
    const hf = uclaTerrain().heightfield;
    const rect = tileLayout(hf, 64).tiles[50];
    const a = buildTerrainTile(extractTileHeights(hf, rect), tileParams(hf, rect, 2, { lodSteps: [1, 2, 4] }));
    const b = buildTerrainTile(extractTileHeights(hf, rect), tileParams(hf, rect, 2, { lodSteps: [1, 2, 4] }));
    expect(sameBytes(a.positions, b.positions) && sameBytes(a.normals, b.normals) && sameBytes(a.colors!, b.colors!) && sameBytes(a.indices, b.indices)).toBe(true);
  });

  it('selectLod: garbage in, a valid index out; hysteresis never oscillates on a static distance', () => {
    const d = [100, 300];
    for (const dist of [NaN, -5, 0, Infinity, 1e12]) {
      for (const cur of [-1, 0, 1, 2, 7, NaN]) {
        const l = selectLod(dist, d, cur);
        expect(Number.isInteger(l) && l >= 0 && l <= 2).toBe(true);
      }
    }
    expect(selectLod(50, [], -1)).toBe(0);
    expect(selectLod(50, [], 3)).toBe(0);
    expect(selectLod(Infinity, d)).toBe(2);
    for (let dist = 0; dist < 500; dist += 0.5) {
      for (let cur = 0; cur <= 2; cur++) {
        const next = selectLod(dist, d, cur);
        expect(selectLod(dist, d, next)).toBe(next);   // a fixed point after one step
      }
    }
  });
});

describe('draping edge cases', () => {
  it('drapePolyline: empty, single point, duplicates, zero / negative / NaN width', () => {
    const hf = hill();
    expect(drapePolyline([], 3, hf).indices.length).toBe(0);
    expect(drapePolyline([[0, 0]], 3, hf).indices.length).toBe(0);
    expect(drapePolyline([[0, 0], [0, 0], [0, 0]], 3, hf).indices.length).toBe(0);
    expect(drapePolyline([[0, 0], [10, 0]], 0, hf).indices.length).toBe(0);
    expect(drapePolyline([[0, 0], [10, 0]], -2, hf).indices.length).toBe(0);
    expect(drapePolyline([[0, 0], [10, 0]], NaN, hf).indices.length).toBe(0);
    expect(drapePolyline([[0, 0], [10, 0]], Infinity, hf).indices.length).toBe(0);
  });

  it('drapePolyline: non-finite points are skipped, hairpins and tiny / NaN segment lengths stay finite and bounded', () => {
    const hf = hill();
    const m = drapePolyline([[0, 0], [NaN, 3], [10, 0], [Infinity, 0], [10, 10]], 3, hf, 2.5);
    validMesh(m);
    expect(m.indices.length).toBeGreaterThan(0);
    const same = drapePolyline([[0, 0], [10, 0], [10, 10]], 3, hf, 2.5);
    expect(sameBytes(m.positions, same.positions)).toBe(true);
    // exact 180 degree hairpin and a near-hairpin
    validMesh(drapePolyline([[0, 0], [10, 0], [0, 0]], 3, hf, 2.5));
    validMesh(drapePolyline([[0, 0], [10, 0], [0, 0.01]], 3, hf, 2.5));
    // degenerate segment lengths fall back to the cell size instead of exploding
    for (const seg of [0, -1, NaN, 1e-9]) {
      const d = drapePolyline([[0, 0], [30, 5]], 3, hf, seg);
      validMesh(d);
      expect(d.positions.length / 3).toBeLessThan(2000);
    }
    // far outside the grid: clamped heights, still finite
    validMesh(drapePolyline([[1e6, 1e6], [1e6 + 20, 1e6]], 4, hf, 5));
    // a line long enough to blow any vertex budget is refused rather than allocated
    const huge = drapePolyline([[0, 0], [1e9, 0]], 3, hf, 1);
    expect(huge.positions.length / 3).toBeLessThanOrEqual(2_000_000);
    validMesh(huge);
  });

  it('drapeRing: degenerate rings give an empty mesh, hostile rings a valid one', () => {
    const hf = hill();
    expect(drapeRing([], hf).indices.length).toBe(0);
    expect(drapeRing([[0, 0], [1, 1]], hf).indices.length).toBe(0);
    expect(drapeRing([[0, 0], [5, 5], [10, 10]], hf).indices.length).toBe(0);          // collinear
    expect(drapeRing([[3, 3], [3, 3], [3, 3], [3, 3]], hf).indices.length).toBe(0);    // a point
    expect(drapeRing([[0, 0], [NaN, 5], [NaN, NaN]], hf).indices.length).toBe(0);
    // NaN vertices are dropped, the rest still meshes
    const m = drapeRing([[0, 0], [20, 0], [NaN, 4], [20, 20], [0, 20]], hf);
    validMesh(m);
    expect(planArea(m).area).toBeCloseTo(400, 3);
    // bow-tie (self-intersecting), clockwise and counter-clockwise, closed ring, duplicate consecutive points
    validMesh(drapeRing([[0, 0], [20, 20], [20, 0], [0, 20]], hf));
    const cw = drapeRing([[0, 0], [0, 20], [20, 20], [20, 0], [0, 0]], hf), ccw = drapeRing([[0, 0], [20, 0], [20, 0], [20, 20], [0, 20]], hf);
    validMesh(cw); validMesh(ccw);
    expect(planArea(cw).allUp && planArea(ccw).allUp).toBe(true);
    expect(planArea(cw).area).toBeCloseTo(400, 3);
    expect(planArea(ccw).area).toBeCloseTo(400, 3);
    // silly options
    for (const o of [{ maxEdge: NaN }, { maxEdge: -1 }, { minEdge: NaN }, { tolerance: NaN }, { maxTriangles: 0 }, { maxTriangles: NaN }, { uvScale: 0 }]) {
      const r = drapeRing([[0, 0], [20, 0], [20, 20], [0, 20]], hf, o);
      validMesh(r);
      expect(r.indices.length).toBeGreaterThan(0);
    }
    // a tiny maxEdge on a big ring is capped by maxTriangles (one pass may overshoot by 4x)
    const capped = drapeRing([[-30, -20], [100, -20], [100, 80], [-30, 80]], hf, { maxEdge: 0.01, maxTriangles: 5000 });
    expect(capped.indices.length / 3).toBeLessThanOrEqual(20000);
    validMesh(capped);
    // holes: degenerate and outside holes do not break the mesh
    validMesh(drapeRing([[0, 0], [20, 0], [20, 20], [0, 20]], hf, { holes: [[[1, 1]], [[50, 50], [55, 50], [55, 55]], [[5, 5], [NaN, 5], [10, 10], [5, 10]]] }));
  });

  it('mergeMeshData of nothing / empties is an empty mesh; draping is deterministic', () => {
    const hf = hill();
    expect(mergeMeshData([]).indices.length).toBe(0);
    const e = mergeMeshData([drapePolyline([], 1, hf), drapeRing([], hf)]);
    expect(e.positions.length).toBe(0);
    const ring: Array<[number, number]> = [[-20, -10], [40, -15], [50, 30], [0, 45]];
    const a = drapeRing(ring, hf), b = drapeRing(ring, hf);
    expect(sameBytes(a.positions, b.positions) && sameBytes(a.indices, b.indices)).toBe(true);
    // empty results are fresh objects: mutating one cannot poison later calls
    const e1 = drapePolyline([], 1, hf), e2 = drapePolyline([], 1, hf);
    expect(e1).not.toBe(e2);
  });
});

describe('seating edge cases', () => {
  it('seatBuilding tolerates missing tables, inverted and non-finite entries and silly options', () => {
    expect(seatBuilding(null, 'x')).toMatchObject({ baseY: 0, plinthHeight: 1, exposed: 0, buried: 0, found: false });
    expect(seatBuilding(undefined, 'x', { fallback: { y: 3, yMax: 5 } })).toMatchObject({ baseY: 5, exposed: 2, found: false });
    const inverted = seatBuilding({ a: { y: 9, yMax: 4 } }, 'a');
    expect(inverted).toMatchObject({ baseY: 9, groundMin: 4, groundMax: 9, exposed: 5 });
    for (const o of [{ bias: NaN }, { bias: 7 }, { bias: -7 }, { maxPlinth: -3 }, { maxPlinth: NaN }, { embed: -4 }, { embed: NaN }]) {
      const s = seatBuilding({ a: { y: 2, yMax: 6 } }, 'a', o);
      expect(Number.isFinite(s.baseY) && Number.isFinite(s.plinthHeight)).toBe(true);
      expect(s.baseY).toBeGreaterThanOrEqual(2);
      expect(s.baseY).toBeLessThanOrEqual(6);
      expect(s.plinthHeight).toBeGreaterThanOrEqual(s.exposed);
      expect(s.exposed).toBeGreaterThanOrEqual(0);
      expect(s.buried).toBeGreaterThanOrEqual(0);
    }
    const nan = seatBuilding({ a: { y: NaN, yMax: 6 } }, 'a');
    expect(Number.isFinite(nan.baseY) && Number.isFinite(nan.plinthHeight)).toBe(true);
    // prototype keys are not buildings
    expect(seatBuilding({}, 'constructor').found).toBe(false);
    expect(seatBuilding({}, 'toString').baseY).toBe(0);
  });

  it('computeBuildingGround / buildPlinth with degenerate footprints', () => {
    const hf = hill();
    expect(computeBuildingGround([], hf)).toEqual({ y: 0, yMax: 0 });
    const one = computeBuildingGround([[3, 4]], hf);
    expect(one.y).toBeCloseTo(hf.heightAt(3, 4), 9);
    expect(one.yMax).toBe(one.y);
    const g = computeBuildingGround([[0, 0], [NaN, 0], [10, 0], [10, 10]], hf);
    expect(Number.isFinite(g.y) && Number.isFinite(g.yMax)).toBe(true);
    expect(buildPlinth([], 5, 2).indices.length).toBe(0);
    expect(buildPlinth([[0, 0], [1, 0]], 5, 2).indices.length).toBe(0);
    expect(buildPlinth([[0, 0], [4, 0], [4, 4]], 5, 0).indices.length).toBe(0);
    expect(buildPlinth([[0, 0], [4, 0], [4, 4]], 5, -1).indices.length).toBe(0);
    expect(buildPlinth([[0, 0], [4, 0], [4, 4]], 5, NaN).indices.length).toBe(0);
    expect(buildPlinth([[0, 0], [4, 0], [4, 4]], NaN, 2).indices.length).toBe(0);
    // closed ring with duplicate points: only real wall segments
    const p = buildPlinth([[0, 0], [4, 0], [4, 0], [4, 4], [0, 4], [0, 0]], 5, 2, { holes: [[[1, 1]], [[1, 1], [2, 1], [2, 2]]] });
    validMesh(p);
    expect(p.indices.length / 6).toBe(4 + 3);
    const withNaN = buildPlinth([[0, 0], [4, 0], [NaN, 2], [4, 4], [0, 4]], 5, 2);
    validMesh(withNaN);
    expect(withNaN.indices.length / 6).toBe(4);
  });
});

describe('hillshade edge cases', () => {
  it('silly sizes, bounds and options never throw or produce a wrong-sized buffer', () => {
    const hf = hill();
    for (const [w, h] of [[0, 0], [NaN, 5], [-4, 3], [2.9, 1.2], [Infinity, 2]] as Array<[number, number]>) {
      const img = renderHillshade(hf, { width: w, height: h });
      expect(img.width).toBeGreaterThanOrEqual(1);
      expect(img.width).toBeLessThanOrEqual(4096);
      expect(img.data.length).toBe(img.width * img.height * 4);
    }
    // degenerate, inverted and far-away bounds; zero contour interval; flat terrain
    for (const b of [{ minX: 0, maxX: 0, minZ: 0, maxZ: 0 }, { minX: 10, maxX: -10, minZ: 10, maxZ: -10 }, { minX: 1e6, maxX: 1e6 + 10, minZ: 0, maxZ: 10 }, { minX: NaN, maxX: 5, minZ: 0, maxZ: 5 }]) {
      const img = renderHillshade(hf, { width: 8, height: 8, bounds: b, contourInterval: 0, exaggeration: NaN, azimuth: NaN });
      expect(img.data.length).toBe(256);
      for (let i = 3; i < 256; i += 4) expect(img.data[i]).toBe(255);
    }
    const flat = renderHillshade(flatTerrain('rosebowl').heightfield, { width: 6, height: 6, contourInterval: -3, contourMajorEvery: 0, alpha: 128 });
    // level ground: one uniform colour, alpha honoured
    for (let i = 4; i < flat.data.length; i += 4) {
      expect(flat.data[i]).toBe(flat.data[0]);
      expect(flat.data[i + 3]).toBe(128);
    }
    expect(flat.data[0]).toBeGreaterThan(40);
  });
});

describe('loader edge cases', () => {
  const res = (body: unknown, type = 'application/json') => ({
    ok: true, status: 200, headers: { get: () => type },
    json: async () => body, arrayBuffer: async () => new ArrayBuffer(8),
  });
  it('hostile meta (fractional / huge / string dimensions, json() throwing) falls back to flat', async () => {
    const base = { zone: 'ucla', originX: 0, originZ: 0, cellSize: 1, cols: 2, rows: 2, minY: 0, maxY: 1, scale: 0.01, encoding: 'u16le', file: 'world/t.bin', baseElevation: 0 };
    for (const patch of [{ cols: 2.5 }, { cols: 1e9, rows: 1e9 }, { cols: '2' }, { rows: Infinity }, { scale: Infinity }, { cellSize: Infinity }, { minY: 'a' }, { file: 7 }]) {
      const t = await loadTerrain('ucla', '', { warn: false, fetch: async () => res({ meta: { ...base, ...patch } }) });
      expect(t.flat).toBe(true);
      expect(t.groundAt(3, 4)).toBe(0);
    }
    const good = await loadTerrain('ucla', '', { warn: false, fetch: async () => res({ meta: base }) });
    expect(good.flat).toBe(false);
    expect(good.buildingGround).toEqual({});
    for (const body of [null, 5, 'x', [], { meta: null }]) {
      expect((await loadTerrain('ucla', '', { warn: false, fetch: async () => res(body) })).flat).toBe(true);
    }
    const thrower = await loadTerrain('ucla', '', { warn: false, fetch: async () => ({ ...res(null), json: async () => { throw new SyntaxError('bad json'); } }) });
    expect(thrower.flat).toBe(true);
    expect(thrower.reason).toMatch(/bad json/);
  });

  it('flatTerrain with inverted / non-finite / empty bounds is still a usable level heightfield', () => {
    for (const b of [{ minX: 5, maxX: -5, minZ: 5, maxZ: -5 }, { minX: NaN, maxX: 1, minZ: 0, maxZ: 1 }, { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }, { minX: -Infinity, maxX: Infinity, minZ: 0, maxZ: 1 }]) {
      const t = flatTerrain('ucla', b);
      expect(t.flat).toBe(true);
      expect(Number.isFinite(t.meta.originX) && Number.isFinite(t.meta.originZ) && t.meta.cellSize > 0 && Number.isFinite(t.meta.cellSize)).toBe(true);
      expect(t.groundAt(0, 0)).toBe(0);
      const mesh = new TerrainMesh(t.heightfield, { useWorker: false });
      const pos = (mesh.group.children[0] as unknown as { geometry: { getAttribute(n: string): { array: Float32Array } } }).geometry.getAttribute('position').array;
      expect(allFinite(pos)).toBe(true);
      mesh.dispose();
    }
    // non-square zone: the flat ground covers the whole rectangle
    const t = flatTerrain('ucla', { minX: -1106.5, maxX: 645.5, minZ: -884.3, maxZ: 1215.9 });
    expect(t.heightfield.contains(645.5, 1215.9 - 1e-6) && t.heightfield.contains(-1106.5, -884.3)).toBe(true);
  });
});

describe('TerrainMesh / builder lifecycle edge cases', () => {
  const settle = async (mesh: TerrainMesh, cam: { x: number; y: number; z: number }): Promise<void> => {
    for (let i = 0; i < 600; i++) {
      mesh.update(cam);
      if (mesh.settled) return;
      await new Promise((r) => setTimeout(r, 1));
    }
    throw new Error('did not settle');
  };
  const liveGeometries = (mesh: TerrainMesh): number => {
    // every geometry a tile holds (private field: this is a leak check)
    let n = 0;
    for (const t of (mesh as unknown as { tiles: Array<{ geoms: unknown[] }> }).tiles) for (const g of t.geoms) if (g) n++;
    return n;
  };

  it('teleporting back and forth never accumulates geometries or in-flight builds', async () => {
    const hf = uclaTerrain().heightfield;
    const mesh = new TerrainMesh(hf, { quality: 'laptop', useWorker: false });
    const tiles = mesh.stats().tiles;
    const spots = [{ x: 42, y: 6, z: -132 }, { x: -600, y: 40, z: -150 }, { x: 300, y: 5, z: 800 }, { x: 1e7, y: 1e7, z: 1e7 }, { x: NaN, y: NaN, z: NaN }];
    for (let round = 0; round < 3; round++) {
      for (const s of spots) {
        mesh.update(s);            // move on before the builds land
        mesh.update(spots[0]);
        mesh.update(s);
        if (Number.isFinite(s.x)) await settle(mesh, s);
        expect(liveGeometries(mesh)).toBeLessThanOrEqual(2 * tiles);   // current + coarsest fallback at most
        for (const child of mesh.group.children) expect((child as unknown as { geometry: unknown }).geometry).toBeTruthy();
      }
    }
    await settle(mesh, spots[3]);
    expect(mesh.stats().tilesPerLod).toEqual([0, 0, tiles]);
    expect(liveGeometries(mesh)).toBe(tiles);
    expect(mesh.stats().pendingBuilds).toBe(0);
    mesh.dispose();
  });

  it('dispose with builds in flight, double dispose, and update after dispose are all safe', async () => {
    const hf = uclaTerrain().heightfield;
    const shared = new TerrainTileBuilder({ worker: false });
    const a = new TerrainMesh(hf, { useWorker: false });
    const b = new TerrainMesh(hf, { builder: shared, maxBuildsInFlight: 0 });
    a.update({ x: 0, y: 5, z: 0 });
    b.update({ x: 0, y: 5, z: 0 });
    expect(a.stats().pendingBuilds).toBeGreaterThan(0);
    expect(b.stats().pendingBuilds).toBe(1);        // maxBuildsInFlight is clamped to >= 1
    a.dispose(); b.dispose();
    a.dispose(); b.dispose();
    a.update({ x: 0, y: 5, z: 0 });
    expect(a.group.children).toHaveLength(0);
    expect(a.settled).toBe(true);
    await new Promise((r) => setTimeout(r, 20));   // let the shared builder deliver into the disposed mesh
    expect(b.group.children).toHaveLength(0);
    expect(shared.pending).toBe(0);
    // the shared builder survives its client
    const rect = tileLayout(hf, 64).tiles[0];
    await expect(shared.build(extractTileHeights(hf, rect), tileParams(hf, rect, 4))).resolves.toBeTruthy();
    shared.dispose();
  });

  it('odd configurations: one LOD, unsorted / missing / NaN distances, absurd tile sizes', async () => {
    const hf = hill();
    const one = new TerrainMesh(hf, { lodSteps: [2], lodDistances: [50, 60], useWorker: false });
    one.update({ x: 0, y: 2, z: 0 });
    expect(one.settled).toBe(true);
    expect(one.config.lodDistances).toEqual([]);
    one.dispose();
    const odd = new TerrainMesh(hf, { lodSteps: [1, 2, 4, 8], lodDistances: [NaN, 20], tileCells: 7, useWorker: false });
    expect(odd.config.lodDistances).toHaveLength(3);
    for (let i = 1; i < 3; i++) expect(odd.config.lodDistances[i]).toBeGreaterThanOrEqual(odd.config.lodDistances[i - 1]);
    expect(odd.config.lodDistances.every((d) => Number.isFinite(d) && d > 0)).toBe(true);
    await settle(odd, { x: 0, y: 2, z: 0 });
    odd.setLodDistances([NaN, -5, 1e9, 4]);
    expect(odd.config.lodDistances.every((d) => Number.isFinite(d) && d > 0)).toBe(true);
    for (let i = 1; i < 3; i++) expect(odd.config.lodDistances[i]).toBeGreaterThanOrEqual(odd.config.lodDistances[i - 1]);
    await settle(odd, { x: 0, y: 2, z: 0 });
    odd.dispose();
    const empty = new TerrainMesh(hf, { lodSteps: [], tileCells: NaN, useWorker: false });
    expect(empty.group.children.length).toBeGreaterThan(0);
    empty.update({ x: 0, y: 0, z: 0 });
    empty.dispose();
  });
});
