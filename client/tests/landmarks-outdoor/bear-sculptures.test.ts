import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BRUIN_BEAR_POI_ID, createBruinBear } from '../../src/landmarks/bruinBear.ts';
import type { XZ } from '../../../shared/types.ts';
import { arrangeSculptures, createSculptureGarden, isSculpturePoi, SCULPTURE_FORMS, sculptureFor, sculpturePlaqueText } from '../../src/landmarks/sculptures.ts';
import { rectRing } from '../../src/landmarks/_outdoor_util.ts';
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
    expect(sculpturePlaqueText(byId('node/5213041166'))).toBe('Cubi XX · David Smith (1964, stainless steel)');
    expect(sculptureFor(byId('node/5213041166')).material).toBe('steel');
    expect(sculpturePlaqueText(byId('node/8855584608'))).toBe('Statue of Louis Armstrong');
    expect(sculpturePlaqueText(byId('node/5213041165'))).toBe('Untitled sculpture');
  });
});

// separating-axis overlap test for two oriented plinth rectangles
function rectsOverlap(a: XZ[], b: XZ[]): boolean {
  for (const r of [a, b]) for (let i = 0; i < 4; i++) {
    const p = r[i]!, q = r[(i + 1) % 4]!;
    const nx = q[1] - p[1], nz = -(q[0] - p[0]);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const v of a) { const d = v[0] * nx + v[1] * nz; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const v of b) { const d = v[0] * nx + v[1] * nz; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    if (a1 <= b0 || b1 <= a0) return false;
  }
  return true;
}

describe('sculpture arrangement', () => {
  const art = uclaPois().filter(isSculpturePoi);
  const raw = art.map(sculptureFor);
  const arranged = arrangeSculptures(raw);
  const plinth = (s: (typeof arranged)[number]): XZ[] => rectRing(s.pos[0], s.pos[1], s.plinth.width / 2, s.plinth.depth / 2, Math.cos(s.yaw), -Math.sin(s.yaw));

  it('no two arranged plinths overlap; reliefs in a row are turned side by side', () => {
    let n = 0;
    for (let i = 0; i < arranged.length; i++) for (let j = i + 1; j < arranged.length; j++) if (rectsOverlap(plinth(arranged[i]!), plinth(arranged[j]!))) n++;
    expect(n).toBe(0);
    // reliefs standing in a row share one yaw and stand side by side along the row
    const row = ['node/13339329770', 'node/13339329771', 'node/13339329772'].map((id) => arranged.find((s) => s.id === id)!);
    for (const s of row) { expect(s.form).toBe('relief-panel'); expect(s.yaw).toBeCloseTo(row[0]!.yaw, 1); }
    // width axis (cos yaw, -sin yaw) is parallel to the row
    const dx = row[2]!.pos[0] - row[0]!.pos[0], dz = row[2]!.pos[1] - row[0]!.pos[1], d = Math.hypot(dx, dz);
    expect(Math.abs((Math.cos(row[1]!.yaw) * dx - Math.sin(row[1]!.yaw) * dz) / d)).toBeGreaterThan(0.99);
  });

  it('the garden renders the arranged specs (minus the Bruin Bear) with one plaque each, solids matching the plinths, seated on the terrain', () => {
    const m = createSculptureGarden(input('phone'));
    expect(m.specs).toEqual(arranged.filter((s) => s.id !== BRUIN_BEAR_POI_ID));
    expect(m.specs).toHaveLength(art.length - 1);
    expect(m.plaques.map((p) => p.id)).toEqual(m.specs.map((s) => s.id));
    const hf = uclaTerrain();
    m.specs.forEach((s, i) => {
      const ring = m.solids[i]!.ring, want = plinth(s);
      for (let k = 0; k < 4; k++) { expect(ring[k]![0]).toBeCloseTo(want[k]![0], 6); expect(ring[k]![1]).toBeCloseTo(want[k]![1], 6); }
      expect(m.solids[i]!.top).toBeGreaterThan(hf.heightAt(s.pos[0], s.pos[1]) + s.height);
    });
    m.dispose();
  });
});
