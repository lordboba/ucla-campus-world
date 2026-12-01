// ChunkManager logic in node: three.js scene-graph objects need no WebGL context, so the whole streaming loop
// (LOD decisions, budgeted builds / uploads, swaps, fades, disposal) runs here against the real zone.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ChunkManager } from '../../src/stream/chunkManager.ts';
import { assignBuildings, distanceToChunk } from '../../src/stream/chunks.ts';
import type { Zone } from '../../../shared/types.ts';
import { FadePool } from '../../src/stream/fade.ts';
import { MainThreadGeometrySource, type GeometrySource } from '../../src/stream/geometrySource.ts';
import { selectLod } from '../../src/stream/lod.ts';
import { uclaTerrain, uclaZone } from './_data.ts';

const zone = uclaZone();
const ground = uclaTerrain().buildingGround;
const D = [120, 350, 900] as const;

function makeCamera(x: number, y: number, z: number): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 2000);
  cam.position.set(x, y, z);
  cam.updateMatrixWorld();
  return cam;
}
function manager(extra: Partial<ConstructorParameters<typeof ChunkManager>[0]> = {}): { m: ChunkManager; material: THREE.Material } {
  const material = new THREE.MeshLambertMaterial();
  const m = new ChunkManager({ zone, buildingGround: ground, materials: { building: material }, lodDistances: D, source: new MainThreadGeometrySource(), fadeMs: 0, ...extra });
  return { m, material };
}
function meshes(m: ChunkManager): THREE.Mesh[] { return m.group.children as THREE.Mesh[]; }
/** Update until settled (always at least once: `settled` is only meaningful after an update at the current pose). */
function settle(m: ChunkManager, cam: THREE.Camera, max = 6000): number {
  let frames = 0;
  do { m.update(cam, 1 / 60); frames++; } while (!m.settled && frames < max);
  return frames;
}

describe('ChunkManager (main-thread source, budgeted builds)', () => {
  it('streams in exactly the chunks in range, nearest first, at the LOD their distance asks for, within the budget; no rebuilds on jitter', () => {
    const { m } = manager();
    const cam = makeCamera(120, 0, -130);
    const inRange = [...assignBuildings(zone.buildings).values()].map((c) => ({ key: c.key, d: distanceToChunk(c, 120, -130) })).filter((c) => c.d < 900).sort((a, b) => a.d - b.d);
    const nearest = inRange[0].key, far = inRange[inRange.length - 1].key;
    let nearestAt = -1, farAt = -1, frames = 0;
    do {
      m.update(cam, 1 / 60);
      if (nearestAt < 0 && m.shownLod(nearest) >= 0) nearestAt = frames;
      if (farAt < 0 && m.shownLod(far) >= 0) farAt = frames;
      frames++;
    } while (!m.settled && frames < 6000);
    expect(m.settled).toBe(true);
    expect(frames).toBeGreaterThan(5);     // the budget spreads the work over many frames
    expect(nearestAt).toBeGreaterThanOrEqual(0);
    expect(nearestAt).toBeLessThan(4);
    expect(farAt).toBeGreaterThan(nearestAt + 5);
    const s = m.stats();
    const expected = [0, 0, 0];
    for (const c of assignBuildings(zone.buildings).values()) {
      const lod = selectLod(distanceToChunk(c, 120, -130), -1, D);
      expect(m.shownLod(c.key)).toBe(lod);
      if (lod >= 0) expected[lod]++;
    }
    expect(s.shown).toEqual(expected);
    expect(s.mode).toBe('main-thread');
    expect(s.buildErrors).toBe(0);
    expect(s.pendingBuilds).toBe(0);
    expect(s.queuedJobs).toBe(0);
    expect(s.builds).toBe(expected[0] + expected[1] + expected[2]);
    // one mesh per loaded chunk, LOD 0 / 1 on the injected material, LOD 2 on the flat one
    expect(meshes(m).length).toBe(s.meshes);
    for (const mesh of meshes(m)) {
      const lod = Number(mesh.name.slice(-1));
      expect(mesh.geometry.getAttribute(lod === 2 ? 'color' : 'aWinA')).toBeDefined();
      expect(mesh.geometry.boundingSphere?.radius).toBeGreaterThan(1);
      expect((mesh.material as THREE.Material).name).toBe(lod === 2 ? 'stream-lod2' : '');
    }
    expect(s.triangles[0] + s.triangles[1] + s.triangles[2]).toBeGreaterThan(20_000);
    expect(s.triangles[0] + s.triangles[1] + s.triangles[2]).toBeLessThan(80_000);
    // a 3 m wobble may refine a few chunks that sat just outside a threshold, but nothing flips back and forth
    for (let f = 0; f < 300; f++) {
      cam.position.set(120 + Math.sin(f * 1.3) * 3, 0, -130 + Math.cos(f * 0.7) * 3);
      cam.updateMatrixWorld();
      m.update(cam, 1 / 60);
    }
    settle(m, cam);
    expect(m.stats().builds - s.builds).toBeLessThan(8);
    m.dispose();
    expect(m.group.children.length).toBe(0);
    m.update(cam, 1 / 60); // no-op after dispose
  });

  it('unloads what falls out of range, keeps LOD 2 geometry for reuse, and honours `exclude`', () => {
    const royce = zone.buildings.find((b) => b.name === 'Royce Hall');
    if (!royce) throw new Error('no Royce Hall');
    const { m } = manager({ exclude: [royce.id], lodDistances: [60, 180, 450] });
    const cam = makeCamera(120, 0, -130);
    settle(m, cam);
    const before = m.stats();
    expect(before.chunks).toBe(assignBuildings(zone.buildings, new Set([royce.id])).size);
    cam.position.set(-900, 0, 900); cam.updateMatrixWorld();
    settle(m, cam);
    const there = m.stats();
    expect(there.shown[0] + there.shown[1] + there.shown[2]).toBeGreaterThan(0);
    cam.position.set(120, 0, -130); cam.updateMatrixWorld();
    settle(m, cam);
    const back = m.stats();
    expect(back.shown).toEqual(before.shown);
    expect(back.triangles).toEqual(before.triangles);
    // LOD 2 chunks seen before come back without a build
    expect(back.builds - there.builds).toBeLessThan(before.shown[0] + before.shown[1] + before.shown[2]);
    m.dispose();
  });

  it('cross-fades with per-mesh fade materials (robust to bad dt) and returns to the shared material afterwards', () => {
    const { m, material } = manager({ fadeMs: 200 });
    const cam = makeCamera(120, 0, -130);
    m.update(cam, 1 / 60);
    m.update(cam, 1 / 60);
    expect(m.stats().fading).toBeGreaterThan(0);
    const fading = meshes(m).find((x) => (x.material as THREE.Material).name.endsWith(':fade'));
    expect(fading).toBeDefined();
    expect(((fading as THREE.Mesh).material as THREE.Material).defines?.STREAM_FADE).toBe('');
    for (const dt of [NaN, -1, -Infinity]) m.update(cam, dt);   // bad frame steps neither finish nor break a fade
    expect(m.stats().fading).toBeGreaterThan(0);
    settle(m, cam);
    expect(m.settled).toBe(true);
    expect(m.stats().fading).toBe(0);
    for (const mesh of meshes(m)) expect((mesh.material as THREE.Material).name.endsWith(':fade')).toBe(false);
    expect(meshes(m).some((x) => x.material === material)).toBe(true);
    // the pool recycles: far fewer fade materials than meshes
    expect(m.stats().fadeMaterials).toBeLessThan(m.stats().meshes);
    // a LOD change swaps old for new with both in the scene during the fade
    const count = meshes(m).length;
    m.setLodDistances([400, 500, 900]);
    for (let f = 0; f < 40 && m.stats().fading === 0; f++) m.update(cam, 1 / 60);
    expect(m.stats().fading).toBeGreaterThan(0);
    expect(meshes(m).length).toBeGreaterThan(count);
    settle(m, cam);
    expect(meshes(m).length).toBe(m.stats().meshes);
    m.dispose();
  });
});

describe('ChunkManager (asynchronous source, as with workers)', () => {
  function asyncSource(): GeometrySource & { requested: number; cancelled: number } {
    const inner = new MainThreadGeometrySource();
    const src = {
      requested: 0, cancelled: 0,
      build(req: Parameters<GeometrySource['build']>[0], score: number) {
        src.requested++;
        void score;
        const job = inner.build(req);
        return { promise: job.promise, cancel: () => { src.cancelled++; job.cancel(); }, setPriority: () => undefined };
      },
      mode: () => 'workers' as const,
      dispose: () => undefined,
    };
    return src;
  }
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  it('requests builds off-thread, uploads within the budget and settles', async () => {
    const source = asyncSource();
    const { m } = manager({ source });
    const cam = makeCamera(120, 0, -130);
    m.update(cam, 1 / 60);
    expect(m.stats().pendingBuilds).toBe(source.requested);
    expect(source.requested).toBeGreaterThan(100);
    expect(m.group.children.length).toBe(0); // nothing is built synchronously
    for (let f = 0; f < 3000; f++) { await tick(); m.update(cam, 1 / 60); if (m.settled) break; }
    expect(m.settled).toBe(true);
    const s = m.stats();
    expect(s.builds).toBe(source.requested);
    expect(s.maxSpentMs).toBeLessThanOrEqual(s.budgetMs + 1e-9); // uploads alone always fit the budget
    m.dispose();
  });

  it('cancels builds that are no longer wanted and ignores their results', async () => {
    const source = asyncSource();
    const { m } = manager({ source });
    const cam = makeCamera(120, 0, -130);
    m.update(cam, 1 / 60);
    const first = source.requested;
    cam.position.set(-900, 0, 900); cam.updateMatrixWorld(); // teleport before anything arrived
    m.update(cam, 1 / 60);
    expect(source.cancelled).toBeGreaterThan(first * 0.5);
    for (let f = 0; f < 3000; f++) { await tick(); m.update(cam, 1 / 60); if (m.settled) break; }
    expect(m.settled).toBe(true);
    for (const c of assignBuildings(zone.buildings).values()) {
      // hysteresis carries over from the first pose even though nothing had been shown there yet
      const atA = selectLod(distanceToChunk(c, 120, -130), -1, D);
      expect(m.shownLod(c.key)).toBe(selectLod(distanceToChunk(c, -900, 900), atA, D));
    }
    expect(m.stats().buildErrors).toBe(0);
    // dispose while builds are in flight must not throw or resurrect meshes
    cam.position.set(120, 0, -130); cam.updateMatrixWorld();
    m.update(cam, 1 / 60);
    m.dispose();
    await tick(); await tick();
    expect(m.group.children.length).toBe(0);
  });
});

describe('ChunkManager edge cases', () => {
  it('an empty zone, a NaN camera and garbage LOD distances do nothing and never throw', () => {
    const empty = new ChunkManager({ zone: { buildings: [] } as Pick<Zone, 'buildings'>, materials: { building: new THREE.MeshLambertMaterial() }, lodDistances: D, source: new MainThreadGeometrySource() });
    empty.update(makeCamera(0, 0, 0), 1 / 60);
    expect(empty.settled).toBe(true);
    expect(empty.stats().chunks).toBe(0);
    empty.dispose(); empty.dispose();

    const { m } = manager();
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
    m.setLodDistances(D);
    settle(m, cam);
    expect(m.stats().meshes).toBe(before);
    m.dispose();
  });

  it('a teleporting camera (new place every frame) never leaks meshes or geometry', () => {
    const { m } = manager({ fadeMs: 200, budgetMs: 4 });
    const cam = makeCamera(0, 0, 0);
    let disposed = 0, created = 0;
    const seen = new Set<THREE.BufferGeometry>();
    for (let f = 0; f < 600; f++) {
      cam.position.set(((f * 7919) % 1700) - 1100, (f % 5) * 40, ((f * 104729) % 2100) - 880); cam.updateMatrixWorld();
      m.update(cam, 1 / 30);
      for (const c of meshes(m)) if (!seen.has(c.geometry)) { seen.add(c.geometry); created++; c.geometry.addEventListener('dispose', () => { disposed++; }); }
      expect(m.group.children.length).toBe(m.stats().meshes);
    }
    settle(m, cam);
    expect(m.group.children.length).toBe(m.stats().meshes);
    m.dispose();
    expect(disposed).toBe(created);
    expect(m.group.children.length).toBe(0);
  });

  it('a source whose build throws is counted, shows nothing and does not retry every frame', () => {
    let calls = 0;
    const { m } = manager({ source: { buildSync: () => { calls++; throw new Error('boom'); }, build: () => { throw new Error('unused'); }, mode: () => 'main-thread', dispose: () => undefined } });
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
