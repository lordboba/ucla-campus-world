import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BRUIN_BEAR_POI_ID, createBruinBear } from '../../src/landmarks/bruinBear.ts';
import { isSculpturePoi, SCULPTURE_FORMS, sculptureFor, sculpturePlaqueText } from '../../src/landmarks/sculptures.ts';
import { OutdoorMesh } from '../../src/landmarks/_outdoor_mesh.ts';
import { addBear } from '../../src/landmarks/_outdoor_bearShape.ts';
import { input, uclaPois, uclaTerrain } from './_fixtures.ts';

describe('Bruin Bear', () => {
  it('stands at the statue node, about 3.05 m long and 1.83 m tall on its plinth, facing headingYaw', () => {
    const poi = uclaPois().find((p) => p.id === BRUIN_BEAR_POI_ID)!;
    expect(poi.pos).toEqual([-93.4, 6.5]);
    const m = createBruinBear(input('desktop', [BRUIN_BEAR_POI_ID]));
    const box = (m.group.getObjectByName('bruin-bear-bronze') as THREE.Mesh).geometry.boundingBox!;
    expect(box.max.x - box.min.x).toBeGreaterThan(2.9);
    expect(box.max.x - box.min.x).toBeLessThan(3.2);
    expect(box.max.y - m.plinthHeight).toBeGreaterThan(1.75);
    expect(box.max.y - m.plinthHeight).toBeLessThan(1.9);
    expect(box.min.y).toBeGreaterThanOrEqual(m.plinthHeight - 0.02); // paws on the plinth, not through it
    expect(box.max.z - box.min.z).toBeGreaterThan(0.8);
    expect(box.max.z - box.min.z).toBeLessThan(1.2);
    const root = m.group.children[0]!;
    expect(root.position.x).toBeCloseTo(-93.4, 6);
    expect(root.position.z).toBeCloseTo(6.5, 6);
    expect(root.rotation.y).toBeCloseTo(0, 6); // default: local +x = east
    expect(m.baseY).toBeGreaterThanOrEqual(uclaTerrain().heightAt(-93.4, 6.5) - 1e-9);
    expect(m.solids).toHaveLength(2);
    expect(m.surfaceAt!(-93.4 + 1.9, 6.5)).toBeCloseTo(m.baseY + m.plinthHeight, 6);
    expect(m.surfaceAt!(-93.4 + 5, 6.5)).toBeUndefined();
    m.dispose();
    const north = createBruinBear(input('phone', [BRUIN_BEAR_POI_ID]), { headingYaw: 0 });
    expect(north.group.children[0]!.rotation.y).toBeCloseTo(Math.PI / 2, 6); // local +x -> -z (north)
    north.dispose();
  });

  it('body mesh is closed outward (positive signed volume) and symmetric enough to read from both sides', () => {
    const mesh = new OutdoorMesh();
    addBear(mesh, 'desktop', new THREE.Matrix4());
    const geo = mesh.build();
    const p = geo.getAttribute('position');
    let vol = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
      vol += a.dot(b.clone().cross(c)) / 6;
    }
    // overlapping parts are all counted, so this is an upper bound of the true volume; it must be clearly positive
    expect(vol).toBeGreaterThan(1.5);
    expect(vol).toBeLessThan(4.5);
    const box = geo.boundingBox!;
    expect(Math.abs(box.max.z + box.min.z)).toBeLessThan(0.05);
    geo.dispose();
  });
});

describe('sculpture placeholders', () => {
  const art = uclaPois().filter(isSculpturePoi);

  it('every artwork / statue POI gets a plaque from its tags, a material from its material tag and a form; all forms are used', () => {
    expect(art.length).toBeGreaterThanOrEqual(50);
    for (const poi of art) {
      const s = sculptureFor(poi);
      expect(s.id).toBe(poi.id);
      expect(s.plaqueText.trim().length).toBeGreaterThan(3);
      expect(['bronze', 'steel', 'stone']).toContain(s.material);
      expect(s.height).toBeGreaterThan(0.5);
      expect(s.height).toBeLessThan(4);
      expect(s.plinth.height).toBeGreaterThan(0.2);
      if (poi.tags?.material === 'bronze') expect(s.material).toBe('bronze');
      if (poi.tags?.artwork_type === 'relief') expect(s.form).toBe('relief-panel');
    }
    expect(new Set(art.map((p) => sculptureFor(p).form)).size).toBe(SCULPTURE_FORMS.length);
    const byId = (id: string) => art.find((p) => p.id === id)!;
    expect(sculpturePlaqueText(byId('node/5213041166'))).toBe('Cubi XX — David Smith (1964, stainless steel)');
    expect(sculptureFor(byId('node/5213041166')).material).toBe('steel');
    expect(sculpturePlaqueText(byId('node/8855584608'))).toBe('Statue of Louis Armstrong');
    expect(sculpturePlaqueText(byId('node/5213041165'))).toBe('Untitled sculpture');
  });
});
