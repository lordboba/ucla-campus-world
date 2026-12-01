// Royce Hall + Powell Library landmark models: footprint frame, collision/surface contract, quality presets,
// material lifecycle and the documented tower features, all against the real published zone file.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { analyzeFootprint, cleanRing, distToRing, pointInRing, toLocal } from '../../src/landmarks/_rp_frame.ts';
import type { RPModel } from '../../src/landmarks/_rp_build.ts';
import { createRPMaterials } from '../../src/landmarks/_rp_materials.ts';
import { createRoyceHall, royceAsymmetry } from '../../src/landmarks/royce.ts';
import { createPowellLibrary } from '../../src/landmarks/powell.ts';

const zone = JSON.parse(new TextDecoder().decode(readFileSync(new URL('../../public/world/ucla.json', import.meta.url)))) as Zone;
const royceB = zone.buildings.find(b => b.name === 'Royce Hall') as Building;
const powellB = zone.buildings.find(b => b.name === 'Powell Library') as Building;
const input = (b: Building, quality: QualityPreset = 'phone') => ({ quality, buildings: [b], pois: [] });
const tf = (b: Building, f: (p: XZ, i: number) => XZ): Building => ({ ...b, footprint: b.footprint.map(f), centroid: f(b.centroid, 0), entrances: b.entrances.map(f) });
const rot = (deg: number) => (p: XZ): XZ => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c]; };
function rnd(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
const meshes = (m: RPModel, low = false): THREE.Mesh[] => [...m.group.children, ...(low ? m.lowGroup.children : [])] as THREE.Mesh[];
function bbox(m: RPModel): THREE.Box3 {
  const box = new THREE.Box3();
  for (const mesh of meshes(m)) box.union(mesh.geometry.boundingBox as THREE.Box3);
  return box;
}
function allFinite(m: RPModel): boolean {
  for (const c of meshes(m, true)) {
    for (const name of ['position', 'normal']) { const a = c.geometry.getAttribute(name).array; for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; }
  }
  for (const s of m.solids) { if (!(s.top > s.bottom) || s.bottom < 0) return false; for (const p of s.ring) if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false; }
  for (const g of m.grapplePoints) for (const v of g) if (!Number.isFinite(v)) return false;
  return m.plaque.pos.every(Number.isFinite) && Number.isFinite(m.plaque.facing);
}
/** Fractions: footprint area covered by the ground solids, and solid area outside the footprint (relative to the footprint). */
function coverage(model: RPModel, fp: XZ[]): { covered: number; spill: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of fp) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  const base = model.solids.filter(s => s.bottom === 0);
  let inFp = 0, both = 0, spill = 0;
  for (let z = minZ - 10 + 0.25; z < maxZ + 10; z += 0.5) {
    for (let x = minX - 10 + 0.25; x < maxX + 10; x += 0.5) {
      const a = pointInRing(x, z, fp), s = base.some(q => pointInRing(x, z, q.ring));
      if (a) inFp++;
      if (a && s) both++;
      if (!a && s) spill++;
    }
  }
  return { covered: both / inFp, spill: spill / inFp };
}

const CASES = [
  ['Royce Hall', royceB, createRoyceHall, [0, 1] as XZ, /royce-hall/],
  ['Powell Library', powellB, createPowellLibrary, [0, -1] as XZ, /powell-library/],
] as const;

describe('footprint frame', () => {
  const fr = analyzeFootprint(royceB.footprint), fp = analyzeFootprint(powellB.footprint);

  it('derives facing from the real geometry: Royce south, Powell north, facades across the quad', () => {
    expect(fr.facing).toBe('south'); expect(fp.facing).toBe('north');
    expect(fr.out[1]).toBeGreaterThan(0.99); expect(fp.out[1]).toBeLessThan(-0.99);
    expect(Math.abs(Math.abs(fr.yaw) - Math.PI)).toBeLessThan(0.02);       // yaw 0 = north
    expect(Math.abs(fp.yaw)).toBeLessThan(0.02);
    const toPowell = [powellB.centroid[0] - fr.origin[0], powellB.centroid[1] - fr.origin[1]];
    expect(toPowell[0] * fr.out[0] + toPowell[1] * fr.out[1]).toBeGreaterThan(30);
    expect(Math.abs(fr.origin[0] - fp.origin[0])).toBeLessThan(3);          // shared north-south axis
    // Powell's facade is the side of its OSM main entrance
    const e = toLocal(fp, powellB.entrances[0][0], powellB.entrances[0][1]);
    expect(Math.abs(e[1])).toBeLessThan(0.5); expect(Math.abs(e[0])).toBeLessThan(2);
  });

  it('cleanRing drops closing/repeated vertices without touching the input; degenerate or non-finite rings throw', () => {
    const r: XZ[] = [[0, 0], [10, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
    expect(cleanRing(r)).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(r.length).toBe(6);
    expect(() => cleanRing([[0, 0], [NaN, 1], [2, 2]])).toThrow(/non-finite/);
    expect(() => analyzeFootprint([[0, 0], [400, 0], [400, 1], [0, 1]])).toThrow(/degenerate/);   // sliver
  });

  for (const [label, b, , out] of CASES) {
    const f0 = analyzeFootprint(b.footprint);

    it(`${label}: frame is invariant to ring closure, winding, rotation and vertex noise`, () => {
      for (const ring of [[...b.footprint, b.footprint[0]], [...b.footprint].reverse()]) {
        const f = analyzeFootprint(ring);
        expect(f.facing).toBe(f0.facing);
        expect(f.origin[0]).toBeCloseTo(f0.origin[0], 6); expect(f.origin[1]).toBeCloseTo(f0.origin[1], 6);
        expect(f.depth).toBeCloseTo(f0.depth, 6); expect(f.xMin).toBeCloseTo(f0.xMin, 6);
      }
      for (const deg of [44, 200]) {
        const e = rot(deg)(out);
        const f = analyzeFootprint(b.footprint.map(rot(deg)));
        expect(f.out[0]).toBeCloseTo(e[0], 1); expect(f.out[1]).toBeCloseTo(e[1], 1);
        expect(f.depth).toBeCloseTo(f0.depth, 0);
      }
      for (let seed = 1; seed <= 3; seed++) {
        const r = rnd(seed);
        const f = analyzeFootprint(b.footprint.map(p => [p[0] + (r() - 0.5) * 1.2, p[1] + (r() - 0.5) * 1.2] as XZ));
        expect(f.facing).toBe(f0.facing);
        expect(Math.abs(f.origin[0] - f0.origin[0])).toBeLessThan(1.5);
      }
    });

  }
});

for (const [label, b, create, , idErr] of CASES) {
  describe(label, () => {
    const m = create(input(b, 'desktop')) as RPModel;

    it('rejects missing/degenerate/non-finite footprints with a labelled error; picks its building by name', () => {
      expect(() => create({ quality: 'phone', buildings: [], pois: [] })).toThrow(idErr);
      expect(() => create(input({ ...b, footprint: undefined as unknown as XZ[] }))).toThrow(idErr);
      expect(() => create(input(tf(b, () => [3, 3])))).toThrow(idErr);
      expect(() => create(input(tf(b, (p, i) => (i === 2 ? [p[0], NaN] : p))))).toThrow(idErr);
      // picks the building by name among several and replaces all given ids
      const other: Building = { ...b, id: 'way/other', name: 'Some Shed', footprint: [[0, 0], [20, 0], [20, 20], [0, 20]] };
      const p = create({ quality: 'phone', buildings: [other, b], pois: [] });
      expect(pointInRing(p.frame.origin[0] - p.frame.out[0] * 5, p.frame.origin[1] - p.frame.out[1] * 5, b.footprint)).toBe(true);
      expect(p.replaces).toEqual(['way/other', b.id]);
      p.dispose();
    });

    it('ground solids cover the footprint, also for transformed footprints, and nothing is ever NaN', () => {
      const c = coverage(m, b.footprint);
      expect(c.covered).toBeGreaterThan(0.9); expect(c.spill).toBeLessThan(0.07);
      // orientation comes from the data: rotated / moved footprints are still covered
      for (const [f, cover] of [[rot(37), true], [(p: XZ): XZ => [p[0] - 900, p[1] + 1100], true]] as const) {
        const tb = tf(b, f), r = create(input(tb));
        expect(allFinite(r)).toBe(true);
        if (cover) {
          const rc = coverage(r, tb.footprint);
          expect(rc.covered).toBeGreaterThan(0.88); expect(rc.spill).toBeLessThan(0.09);
        }
        r.dispose();
      }
    });

    it('collision solids match the visible mass (no vertex > 1.25 m from a solid) and stay under the roof', () => {
      let worst = 0;
      for (const mesh of meshes(m)) {
        const p = mesh.geometry.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
          let d = Infinity;
          for (const s of m.solids) {
            if (y > s.top + 6 || y < s.bottom - 0.01) continue;      // roofs / caps rise above their prism
            const dd = pointInRing(x, z, s.ring) ? 0 : distToRing(x, z, s.ring);
            if (dd < d) d = dd;
          }
          if (d > worst) worst = d;
        }
      }
      expect(worst).toBeLessThan(1.25);
      // ...and never rise above the visible roof surface
      for (const s of m.solids) {
        let cx = 0, cz = 0;
        for (const p of s.ring) { cx += p[0]; cz += p[1]; }
        const h = m.surfaceAt(cx / s.ring.length, cz / s.ring.length);
        expect(h).toBeDefined();
        expect(h as number).toBeGreaterThanOrEqual(s.top - 1e-6);
      }
    });

    it('surfaceAt never exceeds the highest geometry and is undefined outside the bounding box', () => {
      const box = bbox(m), r = rnd(7);
      let defined = 0;
      for (let i = 0; i < 4000; i++) {
        const x = box.min.x - 5 + r() * (box.max.x - box.min.x + 10), z = box.min.z - 5 + r() * (box.max.z - box.min.z + 10);
        const h = m.surfaceAt(x, z);
        if (h === undefined) continue;
        defined++;
        expect(h).toBeGreaterThan(5); expect(h).toBeLessThanOrEqual(box.max.y + 1e-3);
        expect(x).toBeGreaterThan(box.min.x - 0.01); expect(x).toBeLessThan(box.max.x + 0.01);
      }
      expect(defined).toBeGreaterThan(1000);
      expect(m.surfaceAt(NaN, 0)).toBeUndefined();
      expect(m.surfaceAt(b.centroid[0] + 300, b.centroid[1])).toBeUndefined();
    });

    it('grapple points are unique, high up, and lie on the visible geometry (within 0.75 m of a triangle)', () => {
      expect(m.grapplePoints.length).toBeGreaterThan(10);
      const tri = new THREE.Triangle(), pt = new THREE.Vector3(), out = new THREE.Vector3();
      for (const g of m.grapplePoints) {
        expect(g[1]).toBeGreaterThan(10);
        pt.set(g[0], g[1], g[2]);
        let best = Infinity;
        for (const mesh of meshes(m)) {
          const p = mesh.geometry.getAttribute('position');
          for (let i = 0; i < p.count; i += 3) {
            tri.a.fromBufferAttribute(p, i); tri.b.fromBufferAttribute(p, i + 1); tri.c.fromBufferAttribute(p, i + 2);
            const d = tri.closestPointToPoint(pt, out).distanceTo(pt);
            if (d < best) best = d;
          }
        }
        expect(best, `grapple ${g.map(v => v.toFixed(1)).join(',')}`).toBeLessThan(0.75);
      }
      const keys = new Set(m.grapplePoints.map(g => g.map(v => v.toFixed(2)).join(',')));
      expect(keys.size).toBe(m.grapplePoints.length);
    });

    it('plaque stands just outside the main facade, near the entrance, facing out', () => {
      const [x, y, z] = m.plaque.pos;
      expect(y).toBe(0);
      expect(m.solids.some(s => pointInRing(x, z, s.ring))).toBe(false);
      expect(pointInRing(x, z, b.footprint)).toBe(false);
      expect(distToRing(x, z, b.footprint)).toBeLessThan(6);
      const l = toLocal(m.frame, x, z);
      expect(l[1]).toBeGreaterThan(0);
      expect(Math.abs(l[0])).toBeLessThan(20);
      expect(m.plaque.facing).toBeCloseTo(m.frame.yaw, 6);
    });

    it('dispose releases geometry and owned materials exactly once; injected materials are left alive', () => {
      const a = create(input(b));
      let geo = 0, mat = 0;
      const all = meshes(a, true);
      for (const mesh of all) {
        mesh.geometry.addEventListener('dispose', () => { geo++; });
        (mesh.material as THREE.Material).addEventListener('dispose', () => { mat++; });
      }
      a.dispose(); a.dispose();
      expect(geo).toBe(all.length);
      expect(mat).toBe(all.length);
      // an injected material set is shared, survives model dispose, and its own dispose is idempotent
      const mats = createRPMaterials('laptop');
      let disposed = 0;
      mats.byKey.brick.addEventListener('dispose', () => { disposed++; });
      const s1 = create(input(b, 'laptop'), { materials: mats }), c = create(input(b, 'laptop'), { materials: mats });
      expect((s1.group.children[0] as THREE.Mesh).material).toBe(mats.byKey.brick);
      let cGeo = 0;
      for (const ch of meshes(c)) ch.geometry.addEventListener('dispose', () => { cGeo++; });
      s1.dispose();
      expect(disposed).toBe(0);
      expect(s1.group.children.length).toBe(0);
      expect(cGeo).toBe(0);
      expect(c.group.children.length).toBeGreaterThan(3);
      c.dispose();
      mats.dispose(); mats.dispose();
      expect(disposed).toBe(1);
    });
  });
}

describe('Royce Hall towers', () => {
  const m = createRoyceHall(input(royceB, 'desktop'));

  it('regression: the asymmetry note only claims the sourced Sant\'Ambrogio fact, not that Royce\'s own towers differ', () => {
    expect(royceAsymmetry.sourceFactId).toBe('royce-model-santambrogio-unequal-towers');
    expect(royceAsymmetry.description).not.toMatch(/nearly symmetrical|imperfect|Royce Hall's (twin )?towers are/i);
    expect(royceAsymmetry.modelNote).toMatch(/not a documented feature/);
  });

  it('towers: ~40 m, flanking the centre line at the south front, above a ~22 m ridge; solid and in the far LOD', () => {
    const { west, east } = m.towers;
    expect(west[0]).toBeLessThan(east[0]);                              // real data: left from the front = geographic west
    expect(west[1]).toBe(east[1]);
    expect(west[1]).toBeGreaterThan(38); expect(west[1]).toBeLessThan(43);
    expect(Math.abs((west[0] + east[0]) / 2 - m.frame.origin[0])).toBeLessThan(0.3);
    expect(east[0] - west[0]).toBeGreaterThan(15);
    expect(west[2]).toBeGreaterThan(royceB.centroid[1] + 20);
    const ridge = m.surfaceAt(m.frame.origin[0], m.frame.origin[1] - 40) as number;
    expect(ridge).toBeGreaterThan(20); expect(ridge).toBeLessThan(24);
    for (const t of [west, east]) {
      expect(m.solids.some(s => s.bottom === 0 && s.top >= 34 && pointInRing(t[0], t[2], s.ring))).toBe(true);
      expect(m.surfaceAt(t[0], t[2])).toBeCloseTo(t[1], 1);
    }
    const lb = (m.lowGroup.children[0] as THREE.Mesh).geometry.boundingBox as THREE.Box3;
    expect(lb.max.y).toBeCloseTo(west[1], 1);
  });

  it('regression: the west tower stays the LEFT tower when the footprint is rotated (no mirror image)', () => {
    const r = createRoyceHall(input(tf(royceB, rot(33))));
    expect(toLocal(r.frame, r.towers.west[0], r.towers.west[2])[0]).toBeLessThan(0);
    expect(toLocal(r.frame, r.towers.east[0], r.towers.east[2])[0]).toBeGreaterThan(0);
    r.dispose();
  });
});

describe('Powell Library tower and turrets', () => {
  const m = createPowellLibrary(input(powellB, 'desktop'));

  it('octagonal tower over the centre of the front block: solid to its cornice, lantern (~35 m) tops the model', () => {
    const [cx, cz] = m.tower.centre;
    expect(m.tower.sides).toBe(8);
    expect(m.tower.top).toBeGreaterThan(33); expect(m.tower.top).toBeLessThan(38);
    expect(Math.abs(cx - m.frame.origin[0])).toBeLessThan(0.3);
    expect(pointInRing(cx, cz, powellB.footprint)).toBe(true);
    expect(cz).toBeLessThan(powellB.centroid[1]);                       // nearer the north front
    expect(bbox(m).max.y).toBeCloseTo(m.tower.top, 3);
    const oct = m.solids.filter(s => s.ring.length === 8 && pointInRing(cx, cz, s.ring) && s.bottom === 0);
    expect(oct.length).toBe(1);
    expect(oct[0].top).toBeCloseTo(m.tower.cornice, 6);
    for (const p of oct[0].ring) expect(Math.hypot(p[0] - cx, p[1] - cz)).toBeCloseTo(m.tower.radius, 4);
    expect(m.grapplePoints.some(g => Math.abs(g[1] - m.tower.top) < 1e-6 && Math.hypot(g[0] - cx, g[2] - cz) < 1e-6)).toBe(true);
  });

  it('the entrance pavilion corner turrets are collision solids', () => {
    const turrets = m.solids.filter(s => s.ring.length === 8 && s.top < 25);
    expect(turrets.length).toBe(2);
    for (const t of turrets) {
      const l = toLocal(m.frame, t.ring[0][0], t.ring[0][1]);
      expect(Math.abs(Math.abs(l[0]) - 9.1)).toBeLessThan(1.3);
      expect(Math.abs(l[1])).toBeLessThan(1.3);
    }
  });
});
