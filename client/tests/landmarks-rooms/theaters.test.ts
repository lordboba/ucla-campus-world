import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { FOX_OSM_ID, FOX_TOWER_HEIGHT, buildFoxTheater, findFoxBuilding, openEntranceCourt, placeFoxTower } from '../../src/landmarks/foxTheater.ts';
import { BRUIN_FIN_TOP, BRUIN_OSM_ID, buildBruinTheater, findBruinBuilding, locateBruinCorner } from '../../src/landmarks/bruinTheater.ts';
import { BROXTON_WEYBURN, type TheaterModel } from '../../src/landmarks/_rooms_theater.ts';
import { distToRing, pointInRing, ringArea, ringBBox } from '../../src/landmarks/_rooms_util.ts';

// The published zone data (tracked in the repo): the theaters must be found and fit in the real footprints.
const zoneFiles = import.meta.glob('../../public/world/ucla.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const zoneBuildings: Building[] = (JSON.parse(Object.values(zoneFiles)[0]!) as Zone).buildings;
const foxB = findFoxBuilding(zoneBuildings)!;
const bruinB = findBruinBuilding(zoneBuildings)!;

const mk = (id: string, footprint: XZ[], height = 10): Building => {
  let cx = 0, cz = 0;
  for (const p of footprint) { cx += p[0]; cz += p[1]; }
  const n = footprint.length || 1;
  return { id, kind: 'yes', footprint, height, levels: 2, centroid: [cx / n, cz / n], entrances: [] };
};

const bbox = (o: THREE.Object3D): THREE.Box3 => new THREE.Box3().setFromObject(o);
function glowMaterials(m: TheaterModel): THREE.MeshStandardMaterial[] {
  const out = new Set<THREE.MeshStandardMaterial>();
  m.group.traverse((o) => { const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (mat && mat.emissive && mat.emissive.getHex() !== 0) out.add(mat); });
  return [...out];
}
function allFinite(m: TheaterModel): boolean {
  let ok = true;
  for (const g of [m.group, m.lowGroup]) g.traverse((o) => {
    const geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!geo || (o as THREE.Sprite).isSprite) return;
    for (const v of geo.getAttribute('position').array as Float32Array) if (!Number.isFinite(v)) ok = false;
  });
  for (const s of m.solids) { for (const p of s.ring) if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) ok = false; if (!(s.top > s.bottom)) ok = false; }
  for (const p of m.grapplePoints) for (const v of p) if (!Number.isFinite(v)) ok = false;
  for (const v of m.plaque.pos) if (!Number.isFinite(v)) ok = false;
  if (!Number.isFinite(m.plaque.facing)) ok = false;
  return ok;
}

type Build = (q: QualityPreset, b: Building[]) => TheaterModel;
const buildFox: Build = (q, b) => buildFoxTheater({ quality: q, buildings: b, pois: [] });
const buildBruin: Build = (q, b) => buildBruinTheater({ quality: q, buildings: b, pois: [] });
const THEATERS: [string, Build, Building, number, number][] = [
  ['Fox Theater', buildFox, foxB, 7.5, FOX_TOWER_HEIGHT],
  ['Bruin Theater', buildBruin, bruinB, 5, BRUIN_FIN_TOP],
];

for (const [name, build, b, margin, height] of THEATERS) {
  describe(`${name}: LandmarkModel contract`, () => {
    const m = build('laptop', [b]);
    const fp = ringBBox(b.footprint);

    it('replaces the generic building; both LODs stay within the footprint + margin and reach the documented height; grapple points on the model', () => {
      expect(m.replaces).toEqual([b.id]);
      expect(m.id).toMatch(/^[a-z-]+$/);
      expect(m.lodDistance).toBeGreaterThan(100);
      expect(m.lowGroup.children.length).toBe(1);
      for (const g of [m.group, m.lowGroup]) {
        const box = bbox(g);
        expect(box.min.x).toBeGreaterThanOrEqual(fp.minX - margin); expect(box.max.x).toBeLessThanOrEqual(fp.maxX + margin);
        expect(box.min.z).toBeGreaterThanOrEqual(fp.minZ - margin); expect(box.max.z).toBeLessThanOrEqual(fp.maxZ + margin);
        expect(box.min.y).toBeGreaterThanOrEqual(-0.01);
        expect(box.max.y).toBeLessThanOrEqual(height + 0.3);
      }
      expect(bbox(m.group).max.y).toBeGreaterThan(height - 0.3);
      expect(bbox(m.lowGroup).max.y).toBeGreaterThan(height - 2);
      expect(m.height).toBe(height);
      expect(m.grapplePoints.length).toBeGreaterThanOrEqual(4);
      expect(m.grapplePoints[0]![1]).toBeCloseTo(height, 5);       // the first is the top
      const box = bbox(m.group).expandByScalar(0.5);
      for (const p of m.grapplePoints) expect(box.containsPoint(new THREE.Vector3(...p))).toBe(true);
    });

    it('solids approximate the mass: footprint prism first, everything finite and inside the margin', () => {
      // the footprint itself, or the footprint minus a few canopy-tab vertices at the entrance (Fox)
      for (const p of m.solids[0]!.ring) expect(b.footprint.some((f) => f[0] === p[0] && f[1] === p[1])).toBe(true);
      expect(Math.abs(ringArea(m.solids[0]!.ring))).toBeGreaterThan(0.85 * Math.abs(ringArea(b.footprint)));
      expect(m.solids[0]!.ring.length).toBeGreaterThanOrEqual(b.footprint.length - 6);
      expect(m.solids[0]!.bottom).toBe(0);
      for (const s of m.solids) {
        expect(s.ring.length).toBeGreaterThanOrEqual(3);
        expect(s.top).toBeGreaterThan(s.bottom);
        for (const p of s.ring) {
          expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
          expect(p[0]).toBeGreaterThanOrEqual(fp.minX - margin); expect(p[0]).toBeLessThanOrEqual(fp.maxX + margin);
          expect(p[1]).toBeGreaterThanOrEqual(fp.minZ - margin); expect(p[1]).toBeLessThanOrEqual(fp.maxZ + margin);
        }
      }
      expect(Math.max(...m.solids.map((s) => s.top))).toBeCloseTo(height, 0);
      // overhead marquee: walkable underneath
      expect(m.solids.some((s) => s.bottom >= 3.5 && s.bottom < 5 && s.top < 6)).toBe(true);
      // solids cover the visible mass: sampled vertices of the body mesh lie in or near a solid
      const pos = (m.group.children[0] as THREE.Mesh).geometry.getAttribute('position');
      let outside = 0, total = 0;
      for (let i = 0; i < pos.count; i += 3) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        total++;
        // within 1 m of the prism outline counts (trim, canopies, cornices)
        const hit = m.solids.some((s) => y >= s.bottom - 0.6 && y <= s.top + 0.6 && (pointInRing(x, z, s.ring) || distToRing(x, z, s.ring) < 1.0));
        if (!hit) outside++;
      }
      expect(outside / total).toBeLessThan(0.03);
    });

    it('plaque stands outside the building, close to it, on the corner side', () => {
      const [x, y, z] = m.plaque.pos;
      expect(y).toBe(0);
      expect(pointInRing(x, z, b.footprint)).toBe(false);
      for (const s of m.solids) if (s.bottom < 1.8) expect(pointInRing(x, z, s.ring)).toBe(false);
      expect(distToRing(x, z, b.footprint)).toBeLessThan(14);
      expect(Math.hypot(x - BROXTON_WEYBURN[0], z - BROXTON_WEYBURN[1])).toBeLessThan(40);
      expect(Number.isFinite(m.plaque.facing)).toBe(true);
    });

    it('emissiveLevel drives the night glow: brighter at night, clamped to 0..1, NaN ignored', () => {
      const mats = glowMaterials(m);
      expect(mats.length).toBeGreaterThanOrEqual(5);
      m.emissiveLevel = 0; m.update(0.016, 2.5);
      const day = mats.map((x) => x.emissiveIntensity);
      m.emissiveLevel = 5; expect(m.emissiveLevel).toBe(1);
      m.update(0.016, 2.5);
      mats.forEach((x, i) => expect(x.emissiveIntensity).toBeGreaterThan(day[i]!));
      m.emissiveLevel = 0.5; m.emissiveLevel = NaN;
      expect(m.emissiveLevel).toBe(0.5);                 // the last good level stays
    });

    it('builds a fallback without any footprint and any single given building; dispose is idempotent, frees geometry and detaches both groups', () => {
      const d = build('phone', []);
      expect(d.replaces).toEqual([]);
      expect(bbox(d.group).max.y).toBeGreaterThan(height - 0.3);
      const parent = new THREE.Group(); parent.add(d.group, d.lowGroup);
      let disposed = 0;
      d.group.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (g && !(o as THREE.Sprite).isSprite) g.addEventListener('dispose', () => { disposed++; }); });
      d.dispose(); d.dispose();
      expect(parent.children.length).toBe(0);
      expect(disposed).toBeGreaterThanOrEqual(4);
      d.update(0.016, 3); d.emissiveLevel = 1;
      // uses any single building it is given (integrator override); `d` above was the fallback without one
      const custom = build('phone', [mk('custom', [[100, 100], [100, 140], [140, 140], [140, 100]])]);
      expect(custom.replaces).toEqual(['custom']);
      custom.dispose();
    });
  });
}

describe('theaters: unusable published footprints', () => {
  // one representative per guard in sanitizeRing / usableBuilding / the builders
  const cases: [string, Building][] = [
    ['empty ring', mk('a', [])],
    ['non-finite vertex', mk('a', [[0, 0], [NaN, 3], [10, 10], [0, 10]])],
    ['NaN height', mk('a', [[-300, 900], [-300, 930], [-270, 930], [-270, 900]], NaN)],
  ];
  it.each(THEATERS.map(([name, build, , , height]) => [name, build, height] as const))('%s: every degenerate input builds a finite, full-height model with a reachable plaque', (_name, build, height) => {
    for (const [label, b] of cases) {
      const m = build('phone', [b]);
      expect(allFinite(m), label).toBe(true);
      const box = bbox(m.group);
      expect(box.max.y, label).toBeGreaterThan(height - 0.4); expect(box.max.y, label).toBeLessThan(height + 0.4);
      expect(box.min.y, label).toBeGreaterThanOrEqual(-0.01);
      expect(m.solids.length, label).toBeGreaterThanOrEqual(4);
      for (const s of m.solids) expect(s.ring.length, label).toBeGreaterThanOrEqual(3);
      expect(m.grapplePoints[0]![1], label).toBeCloseTo(height, 5);
      // the plaque must be reachable: not inside any solid a walking player collides with
      for (const s of m.solids) if (s.bottom < 1.8) expect(pointInRing(m.plaque.pos[0], m.plaque.pos[2], s.ring), label).toBe(false);
      m.dispose();
    }
  });

});

describe('theaters: building lookup', () => {
  it('finds both footprints in the zone data', () => {
    expect(foxB.id).toBe(FOX_OSM_ID);
    expect(bruinB.id).toBe(BRUIN_OSM_ID);
  });

  it('does not grab an unrelated building when the OSM ids change; falls back to the name', () => {
    const other = mk('way/1', [[-275, 940], [-275, 960], [-255, 960], [-255, 940]]);     // right on the intersection, neither theater
    const far = mk('way/2', [[400, 400], [400, 420], [420, 420], [420, 400]]);
    for (const input of [[other], [far], []]) {
      expect(findFoxBuilding(input)).toBeUndefined();
      expect(findBruinBuilding(input)).toBeUndefined();
    }
    const named = mk('way/3', [[0, 0], [0, 9], [9, 9], [9, 0]]); named.name = 'Regency Village Theatre';
    expect(findFoxBuilding([far, named])).toBe(named);
    const named2 = mk('way/4', [[0, 0], [0, 9], [9, 9], [9, 0]]); named2.name = 'Regency Bruin Theatre';
    expect(findBruinBuilding([far, named, named2])).toBe(named2);
    expect(findFoxBuilding([named2])).toBeUndefined();
  });

  it('finds the same two footprints in the real zone data by position alone (ids stripped)', () => {
    const anon = zoneBuildings.map((x) => ({ ...x, id: 'x' + x.id, name: undefined }));
    expect(findFoxBuilding(anon)?.id).toBe('x' + FOX_OSM_ID);
    expect(findBruinBuilding(anon)?.id).toBe('x' + BRUIN_OSM_ID);
  });

});

describe('Fox tower', () => {

  it('stands fully inside the footprint at the corner nearest Broxton / Weyburn', () => {
    const pl = placeFoxTower(foxB.footprint, BROXTON_WEYBURN);
    expect(pl).toEqual(placeFoxTower(foxB.footprint, BROXTON_WEYBURN));
    const c = Math.cos(pl.yaw), s = Math.sin(pl.yaw);
    for (const [lx, lz] of [[-3.6, -3.6], [3.6, -3.6], [3.6, 3.6], [-3.6, 3.6]]) {
      expect(pointInRing(pl.center[0] + lx! * c + lz! * s, pl.center[1] - lx! * s + lz! * c, foxB.footprint)).toBe(true);
    }
    expect(Math.hypot(pl.center[0] - BROXTON_WEYBURN[0], pl.center[1] - BROXTON_WEYBURN[1])).toBeLessThan(45);
    const m = buildFoxTheater({ quality: 'laptop', buildings: [foxB], pois: [] });
    expect(m.grapplePoints[0]![0]).toBeCloseTo(pl.center[0]); expect(m.grapplePoints[0]![2]).toBeCloseTo(pl.center[1]);
    // the upper tower is much slenderer than the base (stepped silhouette)
    const tower = m.solids.filter((x) => x.top > 20).sort((a, b2) => a.bottom - b2.bottom);
    expect(tower.length).toBe(3);
    const width = (r: [number, number][]): number => { const bb = ringBBox(r); return Math.max(bb.maxX - bb.minX, bb.maxZ - bb.minZ); };
    expect(width(tower[1]!.ring)).toBeLessThan(width(tower[0]!.ring) * 0.75);
    expect(width(tower[2]!.ring)).toBeLessThan(width(tower[1]!.ring));
    m.dispose();
  });

  it('opens the entrance court: canopy tabs in front of the street faces are not extruded', () => {
    const pl = placeFoxTower(foxB.footprint, BROXTON_WEYBURN);
    const ring = openEntranceCourt(foxB.footprint, pl);
    expect(ring.length).toBeLessThan(foxB.footprint.length);   // the real footprint has canopy tabs to drop
    const m = buildFoxTheater({ quality: 'laptop', buildings: [foxB], pois: [] });
    expect(m.solids[0]!.ring).toEqual(ring);
    // the ticket booth (last solid) stands in the open, not inside the body prism
    const booth = m.solids[m.solids.length - 1]!.ring;
    const bc = booth.reduce((s, p) => [s[0] + p[0] / booth.length, s[1] + p[1] / booth.length], [0, 0]);
    expect(pointInRing(bc[0]!, bc[1]!, ring)).toBe(false);
    // a square footprint has nothing to trim
    const sq: [number, number][] = [[0, 0], [0, 40], [40, 40], [40, 0]];
    expect(openEntranceCourt(sq, placeFoxTower(sq, [50, 50]))).toBe(sq);
    m.dispose();
  });

});

describe('Bruin corner + shared helpers', () => {
  it('fits the rounded corner drum of the footprint', () => {
    const c = locateBruinCorner(bruinB.footprint, BROXTON_WEYBURN);
    expect(c.radius).toBeGreaterThan(4); expect(c.radius).toBeLessThan(10);
    expect(pointInRing(c.center[0], c.center[1], bruinB.footprint)).toBe(true);
    expect(Math.hypot(c.dir[0], c.dir[1])).toBeCloseTo(1);
    // faces the street corner (south-west of the building)
    expect(c.dir[0] * (BROXTON_WEYBURN[0] - c.center[0]) + c.dir[1] * (BROXTON_WEYBURN[1] - c.center[1])).toBeGreaterThan(0);
    const sq = locateBruinCorner([[0, 0], [0, 30], [20, 30], [20, 0]], [-5, 35]);     // no curve: synthetic drum
    expect(pointInRing(sq.center[0], sq.center[1], [[0, 0], [0, 30], [20, 30], [20, 0]])).toBe(true);
  });

});
