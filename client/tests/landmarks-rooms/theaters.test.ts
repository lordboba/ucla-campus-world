import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { FOX_OSM_ID, FOX_TOWER_HEIGHT, buildFoxTheater, findFoxBuilding, openEntranceCourt, placeFoxTower } from '../../src/landmarks/foxTheater.ts';
import { BRUIN_FIN_TOP, BRUIN_OSM_ID, buildBruinTheater, findBruinBuilding, locateBruinCorner } from '../../src/landmarks/bruinTheater.ts';
import { BROXTON_WEYBURN, fitCircle, type TheaterModel } from '../../src/landmarks/_rooms_theater.ts';
import { CHASE_PHASES, chaseLevel, distToRing, hasGlyph, pointInRing, ringArea, ringBBox } from '../../src/landmarks/_rooms_util.ts';

const QUALITIES: QualityPreset[] = ['phone', 'laptop', 'desktop'];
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
function positions(m: TheaterModel): number[] {
  const out: number[] = [];
  m.group.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (g && !(o as THREE.InstancedMesh).isInstancedMesh) out.push(...(g.getAttribute('position').array as Float32Array)); });
  return out;
}
function glowMaterials(m: TheaterModel): THREE.MeshStandardMaterial[] {
  const out = new Set<THREE.MeshStandardMaterial>();
  m.group.traverse((o) => { const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (mat && mat.emissive && mat.emissive.getHex() !== 0) out.add(mat); });
  return [...out];
}
/** Every emissive intensity and opacity (meshes and sprites) in the high-detail group. */
function intensities(m: TheaterModel): number[] {
  const out: number[] = [];
  m.group.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | THREE.SpriteMaterial | undefined;
    if (!mat) return;
    if ((mat as THREE.MeshStandardMaterial).emissive) out.push((mat as THREE.MeshStandardMaterial).emissiveIntensity);
    out.push(mat.opacity);
  });
  return out;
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

    it('emissiveLevel drives the night glow (clamped, NaN ignored, monotonic, small by day); update() animates the bulb chase as a function of time only', () => {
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
      m.emissiveLevel = 0.5; m.emissiveLevel = NaN;
      expect(m.emissiveLevel).toBe(0.5);                 // NaN is ignored, the last good level stays
      for (const t of [NaN, Infinity, -1e12]) { m.update(NaN, t); for (const x of intensities(m)) expect(Number.isFinite(x)).toBe(true); }
      // monotonic in emissiveLevel, independent of dt / history, and small by day
      const a = build('laptop', []), c = build('laptop', []);
      let prev: number[] | null = null;
      for (let l = 0; l <= 1.0001; l += 0.125) {
        a.emissiveLevel = l; a.update(0.016, 4.2);
        const cur = intensities(a);
        if (prev) cur.forEach((v, i) => expect(v).toBeGreaterThanOrEqual(prev![i]! - 1e-12));
        prev = cur;
      }
      a.emissiveLevel = 0.7; a.update(5, 100); a.update(0, 7.77);
      c.update(0.016, 7.77); c.emissiveLevel = 0.7;
      expect(intensities(a)).toEqual(intensities(c));
      a.emissiveLevel = 0; a.update(0, 1);
      for (const v of intensities(a)) expect(v).toBeLessThanOrEqual(1);
      a.dispose(); c.dispose();
    });

    it('per-preset budgets, far LOD is tiny, builds are deterministic', () => {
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
        a1.dispose(); a2.dispose();
      }
      expect(tris[0]!).toBeLessThan(4500);
      expect(tris[1]!).toBeLessThan(9000);
      expect(tris[2]!).toBeLessThan(16000);
      expect(tris[0]!).toBeLessThan(tris[1]!); expect(tris[1]!).toBeLessThan(tris[2]!);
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

describe('theaters: degenerate footprints', () => {
  // one representative per guard in sanitizeRing / usableBuilding / the builders
  const cases: [string, Building][] = [
    ['empty ring', mk('a', [])],
    ['collinear (zero area)', mk('a', [[0, 0], [10, 0], [20, 0], [30, 0]])],
    ['non-finite vertex', mk('a', [[0, 0], [NaN, 3], [10, 10], [0, 10]])],
    ['tiny triangle', mk('a', [[0, 0], [2, 0], [0, 2]])],
    ['clockwise square', mk('a', [[-300, 900], [-270, 900], [-270, 930], [-300, 930]])],
    ['duplicate closing vertex', mk('a', [[-300, 900], [-300, 930], [-270, 930], [-270, 900], [-300, 900]])],
    ['huge block, zero height', mk('a', [[-600, 600], [-600, 1200], [0, 1200], [0, 600]], 0)],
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

  it('placement helpers tolerate degenerate rings; fitCircle fits a circle and rejects a line', () => {
    for (const ring of [[], [[1, 1]], [[0, 0], [1, 0]], [[0, 0], [1, 0], [2, 0]]] as XZ[][]) {
      const p = placeFoxTower(ring, [5, 5]);
      expect(Number.isFinite(p.center[0]) && Number.isFinite(p.center[1]) && Number.isFinite(p.yaw)).toBe(true);
      const c = locateBruinCorner(ring, [5, 5]);
      expect(Number.isFinite(c.center[0]) && Number.isFinite(c.center[1]) && c.radius > 0).toBe(true);
      expect(Math.hypot(c.dir[0], c.dir[1])).toBeCloseTo(1);
    }
    expect(fitCircle([[0, 0], [1, 0], [2, 0], [3, 0]])).toBeNull();
    const f = fitCircle([[5, 0], [0, 5], [-5, 0], [0, -5], [3, 4]])!;
    expect(f.cx).toBeCloseTo(0); expect(f.cz).toBeCloseTo(0); expect(f.r).toBeCloseTo(5);
  });

  it('explicit overrides with bad numbers fall back instead of producing NaN geometry', () => {
    const fox = buildFoxTheater({ quality: 'phone', buildings: [], pois: [] }, { towerCenter: [NaN, 3], yaw: NaN, cornerHint: [Infinity, 0] });
    expect(allFinite(fox)).toBe(true); fox.dispose();
    const c0: XZ = [-262, 915];        // near the fallback block the builder synthesises
    // non-finite centre, non-positive radius, zero direction, absurd radius (clamped)
    for (const drum of [{ center: [NaN, 0] as XZ, radius: 6, dir: [1, 0] as XZ }, { center: c0, radius: 0, dir: [1, 0] as XZ }, { center: c0, radius: 6, dir: [0, 0] as XZ }, { center: c0, radius: 1e6, dir: [3, 4] as XZ }]) {
      const m = buildBruinTheater({ quality: 'phone', buildings: [], pois: [] }, { drum, cornerHint: [NaN, NaN] });
      expect(allFinite(m)).toBe(true);
      const box = bbox(m.group);
      expect(box.max.x - box.min.x).toBeLessThan(120);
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

  it('the two theaters replace different buildings and do not overlap each other', () => {
    const fox = buildFox('laptop', [foxB]), bruin = buildBruin('laptop', [bruinB]);
    expect(fox.replaces).not.toEqual(bruin.replaces);
    expect(bbox(fox.group).intersectsBox(bbox(bruin.group))).toBe(false);
    // plaques do not stand inside the other theater
    for (const s of bruin.solids) if (s.bottom < 1.8) expect(pointInRing(fox.plaque.pos[0], fox.plaque.pos[2], s.ring)).toBe(false);
    for (const s of fox.solids) if (s.bottom < 1.8) expect(pointInRing(bruin.plaque.pos[0], bruin.plaque.pos[2], s.ring)).toBe(false);
    fox.dispose(); bruin.dispose();
  });
});

describe('Fox tower', () => {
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

  it('has glyphs for both signs; the marquee chase is pure, bounded (bad clocks included), continuous and led by one group', () => {
    for (const ch of 'FOXBRUIN') expect(hasGlyph(ch)).toBe(true);
    for (const t of [NaN, Infinity, -5, 1e12]) for (let p = 0; p < CHASE_PHASES; p++) {
      const v = chaseLevel(p, t);
      expect(v).toBeGreaterThanOrEqual(0.25 - 1e-9); expect(v).toBeLessThanOrEqual(1 + 1e-9);
    }
    for (let t = 0; t < 10; t += 0.05) {
      const v = [0, 1, 2].map((p) => chaseLevel(p, t));
      for (const x of v) { expect(x).toBeGreaterThanOrEqual(0.25 - 1e-9); expect(x).toBeLessThanOrEqual(1 + 1e-9); }
      expect(v.filter((x) => x > 0.9).length).toBeLessThanOrEqual(2);
      expect(Math.max(...v)).toBeGreaterThan(0.6);
      expect(chaseLevel(1, t)).toBe(chaseLevel(1, t));
      expect(chaseLevel(0, t)).toBeCloseTo(chaseLevel(1, t + 1 / 2.2), 9);              // the same wave, one bulb later
    }
    // continuous: no visible popping between 30 fps frames
    for (let k = 0; k < 400; k++) expect(Math.abs(chaseLevel(1, k / 30) - chaseLevel(1, (k + 1) / 30))).toBeLessThan(0.2);
  });
});
