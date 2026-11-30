import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createInvertedFountain } from '../../src/landmarks/invertedFountain.ts';
import { createShapiroFountain } from '../../src/landmarks/shapiroFountain.ts';
import { INVERTED_POI_ID, invertedFountainGeom, SHAPIRO_POI_ID, shapiroFountainGeom } from '../../src/landmarks/_outdoor_fountainGeom.ts';
import { fitCircle, pointInRing } from '../../src/landmarks/_outdoor_util.ts';
import { input, QUALITIES, uclaPois, uclaTerrain } from './_fixtures.ts';

describe('circle fit', () => {
  it('recovers an exact circle', () => {
    const pts: [number, number][] = [];
    for (let i = 0; i < 9; i++) pts.push([3 + 5 * Math.cos(i * 0.7), -2 + 5 * Math.sin(i * 0.7)]);
    const c = fitCircle(pts);
    expect(c.cx).toBeCloseTo(3, 6); expect(c.cz).toBeCloseTo(-2, 6); expect(c.r).toBeCloseTo(5, 6);
  });
});

describe('Inverted Fountain', () => {
  const poi = uclaPois().find((p) => p.id === INVERTED_POI_ID)!;
  const g = invertedFountainGeom(poi.ring!);

  it('rim matches the POI ring (every vertex within 0.35 m of the rim circle, centre near the POI centroid)', () => {
    for (const p of poi.ring!) expect(Math.abs(Math.hypot(p[0] - g.cx, p[1] - g.cz) - g.rOuter)).toBeLessThan(0.35);
    expect(Math.hypot(g.cx - poi.pos[0], g.cz - poi.pos[1])).toBeLessThan(0.6);
    expect(g.rOuter).toBeGreaterThan(6.5);
    expect(g.rOuter).toBeLessThan(8.5);
  });

  it('the bowl falls toward the central well (water runs inward)', () => {
    let prev = Infinity;
    for (let r = g.rBowl; r >= g.rWell; r -= 0.1) { const h = g.bowlAt(r); expect(h).toBeLessThanOrEqual(prev + 1e-9); prev = h; }
    expect(g.bowlAt(g.rWell)).toBeCloseTo(g.bowlLip, 6);
    expect(g.rWell).toBeLessThan(g.rBowl / 3);
  });

  for (const q of QUALITIES) {
    it(`builds for ${q} within budget and never traps the player`, () => {
      const m = createInvertedFountain(input(q, [INVERTED_POI_ID]));
      expect(m.triangles).toBeLessThan({ phone: 6500, laptop: 16000, desktop: 30000 }[q]);
      expect(m.solids).toHaveLength(0);
      const hf = uclaTerrain();
      // base is at or above all ground under the rim
      for (const p of poi.ring!) expect(m.baseY).toBeGreaterThanOrEqual(hf.heightAt(p[0], p[1]) - 1e-6);
      // surface is defined everywhere inside, never lower than the lip, and undefined outside
      for (let r = 0; r <= g.rOuter; r += 0.25) {
        const h = m.surfaceAt!(g.cx + r, g.cz);
        expect(h).toBeDefined();
        expect(h!).toBeGreaterThanOrEqual(m.baseY + g.bowlLip - 1e-9);
        expect(h!).toBeLessThanOrEqual(m.baseY + g.rimHeight + 1e-9);
      }
      expect(m.surfaceAt!(g.cx + g.rOuter + 0.5, g.cz)).toBeUndefined();
      // draw calls: brick, trim, stones, pool, fall, sheet (+ mist on desktop)
      const root = m.group.children[0]!;
      expect(root.children.length).toBe(q === 'desktop' ? 7 : 6);
      expect(root.children.some((c) => c.type === 'Points')).toBe(q === 'desktop');
      const stones = root.children.find((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh;
      expect(stones.count).toBe(m.stoneCount);
      m.dispose();
    });
  }

  it('update() advances the water time uniform without allocating new materials', () => {
    const m = createInvertedFountain(input('laptop', [INVERTED_POI_ID]));
    const sheet = m.group.getObjectByName('inverted-water') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const mat = sheet.material;
    m.update!(0.016, 12.5);
    expect(sheet.material).toBe(mat);
    expect(mat.uniforms.uTime!.value).toBeCloseTo(12.5, 6);
    expect(mat.fragmentShader).toContain('uTime');
    m.dispose();
  });

  it('stones lie inside the bowl', () => {
    const m = createInvertedFountain(input('phone', [INVERTED_POI_ID]));
    const stones = m.group.getObjectByName('inverted-stones') as THREE.InstancedMesh;
    const mat = new THREE.Matrix4(), p = new THREE.Vector3();
    for (let i = 0; i < stones.count; i++) {
      stones.getMatrixAt(i, mat);
      p.setFromMatrixPosition(mat);
      const r = Math.hypot(p.x, p.z);
      expect(r).toBeGreaterThan(g.rWell);
      expect(r).toBeLessThan(g.rBowl);
    }
    m.dispose();
  });
});

describe('Shapiro Fountain', () => {
  const poi = uclaPois().find((p) => p.id === SHAPIRO_POI_ID)!;
  const g = shapiroFountainGeom(poi.ring!);

  it('finds the round basin, the wall and the bay in the POI ring', () => {
    expect(g.arcPoints.length).toBeGreaterThanOrEqual(7);
    for (const p of g.arcPoints) expect(Math.abs(Math.hypot(p[0] - g.basin.cx, p[1] - g.basin.cz) - g.basin.r)).toBeLessThan(0.4);
    expect(Math.hypot(g.basin.cx - poi.pos[0], g.basin.cz - poi.pos[1])).toBeLessThan(1.5);
    expect(g.basin.r).toBeGreaterThan(4);
    expect(g.basin.r).toBeLessThan(5.5);
    expect(g.wall).toBeDefined();
    // north-south wall, ~22.5 m long, ~1 m thick, basin on its east side
    expect(Math.abs(g.wall!.uz)).toBe(1);
    expect(g.wall!.halfLength * 2).toBeCloseTo(22.5, 0);
    expect(g.wall!.halfThickness * 2).toBeGreaterThan(0.6);
    expect(g.wall!.halfThickness * 2).toBeLessThan(1.5);
    expect(g.wall!.nx).toBe(1);
    expect(g.bay).toBeDefined();
    expect(g.bay!.length).toBeGreaterThanOrEqual(3);
  });

  it('basin outline stays on the basin side of the wall and inside the OSM ring (0.5 m tolerance)', () => {
    const ring = g.basinRing(24);
    const w = g.wall!;
    for (const p of ring) {
      expect((p[0] - w.cx) * w.nx + (p[1] - w.cz) * w.nz).toBeGreaterThanOrEqual(w.halfThickness - 1e-6);
      expect(Math.hypot(p[0] - g.basin.cx, p[1] - g.basin.cz)).toBeCloseTo(g.basin.r, 6);
    }
    // shrunk outline is inside the real polygon
    for (const p of g.basinRing(24, 0.5)) expect(pointInRing(p[0], p[1], poi.ring!)).toBe(true);
  });

  it('a plain circular ring gives a free-standing round basin', () => {
    const ring: [number, number][] = [];
    for (let i = 0; i < 16; i++) ring.push([10 + 4 * Math.cos(i / 16 * Math.PI * 2), 5 + 4 * Math.sin(i / 16 * Math.PI * 2)]);
    const c = shapiroFountainGeom(ring);
    expect(c.wall).toBeUndefined();
    expect(c.basin.r).toBeCloseTo(4, 3);
    expect(c.basinRing(12)).toHaveLength(12);
  });

  for (const q of QUALITIES) {
    it(`builds for ${q} within budget`, () => {
      const m = createShapiroFountain(input(q, [SHAPIRO_POI_ID]));
      expect(m.triangles).toBeLessThan({ phone: 2500, laptop: 4500, desktop: 7000 }[q]);
      const root = m.group.children[0]!;
      expect(root.children.length).toBe(q === 'phone' ? 5 : 6);
      expect(m.solids.length).toBeGreaterThanOrEqual(4);
      expect(m.jetTop).toBeGreaterThan(3);
      // standing anywhere on the basin or wall gives a surface at/above every solid there
      for (const s of m.solids) {
        let cx = 0, cz = 0;
        for (const p of s.ring) { cx += p[0]; cz += p[1]; }
        cx /= s.ring.length; cz /= s.ring.length;
        if (!pointInRing(cx, cz, s.ring)) continue;
        expect(m.surfaceAt!(cx, cz)).toBeDefined();
        expect(m.surfaceAt!(cx, cz)!).toBeGreaterThanOrEqual(s.top - 1e-6);
      }
      m.update!(0.016, 3);
      m.dispose();
    });
  }
});
