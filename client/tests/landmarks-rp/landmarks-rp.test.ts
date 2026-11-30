import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkModel } from '../../src/landmarks/types.ts';
import { analyzeFootprint, distToRing, pointInRing, principalAngle, ringArea, toLocal } from '../../src/landmarks/_rp_frame.ts';
import { TRIANGLE_BUDGET, countTriangles } from '../../src/landmarks/_rp_build.ts';
import { createRPMaterials } from '../../src/landmarks/_rp_materials.ts';
import { createRoyceHall, royceAsymmetry, royceHall } from '../../src/landmarks/royce.ts';
import { createPowellLibrary, powellLibrary } from '../../src/landmarks/powell.ts';

const zone = JSON.parse(new TextDecoder().decode(readFileSync(new URL('../../public/world/ucla.json', import.meta.url)))) as Zone;
const royceB = zone.buildings.find(b => b.name === 'Royce Hall') as Building;
const powellB = zone.buildings.find(b => b.name === 'Powell Library') as Building;
const PRESETS: QualityPreset[] = ['phone', 'laptop', 'desktop'];
const input = (b: Building, quality: QualityPreset) => ({ quality, buildings: [b], pois: [] });

function positions(group: THREE.Object3D): Float32Array[] {
  const out: Float32Array[] = [];
  group.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) out.push(m.geometry.getAttribute('position').array as Float32Array); });
  return out;
}

/** Fractions: footprint area covered by the solids, and solid area lying outside the footprint (relative to the footprint). */
function coverage(model: LandmarkModel, fp: XZ[]): { covered: number; spill: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of fp) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  const base = model.solids.filter(s => s.bottom === 0);
  let inFp = 0, both = 0, spill = 0;
  for (let z = minZ - 10 + 0.25; z < maxZ + 10; z += 0.5) {
    for (let x = minX - 10 + 0.25; x < maxX + 10; x += 0.5) {
      const a = pointInRing(x, z, fp);
      const s = base.some(q => pointInRing(x, z, q.ring));
      if (a) inFp++;
      if (a && s) both++;
      if (!a && s) spill++;
    }
  }
  return { covered: both / inFp, spill: spill / inFp };
}

function rotateBuilding(b: Building, deg: number): Building {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const rot = (p: XZ): XZ => [p[0] * c - p[1] * s + 50, p[0] * s + p[1] * c - 20];
  return { ...b, footprint: b.footprint.map(rot), centroid: rot(b.centroid), entrances: b.entrances.map(rot) };
}

describe('real data', () => {
  it('finds both buildings in ucla.json', () => {
    expect(royceB?.footprint.length).toBeGreaterThan(20);
    expect(powellB?.footprint.length).toBeGreaterThan(10);
  });
});

describe('footprint frame', () => {
  const fr = analyzeFootprint(royceB.footprint), fp = analyzeFootprint(powellB.footprint);

  it('principal axes are (nearly) the compass axes for both buildings', () => {
    expect(Math.abs(principalAngle(royceB.footprint))).toBeLessThan(0.02);
    expect(Math.abs(principalAngle(powellB.footprint))).toBeLessThan(0.02);
  });

  it('Royce faces south and Powell faces north, derived from geometry', () => {
    expect(fr.facing).toBe('south');
    expect(fp.facing).toBe('north');
    expect(fr.out[1]).toBeGreaterThan(0.99);
    expect(fp.out[1]).toBeLessThan(-0.99);
  });

  it('the two facades face each other across the quad', () => {
    const toPowell = [powellB.centroid[0] - fr.origin[0], powellB.centroid[1] - fr.origin[1]];
    const toRoyce = [royceB.centroid[0] - fp.origin[0], royceB.centroid[1] - fp.origin[1]];
    expect(toPowell[0] * fr.out[0] + toPowell[1] * fr.out[1]).toBeGreaterThan(30);
    expect(toRoyce[0] * fp.out[0] + toRoyce[1] * fp.out[1]).toBeGreaterThan(30);
    // facade centre lines are nearly aligned (shared north-south axis)
    expect(Math.abs(fr.origin[0] - fp.origin[0])).toBeLessThan(3);
  });

  it("Powell's detected facade is the side of its OSM main entrance", () => {
    const e = toLocal(fp, powellB.entrances[0][0], powellB.entrances[0][1]);
    expect(Math.abs(e[1])).toBeLessThan(0.5);
    expect(Math.abs(e[0])).toBeLessThan(2);
  });

  it('yaw looks out of the facade (0 = north)', () => {
    expect(Math.abs(Math.abs(fr.yaw) - Math.PI)).toBeLessThan(0.02);
    expect(Math.abs(fp.yaw)).toBeLessThan(0.02);
  });

  it('follows a rotated footprint', () => {
    const f = analyzeFootprint(rotateBuilding(royceB, 30).footprint);
    const a = (30 * Math.PI) / 180;
    // south (0,1) rotated by 30 degrees
    expect(f.out[0]).toBeCloseTo(-Math.sin(a), 1);
    expect(f.out[1]).toBeCloseTo(Math.cos(a), 1);
    expect(f.depth).toBeCloseTo(fr.depth, 0);
  });
});

for (const [label, b, create] of [
  ['Royce Hall', royceB, createRoyceHall],
  ['Powell Library', powellB, createPowellLibrary],
] as const) {
  describe(label, () => {
    const models = Object.fromEntries(PRESETS.map(q => [q, create(input(b, q))])) as Record<QualityPreset, ReturnType<typeof create>>;
    const m = models.desktop;

    it('builds in node without WebGL and fills the contract', () => {
      expect(m.name).toBe(label);
      expect(m.replaces).toEqual([b.id]);
      expect(m.group.children.length).toBeGreaterThan(3);
      expect(m.group.children.length).toBeLessThanOrEqual(7);
      expect(m.lowGroup.children.length).toBe(1);
      expect(m.lodDistance).toBeGreaterThan(100);
      for (const arr of positions(m.group)) for (let i = 0; i < arr.length; i++) expect(Number.isFinite(arr[i])).toBe(true);
    });

    it('stays inside the triangle budget of every preset', () => {
      for (const q of PRESETS) {
        expect(models[q].triangles).toBe(countTriangles(models[q].group));
        expect(models[q].triangles).toBeLessThanOrEqual(TRIANGLE_BUDGET[q]);
        expect(models[q].lowTriangles).toBeLessThan(400);
      }
      expect(models.desktop.triangles).toBeGreaterThan(models.laptop.triangles);
      expect(models.laptop.triangles).toBeGreaterThan(models.phone.triangles);
      expect(models.phone.triangles).toBeGreaterThan(1000);
    });

    it('has unit normals and UVs for every vertex', () => {
      m.group.traverse(o => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const n = mesh.geometry.getAttribute('normal'), p = mesh.geometry.getAttribute('position');
        expect(mesh.geometry.getAttribute('uv').count).toBe(p.count);
        for (let i = 0; i < n.count; i += 7) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 4);
      });
    });

    it('solids cover the footprint area within tolerance', () => {
      const c = coverage(m, b.footprint);
      expect(c.covered).toBeGreaterThan(0.9);
      expect(c.spill).toBeLessThan(0.07);
      for (const s of m.solids) {
        expect(s.top).toBeGreaterThan(s.bottom);
        expect(ringArea(s.ring)).toBeGreaterThan(1);
      }
    });

    it('geometry stays inside the footprint plus a small margin', () => {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of b.footprint) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
      const box = new THREE.Box3();
      for (const mesh of m.group.children) box.union((mesh as THREE.Mesh).geometry.boundingBox as THREE.Box3);
      const M = 1.5;
      expect(box.min.x).toBeGreaterThan(minX - M); expect(box.max.x).toBeLessThan(maxX + M);
      expect(box.min.z).toBeGreaterThan(minZ - M); expect(box.max.z).toBeLessThan(maxZ + M);
      expect(box.min.y).toBeGreaterThanOrEqual(0);
      // every vertex is inside the footprint or within 4 m of its outline
      let worst = 0;
      for (const arr of positions(m.group)) {
        for (let i = 0; i < arr.length; i += 3) {
          if (pointInRing(arr[i], arr[i + 2], b.footprint)) continue;
          worst = Math.max(worst, distToRing(arr[i], arr[i + 2], b.footprint));
        }
      }
      expect(worst).toBeLessThan(4);
      // the far LOD too
      const lb = (m.lowGroup.children[0] as THREE.Mesh).geometry.boundingBox as THREE.Box3;
      expect(lb.min.x).toBeGreaterThan(minX - M); expect(lb.max.x).toBeLessThan(maxX + M);
      expect(lb.min.z).toBeGreaterThan(minZ - M); expect(lb.max.z).toBeLessThan(maxZ + M);
      expect(Math.abs(lb.max.y - box.max.y)).toBeLessThan(2.5);
    });

    it('grapple points sit on or above the roof', () => {
      expect(m.grapplePoints.length).toBeGreaterThan(10);
      for (const [x, y, z] of m.grapplePoints) {
        expect(y).toBeGreaterThan(10);
        const s = m.surfaceAt(x, z);
        if (s !== undefined) expect(y).toBeGreaterThanOrEqual(s - 0.75);
        expect(pointInRing(x, z, b.footprint) || distToRing(x, z, b.footprint) < 3.5).toBe(true);
      }
    });

    it('surfaceAt is defined on the building and undefined off it', () => {
      expect(m.surfaceAt(b.centroid[0], b.centroid[1])).toBeGreaterThan(8);
      expect(m.surfaceAt(b.centroid[0] + 300, b.centroid[1])).toBeUndefined();
    });

    it('plaque stands just outside the main facade, facing out', () => {
      const [x, y, z] = m.plaque.pos;
      expect(y).toBe(0);
      expect(m.solids.some(s => pointInRing(x, z, s.ring))).toBe(false);
      expect(pointInRing(x, z, b.footprint)).toBe(false);
      expect(distToRing(x, z, b.footprint)).toBeLessThan(6);
      const l = toLocal(m.frame, x, z);
      expect(l[1]).toBeGreaterThan(0);                      // in front of the facade
      expect(Math.abs(l[0])).toBeLessThan(20);              // near the main entrance
      expect(m.plaque.facing).toBeCloseTo(m.frame.yaw, 6);
    });

    it('is deterministic', () => {
      const again = create(input(b, 'desktop'));
      const a = positions(m.group), c = positions(again.group);
      expect(c.length).toBe(a.length);
      for (let k = 0; k < a.length; k++) {
        expect(c[k].length).toBe(a[k].length);
        let same = true;
        for (let i = 0; i < a[k].length && same; i++) same = a[k][i] === c[k][i];
        expect(same).toBe(true);
      }
      expect(again.grapplePoints).toEqual(m.grapplePoints);
      expect(again.solids).toEqual(m.solids);
      again.dispose();
    });

    it('follows a rotated footprint (orientation comes from the data)', () => {
      const rb = rotateBuilding(b, 30);
      const r = create(input(rb, 'phone'));
      const c = coverage(r, rb.footprint);
      expect(c.covered).toBeGreaterThan(0.88);
      expect(c.spill).toBeLessThan(0.09);
      r.dispose();
    });

    it('shares injected materials and leaves them alive on dispose', () => {
      const mats = createRPMaterials('laptop');
      let disposed = 0;
      mats.byKey.brick.addEventListener('dispose', () => { disposed++; });
      const a = create(input(b, 'laptop'), { materials: mats });
      expect((a.group.children[0] as THREE.Mesh).material).toBe(mats.byKey.brick);
      a.dispose();
      expect(disposed).toBe(0);
      expect(a.group.children.length).toBe(0);
      mats.dispose();
      expect(disposed).toBe(1);
    });

    it('dispose releases geometry and owned materials', () => {
      const a = create(input(b, 'phone'));
      let geo = 0, mat = 0;
      const meshes = [...a.group.children, ...a.lowGroup.children] as THREE.Mesh[];
      for (const mesh of meshes) {
        mesh.geometry.addEventListener('dispose', () => { geo++; });
        (mesh.material as THREE.Material).addEventListener('dispose', () => { mat++; });
      }
      a.dispose();
      expect(geo).toBe(meshes.length);
      expect(mat).toBe(meshes.length);
    });
  });
}

describe('Royce Hall specifics', () => {
  const m = createRoyceHall(input(royceB, 'desktop'));

  it('exposes the tower asymmetry and the two towers differ', () => {
    expect(m.asymmetry).toBe(royceAsymmetry);
    expect(royceAsymmetry.description.length).toBeGreaterThan(40);
    // wording limited to the verified fact: Royce is modelled after Sant'Ambrogio, whose towers are unequal;
    // nothing may claim that Royce's own towers differ or that an imperfection legend exists
    expect(royceAsymmetry.description).toMatch(/Sant'Ambrogio/);
    expect(royceAsymmetry.description).not.toMatch(/nearly symmetrical|imperfect|Royce Hall's (twin )?towers are/i);
    expect(royceAsymmetry.sourceFactId).toBe('royce-model-santambrogio-unequal-towers');
    expect(royceAsymmetry.modelNote).toMatch(/not a documented feature/);
    // near-symmetry: same number of tiers and same overall belfry height, different arrangement
    const sum = (t: { height: number }[]): number => t.reduce((a, x) => a + x.height, 0);
    expect(royceAsymmetry.westTower.tiers.length).toBe(royceAsymmetry.eastTower.tiers.length);
    expect(sum(royceAsymmetry.westTower.tiers)).toBeCloseTo(sum(royceAsymmetry.eastTower.tiers), 6);
    expect(m.towers.west[1]).toBe(m.towers.east[1]);
    const w = royceAsymmetry.westTower, e = royceAsymmetry.eastTower;
    expect(w).not.toEqual(e);
    expect(w.tiers.map(t => t.openings)).not.toEqual(e.tiers.map(t => t.openings));
    expect(w.summary).not.toBe(e.summary);
  });

  it('west tower is west of the east tower; both ~40 m, flanking the centre line', () => {
    expect(m.towers.west[0]).toBeLessThan(m.towers.east[0]);
    expect(m.towers.west[1]).toBeGreaterThan(38); expect(m.towers.west[1]).toBeLessThan(43);
    const cx = m.frame.origin[0];
    expect(Math.abs((m.towers.west[0] + m.towers.east[0]) / 2 - cx)).toBeLessThan(0.3);
    expect(m.towers.east[0] - m.towers.west[0]).toBeGreaterThan(15);
    // the towers stand at the SOUTH front of the footprint
    expect(m.towers.west[2]).toBeGreaterThan(royceB.centroid[1] + 20);
  });

  it('the asymmetry is in the geometry, not only in the data', () => {
    // count brick triangles in each tower's belfry volume: different opening arrangements => different counts
    const brick = m.group.children.find(c => c.name === 'royce-hall-brick') as THREE.Mesh;
    const p = brick.geometry.getAttribute('position');
    const count = (cx: number): number => {
      let n = 0;
      for (let i = 0; i < p.count; i += 3) {
        const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
        if (Math.abs(x - cx) < 4.6 && y > 27 && y < 35) n++;
      }
      return n;
    };
    const w = count(m.towers.west[0]), e = count(m.towers.east[0]);
    expect(w).toBeGreaterThan(100);
    expect(e).toBeGreaterThan(100);
    expect(w).not.toBe(e);
  });

  it('main roof ridge is ~22 m and lower than the towers', () => {
    const ridge = m.surfaceAt(m.frame.origin[0], m.frame.origin[1] - 40) as number;
    expect(ridge).toBeGreaterThan(20); expect(ridge).toBeLessThan(24);
  });

  it('factory alias works', () => {
    const f = royceHall(input(royceB, 'phone'));
    expect(f.id).toBe('royce-hall');
    f.dispose();
  });

  it('throws without a footprint', () => {
    expect(() => royceHall({ quality: 'phone', buildings: [], pois: [] })).toThrow();
  });
});

describe('Powell Library specifics', () => {
  const m = createPowellLibrary(input(powellB, 'desktop'));

  it('has an octagonal tower over the centre of the front block, top ~35 m', () => {
    expect(m.tower.sides).toBe(8);
    expect(m.tower.top).toBeGreaterThan(33); expect(m.tower.top).toBeLessThan(38);
    expect(Math.abs(m.tower.centre[0] - m.frame.origin[0])).toBeLessThan(0.3);
    expect(pointInRing(m.tower.centre[0], m.tower.centre[1], powellB.footprint)).toBe(true);
    // nearer the north front than the south end
    expect(m.tower.centre[1]).toBeLessThan(powellB.centroid[1]);
    const box = new THREE.Box3();
    for (const mesh of m.group.children) box.union((mesh as THREE.Mesh).geometry.boundingBox as THREE.Box3);
    expect(box.max.y).toBeCloseTo(m.tower.top, 3);
    const ngon = m.solids.filter(s => s.ring.length === 8);
    expect(ngon.length).toBeGreaterThanOrEqual(1);
  });

  it('factory alias works', () => {
    const f = powellLibrary(input(powellB, 'phone'));
    expect(f.id).toBe('powell-library');
    f.dispose();
  });
});
