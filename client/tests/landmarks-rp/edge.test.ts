// Adversarial / edge-case tests for the Royce + Powell landmark models (review pass).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { analyzeFootprint, cleanRing, distToRing, pointInRing, toLocal } from '../../src/landmarks/_rp_frame.ts';
import type { RPModel } from '../../src/landmarks/_rp_build.ts';
import { createRPMaterials } from '../../src/landmarks/_rp_materials.ts';
import { createRoyceHall } from '../../src/landmarks/royce.ts';
import { createPowellLibrary } from '../../src/landmarks/powell.ts';

const zone = JSON.parse(new TextDecoder().decode(readFileSync(new URL('../../public/world/ucla.json', import.meta.url)))) as Zone;
const royceB = zone.buildings.find(b => b.name === 'Royce Hall') as Building;
const powellB = zone.buildings.find(b => b.name === 'Powell Library') as Building;
const tf = (b: Building, f: (p: XZ, i: number) => XZ): Building => ({ ...b, footprint: b.footprint.map(f), centroid: f(b.centroid, 0), entrances: b.entrances.map(f) });
const input = (b: Building, quality: QualityPreset = 'phone') => ({ quality, buildings: [b], pois: [] });
const rot = (deg: number) => (p: XZ): XZ => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c]; };
const scale = (k: number) => (p: XZ): XZ => [p[0] * k, p[1] * k];
function rnd(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
function allFinite(m: RPModel): boolean {
  for (const c of [...m.group.children, ...m.lowGroup.children]) {
    const g = (c as THREE.Mesh).geometry;
    for (const name of ['position', 'normal']) { const a = g.getAttribute(name).array; for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; }
  }
  for (const s of m.solids) { if (!(s.top > s.bottom) || s.bottom < 0) return false; for (const p of s.ring) if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false; }
  for (const g of m.grapplePoints) for (const v of g) if (!Number.isFinite(v)) return false;
  return m.plaque.pos.every(Number.isFinite) && Number.isFinite(m.plaque.facing);
}

const CASES = [
  ['Royce Hall', royceB, createRoyceHall, [0, 1] as XZ],
  ['Powell Library', powellB, createPowellLibrary, [0, -1] as XZ],
] as const;

describe('footprint frame robustness', () => {
  it('cleanRing drops the closing duplicate and repeated vertices, keeps the input untouched', () => {
    const r: XZ[] = [[0, 0], [10, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
    expect(cleanRing(r)).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(r.length).toBe(6);
    expect(() => cleanRing([[0, 0], [NaN, 1], [2, 2]])).toThrow(/non-finite/);
    expect(() => cleanRing([[0, 0], [Infinity, 1], [2, 2]])).toThrow(/non-finite/);
  });

  for (const [label, b, , out] of CASES) {
    const f0 = analyzeFootprint(b.footprint);
    it(`${label}: closed ring and reversed winding give the same frame`, () => {
      for (const ring of [[...b.footprint, b.footprint[0]], [...b.footprint].reverse()]) {
        const f = analyzeFootprint(ring);
        expect(f.facing).toBe(f0.facing);
        expect(f.origin[0]).toBeCloseTo(f0.origin[0], 6); expect(f.origin[1]).toBeCloseTo(f0.origin[1], 6);
        expect(f.depth).toBeCloseTo(f0.depth, 6); expect(f.xMin).toBeCloseTo(f0.xMin, 6);
      }
    });

    it(`${label}: facade detection does not depend on scale or rotation`, () => {
      for (const k of [0.5, 2, 3]) {
        const f = analyzeFootprint(b.footprint.map(scale(k)));
        expect(f.out[0]).toBeCloseTo(out[0], 1); expect(f.out[1]).toBeCloseTo(out[1], 1);
        expect(f.depth).toBeCloseTo(f0.depth * k, 3);
      }
      for (const deg of [20, 44, 90, 135, 180, 200, 270, 315]) {
        const e = rot(deg)(out);
        const f = analyzeFootprint(b.footprint.map(rot(deg)));
        expect(f.out[0]).toBeCloseTo(e[0], 1); expect(f.out[1]).toBeCloseTo(e[1], 1);
        expect(f.depth).toBeCloseTo(f0.depth, 0);
      }
    });

    it(`${label}: facade detection survives footprint noise (re-simplified data)`, () => {
      for (let seed = 1; seed <= 12; seed++) {
        const r = rnd(seed);
        const f = analyzeFootprint(b.footprint.map(p => [p[0] + (r() - 0.5) * 1.2, p[1] + (r() - 0.5) * 1.2] as XZ));
        expect(f.facing).toBe(f0.facing);
        expect(Math.abs(f.origin[0] - f0.origin[0])).toBeLessThan(1.5);
      }
    });

    it(`${label}: the detected facade wins by a clear margin over the other three sides`, () => {
      // frontage * symmetry^2 of the chosen side against each forced alternative
      const score = (f: { frontage: number; symmetry: number }): number => f.frontage * f.symmetry * f.symmetry;
      for (const side of ['north', 'east', 'south', 'west'] as const) {
        if (side === f0.facing) continue;
        expect(score(f0)).toBeGreaterThan(score(analyzeFootprint(b.footprint, side)) * 1.4);
      }
    });

    it(`${label}: the facing override is honoured`, () => {
      const f = analyzeFootprint(b.footprint, 'east');
      expect(f.facing).toBe('east');
      expect(f.out[0]).toBeGreaterThan(0.99);
    });
  }

  it('degenerate footprints throw instead of producing a frame', () => {
    expect(() => analyzeFootprint([])).toThrow();
    expect(() => analyzeFootprint([[0, 0], [10, 0]])).toThrow(/degenerate/);
    expect(() => analyzeFootprint([[3, 3], [3, 3], [3, 3], [3, 3], [3, 3]])).toThrow(/degenerate/);
    expect(() => analyzeFootprint([[0, 0], [10, 0], [20, 0], [30, 0], [40, 0]])).toThrow(/degenerate/);
    expect(() => analyzeFootprint([[0, 0], [1, 0], [1, 1], [0, 1]])).toThrow(/degenerate/);          // 1 m^2
    expect(() => analyzeFootprint([[0, 0], [400, 0], [400, 1], [0, 1]])).toThrow(/degenerate/);      // sliver
    expect(() => analyzeFootprint([[0, 0], [NaN, 0], [1, 1], [0, 1]])).toThrow(/non-finite/);
  });

  it('a huge footprint is analysed in bounded time', () => {
    const t0 = Date.now();
    const f = analyzeFootprint(royceB.footprint.map(scale(5000)));
    expect(f.facing).toBe('south');
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

for (const [label, b, create] of CASES) {
  describe(`${label}: edge cases`, () => {
    it('rejects missing, degenerate and non-finite footprints with a labelled error', () => {
      const id = label.startsWith('Royce') ? /royce-hall/ : /powell-library/;
      expect(() => create({ quality: 'phone', buildings: [], pois: [] })).toThrow(id);
      expect(() => create(input({ ...b, footprint: [] }))).toThrow(id);
      expect(() => create(input({ ...b, footprint: b.footprint.slice(0, 2) }))).toThrow(id);
      expect(() => create(input(tf(b, () => [3, 3])))).toThrow(id);
      expect(() => create(input(tf(b, p => [p[0], 0])))).toThrow(id);
      expect(() => create(input(tf(b, scale(0.01))))).toThrow(id);
      expect(() => create(input(tf(b, (p, i) => (i === 2 ? [p[0], NaN] : p))))).toThrow(id);
      expect(() => create(input({ ...b, footprint: undefined as unknown as XZ[] }))).toThrow(id);
    });

    it('never emits NaN for scaled, rotated or far-away footprints', () => {
      for (const f of [scale(0.5), scale(2), rot(90), rot(180), rot(37), (p: XZ): XZ => [p[0] - 900, p[1] + 1100]]) {
        const m = create(input(tf(b, f)));
        expect(allFinite(m)).toBe(true);
        expect(m.triangles).toBeGreaterThan(500);
        m.dispose();
      }
    });

    it('picks the building by name among several and replaces all given ids', () => {
      const other: Building = { ...b, id: 'way/other', name: 'Some Shed', footprint: [[0, 0], [20, 0], [20, 20], [0, 20]] };
      const m = create({ quality: 'phone', buildings: [other, b], pois: [] });
      expect(pointInRing(m.frame.origin[0], m.frame.origin[1] - m.frame.out[1] * 5, b.footprint) || pointInRing(m.frame.origin[0] - m.frame.out[0] * 5, m.frame.origin[1] - m.frame.out[1] * 5, b.footprint)).toBe(true);
      expect(m.replaces).toEqual(['way/other', b.id]);
      m.dispose();
    });

    it('does not mutate its input', () => {
      const before = JSON.stringify(b);
      create(input(b)).dispose();
      expect(JSON.stringify(b)).toBe(before);
    });

    it('an unknown quality string falls back to the laptop preset', () => {
      const m = create(input(b, 'ultra' as QualityPreset)), l = create(input(b, 'laptop'));
      expect(m.triangles).toBe(l.triangles);
      expect(m.lodDistance).toBe(l.lodDistance);
      m.dispose(); l.dispose();
    });

    it('dispose is idempotent, also for a shared material set', () => {
      const m = create(input(b));
      let n = 0;
      (m.lowGroup.children[0] as THREE.Mesh).geometry.addEventListener('dispose', () => { n++; });
      const mat = (m.group.children[0] as THREE.Mesh).material as THREE.Material;
      let k = 0;
      mat.addEventListener('dispose', () => { k++; });
      m.dispose(); m.dispose();
      expect(n).toBe(1); expect(k).toBe(1);
      const mats = createRPMaterials('phone');
      let j = 0;
      mats.low.addEventListener('dispose', () => { j++; });
      mats.dispose(); mats.dispose();
      expect(j).toBe(1);
    });

    it('two models sharing one material set: disposing one leaves the other intact', () => {
      const mats = createRPMaterials('phone');
      const a = create(input(b), { materials: mats }), c = create(input(b), { materials: mats });
      let n = 0;
      for (const ch of c.group.children) (ch as THREE.Mesh).geometry.addEventListener('dispose', () => { n++; });
      a.dispose();
      expect(n).toBe(0);
      expect(c.group.children.length).toBeGreaterThan(3);
      c.dispose(); mats.dispose();
    });

    const m = create(input(b, 'desktop'));

    it('collision solids match the visible mass: no vertex further than 1.25 m from a solid', () => {
      let worst = 0;
      for (const ch of m.group.children) {
        const p = (ch as THREE.Mesh).geometry.getAttribute('position');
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
    });

    it('collision solids never rise above the visible roof surface', () => {
      for (const s of m.solids) {
        let cx = 0, cz = 0;
        for (const p of s.ring) { cx += p[0]; cz += p[1]; }
        cx /= s.ring.length; cz /= s.ring.length;
        const h = m.surfaceAt(cx, cz);
        expect(h).toBeDefined();
        expect(h as number).toBeGreaterThanOrEqual(s.top - 1e-6);
      }
    });

    it('surfaceAt never exceeds the highest geometry and is undefined just outside the bounding box', () => {
      const box = new THREE.Box3();
      for (const ch of m.group.children) box.union((ch as THREE.Mesh).geometry.boundingBox as THREE.Box3);
      const r = rnd(7);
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
      expect(m.surfaceAt(box.min.x - 2, box.min.z - 2)).toBeUndefined();
    });

    it('every grapple point lies on the visible geometry (within 0.75 m of a triangle)', () => {
      const tri = new THREE.Triangle(), pt = new THREE.Vector3(), out = new THREE.Vector3();
      for (const g of m.grapplePoints) {
        pt.set(g[0], g[1], g[2]);
        let best = Infinity;
        for (const ch of m.group.children) {
          const p = (ch as THREE.Mesh).geometry.getAttribute('position');
          for (let i = 0; i < p.count; i += 3) {
            tri.a.fromBufferAttribute(p, i); tri.b.fromBufferAttribute(p, i + 1); tri.c.fromBufferAttribute(p, i + 2);
            const d = tri.closestPointToPoint(pt, out).distanceTo(pt);
            if (d < best) best = d;
          }
        }
        expect(best, `grapple ${g.map(v => v.toFixed(1)).join(',')}`).toBeLessThan(0.75);
      }
      // no duplicates
      const keys = new Set(m.grapplePoints.map(g => g.map(v => v.toFixed(2)).join(',')));
      expect(keys.size).toBe(m.grapplePoints.length);
    });

    it('all faces of the far LOD and the full model have consistent, finite, unit normals', () => {
      for (const ch of [...m.group.children, ...m.lowGroup.children]) {
        const g = (ch as THREE.Mesh).geometry, p = g.getAttribute('position'), n = g.getAttribute('normal');
        const a = new THREE.Vector3(), bb = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3(), vn = new THREE.Vector3();
        for (let i = 0; i < p.count; i += 3) {
          a.fromBufferAttribute(p, i); bb.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
          fn.subVectors(bb, a).cross(c.sub(a));
          if (fn.length() < 1e-5) continue;                           // float32 sliver
          fn.normalize();
          vn.fromBufferAttribute(n, i);
          // stored normal agrees with the winding (front faces are the lit ones)
          expect(fn.dot(vn)).toBeGreaterThan(0.9);
        }
      }
    });
  });
}

describe('Royce Hall: tower identity', () => {
  function belfryCounts(m: RPModel): [number, number] {
    const brick = m.group.children.find(c => c.name === 'royce-hall-brick') as THREE.Mesh;
    const p = brick.geometry.getAttribute('position');
    let left = 0, right = 0;
    for (let i = 0; i < p.count; i += 3) {
      const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3, z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
      if (y < 27 || y > 35) continue;
      const l = toLocal(m.frame, x, z);
      if (l[0] < -7 && l[0] > -17) left++; else if (l[0] > 7 && l[0] < 17) right++;
    }
    return [left, right];
  }

  it('the west spec is the LEFT tower seen from the front, whatever the footprint orientation (no mirror image)', () => {
    const base = createRoyceHall(input(royceB, 'desktop'));
    const [l0, r0] = belfryCounts(base);
    expect(l0).not.toBe(r0);
    expect(base.towers.west[0]).toBeLessThan(base.towers.east[0]);      // real data: left = geographic west
    for (const deg of [90, 180, 270, 33]) {
      const m = createRoyceHall(input(tf(royceB, rot(deg)), 'desktop'));
      expect(belfryCounts(m)).toEqual([l0, r0]);
      const w = toLocal(m.frame, m.towers.west[0], m.towers.west[2]), e = toLocal(m.frame, m.towers.east[0], m.towers.east[2]);
      expect(w[0]).toBeLessThan(0); expect(e[0]).toBeGreaterThan(0);
      m.dispose();
    }
    base.dispose();
  });

  it('both towers are in the collision solids up to the cornice and in the far LOD', () => {
    const m = createRoyceHall(input(royceB, 'phone'));
    for (const t of [m.towers.west, m.towers.east]) {
      expect(m.solids.some(s => s.bottom === 0 && s.top >= 34 && pointInRing(t[0], t[2], s.ring))).toBe(true);
      expect(m.surfaceAt(t[0], t[2])).toBeCloseTo(t[1], 1);
    }
    const lb = (m.lowGroup.children[0] as THREE.Mesh).geometry.boundingBox as THREE.Box3;
    expect(lb.max.y).toBeCloseTo(m.towers.west[1], 1);
    m.dispose();
  });
});

describe('Powell Library: tower and turrets', () => {
  const m = createPowellLibrary(input(powellB, 'desktop'));

  it('the octagon is a collision solid up to its cornice and the lantern tops the model', () => {
    const [cx, cz] = m.tower.centre;
    const oct = m.solids.filter(s => s.ring.length === 8 && pointInRing(cx, cz, s.ring) && s.bottom === 0);
    expect(oct.length).toBe(1);
    expect(oct[0].top).toBeCloseTo(m.tower.cornice, 6);
    // regular octagon of the documented circumradius
    for (const p of oct[0].ring) expect(Math.hypot(p[0] - cx, p[1] - cz)).toBeCloseTo(m.tower.radius, 4);
    expect(m.grapplePoints.some(g => Math.abs(g[1] - m.tower.top) < 1e-6 && Math.hypot(g[0] - cx, g[2] - cz) < 1e-6)).toBe(true);
  });

  it('the entrance pavilion corner turrets are solid too', () => {
    const turrets = m.solids.filter(s => s.ring.length === 8 && s.top < 25);
    expect(turrets.length).toBe(2);
    for (const t of turrets) {
      const l = toLocal(m.frame, t.ring[0][0], t.ring[0][1]);
      expect(Math.abs(Math.abs(l[0]) - 9.1)).toBeLessThan(1.3);
      expect(Math.abs(l[1])).toBeLessThan(1.3);
    }
  });
});
