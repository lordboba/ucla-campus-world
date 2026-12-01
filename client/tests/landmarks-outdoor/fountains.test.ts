import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createInvertedFountain } from '../../src/landmarks/invertedFountain.ts';
import { INVERTED_POI_ID, invertedFountainGeom, SHAPIRO_POI_ID, shapiroFountainGeom } from '../../src/landmarks/_outdoor_fountainGeom.ts';
import { pointInRing } from '../../src/landmarks/_outdoor_util.ts';
import { input, uclaPois, uclaTerrain } from './_fixtures.ts';

describe('Inverted Fountain', () => {
  const poi = uclaPois().find((p) => p.id === INVERTED_POI_ID)!;
  const g = invertedFountainGeom(poi.ring!);

  it('rim matches the POI ring (every vertex within 0.35 m of the rim circle, centre near the POI centroid)', () => {
    for (const p of poi.ring!) expect(Math.abs(Math.hypot(p[0] - g.cx, p[1] - g.cz) - g.rOuter)).toBeLessThan(0.35);
    expect(Math.hypot(g.cx - poi.pos[0], g.cz - poi.pos[1])).toBeLessThan(0.6);
    expect(g.rOuter).toBeGreaterThan(6.5);
    expect(g.rOuter).toBeLessThan(8.5);
  });

  it('the bowl falls toward the central well (water runs inward) and its stones lie inside it', () => {
    let prev = Infinity;
    for (let r = g.rBowl; r >= g.rWell; r -= 0.1) { const h = g.bowlAt(r); expect(h).toBeLessThanOrEqual(prev + 1e-9); prev = h; }
    expect(g.bowlAt(g.rWell)).toBeCloseTo(g.bowlLip, 6);
    expect(g.rWell).toBeLessThan(g.rBowl / 3);
    const m = createInvertedFountain(input('phone', [INVERTED_POI_ID]));
    const stones = m.group.getObjectByName('inverted-stones') as THREE.InstancedMesh;
    expect(stones.count).toBeGreaterThan(0);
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

  it('never traps the player: seated on the ground, walkable everywhere inside, no solids', () => {
    const m = createInvertedFountain(input('laptop', [INVERTED_POI_ID]));
    expect(m.solids).toHaveLength(0);
    const hf = uclaTerrain();
    for (const p of poi.ring!) expect(m.baseY).toBeGreaterThanOrEqual(hf.heightAt(p[0], p[1]) - 1e-6);
    for (let r = 0; r <= g.rOuter; r += 0.25) {
      const h = m.surfaceAt!(g.cx + r, g.cz);
      expect(h).toBeDefined();
      expect(h!).toBeGreaterThanOrEqual(m.baseY + g.bowlLip - 1e-9);
      expect(h!).toBeLessThanOrEqual(m.baseY + g.rimHeight + 1e-9);
    }
    expect(m.surfaceAt!(g.cx + g.rOuter + 0.5, g.cz)).toBeUndefined();
    m.dispose();
  });
});

describe('Shapiro Fountain', () => {
  const poi = uclaPois().find((p) => p.id === SHAPIRO_POI_ID)!;
  const g = shapiroFountainGeom(poi.ring!);

  it('finds the round basin, the wall and the bay in the POI ring; the basin outline stays clear of the wall and inside the ring', () => {
    expect(g.arcPoints.length).toBeGreaterThanOrEqual(7);
    for (const p of g.arcPoints) expect(Math.abs(Math.hypot(p[0] - g.basin.cx, p[1] - g.basin.cz) - g.basin.r)).toBeLessThan(0.4);
    expect(Math.hypot(g.basin.cx - poi.pos[0], g.basin.cz - poi.pos[1])).toBeLessThan(1.5);
    expect(g.basin.r).toBeGreaterThan(4);
    expect(g.basin.r).toBeLessThan(5.5);
    // north-south wall, ~22.5 m long, ~1 m thick, basin on its east side
    expect(Math.abs(g.wall!.uz)).toBe(1);
    expect(g.wall!.halfLength * 2).toBeCloseTo(22.5, 0);
    expect(g.wall!.halfThickness * 2).toBeGreaterThan(0.6);
    expect(g.wall!.halfThickness * 2).toBeLessThan(1.5);
    expect(g.wall!.nx).toBe(1);
    expect(g.bay!.length).toBeGreaterThanOrEqual(3);
    // basin outline stays on the basin side of the wall and inside the OSM ring (0.5 m tolerance)
    const w = g.wall!;
    for (const p of g.basinRing(24)) {
      expect((p[0] - w.cx) * w.nx + (p[1] - w.cz) * w.nz).toBeGreaterThanOrEqual(w.halfThickness - 1e-6);
      expect(Math.hypot(p[0] - g.basin.cx, p[1] - g.basin.cz)).toBeCloseTo(g.basin.r, 6);
    }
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
});
