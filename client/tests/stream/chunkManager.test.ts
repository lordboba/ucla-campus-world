// ChunkManager logic in node: three.js scene-graph objects need no WebGL context, so the whole streaming loop
// (LOD decisions, budgeted builds / uploads, swaps, fades, disposal) runs here against the real zone.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ChunkManager } from '../../src/stream/chunkManager.ts';
import { assignBuildings, distanceToChunk } from '../../src/stream/chunks.ts';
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
  it('streams in exactly the chunks in range, at the LOD their distance asks for, within the budget', () => {
    const { m } = manager();
    const cam = makeCamera(120, 0, -130);
    const frames = settle(m, cam);
    expect(m.settled).toBe(true);
    expect(frames).toBeGreaterThan(5);     // the budget spreads the work over many frames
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
    m.dispose();
    expect(m.group.children.length).toBe(0);
    m.update(cam, 1 / 60); // no-op after dispose
  });

  it('loads the chunk under the camera before distant ones', () => {
    const { m } = manager();
    const cam = makeCamera(120, 0, -130);
    let nearestAt = -1, farAt = -1;
    const chunks = [...assignBuildings(zone.buildings).values()].map((c) => ({ key: c.key, d: distanceToChunk(c, 120, -130) })).filter((c) => c.d < 900).sort((a, b) => a.d - b.d);
    const nearest = chunks[0].key, far = chunks[chunks.length - 1].key;
    for (let f = 0; f < 5000 && (f === 0 || !m.settled); f++) {
      m.update(cam, 1 / 60);
      if (nearestAt < 0 && m.shownLod(nearest) >= 0) nearestAt = f;
      if (farAt < 0 && m.shownLod(far) >= 0) farAt = f;
    }
    expect(nearestAt).toBeGreaterThanOrEqual(0);
    expect(nearestAt).toBeLessThan(4);
    expect(farAt).toBeGreaterThan(nearestAt + 5);
    m.dispose();
  });

  it('does not rebuild anything while the camera jitters on a LOD boundary', () => {
    const { m } = manager();
    const cam = makeCamera(120, 0, -130);
    settle(m, cam);
    const builds = m.stats().builds;
    for (let f = 0; f < 300; f++) {
      cam.position.set(120 + Math.sin(f * 1.3) * 3, 0, -130 + Math.cos(f * 0.7) * 3);
      cam.updateMatrixWorld();
      m.update(cam, 1 / 60);
    }
    settle(m, cam);
    // a 3 m wobble may refine a few chunks that sat just outside a threshold, but nothing flips back and forth
    expect(m.stats().builds - builds).toBeLessThan(8);
    m.dispose();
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

  it('cross-fades with per-mesh fade materials and returns to the shared material afterwards', () => {
    const { m, material } = manager({ fadeMs: 200 });
    const cam = makeCamera(120, 0, -130);
    m.update(cam, 1 / 60);
    m.update(cam, 1 / 60);
    expect(m.stats().fading).toBeGreaterThan(0);
    const fading = meshes(m).find((x) => (x.material as THREE.Material).name.endsWith(':fade'));
    expect(fading).toBeDefined();
    expect(((fading as THREE.Mesh).material as THREE.Material).defines?.STREAM_FADE).toBe('');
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
