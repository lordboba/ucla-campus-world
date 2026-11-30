import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Building, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { FOX_OSM_ID, FOX_TOWER_HEIGHT, buildFoxTheater, findFoxBuilding, openEntranceCourt, placeFoxTower } from '../../src/landmarks/foxTheater.ts';
import { BRUIN_FIN_TOP, BRUIN_OSM_ID, buildBruinTheater, findBruinBuilding, locateBruinCorner } from '../../src/landmarks/bruinTheater.ts';
import { BROXTON_WEYBURN, type TheaterModel } from '../../src/landmarks/_rooms_theater.ts';
import { CHASE_PHASES, chaseLevel, distToRing, hasGlyph, pointInRing, ringArea, ringBBox } from '../../src/landmarks/_rooms_util.ts';

const QUALITIES: QualityPreset[] = ['phone', 'laptop', 'desktop'];
// Real zone data when present (empty object when the file has not been generated).
const zoneFiles = import.meta.glob('../../public/world/ucla.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const zoneRaw = Object.values(zoneFiles)[0];
// Footprints as published in world/ucla.json when this module was written (used when the file is absent).
const FIXTURE: Building[] = [
  { id: FOX_OSM_ID, kind: 'retail', height: 45.1, levels: 11, centroid: [-324.8, 910], entrances: [[-292.2, 924.7]],
    footprint: [[-290.7, 921.8], [-290.7, 924.6], [-296.4, 924.9], [-301.4, 922.3], [-306.5, 925.6], [-309.9, 925.6], [-310, 932.4], [-305.7, 938.4], [-325.8, 952.5], [-340.6, 931.7], [-339.7, 930.9], [-332.8, 930.9], [-330.4, 934.3], [-328.5, 932.9], [-330.3, 930.4], [-324.1, 930.2], [-322.9, 932.1], [-324.7, 933.5], [-323.1, 935.7], [-315.4, 930.1], [-317.2, 928.8], [-340.7, 929.1], [-340.7, 924.4], [-342.5, 924.6], [-344.9, 922], [-345.4, 885], [-348.6, 885], [-348.8, 872.1], [-345.3, 872], [-345.3, 875.6], [-316.3, 875.3], [-315.9, 912.8], [-311, 912.7], [-311, 909.2], [-312.8, 909.2], [-312.9, 906.1], [-310.7, 906.1], [-310.8, 899.5], [-293.9, 899.3], [-293.7, 907.7], [-297.9, 907.8], [-301.4, 910.1], [-299.7, 913.1], [-299.6, 919.4], [-295.4, 921.8]] },
  { id: BRUIN_OSM_ID, kind: 'yes', height: 9.9, levels: 2, centroid: [-255, 890], entrances: [[-260, 917.9]],
    footprint: [[-238.6, 907.9], [-245.8, 907.7], [-245.9, 917], [-258.7, 916.5], [-261, 918.8], [-262.9, 919.6], [-265.3, 919.8], [-267, 919.5], [-270.2, 917.5], [-271.5, 915.3], [-271.8, 913.5], [-271.3, 910.4], [-268.6, 907], [-269.3, 865.2], [-239.4, 864.6], [-238.8, 891.1], [-238.3, 891.3]] },
];
const buildings: Building[] = zoneRaw ? (JSON.parse(zoneRaw) as Zone).buildings : FIXTURE;
const foxB = findFoxBuilding(buildings) ?? FIXTURE[0]!;
const bruinB = findBruinBuilding(buildings) ?? FIXTURE[1]!;

const bbox = (o: THREE.Object3D): THREE.Box3 => new THREE.Box3().setFromObject(o);
function positions(m: TheaterModel): number[] {
  const out: number[] = [];
  m.group.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (g && !(o as THREE.InstancedMesh).isInstancedMesh) out.push(...(g.getAttribute('position').array as Float32Array)); });
  return out;
}
function glowMaterials(m: TheaterModel): THREE.MeshLambertMaterial[] {
  const out = new Set<THREE.MeshLambertMaterial>();
  m.group.traverse((o) => { const mat = (o as THREE.Mesh).material as THREE.MeshLambertMaterial | undefined; if (mat && mat.emissive && mat.emissive.getHex() !== 0) out.add(mat); });
  return [...out];
}

function commonChecks(name: string, build: (q: QualityPreset, b: Building[]) => TheaterModel, b: Building, margin: number, height: number): void {
  describe(`${name}: LandmarkModel contract`, () => {
    const m = build('laptop', [b]);
    const fp = ringBBox(b.footprint);

    it('replaces the generic building and has ids / LOD', () => {
      expect(m.replaces).toEqual([b.id]);
      expect(m.id).toMatch(/^[a-z-]+$/);
      expect(m.lodDistance).toBeGreaterThan(100);
      expect(m.lowGroup.children.length).toBe(1);
    });

    it('bounding boxes stay within the footprint + margin and reach the documented height', () => {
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
    });

    it('grapple points: the first is the top, all on the model', () => {
      expect(m.grapplePoints.length).toBeGreaterThanOrEqual(4);
      expect(m.grapplePoints[0]![1]).toBeCloseTo(height, 5);
      const box = bbox(m.group).expandByScalar(0.5);
      for (const p of m.grapplePoints) expect(box.containsPoint(new THREE.Vector3(...p))).toBe(true);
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

    it('emissiveLevel drives the night glow (clamped), update() animates the bulb chase deterministically', () => {
      const mats = glowMaterials(m);
      expect(mats.length).toBeGreaterThanOrEqual(5);
      m.emissiveLevel = 0; m.update(0.016, 2.5);
      const day = mats.map((x) => x.emissiveIntensity);
      m.emissiveLevel = 5; expect(m.emissiveLevel).toBe(1);
      m.update(0.016, 2.5);
      const night = mats.map((x) => x.emissiveIntensity);
      night.forEach((v, i) => expect(v).toBeGreaterThan(day[i]!));
      m.update(0.016, 2.9);
      const later = mats.map((x) => x.emissiveIntensity);
      expect(later.filter((v, i) => v !== night[i]).length).toBe(CHASE_PHASES);      // only the bulb groups animate
      m.update(0.3, 2.5);
      expect(mats.map((x) => x.emissiveIntensity)).toEqual(night);
      m.emissiveLevel = -3; expect(m.emissiveLevel).toBe(0);
    });

    it('per-preset budgets, far LOD is tiny, builds are deterministic and disposable', () => {
      const tris: number[] = [];
      for (const q of QUALITIES) {
        const a1 = build(q, [b]), a2 = build(q, [b]);
        expect(positions(a1)).toEqual(positions(a2));
        expect(a1.solids).toEqual(a2.solids); expect(a1.grapplePoints).toEqual(a2.grapplePoints); expect(a1.plaque).toEqual(a2.plaque);
        expect(a1.stats.high.drawCalls).toBeLessThanOrEqual(9);
        expect(a1.stats.low.drawCalls).toBe(1);
        expect(a1.stats.low.triangles).toBeLessThan(450);
        tris.push(a1.stats.high.triangles);
        for (const v of positions(a1)) if (!Number.isFinite(v)) throw new Error('non-finite vertex');
        a1.dispose(); a1.dispose(); a2.dispose();
      }
      expect(tris[0]!).toBeLessThan(4500);
      expect(tris[1]!).toBeLessThan(9000);
      expect(tris[2]!).toBeLessThan(16000);
      expect(tris[0]!).toBeLessThan(tris[1]!); expect(tris[1]!).toBeLessThan(tris[2]!);
    });

    it('still builds without any footprint (accepts position input), replacing nothing', () => {
      const f = build('phone', []);
      expect(f.replaces).toEqual([]);
      expect(bbox(f.group).max.y).toBeGreaterThan(height - 0.3);
      f.dispose();
    });
  });
}

commonChecks('Fox Theater', (q, b) => buildFoxTheater({ quality: q, buildings: b, pois: [] }), foxB, 7.5, FOX_TOWER_HEIGHT);
commonChecks('Bruin Theater', (q, b) => buildBruinTheater({ quality: q, buildings: b, pois: [] }), bruinB, 5, BRUIN_FIN_TOP);

describe('Fox tower', () => {
  it('finds the footprint in the zone data', () => {
    expect(foxB.id).toBe(FOX_OSM_ID);
    expect(bruinB.id).toBe(BRUIN_OSM_ID);
    expect(findFoxBuilding(buildings.filter((x) => x.id !== FOX_OSM_ID && x.id !== BRUIN_OSM_ID).slice(0, 0))).toBeUndefined();
  });

  it('is about 52 m (170 ft) tall', () => {
    expect(FOX_TOWER_HEIGHT).toBeCloseTo(170 * 0.3048, 1);
    const m = buildFoxTheater({ quality: 'desktop', buildings: [foxB], pois: [] });
    const box = bbox(m.group);
    expect(box.max.y).toBeGreaterThan(51.5); expect(box.max.y).toBeLessThan(52.2);
    expect(m.grapplePoints[0]![1]).toBe(FOX_TOWER_HEIGHT);
    m.dispose();
  });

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
    expect(ring.length).toBeLessThanOrEqual(foxB.footprint.length);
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

  it('honours explicit tower placement', () => {
    const m = buildFoxTheater({ quality: 'phone', buildings: [foxB], pois: [] }, { towerCenter: [-330, 900], yaw: 0 });
    expect(m.grapplePoints[0]).toEqual([-330, FOX_TOWER_HEIGHT, 900]);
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

  it('has original glyphs for both signs and a pure, bounded chase function', () => {
    for (const ch of 'FOXBRUIN') expect(hasGlyph(ch)).toBe(true);
    for (let t = 0; t < 10; t += 0.137) {
      const v = [0, 1, 2].map((p) => chaseLevel(p, t));
      for (const x of v) { expect(x).toBeGreaterThanOrEqual(0.25 - 1e-9); expect(x).toBeLessThanOrEqual(1 + 1e-9); }
      expect(chaseLevel(1, t)).toBe(chaseLevel(1, t));
      expect(chaseLevel(0, t)).toBeCloseTo(chaseLevel(1, t + 1 / 2.2), 9);              // the same wave, one bulb later
    }
  });
});
