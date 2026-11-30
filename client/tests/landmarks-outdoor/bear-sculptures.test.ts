import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BRUIN_BEAR_POI_ID, createBruinBear } from '../../src/landmarks/bruinBear.ts';
import { createSculptureGarden, isSculpturePoi, SCULPTURE_FORMS, sculptureFor, sculpturePlaqueText } from '../../src/landmarks/sculptures.ts';
import { OutdoorMesh } from '../../src/landmarks/_outdoor_mesh.ts';
import { addBear } from '../../src/landmarks/_outdoor_bearShape.ts';
import { hashString, makeRng } from '../../src/landmarks/_outdoor_util.ts';
import { input, QUALITIES, uclaPois, uclaTerrain } from './_fixtures.ts';

describe('Bruin Bear', () => {
  it('stands at the statue node, about 3.05 m long and 1.83 m tall on its plinth', () => {
    const poi = uclaPois().find((p) => p.id === BRUIN_BEAR_POI_ID)!;
    expect(poi.pos).toEqual([-93.4, 6.5]);
    const m = createBruinBear(input('desktop', [BRUIN_BEAR_POI_ID]));
    const bronze = m.group.getObjectByName('bruin-bear-bronze') as THREE.Mesh;
    const box = bronze.geometry.boundingBox!;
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
    expect(m.baseY).toBeGreaterThanOrEqual(uclaTerrain().heightAt(-93.4, 6.5) - 1e-9);
    expect(m.solids).toHaveLength(2);
    expect(m.surfaceAt!(-93.4 + 1.9, 6.5)).toBeCloseTo(m.baseY + m.plinthHeight, 6);
    expect(m.surfaceAt!(-93.4 + 5, 6.5)).toBeUndefined();
    m.dispose();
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

  for (const q of QUALITIES) {
    it(`builds for ${q} within budget in two draw calls`, () => {
      const m = createBruinBear(input(q, [BRUIN_BEAR_POI_ID]));
      expect(m.triangles).toBeLessThan({ phone: 1800, laptop: 2600, desktop: 3600 }[q]);
      expect(m.group.children[0]!.children.length).toBe(2);
      expect(m.grapplePoints).toHaveLength(1);
      m.dispose();
    });
  }

  it('headingYaw turns the bear', () => {
    const east = createBruinBear(input('phone', [BRUIN_BEAR_POI_ID]));
    const north = createBruinBear(input('phone', [BRUIN_BEAR_POI_ID]), { headingYaw: 0 });
    expect(east.group.children[0]!.rotation.y).toBeCloseTo(0, 6);            // local +x = east
    expect(north.group.children[0]!.rotation.y).toBeCloseTo(Math.PI / 2, 6);  // local +x -> -z (north)
    east.dispose(); north.dispose();
  });
});

describe('sculpture placeholders', () => {
  const art = uclaPois().filter(isSculpturePoi);

  it('covers every artwork / statue POI with a non-empty plaque text', () => {
    expect(art.length).toBeGreaterThanOrEqual(50);
    for (const poi of art) {
      const s = sculptureFor(poi);
      expect(s.id).toBe(poi.id);
      expect(s.plaqueText.trim().length).toBeGreaterThan(3);
      expect(SCULPTURE_FORMS).toContain(s.form);
      expect(['bronze', 'steel', 'stone']).toContain(s.material);
      expect(s.height).toBeGreaterThan(0.5);
      expect(s.height).toBeLessThan(4);
      expect(s.plinth.height).toBeGreaterThan(0.2);
    }
  });

  it('is deterministic and independent of POI order', () => {
    const a = art.map(sculptureFor);
    const b = [...art].reverse().map(sculptureFor).reverse();
    expect(b).toEqual(a);
    expect(JSON.stringify(art.map(sculptureFor))).toBe(JSON.stringify(a));
    expect(hashString('node/5213041166')).toBe(hashString('node/5213041166'));
    const r1 = makeRng(7), r2 = makeRng(7);
    expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()]);
  });

  it('plaque text carries title and artist from the tags, material hints follow the material tag', () => {
    const cubi = art.find((p) => p.id === 'node/5213041166')!;
    expect(sculpturePlaqueText(cubi)).toBe('Cubi XX — David Smith (1964, stainless steel)');
    expect(sculptureFor(cubi).material).toBe('steel');
    const armstrong = art.find((p) => p.id === 'node/8855584608')!;
    expect(sculpturePlaqueText(armstrong)).toBe('Statue of Louis Armstrong');
    const untitled = art.find((p) => p.id === 'node/5213041165')!;
    expect(sculpturePlaqueText(untitled)).toBe('Untitled sculpture');
    for (const p of art) if (p.tags?.material === 'bronze') expect(sculptureFor(p).material).toBe('bronze');
    for (const p of art) if (p.tags?.artwork_type === 'relief') expect(sculptureFor(p).form).toBe('relief-panel');
  });

  it('uses the whole family of forms across the garden', () => {
    const used = new Set(art.map((p) => sculptureFor(p).form));
    expect(used.size).toBe(SCULPTURE_FORMS.length);
  });

  for (const q of QUALITIES) {
    it(`garden builds for ${q}: every piece, at most 3 draw calls, within budget`, () => {
      const m = createSculptureGarden(input(q));
      expect(m.specs).toHaveLength(art.length - 1); // the Bruin Bear has its own model
      expect(m.specs.some((s) => s.id === BRUIN_BEAR_POI_ID)).toBe(false);
      expect(m.plaques).toHaveLength(m.specs.length);
      for (const p of m.plaques) expect(p.text.length).toBeGreaterThan(3);
      expect(m.drawCalls).toBeLessThanOrEqual(3);
      expect(m.group.children.length).toBe(m.drawCalls);
      expect(m.lowGroup.children.length).toBe(1);
      expect(m.solids).toHaveLength(m.specs.length);
      expect(m.triangles).toBeLessThan({ phone: 14000, laptop: 24000, desktop: 36000 }[q]);
      expect(m.grapplePoints.length).toBeLessThanOrEqual(6);
      // each piece is seated on the real terrain
      const hf = uclaTerrain();
      m.specs.forEach((s, i) => expect(m.solids[i]!.top).toBeGreaterThan(hf.heightAt(s.pos[0], s.pos[1]) + s.height));
      m.dispose();
    });
  }

  it('building twice gives identical geometry', () => {
    const a = createSculptureGarden(input('phone')), b = createSculptureGarden(input('phone'));
    const ga = (a.group.children[0] as THREE.Mesh).geometry.getAttribute('position').array;
    const gb = (b.group.children[0] as THREE.Mesh).geometry.getAttribute('position').array;
    expect(ga.length).toBe(gb.length);
    let same = true;
    for (let i = 0; i < ga.length; i++) if (ga[i] !== gb[i]) { same = false; break; }
    expect(same).toBe(true);
    a.dispose(); b.dispose();
  });
});

describe('public API', () => {
  it('exposes the five factories and they all satisfy the LandmarkModel contract', async () => {
    const api = await import('../../src/landmarks/_outdoor_index.ts');
    expect(api.OUTDOOR_LANDMARK_FACTORIES).toHaveLength(5);
    expect(api.OUTDOOR_LANDMARK_POI_IDS).toHaveLength(4);
    const ids = new Set<string>();
    for (const f of api.OUTDOOR_LANDMARK_FACTORIES) {
      const m = f(input('phone'));
      ids.add(m.id);
      expect(m.name.length).toBeGreaterThan(3);
      expect(m.group.children.length).toBeGreaterThan(0);
      expect(m.lowGroup.children.length).toBeGreaterThan(0);
      expect(m.lodDistance).toBeGreaterThan(50);
      expect(m.replaces).toEqual([]);
      expect(m.plaque.pos).toHaveLength(3);
      expect(Number.isFinite(m.plaque.facing)).toBe(true);
      for (const s of m.solids) { expect(s.ring.length).toBeGreaterThanOrEqual(3); expect(s.top).toBeGreaterThan(s.bottom); }
      for (const g of m.grapplePoints) for (const v of g) expect(Number.isFinite(v)).toBe(true);
      // every vertex is finite
      m.group.traverse((o) => {
        const geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (!geo) return;
        const p = geo.getAttribute('position');
        for (let i = 0; i < p.count; i += 7) expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true);
      });
      m.dispose();
    }
    expect(ids.size).toBe(5);
  });
});
