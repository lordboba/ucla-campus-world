// Adversarial edge cases added by the independent review of the stream module.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import { ChunkManager } from '../../src/stream/chunkManager.ts';
import { assignBuildings } from '../../src/stream/chunks.ts';
import { isSimpleRing, pointInRing, signedArea, simplifyRing } from '../../src/stream/geom2d.ts';
import { buildChunkGeometry, prepareFootprint, type BuildLod, type ChunkGeometry } from '../../src/stream/geometry.ts';
import { MainThreadGeometrySource } from '../../src/stream/geometrySource.ts';
import { selectLod, type Lod } from '../../src/stream/lod.ts';
import { buildingPrisms } from '../../src/stream/prisms.ts';
import { BudgetScheduler } from '../../src/stream/scheduler.ts';
import { scatterTrees, treeScatterPreset } from '../../src/stream/treeScatter.ts';
import { FadePool } from '../../src/stream/fade.ts';
import { readFileSync } from 'node:fs';
import { uclaTerrain, uclaZone } from './_data.ts';

const zone = uclaZone();
const ground = uclaTerrain().buildingGround;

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

describe('review: roofs cover the footprint exactly (real zone)', () => {
  it('LOD 0 (no doors): up-facing projected area = footprint area minus courtyards, for every building', () => {
    const bad: string[] = [];
    for (const c of assignBuildings(zone.buildings).values()) {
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
  });

  it('LOD 1 / 2: the simplified footprints stay simple polygons and the cap area matches them', () => {
    const bad: string[] = [];
    for (const b of zone.buildings) {
      const fp = prepareFootprint(b);
      if (!fp) continue;
      for (const tol of [0.4, 2, 4]) {
        const r = simplifyRing(fp.outer, tol);
        if (!isSimpleRing(r)) bad.push(`${b.id} tol ${tol} self-intersects`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('review: LOD 1 / 2 caps and courtyards (real zone)', () => {
  it('up-facing area matches the simplified polygon; kept courtyards lie inside the simplified outline', () => {
    const bad: string[] = [];
    for (const c of assignBuildings(zone.buildings).values()) {
      const bs = c.buildings.map((i) => zone.buildings[i]);
      for (const lod of [1, 2] as BuildLod[]) {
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
});

function makeCamera(x: number, y: number, z: number): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 2000);
  cam.position.set(x, y, z);
  cam.updateMatrixWorld();
  return cam;
}
const D = [120, 350, 900] as const;
function mgr(extra: Partial<ConstructorParameters<typeof ChunkManager>[0]> = {}): ChunkManager {
  return new ChunkManager({ zone, buildingGround: ground, materials: { building: new THREE.MeshLambertMaterial() }, lodDistances: D, source: new MainThreadGeometrySource(), fadeMs: 0, ...extra });
}
function settle(m: ChunkManager, cam: THREE.Camera, dt = 1 / 60, max = 8000): number {
  let frames = 0;
  do { m.update(cam, dt); frames++; } while (!m.settled && frames < max);
  return frames;
}

describe('review: ChunkManager edge cases', () => {
  it('fades survive dt = 0, NaN, negative and huge steps and always finish', () => {
    const m = mgr({ fadeMs: 300, budgetMs: 1000 });
    const cam = makeCamera(120, 0, -130);
    m.update(cam, 0);
    expect(m.stats().fading).toBeGreaterThan(0);
    for (const dt of [NaN, -1, 0, Infinity * 0, -Infinity]) m.update(cam, dt);
    expect(m.stats().fading).toBeGreaterThan(0);
    for (let i = 0; i < 40 && !m.settled; i++) m.update(cam, 1 / 60);
    expect(m.settled).toBe(true);
    // a huge step finishes at once
    cam.position.set(-400, 0, 100); cam.updateMatrixWorld();
    m.update(cam, 0); m.update(cam, 1e9);
    settle(m, cam, 1);
    expect(m.settled).toBe(true);
    expect(m.stats().fading).toBe(0);
    m.dispose();
  });

  it('an empty zone, a NaN camera and garbage LOD distances do nothing and never throw', () => {
    const empty = new ChunkManager({ zone: { buildings: [] } as Pick<Zone, 'buildings'>, materials: { building: new THREE.MeshLambertMaterial() }, lodDistances: D, source: new MainThreadGeometrySource() });
    empty.update(makeCamera(0, 0, 0), 1 / 60);
    expect(empty.settled).toBe(true);
    expect(empty.stats().chunks).toBe(0);
    empty.dispose(); empty.dispose();
    empty.update(makeCamera(0, 0, 0), 1 / 60);

    const m = mgr();
    const cam = makeCamera(120, 0, -130);
    settle(m, cam);
    const before = m.stats().meshes;
    expect(before).toBeGreaterThan(0);
    const shownBefore = m.stats().shown.join();
    const broken = makeCamera(NaN, NaN, NaN);            // a broken camera keeps what is shown (and must not load the whole zone)
    for (let i = 0; i < 30; i++) m.update(broken, 1 / 60);
    expect(m.stats().meshes).toBe(before);
    expect(m.stats().shown.join()).toBe(shownBefore);
    expect(m.settled).toBe(true);
    m.setLodDistances([NaN, NaN, NaN]);                  // nothing in range
    settle(m, cam);
    expect(m.stats().meshes).toBe(0);
    m.setLodDistances([900, 350, 120]);                  // unsorted
    settle(m, cam);
    expect(m.settled).toBe(true);
    m.setLodDistances([0, 0, 0]);
    settle(m, cam);
    expect(m.stats().meshes).toBe(0);
    m.setLodDistances(D);
    settle(m, cam);
    expect(m.stats().meshes).toBe(before);
    m.dispose();
    expect(m.group.children.length).toBe(0);
  });

  it('a teleporting camera (new place every frame) never leaks meshes or geometry', () => {
    const m = mgr({ fadeMs: 200, budgetMs: 4 });
    const cam = makeCamera(0, 0, 0);
    let disposed = 0, created = 0;
    const seen = new Set<THREE.BufferGeometry>();
    for (let f = 0; f < 600; f++) {
      cam.position.set(((f * 7919) % 1700) - 1100, (f % 5) * 40, ((f * 104729) % 2100) - 880); cam.updateMatrixWorld();
      m.update(cam, 1 / 30);
      for (const c of m.group.children as THREE.Mesh[]) if (!seen.has(c.geometry)) { seen.add(c.geometry); created++; c.geometry.addEventListener('dispose', () => { disposed++; }); }
      expect(m.group.children.length).toBe(m.stats().meshes);
    }
    settle(m, cam, 1 / 30);
    expect(m.group.children.length).toBe(m.stats().meshes);
    m.dispose();
    expect(disposed).toBe(created);
    expect(m.group.children.length).toBe(0);
  });

  it('a source whose build throws is counted, shows nothing and does not retry every frame', () => {
    let calls = 0;
    const m = mgr({ source: { buildSync: () => { calls++; throw new Error('boom'); }, build: () => { throw new Error('unused'); }, mode: () => 'main-thread', dispose: () => undefined } });
    const cam = makeCamera(120, 0, -130);
    settle(m, cam);
    const n = calls;
    expect(n).toBeGreaterThan(0);
    expect(m.stats().buildErrors).toBe(n);
    for (let i = 0; i < 50; i++) m.update(cam, 1 / 60);
    expect(calls).toBe(n);
    expect(m.group.children.length).toBe(0);
    m.dispose();
  });
});

describe('review: selectLod / scheduler / prisms / scatter edge cases', () => {
  it('selectLod is total: any distance, any current LOD, degenerate thresholds', () => {
    for (const d of [-5, 0, 1e-9, 119.999, 120, 1e12, Infinity, -Infinity, NaN]) {
      for (const cur of [-1, 0, 1, 2] as Lod[]) {
        for (const dist of [D, [0, 0, 0], [50, 50, 50], [900, 350, 120], [NaN, 10, 20], [Infinity, Infinity, Infinity]] as const) {
          const r = selectLod(d, cur, dist as unknown as readonly [number, number, number]);
          expect([-1, 0, 1, 2]).toContain(r);
          if (Number.isFinite(d)) expect(selectLod(d, r, dist as unknown as readonly [number, number, number])).toBe(r); // idempotent
        }
      }
    }
    expect(selectLod(-5, -1, D)).toBe(0);
    expect(selectLod(1e12, 0, D)).toBe(-1);
  });

  it('scheduler: a throwing job is removed and later jobs still run; NaN / Infinity budgets are safe', () => {
    const s = new BudgetScheduler();
    const ran: string[] = [];
    s.add({ priority: 0, cost: 1, run: () => { throw new Error('x'); } });
    s.add({ priority: 1, cost: 1, run: () => { ran.push('b'); } });
    expect(() => s.pump(5)).toThrow();
    expect(s.length).toBe(1);
    expect(s.pump(NaN).ran).toBe(0);
    expect(s.pump(-1).ran).toBe(0);
    expect(s.pump(Infinity).ran).toBe(1);
    expect(ran).toEqual(['b']);
    expect(s.cancel(12345)).toBe(false);
    // a job cancelling a queued job from inside run()
    let id2 = 0;
    s.add({ priority: 0, cost: 1, run: () => { s.cancel(id2); } });
    id2 = s.add({ priority: 1, cost: 1, run: () => { ran.push('never'); } });
    s.pump(10);
    expect(ran).toEqual(['b']);
    expect(s.length).toBe(0);
  });

  it('buildChunkGeometry: empty list, clockwise / self-intersecting / gigantic input stay finite and outward', () => {
    for (const lod of [0, 1, 2] as BuildLod[]) {
      const e = buildChunkGeometry([], null, lod);
      expect(e.triangleCount).toBe(0);
      expect(Array.from(e.bounds)).toEqual([0, 0, 0, 0, 0, 0]);
      const base = { kind: 'yes', height: 12, levels: 3, centroid: [0, 0] as XZ, entrances: [[0, 0]] as XZ[] };
      const sq: XZ[] = [[0, 0], [20, 0], [20, 20], [0, 20]];
      const bs: Building[] = [
        { ...base, id: 'ccw', footprint: sq },
        { ...base, id: 'cw', footprint: sq.slice().reverse() },
        { ...base, id: 'bow', footprint: [[0, 0], [20, 20], [20, 0], [0, 20]] },
        { ...base, id: 'big', footprint: [[0, 0], [1e6, 0], [1e6, 1e6], [0, 1e6]], height: 1e5 },
        { ...base, id: 'neg', footprint: sq, height: -30, minHeight: -5 },
        { ...base, id: 'holeout', footprint: sq, holes: [[[40, 40], [50, 40], [50, 50], [40, 50]]] },
        { ...base, id: 'holebig', footprint: sq, holes: [[[-5, -5], [25, -5], [25, 25], [-5, 25]]] },
        { ...base, id: 'inf', footprint: sq, height: Infinity },
      ];
      const g = buildChunkGeometry(bs, null, lod);
      for (const v of g.position) expect(Number.isFinite(v)).toBe(true);
      for (const v of g.normal) expect(Number.isFinite(v)).toBe(true);
      // both windings give the same solid
      const a = projectedAreas(g, g.ranges[0], g.ranges[1]), b = projectedAreas(g, g.ranges[2], g.ranges[3]);
      expect(g.ranges[1]).toBe(g.ranges[3]);
      expect(a.up).toBeCloseTo(b.up, 3);
      expect(a.up).toBeGreaterThan(399);
    }
    expect(buildingPrisms({ buildings: [] }, null)).toEqual([]);
  });

  it('scatterTrees: empty zone, zero caps and nonsense options never throw and stay finite', () => {
    const emptyZone: Pick<Zone, 'id' | 'buildings' | 'roads' | 'paths' | 'areas' | 'trees'> = { id: 'e' as Zone['id'], buildings: [], roads: [], paths: [], areas: [], trees: [] };
    expect(scatterTrees(emptyZone, treeScatterPreset('laptop')).count).toBe(0);
    expect(scatterTrees(zone, { ...treeScatterPreset('laptop'), maxTrees: 0 }).count).toBe(0);
    expect(scatterTrees(zone, { ...treeScatterPreset('laptop'), maxTrees: 7 }).count).toBe(7);
    for (const o of [
      { forestArea: 0, grassArea: 0, maxPerForest: 5, maxPerGrass: 5, maxTrees: 400, minSpacing: 0 },
      { forestArea: NaN, grassArea: -1, maxPerForest: NaN, maxPerGrass: Infinity, maxTrees: 400, minSpacing: NaN },
      { forestArea: 50, grassArea: 500, maxPerForest: 50, maxPerGrass: 50, maxTrees: NaN, minSpacing: 3 },
      { forestArea: 50, grassArea: 500, maxPerForest: 50, maxPerGrass: 50, maxTrees: 500, minSpacing: 3, seed: NaN, groundAt: () => NaN },
    ]) {
      const s = scatterTrees(zone, o);
      expect(s.count).toBeLessThanOrEqual(500);
      for (const v of s.position) expect(Number.isFinite(v)).toBe(true);
      for (const v of s.height) expect(v).toBeGreaterThan(1);
    }
  });
});

describe('review: determinism, second zone, fade pool', () => {
  it('buildChunkGeometry is bit-for-bit deterministic', () => {
    const chunks = [...assignBuildings(zone.buildings).values()].slice(0, 25);
    for (const c of chunks) for (const lod of [0, 1, 2] as BuildLod[]) {
      const bs = c.buildings.map((i) => zone.buildings[i]);
      const a = buildChunkGeometry(bs, ground, lod), b = buildChunkGeometry(JSON.parse(JSON.stringify(bs)) as Building[], JSON.parse(JSON.stringify(ground)), lod);
      const same = (x: ArrayLike<number>, y: ArrayLike<number>): boolean => { if (x.length !== y.length) return false; for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return false; return true; };
      expect(same(a.position, b.position)).toBe(true);
      expect(same(a.index, b.index)).toBe(true);
      expect(same(a.normal, b.normal)).toBe(true);
      expect(same((a.aSurf ?? a.color) as Float32Array, (b.aSurf ?? b.color) as Float32Array)).toBe(true);
    }
  });

  it('the rosebowl zone builds at every LOD, yields prisms and scatters trees', () => {
    const rb = JSON.parse(new TextDecoder().decode(readFileSync(new URL('../../public/world/rosebowl.json', import.meta.url)))) as Zone;
    const rbGround = (JSON.parse(new TextDecoder().decode(readFileSync(new URL('../../public/world/terrain-rosebowl.json', import.meta.url)))) as { buildingGround: Record<string, { y: number; yMax: number }> }).buildingGround;
    let n = 0;
    for (const c of assignBuildings(rb.buildings).values()) {
      const bs = c.buildings.map((i) => rb.buildings[i]);
      n += bs.length;
      for (const lod of [0, 1, 2] as BuildLod[]) {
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

  it('FadePool keeps a bounded number of idle materials and ignores double / foreign releases', () => {
    const pool = new FadePool(new THREE.MeshLambertMaterial(), 3);
    const ms = Array.from({ length: 10 }, () => pool.acquire());
    expect(pool.size).toBe(10);
    let disposed = 0;
    for (const m of ms) m.material.addEventListener('dispose', () => { disposed++; });
    for (const m of ms) pool.release(m);
    pool.release(ms[0]); pool.release(ms[9]);
    expect(pool.size).toBe(3);
    expect(disposed).toBe(7);
    const again = pool.acquire();
    expect(ms.slice(0, 3)).toContain(again);
    expect(again.fade.x).toBe(0); expect(again.fade.y).toBe(2);
    pool.dispose();
    expect(disposed).toBe(10);
    expect(pool.size).toBe(0);
  });
});
