import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildParkedScooters, campusScooterSpots } from '../../src/mount/scooterSpots.ts';
import { ScooterModel } from '../../src/mount/vehicleModels.ts';

// A gently sloped ground so every hub sits at its own height; no collisions to push spots around.
const groundAt = (x: number, z: number): number => 0.01 * x - 0.02 * z + 3;
const resolve = (): void => {};

function triangles(g: THREE.BufferGeometry): number {
  return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
}

/** The scooters as they were drawn before baking: one full posed ScooterModel per spot. */
function unmergedByHub(): Map<string, { boxes: THREE.Box3; tris: number; models: ScooterModel[] }> {
  const out = new Map<string, { boxes: THREE.Box3; tris: number; models: ScooterModel[] }>();
  for (const sp of campusScooterSpots()) {
    const hub = sp.id.slice(0, sp.id.lastIndexOf('-'));
    const m = new ScooterModel(sp.variant);
    m.group.position.set(sp.x, groundAt(sp.x, sp.z), sp.z);
    m.group.rotation.y = sp.heading;
    m.update(0, { speed: 0, steer: 0.25, lean: 0.08, slope: 0, braking: false, pedalPhase: 0, mode: 'eco', appear: 1 });
    m.group.updateMatrixWorld(true);
    let e = out.get(hub);
    if (!e) out.set(hub, (e = { boxes: new THREE.Box3(), tris: 0, models: [] }));
    e.boxes.expandByObject(m.group, true);
    m.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) e!.tris += triangles((o as THREE.Mesh).geometry); });
    e.models.push(m);
  }
  return out;
}

describe('buildParkedScooters', () => {
  it('bakes each hub into a few merged meshes with the same triangles and bounds as the full models', () => {
    const before = unmergedByHub();
    const parked = buildParkedScooters(groundAt, resolve);
    parked.group.updateMatrixWorld(true);

    expect(parked.group.name).toBe('mount:scooters');
    expect(parked.spots.length).toBe(campusScooterSpots().length);

    const meshes: THREE.Mesh[] = [];
    parked.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    const materials = new Set(meshes.map((m) => m.material as THREE.Material));
    const looks = new Set(meshes.map((m) => `${(m.material as THREE.Material).uuid}:${m.castShadow}:${m.receiveShadow}`));
    // One shared material per distinct look, and each hub draws at most one mesh per (material, shadow flags).
    expect(materials.size).toBeLessThanOrEqual(8 * 3);
    expect(meshes.length).toBeLessThanOrEqual(before.size * looks.size);
    // The whole point: far fewer draws than one mesh per scooter part.
    const unmergedMeshes = [...before.values()].reduce((n, e) => {
      let c = 0;
      for (const m of e.models) m.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) c++; });
      return n + c;
    }, 0);
    expect(meshes.length).toBeLessThan(unmergedMeshes / 3);

    let totalBefore = 0, totalAfter = 0;
    for (const [hub, e] of before) {
      const hubMeshes = meshes.filter((m) => m.name.startsWith(`scooters:${hub}:`));
      expect(hubMeshes.length).toBeGreaterThan(0);
      expect(new Set(hubMeshes.map((m) => `${(m.material as THREE.Material).uuid}:${m.castShadow}:${m.receiveShadow}`)).size).toBe(hubMeshes.length);
      const box = new THREE.Box3();
      let tris = 0;
      for (const m of hubMeshes) {
        box.expandByObject(m, true);
        tris += triangles(m.geometry);
      }
      expect(tris).toBe(e.tris);
      expect(box.min.distanceTo(e.boxes.min)).toBeLessThan(1e-3);
      expect(box.max.distanceTo(e.boxes.max)).toBeLessThan(1e-3);
      totalBefore += e.tris;
      totalAfter += tris;
      for (const m of e.models) m.dispose();
    }
    expect(totalAfter).toBe(totalBefore);
    parked.dispose();
    expect(parked.group.parent).toBeNull();
  });

  it('keeps the parked eco LED and taillight colours on the shared materials', () => {
    const parked = buildParkedScooters(groundAt, resolve);
    const emissive = new Set<string>();
    parked.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.emissive.getHex() !== 0) emissive.add(`${m.emissive.getHexString()}@${m.emissiveIntensity}`);
    });
    const ref = new ScooterModel('ucla');
    ref.update(0, { speed: 0, steer: 0.25, lean: 0.08, slope: 0, braking: false, pedalPhase: 0, mode: 'eco', appear: 1 });
    ref.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.emissive.getHex() !== 0) expect(emissive.has(`${m.emissive.getHexString()}@${m.emissiveIntensity}`)).toBe(true);
    });
    ref.dispose();
    parked.dispose();
  });
});
