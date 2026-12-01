import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import { Tile } from '../../src/materials/tiles.ts';
import { assignBuildings } from '../../src/stream/chunks.ts';
import { isSimpleRing, pointInRing, signedArea, simplifyRing } from '../../src/stream/geom2d.ts';
import { buildChunkGeometry, buildingExtent, chunkGeometryTransferables, entranceGroundHeights, prepareFootprint, resolveRoof, type BuildLod, type ChunkGeometry } from '../../src/stream/geometry.ts';
import { BUILD_JOB, streamJobHandlers, type ChunkBuildRequest } from '../../src/stream/jobs.ts';
import { buildingPrisms } from '../../src/stream/prisms.ts';
import { CAMPUS_CORE, roofSpecFor } from '../../src/stream/roofRule.ts';
import { scatterTrees, treeScatterPreset } from '../../src/stream/treeScatter.ts';
import { uclaTerrain, uclaZone } from './_data.ts';

const zone = uclaZone();
const ground = uclaTerrain().buildingGround;
const LODS: BuildLod[] = [0, 1, 2];

/** Per-triangle iteration over one building's index range. */
function forTriangles(g: ChunkGeometry, first: number, count: number, fn: (a: number, b: number, c: number) => void): void {
  for (let i = first; i < first + count; i += 3) fn(g.index[i], g.index[i + 1], g.index[i + 2]);
}
const px = (g: ChunkGeometry, v: number): [number, number, number] => [g.position[v * 3], g.position[v * 3 + 1], g.position[v * 3 + 2]];

interface Measure { tris: number; volume: number; minY: number; maxY: number; upArea: number; minArea: number; badNormals: number; }
/** Signed volume about an origin on the building's bottom plane (so the open bottom contributes nothing). */
function measure(g: ChunkGeometry, first: number, count: number): Measure {
  let minY = Infinity, maxY = -Infinity, ox = 0, oz = 0, n = 0;
  forTriangles(g, first, count, (a, b, c) => { for (const v of [a, b, c]) { const p = px(g, v); if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; ox += p[0]; oz += p[2]; n++; } });
  ox /= n; oz /= n;
  const m: Measure = { tris: count / 3, volume: 0, minY, maxY, upArea: 0, minArea: Infinity, badNormals: 0 };
  forTriangles(g, first, count, (a, b, c) => {
    const p = px(g, a), q = px(g, b), r = px(g, c);
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len / 2 < m.minArea) m.minArea = len / 2;
    for (const v of [a, b, c]) {
      const d = (nx * g.normal[v * 3] + ny * g.normal[v * 3 + 1] + nz * g.normal[v * 3 + 2]) / (len || 1);
      if (!(d > 0.99)) m.badNormals++;
    }
    if (ny / (len || 1) > 0.01) m.upArea += ny / 2;
    const ax = p[0] - ox, ay = p[1] - minY, az = p[2] - oz;
    m.volume += (ax * (q[1] - minY) * (r[2] - oz) + (q[0] - ox) * (r[1] - minY) * az + (r[0] - ox) * ay * (q[2] - oz)
      - (r[0] - ox) * (q[1] - minY) * az - (q[0] - ox) * ay * (r[2] - oz) - ax * (r[1] - minY) * (q[2] - oz)) / 6;
  });
  return m;
}

/** Up-facing area (projected on the ground plane) and down-facing area of one building's triangles. */
function projectedAreas(g: ChunkGeometry, first: number, count: number): { up: number; down: number } {
  let up = 0, down = 0;
  for (let i = first; i < first + count; i += 3) {
    const a = g.index[i] * 3, b = g.index[i + 1] * 3, c = g.index[i + 2] * 3, p = g.position;
    const ny = ((p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2])) / 2;
    if (ny > 0) up += ny; else down -= ny;
  }
  return { up, down };
}

describe('buildChunkGeometry on the real ucla zone (all 1454 buildings, 3 LODs)', () => {
  const chunks = [...assignBuildings(zone.buildings).values()];
  const built = chunks.map((c) => {
    const bs = c.buildings.map((i) => zone.buildings[i]);
    return { c, bs, g: LODS.map((lod) => buildChunkGeometry(bs, ground, lod)) };
  });

  it('produces finite, indexed, in-bounds geometry for every chunk and LOD, with fewer triangles at each coarser LOD', () => {
    for (const { c, g } of built) {
      if (!(g[0].triangleCount > g[1].triangleCount && g[1].triangleCount > g[2].triangleCount)) {
        throw new Error(`chunk ${c.key}: ${g.map((m) => m.triangleCount).join(' / ')}`);
      }
      for (const lod of LODS) {
        const m = g[lod];
        expect(m.lod).toBe(lod);
        expect(m.index.length).toBe(m.triangleCount * 3);
        expect(m.position.length).toBe(m.vertexCount * 3);
        expect(m.normal.length).toBe(m.vertexCount * 3);
        for (let i = 0; i < m.position.length; i++) if (!Number.isFinite(m.position[i]) || !Number.isFinite(m.normal[i])) throw new Error(`non-finite vertex data in lod ${lod}`);
        for (let i = 0; i < m.index.length; i++) if (m.index[i] >= m.vertexCount) throw new Error('index out of range');
        for (let i = 0; i < 6; i++) expect(Number.isFinite(m.bounds[i])).toBe(true);
        if (lod === 2) {
          expect(m.color?.length).toBe(m.vertexCount * 3);
          expect(m.aUv).toBeUndefined();
          for (const v of m.color as Float32Array) if (!(v >= 0 && v <= 1.6)) throw new Error(`colour out of range ${v}`);
        } else {
          expect(m.color).toBeUndefined();
          expect(m.aUv?.length).toBe(m.vertexCount * 4);
          expect(m.aSurf?.length).toBe(m.vertexCount * 3);
          expect(m.aTint?.length).toBe(m.vertexCount * 3);
          expect(m.aWinA?.length).toBe(m.vertexCount * 4);
          expect(m.aWinB?.length).toBe(m.vertexCount * 4);
          for (const arr of [m.aUv, m.aSurf, m.aTint, m.aWinA, m.aWinB]) for (const v of arr as Float32Array) if (!Number.isFinite(v)) throw new Error('non-finite attribute');
          const s = m.aSurf as Float32Array;
          for (let v = 0; v < m.vertexCount; v++) {
            if (!(s[v * 3] >= 0 && s[v * 3] <= 15)) throw new Error(`tile id ${s[v * 3]}`);
            if (!(s[v * 3 + 1] > 0.3 && s[v * 3 + 1] <= 1)) throw new Error(`ao ${s[v * 3 + 1]}`);
          }
        }
        for (let v = 0; v < m.vertexCount; v++) {
          const p = px(m, v);
          if (p[0] < m.bounds[0] - 1e-3 || p[0] > m.bounds[3] + 1e-3 || p[1] < m.bounds[1] - 1e-3 || p[1] > m.bounds[4] + 1e-3 || p[2] < m.bounds[2] - 1e-3 || p[2] > m.bounds[5] + 1e-3) throw new Error('vertex outside bounds');
        }
      }
    }
  });

  it('every building is non-degenerate, wound outward (positive volume close to footprint x height); LOD 2 only drops footprints under 10 m2', () => {
    let total = 0;
    for (const { bs, g } of built) {
      for (const lod of LODS) {
        const m = g[lod];
        bs.forEach((b, i) => {
          const count = m.ranges[i * 2 + 1];
          if (count === 0) {
            expect(lod).toBe(2);
            expect(prepareFootprint(b)?.area ?? 0).toBeLessThan(10);
            expect(m.skipped).toContain(b.id);
            return;
          }
          expect(count % 3).toBe(0);
          const ms = measure(m, m.ranges[i * 2], count);
          if (!(ms.minArea > 1e-7)) throw new Error(`${b.id} lod ${lod}: degenerate triangle (area ${ms.minArea})`);
          if (ms.badNormals) throw new Error(`${b.id} lod ${lod}: ${ms.badNormals} vertex normals disagree with the winding`);
          const fp = prepareFootprint(b) as NonNullable<ReturnType<typeof prepareFootprint>>;
          const ext = buildingExtent(b, ground);
          const expected = fp.area * (ext.y1 - (ext.grounded ? ext.y0 - ext.plinthHeight : ext.y0));
          if (!(ms.volume > 0)) throw new Error(`${b.id} lod ${lod}: signed volume ${ms.volume}`);
          // roofs add volume, parapets / simplification / dropped courtyards change it a little
          // (LOD 2 simplifies footprints to 2 - 4 m, which may halve a shed)
          const ratio = ms.volume / expected;
          if (!(ratio > (lod === 2 ? 0.45 : 0.6) && ratio < (lod === 2 ? 2.2 : 1.75))) throw new Error(`${b.id} lod ${lod}: volume ratio ${ratio.toFixed(3)} (area ${fp.area.toFixed(1)})`);
          if (lod === 0) total++;
        });
      }
      expect(g[0].skipped).toEqual([]);
      expect(g[1].skipped).toEqual([]);
    }
    expect(total).toBe(1454);
  });

  it('is bit-for-bit deterministic and independent of chunking (a building alone equals its slice of the chunk)', () => {
    const same = (x: ArrayLike<number>, y: ArrayLike<number>): boolean => { if (x.length !== y.length) return false; for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return false; return true; };
    for (const { bs, g } of built.slice(0, 25)) {
      const i = bs.length - 1;
      for (const lod of LODS) {
        const m = g[lod];
        const b = buildChunkGeometry(JSON.parse(JSON.stringify(bs)) as Building[], JSON.parse(JSON.stringify(ground)), lod);
        expect(same(m.position, b.position) && same(m.index, b.index) && same(m.normal, b.normal)).toBe(true);
        expect(same((m.aSurf ?? m.color) as Float32Array, (b.aSurf ?? b.color) as Float32Array)).toBe(true);
        const alone = buildChunkGeometry([bs[i]], ground, lod);
        expect(alone.index.length).toBe(m.ranges[i * 2 + 1]);
        if (!alone.index.length) continue;
        const a0 = alone.index[0], c0 = m.index[m.ranges[i * 2]];
        for (let k = 0; k < 9; k++) expect(alone.position[a0 * 3 + (k % 3)]).toBe(m.position[c0 * 3 + (k % 3)]);
      }
    }
  });

  it('LOD 0 roofs cover exactly the footprint minus courtyards; every courtyard stays open with walls facing into it', () => {
    const bad: string[] = [];
    for (const c of chunks) {
      const bs = c.buildings.map((i) => zone.buildings[i]);
      const g = buildChunkGeometry(bs, ground, 0, { doors: false });
      bs.forEach((b, i) => {
        const fp = prepareFootprint(b);
        if (!fp) return;
        const { up } = projectedAreas(g, g.ranges[i * 2], g.ranges[i * 2 + 1]);
        if (Math.abs(up - fp.area) > Math.max(0.5, fp.area * 0.02)) bad.push(`${b.id} ${up.toFixed(1)} vs ${fp.area.toFixed(1)}`);
      });
    }
    expect(bad).toEqual([]);

    const withHoles = zone.buildings.filter((b) => (b.holes ?? []).some((h) => h.length >= 3));
    expect(withHoles.length).toBe(83);
    let checkedPoints = 0;
    for (const b of withHoles) {
      const g = buildChunkGeometry([b], ground, 0, { doors: false });
      const fp = prepareFootprint(b) as NonNullable<ReturnType<typeof prepareFootprint>>;
      for (const h of fp.holes) {
        let cx = 0, cz = 0;
        for (const p of h) { cx += p[0]; cz += p[1]; }
        cx /= h.length; cz /= h.length;
        if (!pointInRing(cx, cz, h)) continue;
        checkedPoints++;
        // no up-facing triangle may cover the middle of the courtyard
        forTriangles(g, 0, g.index.length, (a, bb, c) => {
          if (g.normal[a * 3 + 1] < 0.01) return;
          const tri: XZ[] = [[g.position[a * 3], g.position[a * 3 + 2]], [g.position[bb * 3], g.position[bb * 3 + 2]], [g.position[c * 3], g.position[c * 3 + 2]]];
          if (pointInRing(cx, cz, tri)) throw new Error(`${b.id}: roof covers a courtyard`);
        });
        // a wall facing into the courtyard exists: some vertical face has a vertex on the hole ring
        let wall = false;
        for (let v = 0; v < g.vertexCount && !wall; v++) {
          if (Math.abs(g.normal[v * 3 + 1]) < 0.01 && Math.abs(g.position[v * 3] - h[0][0]) < 1e-3 && Math.abs(g.position[v * 3 + 2] - h[0][1]) < 1e-3) wall = true;
        }
        expect(wall).toBe(true);
      }
    }
    expect(checkedPoints).toBeGreaterThan(60);
  });

  it('LOD 1 / 2: simplified outlines stay simple, caps match them, kept courtyards (>= 30 / 200 m2) lie inside', () => {
    const bad: string[] = [];
    for (const b of zone.buildings) {
      const fp = prepareFootprint(b);
      if (!fp) continue;
      for (const tol of [0.4, 2, 4]) if (!isSimpleRing(simplifyRing(fp.outer, tol))) bad.push(`${b.id} tol ${tol} self-intersects`);
    }
    for (const c of chunks) {
      const bs = c.buildings.map((i) => zone.buildings[i]);
      for (const lod of [1, 2] as const) {
        const g = buildChunkGeometry(bs, ground, lod);
        bs.forEach((b, i) => {
          if (!g.ranges[i * 2 + 1]) return;
          const fp = prepareFootprint(b) as NonNullable<ReturnType<typeof prepareFootprint>>;
          let outer = simplifyRing(fp.outer, lod === 1 ? 0.4 : 2);
          if (lod === 2 && outer.length > 12) outer = simplifyRing(fp.outer, 4);
          const holes = fp.holes.filter((h) => Math.abs(signedArea(h)) >= (lod === 1 ? 30 : 200)).map((h) => simplifyRing(h, lod === 1 ? 0.4 : 2));
          let area = Math.abs(signedArea(outer));
          for (const h of holes) {
            area -= Math.abs(signedArea(h));
            for (const p of h) if (!pointInRing(p[0], p[1], outer)) { bad.push(`${b.id} lod ${lod}: courtyard vertex outside the simplified outline`); break; }
          }
          const { up } = projectedAreas(g, g.ranges[i * 2], g.ranges[i * 2 + 1]);
          if (Math.abs(up - area) > Math.max(0.5, area * 0.02)) bad.push(`${b.id} lod ${lod}: cap ${up.toFixed(1)} vs ${area.toFixed(1)}`);
        });
      }
    }
    expect(bad).toEqual([]);
  });

  it('the rosebowl zone builds at every LOD, yields prisms and scatters trees', () => {
    const rb = JSON.parse(new TextDecoder().decode(readFileSync(new URL('../../public/world/rosebowl.json', import.meta.url)))) as Zone;
    const rbGround = (JSON.parse(new TextDecoder().decode(readFileSync(new URL('../../public/world/terrain-rosebowl.json', import.meta.url)))) as { buildingGround: Record<string, { y: number; yMax: number }> }).buildingGround;
    let n = 0;
    for (const c of assignBuildings(rb.buildings).values()) {
      const bs = c.buildings.map((i) => rb.buildings[i]);
      n += bs.length;
      for (const lod of LODS) {
        const g = buildChunkGeometry(bs, rbGround, lod);
        for (const v of g.position) if (!Number.isFinite(v)) throw new Error('non-finite');
        if (lod < 2) expect(g.skipped).toEqual([]);
      }
    }
    expect(n).toBe(rb.buildings.length);
    expect(buildingPrisms(rb, rbGround).length).toBe(rb.buildings.length);
    const t = scatterTrees(rb, treeScatterPreset('desktop'));
    expect(t.count).toBeLessThanOrEqual(treeScatterPreset('desktop').maxTrees);
    for (const v of t.position) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('building parts (minHeight) and terrain seating', () => {
  const part: Building = {
    id: 'test/part', kind: 'part', footprint: [[0, 0], [0, 10], [20, 10], [20, 0]], height: 30, minHeight: 12, levels: 5, centroid: [10, 5], entrances: [[10, 0]],
  };
  const seat = { 'test/part': { y: 4, yMax: 7 } };

  it('parts and elevated blocks (minHeight) float at seat + minHeight with a closed underside and no plinth or doors', () => {
    for (const lod of LODS) {
      const g = buildChunkGeometry([part], seat, lod);
      const ms = measure(g, 0, g.index.length);
      expect(ms.minY).toBeCloseTo(7 + 12, 5);
      expect(ms.maxY).toBeGreaterThanOrEqual(7 + 30 - 1e-4);
      expect(ms.maxY).toBeLessThanOrEqual(7 + 30 + 6);
      let down = 0;
      forTriangles(g, 0, g.index.length, (a) => { if (g.normal[a * 3 + 1] < -0.99) down++; });
      if (lod < 2) expect(down).toBeGreaterThanOrEqual(2); else expect(down).toBe(0);
      // 200 m2 x 18 m, minus the 0.6 m parapet recess on LOD 0
      if (lod < 2) { expect(ms.volume).toBeGreaterThan(200 * 18 * 0.95); expect(ms.volume).toBeLessThanOrEqual(200 * 18 + 1e-3); }
    }
    const e = buildingExtent(part, seat);
    expect(e).toMatchObject({ baseY: 7, y0: 19, y1: 37, grounded: false, plinthHeight: 0 });

    // a non-part building with minHeight (an elevated block, as OSM min_level tags produce) floats as well.
    // Synthetic fixture: the one real case in ucla (CNSI, building:min_level=7 => minHeight 25.2) is grounded by a
    // documented row of data/building-overrides.json, so the published zone no longer contains such a building.
    const b: Building = {
      id: 'test/elevated', kind: 'university', name: 'Elevated Block', levels: 9, height: 33.4, minHeight: 25.2,
      footprint: [[0, 0], [0, 30], [18, 30], [18, 12], [40, 12], [40, 0]], centroid: [16.4, 11.3], entrances: [],
    };
    const table = { 'test/elevated': { y: 3, yMax: 5.5 } };
    const el = buildingExtent(b, table);
    expect(el).toMatchObject({ baseY: 5.5, grounded: false, plinthHeight: 0 });
    expect(el.y0).toBeCloseTo(5.5 + 25.2, 5);
    expect(buildChunkGeometry([b], table, 0).bounds[1]).toBeCloseTo(el.baseY + (b.minHeight as number), 3);
  });

  it('grounded buildings stand on the highest ground and reach 1 m below the lowest', () => {
    const b: Building = { ...part, id: 'test/ground', minHeight: undefined, kind: 'university', name: 'Test Hall' };
    const table = { 'test/ground': { y: 4, yMax: 7 } };
    for (const lod of LODS) {
      const g = buildChunkGeometry([b], table, lod);
      expect(g.bounds[1]).toBeCloseTo(3, 5);          // lowest ground 4 - embed 1
      expect(g.bounds[4]).toBeGreaterThanOrEqual(37 - 1e-4);
    }
    // missing table entry: flat ground at y 0
    expect(buildChunkGeometry([b], null, 1).bounds[1]).toBeCloseTo(-1, 5);
  });

  it('LOD 0 has doors at the seat level (dropping to grade when entrance heights are given), LOD 1 has none', () => {
    const b: Building = { ...part, id: 'test/door', minHeight: undefined, kind: 'university', name: 'Door Hall', roofShape: 'flat' };
    const table = { 'test/door': { y: 0, yMax: 2 } };
    const g0 = buildChunkGeometry([b], table, 0), g0n = buildChunkGeometry([b], table, 0, { doors: false }), g1 = buildChunkGeometry([b], table, 1);
    expect(g0.triangleCount - g0n.triangleCount).toBe(5 * 12); // frame, leaf, stile, canopy, step
    expect(g1.triangleCount).toBeLessThan(g0n.triangleCount);
    // door geometry protrudes outward (north of the z = 0 wall) and starts at the floor level
    let minZ = Infinity;
    for (let v = 0; v < g0.vertexCount; v++) minZ = Math.min(minZ, g0.position[v * 3 + 2]);
    expect(minZ).toBeLessThan(-1);
    expect(minZ).toBeGreaterThan(-2.5);

    // doors drop to grade through the plinth when entrance ground heights are given
    const sb: Building = { ...part, id: 'test/slope', minHeight: undefined, kind: 'university', name: 'Slope Hall', roofShape: 'flat', entrances: [[10, 0], [10, 10]] };
    const slopeTable = { 'test/slope': { y: 0, yMax: 5 } };
    const doorBottoms = (entranceY?: Record<string, number[]>): number[] => {
      const g = buildChunkGeometry([sb], slopeTable, 0, { entranceY });
      // door steps are the only geometry outside the footprint: lowest y on each side of the building
      let north = Infinity, south = Infinity;
      for (let v = 0; v < g.vertexCount; v++) {
        const z = g.position[v * 3 + 2], y = g.position[v * 3 + 1];
        if (z < -0.3) north = Math.min(north, y);
        if (z > 10.3) south = Math.min(south, y);
      }
      return [north, south];
    };
    expect(doorBottoms()).toEqual([5, 5]);                                             // no terrain sampler: floor level
    const [n, s] = doorBottoms({ 'test/slope': [1.5, 4.9] });
    expect(n).toBeCloseTo(1.5, 5);                                                     // downhill door at grade
    expect(s).toBe(5);                                                                 // within 0.3 m of the floor: stays at the floor
    expect(doorBottoms({ 'test/slope': [-7, NaN] })).toEqual([0, 5]);                  // clamped to the lowest ground; NaN ignored
    const eg = entranceGroundHeights([sb], (x, z) => z * 0.5);
    expect(eg['test/slope'][0]).toBeCloseTo(-0.4, 5);                                  // sampled 0.8 m outside the wall
    expect(eg['test/slope'][1]).toBeCloseTo(5.4, 5);
  });

  it('survives hostile input (NaN, degenerate, clockwise, self-intersecting, gigantic, prototype ids) finite and outward', () => {
    const sq: XZ[] = [[0, 0], [20, 0], [20, 20], [0, 20]];
    const bad: Building[] = [
      { ...part, id: 'ccw', footprint: sq, minHeight: undefined },
      { ...part, id: 'cw', footprint: sq.slice().reverse(), minHeight: undefined },
      { ...part, id: 'bad/nan', footprint: [[0, 0], [NaN, 5], [5, 5], [5, 0]] },
      { ...part, id: 'bad/two', footprint: [[0, 0], [1, 1]] },
      { ...part, id: 'bad/height', height: NaN, minHeight: undefined },
      { ...part, id: 'bad/line', footprint: [[0, 0], [5, 0], [10, 0]] },
      { ...part, id: 'bad/dup', footprint: [[0, 0], [0, 0], [0, 8], [8, 8], [8, 0], [0, 0]], minHeight: undefined },
      { ...part, id: 'constructor', minHeight: undefined },
      { ...part, id: 'bow', footprint: [[0, 0], [20, 20], [20, 0], [0, 20]] },
      { ...part, id: 'big', footprint: [[0, 0], [1e6, 0], [1e6, 1e6], [0, 1e6]], height: 1e5 },
      { ...part, id: 'inf', footprint: sq, height: Infinity, minHeight: undefined },
      { ...part, id: 'holebig', footprint: sq, holes: [[[-5, -5], [25, -5], [25, 25], [-5, 25]]] },
    ];
    for (const lod of LODS) {
      const e = buildChunkGeometry([], null, lod);
      expect(e.triangleCount).toBe(0);
      expect(Array.from(e.bounds)).toEqual([0, 0, 0, 0, 0, 0]);
      const g = buildChunkGeometry(bad, { 'bad/dup': { y: NaN, yMax: 3 } }, lod);
      for (const v of g.position) expect(Number.isFinite(v)).toBe(true);
      for (const v of g.normal) expect(Number.isFinite(v)).toBe(true);
      expect(g.skipped).toContain('bad/two');
      expect(g.skipped).toContain('bad/line');
      expect(g.ranges[6 * 2 + 1]).toBeGreaterThan(0);
      // both windings give the same solid
      const a = projectedAreas(g, g.ranges[0], g.ranges[1]), b = projectedAreas(g, g.ranges[2], g.ranges[3]);
      expect(g.ranges[1]).toBe(g.ranges[3]);
      expect(a.up).toBeCloseTo(b.up, 3);
      expect(a.up).toBeGreaterThan(399);
    }
  });
});

describe('roof rule', () => {
  it('is deterministic and depends only on the building', () => {
    for (const b of zone.buildings.slice(0, 300)) {
      const a = roofSpecFor(b);
      const copy = JSON.parse(JSON.stringify(b)) as Building;
      expect(roofSpecFor(copy)).toEqual(a);
      const moved: Building = { ...copy, centroid: [0, 0], entrances: [] };
      expect(roofSpecFor(moved)).toEqual(a);
    }
  });

  it('picks roof kinds: terracotta hipped campus core, explicit tags, utility kinds, pitched houses, flat institutions', () => {
    for (const name of ['Royce Hall', 'Powell Library', 'Haines Hall', 'Kerckhoff Hall', 'Moore Hall']) {
      const b = zone.buildings.find((x) => x.name === name);
      if (!b) throw new Error(`${name} not in zone`);
      expect(CAMPUS_CORE.test(name)).toBe(true);
      const r = roofSpecFor(b);
      expect(r).toMatchObject({ kind: 'hipped', tile: Tile.RoofTile, tint: [1, 1, 1], rule: 'campus-core' });
    }
    // explicit roof tags and utility kinds
    const base: Building = { id: 'r/1', kind: 'house', footprint: [[0, 0], [0, 8], [12, 8], [12, 0]], height: 6, levels: 2, centroid: [6, 4], entrances: [] };
    expect(roofSpecFor({ ...base, roofShape: 'flat' })).toMatchObject({ kind: 'parapet', rule: 'tag' }); // 6 m wall, 96 m2: flat with parapet
    expect(roofSpecFor({ ...base, roofShape: 'flat', height: 4 }).kind).toBe('flat');
    expect(roofSpecFor({ ...base, roofShape: 'gabled' }).kind).toBe('gabled');
    expect(roofSpecFor({ ...base, roofShape: 'hipped' }).kind).toBe('hipped');
    expect(['gabled', 'hipped']).toContain(roofSpecFor(base).kind);
    expect(roofSpecFor({ ...base, kind: 'parking', height: 12 })).toMatchObject({ kind: 'flat', rule: 'windowless' });
    expect(roofSpecFor({ ...base, kind: 'office', height: 40, levels: 10, footprint: [[0, 0], [0, 30], [30, 30], [30, 0]] }).kind).toBe('parapet');
    for (const b of zone.buildings.filter((x) => x.roofShape === 'flat')) expect(['flat', 'parapet']).toContain(roofSpecFor(b).kind);
    // houses get pitched roofs in both shapes, large institutional buildings flat ones
    const houses = zone.buildings.filter((b) => b.kind === 'house');
    const kinds = new Map<string, number>();
    for (const b of houses) { const k = roofSpecFor(b).kind; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
    // (a dozen 'houses' lower than 2.6 m are sheds: flat)
    expect((kinds.get('gabled') ?? 0) + (kinds.get('hipped') ?? 0)).toBeGreaterThan(houses.length * 0.97);
    expect(kinds.get('gabled')).toBeGreaterThan(houses.length * 0.35);
    expect(kinds.get('hipped')).toBeGreaterThan(houses.length * 0.35);
    for (const b of zone.buildings.filter((x) => x.kind === 'hospital' || x.kind === 'parking' || x.kind === 'stadium')) {
      expect(['flat', 'parapet']).toContain(roofSpecFor(b).kind);
    }
  });

  it('rectangular houses get a real ridge above the walls; the roof type agrees between LOD 0 and LOD 1', () => {
    const rect: Building = { id: 'r/rect', kind: 'house', footprint: [[0, 0], [0, 8], [14, 8], [14, 0]], height: 6, levels: 2, centroid: [7, 4], entrances: [], roofShape: 'gabled' };
    const fp = prepareFootprint(rect) as NonNullable<ReturnType<typeof prepareFootprint>>;
    const roof = resolveRoof(rect, fp.outer, fp.holes, fp.area);
    expect(roof.kind).toBe('gabled');
    expect(roof.rect?.halfWidth).toBeCloseTo(4, 5);
    expect(roof.rise).toBeGreaterThan(0.6);
    for (const lod of [0, 1] as const) {
      const g = buildChunkGeometry([rect], null, lod);
      expect(g.bounds[4]).toBeCloseTo(6 + roof.rise, 4);
      // the ridge runs along the long (x) axis at mid-width
      let ridge = 0;
      for (let v = 0; v < g.vertexCount; v++) if (Math.abs(g.position[v * 3 + 1] - (6 + roof.rise)) < 1e-4) { ridge++; expect(g.position[v * 3 + 2]).toBeCloseTo(4, 4); }
      expect(ridge).toBeGreaterThanOrEqual(4);
    }
    const hip = { ...rect, id: 'r/hip', roofShape: 'hipped' };
    const gh = buildChunkGeometry([hip], null, 0);
    // hipped: the ridge is shorter than the building (set back by half the width at both ends)
    let minX = Infinity, maxX = -Infinity;
    for (let v = 0; v < gh.vertexCount; v++) if (gh.position[v * 3 + 1] > 6.5) { minX = Math.min(minX, gh.position[v * 3]); maxX = Math.max(maxX, gh.position[v * 3]); }
    expect(minX).toBeCloseTo(4, 4); expect(maxX).toBeCloseTo(10, 4);
  });
});

describe('worker job + prisms', () => {
  it('the worker handler returns transferable typed arrays for a structured-cloned request', () => {
    const bs = zone.buildings.slice(0, 12);
    const sub: Record<string, { y: number; yMax: number }> = {};
    for (const b of bs) sub[b.id] = ground[b.id];
    const req: ChunkBuildRequest = { buildings: bs, ground: sub, lod: 0, params: { seat: {}, tileAvg: undefined } };
    const cloned = structuredClone(req);
    const g = streamJobHandlers[BUILD_JOB](cloned);
    const direct = buildChunkGeometry(bs, ground, 0);
    expect(g.triangleCount).toBe(direct.triangleCount);
    expect(Array.from(g.position.slice(0, 300))).toEqual(Array.from(direct.position.slice(0, 300)));
    const buffers = chunkGeometryTransferables(g);
    expect(buffers.length).toBe(10); // index, position, normal, 5 campus attributes, bounds, ranges
    expect(new Set(buffers).size).toBe(buffers.length);
    for (const b of buffers) expect(b).toBeInstanceOf(ArrayBuffer);
    // the arrays are exactly sized (nothing but the data is transferred)
    expect(g.position.buffer.byteLength).toBe(g.vertexCount * 12);
    expect(chunkGeometryTransferables(buildChunkGeometry(bs, ground, 2)).length).toBe(6);
  });

  it('buildingPrisms matches the meshes: one per building, seated on the terrain', () => {
    const prisms = buildingPrisms(zone, ground);
    expect(prisms.length).toBe(1454);
    const byId = new Map(prisms.map((p) => [p.id, p]));
    for (const p of prisms) {
      expect(p.top).toBeGreaterThan(p.bottom);
      expect(p.roofTop).toBeGreaterThanOrEqual(p.top);
      expect(p.deck).toBeLessThanOrEqual(p.roofTop);
      expect(signedArea(p.ring)).toBeGreaterThan(0);
      for (const h of p.holes) expect(signedArea(h)).toBeLessThan(0);
      const gr = ground[p.id];
      expect(p.baseY).toBeCloseTo(gr.yMax, 6);         // default seat policy: floor at the highest ground
      expect(zone.buildings[p.index].id).toBe(p.id);
    }
    for (const b of zone.buildings.filter((_, i) => i % 37 === 0)) {
      const p = byId.get(b.id) as (typeof prisms)[number];
      const g = buildChunkGeometry([b], ground, 0, { doors: false });
      expect(g.bounds[1]).toBeCloseTo(p.bottom, 3);
      expect(g.bounds[4]).toBeCloseTo(p.roofTop, 3);
    }
    const royce = zone.buildings.find((b) => b.name === 'Royce Hall') as Building;
    expect(buildingPrisms(zone, ground, { exclude: new Set([royce.id]) }).length).toBe(1453);
    expect(buildingPrisms({ buildings: [] }, null)).toEqual([]);
  });
});
