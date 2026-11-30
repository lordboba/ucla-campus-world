// Adversarial / edge-case tests for the landmarks-rooms module (review pass): degenerate inputs,
// non-finite and extreme times, lookup robustness, collision sanity and disposal.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import { BOELTER_3420_FACT, IMP_LIGHT_COUNT, buildBoelter3420, impLightLevel } from '../../src/landmarks/boelter3420.ts';
import { FOX_OSM_ID, FOX_TOWER_HEIGHT, buildFoxTheater, findFoxBuilding, placeFoxTower } from '../../src/landmarks/foxTheater.ts';
import { BRUIN_FIN_TOP, BRUIN_OSM_ID, buildBruinTheater, findBruinBuilding, locateBruinCorner } from '../../src/landmarks/bruinTheater.ts';
import { fitCircle, type TheaterModel } from '../../src/landmarks/_rooms_theater.ts';
import { CHASE_PHASES, chaseLevel, hash01, panelLightLevel, pointInRing, ringArea } from '../../src/landmarks/_rooms_util.ts';

const zoneFiles = import.meta.glob('../../public/world/ucla.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const zoneRaw = Object.values(zoneFiles)[0];
const zoneBuildings: Building[] | null = zoneRaw ? (JSON.parse(zoneRaw) as Zone).buildings : null;

const mk = (id: string, footprint: XZ[], height = 10): Building => {
  let cx = 0, cz = 0;
  for (const p of footprint) { cx += p[0]; cz += p[1]; }
  const n = footprint.length || 1;
  return { id, kind: 'yes', footprint, height, levels: 2, centroid: [cx / n, cz / n], entrances: [] };
};
const BAD_TIMES = [NaN, Infinity, -Infinity, -5, 0, 1e-9, 1e7, 1e12];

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
function intensities(m: TheaterModel): number[] {
  const out: number[] = [];
  m.group.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.MeshLambertMaterial | THREE.SpriteMaterial | undefined;
    if (!mat) return;
    if ((mat as THREE.MeshLambertMaterial).emissive) out.push((mat as THREE.MeshLambertMaterial).emissiveIntensity);
    out.push(mat.opacity);
  });
  return out;
}

describe('pure animation functions: extreme and non-finite times', () => {
  it('panel lights stay finite and in range for any time', () => {
    for (const t of BAD_TIMES) for (let i = 0; i < IMP_LIGHT_COUNT; i += 7) {
      const v = impLightLevel(i, t);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0.06 - 1e-9); expect(v).toBeLessThanOrEqual(1 + 1e-9);
      expect(panelLightLevel(i, t)).toBe(v);
    }
    // odd indices do not break it either
    for (const i of [-1, 2.5, 1e9, NaN]) expect(Number.isFinite(panelLightLevel(i, 3))).toBe(true);
  });

  it('the marquee chase stays finite and in range for any time, and one group leads at a time', () => {
    for (const t of BAD_TIMES) for (let p = 0; p < CHASE_PHASES; p++) {
      const v = chaseLevel(p, t);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0.25 - 1e-9); expect(v).toBeLessThanOrEqual(1 + 1e-9);
    }
    for (let t = 0; t < 6; t += 0.05) {
      const v = [0, 1, 2].map((p) => chaseLevel(p, t));
      expect(v.filter((x) => x > 0.9).length).toBeLessThanOrEqual(2);
      expect(Math.max(...v)).toBeGreaterThan(0.6);
    }
    // continuous: no visible popping between 30 fps frames
    for (let k = 0; k < 400; k++) expect(Math.abs(chaseLevel(1, k / 30) - chaseLevel(1, (k + 1) / 30))).toBeLessThan(0.2);
  });

  it('hash01 is uniform enough and bounded', () => {
    let sum = 0;
    for (let i = 0; i < 2000; i++) { const h = hash01(i, 3); expect(h).toBeGreaterThanOrEqual(0); expect(h).toBeLessThan(1); sum += h; }
    expect(sum / 2000).toBeGreaterThan(0.45); expect(sum / 2000).toBeLessThan(0.55);
  });
});

describe('Boelter 3420: edge cases', () => {
  it('update() survives zero / huge / negative / non-finite dt and time without writing NaN', () => {
    const room = buildBoelter3420({ quality: 'phone' });
    const lights = room.group.getObjectByName('imp-lights') as THREE.InstancedMesh;
    const token = room.group.getObjectByName('stamp-token')!;
    const hand = room.group.getObjectByName('second-hand')!;
    for (const t of BAD_TIMES) for (const dt of [0, 1e-6, 5, 1e6, -1, NaN]) {
      room.update(dt, t);
      for (const v of lights.instanceColor!.array as Float32Array) expect(Number.isFinite(v)).toBe(true);
      expect(Number.isFinite(token.position.y)).toBe(true);
      expect(Number.isFinite(token.rotation.y)).toBe(true);
      expect(Number.isFinite(hand.rotation.x)).toBe(true);
    }
    room.dispose();
  });

  it('update() is a function of time only (dt and call history do not matter)', () => {
    const a = buildBoelter3420({ quality: 'laptop' }), b = buildBoelter3420({ quality: 'laptop' });
    for (const t of [9, 0.1, 400, 2]) a.update(1, t);
    a.update(0, 12.34); b.update(99, 12.34);
    const get = (r: typeof a): number[] => [
      ...((r.group.getObjectByName('imp-lights') as THREE.InstancedMesh).instanceColor!.array as Float32Array),
      r.group.getObjectByName('stamp-token')!.position.y, r.group.getObjectByName('stamp-token')!.rotation.y,
      r.group.getObjectByName('second-hand')!.rotation.x,
    ];
    expect(get(a)).toEqual(get(b));
    a.dispose(); b.dispose();
  });

  it('light colours never allocate a new buffer between updates', () => {
    const room = buildBoelter3420({ quality: 'laptop' });
    const lights = room.group.getObjectByName('imp-lights') as THREE.InstancedMesh;
    const arr = lights.instanceColor!.array;
    for (let k = 0; k < 50; k++) room.update(0.016, k * 0.016);
    expect(lights.instanceColor!.array).toBe(arr);
    room.dispose();
  });

  it('is safe to call everything after dispose (and dispose detaches from the parent)', () => {
    const room = buildBoelter3420({ quality: 'phone' });
    const parent = new THREE.Group(); parent.add(room.group);
    room.dispose();
    expect(room.group.parent).toBeNull();
    expect(() => { room.update(0.016, 1); room.setPlaqueText('x'); room.setStampCollected(true); room.setStampCollected(false); room.dispose(); }).not.toThrow();
  });

  it('carries the sourced fact as the default plaque wording; odd option values are tolerated', () => {
    expect(BOELTER_3420_FACT.text).toMatch(/Oct\. 29, 1969/);
    expect(BOELTER_3420_FACT.text).toMatch(/"LO,"/);
    expect(BOELTER_3420_FACT.sourceUrl).toMatch(/^https:\/\/newsroom\.ucla\.edu\//);
    for (const o of [{ plaqueText: '' }, { plaqueText: 'x'.repeat(5000) }, { sheetText: '' }, { sheetText: 'LOGIN LOGIN LOGIN' }, { plaqueText: 'a\n\n\nb' }]) {
      const r = buildBoelter3420({ quality: 'phone', ...o });
      expect(r.interactables.length).toBe(4);
      r.dispose();
    }
  });

  it('no furniture collider blocks the door, the spawn or overlaps another wall-free zone twice', () => {
    const room = buildBoelter3420({ quality: 'desktop' });
    const [sx, , sz] = room.spawn;
    for (const c of room.colliders) {
      expect(c.ring.length).toBeGreaterThanOrEqual(3);
      expect(Math.abs(ringArea(c.ring))).toBeGreaterThan(0.01);
      expect(c.top).toBeGreaterThan(c.bottom);
      if (c.bottom < 1.8) { expect(pointInRing(sx, sz, c.ring)).toBe(false); expect(pointInRing(0, -0.3, c.ring)).toBe(false); }
      if (c.tag === 'furniture') {
        for (const p of c.ring) {
          expect(p[0]).toBeGreaterThanOrEqual(room.bounds.minX - 1e-9); expect(p[0]).toBeLessThanOrEqual(room.bounds.maxX + 1e-9);
          expect(p[1]).toBeGreaterThanOrEqual(room.bounds.minZ - 1e-9); expect(p[1]).toBeLessThanOrEqual(room.bounds.maxZ + 1e-9);
        }
        expect(c.top).toBeLessThanOrEqual(room.bounds.maxY);
      }
    }
    // spawn faces into the room: one metre along door.facing from the door
    expect(sx).toBeCloseTo(room.door.pos[0] - Math.sin(room.door.facing));
    expect(sz).toBeCloseTo(room.door.pos[2] - Math.cos(room.door.facing));
    room.dispose();
  });

  it('interactable anchors sit on visible geometry (not buried in a wall, not floating outside)', () => {
    const room = buildBoelter3420({ quality: 'laptop' });
    const box = new THREE.Box3().setFromObject(room.group.getObjectByName('room')!);
    for (const it of room.interactables) expect(box.containsPoint(new THREE.Vector3(...it.pos)), it.id).toBe(true);
    room.dispose();
  });
});

const builders: [string, (b: Building[], q?: 'phone' | 'laptop' | 'desktop') => TheaterModel, number][] = [
  ['fox', (b, q = 'laptop') => buildFoxTheater({ quality: q, buildings: b, pois: [] }), FOX_TOWER_HEIGHT],
  ['bruin', (b, q = 'laptop') => buildBruinTheater({ quality: q, buildings: b, pois: [] }), BRUIN_FIN_TOP],
];

describe('theaters: degenerate footprints', () => {
  const cases: [string, Building[]][] = [
    ['empty ring', [mk('a', [])]],
    ['two points', [mk('a', [[0, 0], [10, 0]])]],
    ['collinear', [mk('a', [[0, 0], [10, 0], [20, 0], [30, 0]])]],
    ['zero-size', [mk('a', [[5, 5], [5, 5], [5, 5]])]],
    ['non-finite vertex', [mk('a', [[0, 0], [NaN, 3], [10, 10], [0, 10]])]],
    ['tiny triangle', [mk('a', [[0, 0], [2, 0], [0, 2]])]],
    ['small square', [mk('a', [[0, 0], [0, 6], [6, 6], [6, 0]])]],
    ['clockwise square', [mk('a', [[-300, 900], [-270, 900], [-270, 930], [-300, 930]])]],
    ['duplicate closing vertex', [mk('a', [[-300, 900], [-300, 930], [-270, 930], [-270, 900], [-300, 900]])]],
    ['huge block', [mk('a', [[-600, 600], [-600, 1200], [0, 1200], [0, 600]], 0)]],
    ['zero height', [mk('a', [[-300, 900], [-300, 930], [-270, 930], [-270, 900]], 0)]],
    ['NaN height', [mk('a', [[-300, 900], [-300, 930], [-270, 930], [-270, 900]], NaN)]],
  ];
  for (const [name, build, height] of builders) for (const [label, b] of cases) {
    it(`${name}: ${label} builds a finite model of full height`, () => {
      const m = build(b, 'phone');
      expect(allFinite(m)).toBe(true);
      const box = new THREE.Box3().setFromObject(m.group);
      expect(box.max.y).toBeGreaterThan(height - 0.4); expect(box.max.y).toBeLessThan(height + 0.4);
      expect(box.min.y).toBeGreaterThanOrEqual(-0.01);
      expect(m.solids.length).toBeGreaterThanOrEqual(4);
      for (const s of m.solids) expect(s.ring.length).toBeGreaterThanOrEqual(3);
      expect(m.grapplePoints[0]![1]).toBeCloseTo(height, 5);
      // the plaque must be reachable: not inside any solid a walking player collides with
      for (const s of m.solids) if (s.bottom < 1.8) expect(pointInRing(m.plaque.pos[0], m.plaque.pos[2], s.ring)).toBe(false);
      m.dispose();
    });
  }

  it('placement helpers tolerate degenerate rings', () => {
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
    for (const drum of [{ center: [NaN, 0] as XZ, radius: 6, dir: [1, 0] as XZ }, { center: c0, radius: 0, dir: [1, 0] as XZ }, { center: c0, radius: -4, dir: [1, 0] as XZ }, { center: c0, radius: 6, dir: [0, 0] as XZ }, { center: c0, radius: 1e6, dir: [3, 4] as XZ }, { center: c0, radius: NaN, dir: [NaN, 1] as XZ }]) {
      const m = buildBruinTheater({ quality: 'phone', buildings: [], pois: [] }, { drum, cornerHint: [NaN, NaN] });
      expect(allFinite(m)).toBe(true);
      const box = new THREE.Box3().setFromObject(m.group);
      expect(box.max.x - box.min.x).toBeLessThan(120);
      m.dispose();
    }
  });
});

describe('theaters: lookup robustness', () => {
  it('does not grab an unrelated building when the OSM ids change', () => {
    const other = mk('way/1', [[-275, 940], [-275, 960], [-255, 960], [-255, 940]]);     // right on the intersection, neither theater
    expect(findFoxBuilding([other])).toBeUndefined();
    expect(findBruinBuilding([other])).toBeUndefined();
    const far = mk('way/2', [[400, 400], [400, 420], [420, 420], [420, 400]]);
    expect(findFoxBuilding([far])).toBeUndefined();
    expect(findBruinBuilding([far])).toBeUndefined();
    expect(findFoxBuilding([])).toBeUndefined();
    const named = mk('way/3', [[0, 0], [0, 9], [9, 9], [9, 0]]); named.name = 'Regency Village Theatre';
    expect(findFoxBuilding([far, named])).toBe(named);
    const named2 = mk('way/4', [[0, 0], [0, 9], [9, 9], [9, 0]]); named2.name = 'Regency Bruin Theatre';
    expect(findBruinBuilding([far, named, named2])).toBe(named2);
    expect(findFoxBuilding([named2])).toBeUndefined();
  });

  it.skipIf(!zoneBuildings)('finds the same two footprints in the real zone data by position alone (ids stripped)', () => {
    const anon = zoneBuildings!.map((b) => ({ ...b, id: 'x' + b.id, name: undefined }));
    expect(findFoxBuilding(anon)?.id).toBe('x' + FOX_OSM_ID);
    expect(findBruinBuilding(anon)?.id).toBe('x' + BRUIN_OSM_ID);
  });

  it.skipIf(!zoneBuildings)('the two theaters replace different buildings and do not overlap each other', () => {
    const fox = builders[0]![1]([findFoxBuilding(zoneBuildings!)!]), bruin = builders[1]![1]([findBruinBuilding(zoneBuildings!)!]);
    expect(fox.replaces).not.toEqual(bruin.replaces);
    const a = new THREE.Box3().setFromObject(fox.group), b = new THREE.Box3().setFromObject(bruin.group);
    expect(a.intersectsBox(b)).toBe(false);
    // plaques do not stand inside the other theater
    for (const s of bruin.solids) if (s.bottom < 1.8) expect(pointInRing(fox.plaque.pos[0], fox.plaque.pos[2], s.ring)).toBe(false);
    for (const s of fox.solids) if (s.bottom < 1.8) expect(pointInRing(bruin.plaque.pos[0], bruin.plaque.pos[2], s.ring)).toBe(false);
    fox.dispose(); bruin.dispose();
  });

  it('a building that is not the theater is still used when it is the only input (integrator override)', () => {
    const b = mk('custom', [[100, 100], [100, 140], [140, 140], [140, 100]]);
    for (const [, build] of builders) { const m = build([b]); expect(m.replaces).toEqual(['custom']); m.dispose(); }
  });
});

describe('theaters: glow + update edge cases', () => {
  for (const [name, build] of builders) {
    it(`${name}: non-finite emissiveLevel / time never reach the materials`, () => {
      const m = build([]);
      m.emissiveLevel = 0.5;
      for (const v of [NaN, Infinity, -Infinity, 1e9, -1e9]) {
        m.emissiveLevel = v;
        expect(Number.isFinite(m.emissiveLevel)).toBe(true);
        expect(m.emissiveLevel).toBeGreaterThanOrEqual(0); expect(m.emissiveLevel).toBeLessThanOrEqual(1);
        for (const t of BAD_TIMES) { m.update(NaN, t); for (const x of intensities(m)) expect(Number.isFinite(x)).toBe(true); }
      }
      m.emissiveLevel = 0.5; m.emissiveLevel = NaN;
      expect(m.emissiveLevel).toBe(0.5);                 // NaN is ignored, the last good level stays
      m.dispose();
    });

    it(`${name}: glow is monotonic in emissiveLevel and independent of dt / history`, () => {
      const a = build([]), b = build([]);
      let prev: number[] | null = null;
      for (let l = 0; l <= 1.0001; l += 0.125) {
        a.emissiveLevel = l; a.update(0.016, 4.2);
        const cur = intensities(a);
        if (prev) cur.forEach((v, i) => expect(v).toBeGreaterThanOrEqual(prev![i]! - 1e-12));
        prev = cur;
      }
      a.emissiveLevel = 0.7; a.update(5, 100); a.update(0, 7.77);
      b.update(0.016, 7.77); b.emissiveLevel = 0.7;
      expect(intensities(a)).toEqual(intensities(b));
      // by day the emissive contribution is small (signs readable, not glowing)
      a.emissiveLevel = 0; a.update(0, 1);
      for (const v of intensities(a)) expect(v).toBeLessThanOrEqual(1);
      a.dispose(); b.dispose();
    });

    it(`${name}: dispose is idempotent, detaches both groups, and later calls are harmless`, () => {
      const m = build([]);
      const parent = new THREE.Group(); parent.add(m.group, m.lowGroup);
      let disposed = 0;
      m.group.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (g && !(o as THREE.Sprite).isSprite) g.addEventListener('dispose', () => { disposed++; }); });
      m.dispose(); m.dispose();
      expect(parent.children.length).toBe(0);
      expect(disposed).toBeGreaterThanOrEqual(4);
      expect(() => { m.update(0.016, 3); m.emissiveLevel = 1; m.emissiveLevel = 0; }).not.toThrow();
    });

    it(`${name}: solids cover the visible mass (sampled vertices of the body mesh lie in or near a solid)`, () => {
      const m = build([]);
      const pos = (m.group.children[0] as THREE.Mesh).geometry.getAttribute('position');
      let outside = 0, total = 0;
      for (let i = 0; i < pos.count; i += 3) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        total++;
        let hit = false;
        for (const s of m.solids) {
          if (y < s.bottom - 0.6 || y > s.top + 0.6) continue;
          if (pointInRing(x, z, s.ring)) { hit = true; break; }
          // within 1 m of the prism outline counts (trim, canopies, cornices)
          for (let k = 0; k < s.ring.length && !hit; k++) {
            const p = s.ring[k]!, q2 = s.ring[(k + 1) % s.ring.length]!;
            const dx = q2[0] - p[0], dz = q2[1] - p[1], l2 = dx * dx + dz * dz || 1;
            const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[1]) * dz) / l2));
            if (Math.hypot(x - p[0] - dx * t, z - p[1] - dz * t) < 1.0) hit = true;
          }
          if (hit) break;
        }
        if (!hit) outside++;
      }
      expect(outside / total).toBeLessThan(0.03);
      m.dispose();
    });
  }
});

describe('public barrel', () => {
  it('exports the three builders and the documented constants', async () => {
    const api = await import('../../src/landmarks/_rooms_index.ts');
    expect(Object.keys(api).sort()).toEqual(['BOELTER_3420_FACT', 'BRUIN_FIN_TOP', 'BRUIN_OSM_ID', 'FOX_OSM_ID', 'FOX_TOWER_HEIGHT', 'IMP_LIGHT_COUNT', 'ROOM_3420',
      'buildBoelter3420', 'buildBruinTheater', 'buildFoxTheater', 'findBruinBuilding', 'findFoxBuilding', 'impLightLevel']);
  });
});
