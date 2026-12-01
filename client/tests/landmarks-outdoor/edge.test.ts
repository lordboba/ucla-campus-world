// Outdoor landmarks: Janss walls vs the real CollisionGrid, degenerate input, animation, sculpture arrangement, shared contract.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Poi, XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkModel } from '../../src/landmarks/types.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { createJanssSteps, JANSS_POI_ID } from '../../src/landmarks/janssSteps.ts';
import { buildJanssProfile } from '../../src/landmarks/_outdoor_janssProfile.ts';
import { createInvertedFountain } from '../../src/landmarks/invertedFountain.ts';
import { createShapiroFountain } from '../../src/landmarks/shapiroFountain.ts';
import { INVERTED_POI_ID, SHAPIRO_POI_ID, usableFountainRing } from '../../src/landmarks/_outdoor_fountainGeom.ts';
import { createBruinBear, BRUIN_BEAR_POI_ID } from '../../src/landmarks/bruinBear.ts';
import { arrangeSculptures, createSculptureGarden, isSculpturePoi, sculptureFor } from '../../src/landmarks/sculptures.ts';
import { createWaterMaterial } from '../../src/landmarks/_outdoor_water.ts';
import { OUTDOOR_LANDMARK_FACTORIES } from '../../src/landmarks/_outdoor_index.ts';
import { apportion, rectRing } from '../../src/landmarks/_outdoor_util.ts';
import { input, QUALITIES, uclaPois, uclaTerrain } from './_fixtures.ts';

function nonFiniteVertices(m: LandmarkModel): number {
  let bad = 0;
  for (const root of [m.group, m.lowGroup]) root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    const pa = g?.getAttribute('position');
    if (pa) for (let i = 0; i < pa.array.length; i++) if (!Number.isFinite(pa.array[i]!)) bad++;
    const im = o as THREE.InstancedMesh;
    if (im.isInstancedMesh) for (let i = 0; i < im.instanceMatrix.array.length; i++) if (!Number.isFinite(im.instanceMatrix.array[i]!)) bad++;
    for (const v of [o.position.x, o.position.y, o.position.z]) if (!Number.isFinite(v)) bad++;
  });
  return bad;
}
function contractIsFinite(m: LandmarkModel): void {
  expect(nonFiniteVertices(m)).toBe(0);
  for (const s of m.solids) {
    expect(Number.isFinite(s.bottom) && Number.isFinite(s.top)).toBe(true);
    expect(s.top).toBeGreaterThan(s.bottom);
    expect(s.ring.length).toBeGreaterThanOrEqual(3);
    for (const p of s.ring) expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
  }
  for (const g of m.grapplePoints) for (const v of g) expect(Number.isFinite(v)).toBe(true);
  for (const v of m.plaque.pos) expect(Number.isFinite(v)).toBe(true);
  expect(Number.isFinite(m.plaque.facing)).toBe(true);
}
const poi = (id: string, extra: Partial<Poi>): Poi => ({ id, kind: 'fountain', zone: 'ucla', pos: [0, 0], ...extra } as Poi);

describe('Janss Steps: side walls against the real CollisionGrid', () => {
  const m = createJanssSteps(input('laptop', [JANSS_POI_ID]));
  const p = m.profile;
  const grid = new CollisionGrid();
  m.solids.forEach((s, i) => grid.add(s.ring, s.holes, s.bottom, s.top, i));

  it('a walker on any step cannot push through either side wall', () => {
    const half = p.width / 2, r = 0.35;
    let checked = 0;
    for (let s = 0.2; s < p.length; s += 0.2) for (const side of [-1, 1]) {
      // standing on the step, centre pushed 0.3 m into the wall strip
      const z = p.toZone(s, side * (half + 0.3));
      const pos = { x: z[0], z: z[1] };
      grid.resolveCircle(pos, r, p.heightAtS(s));
      const [ls, lt] = p.toLocal(pos.x, pos.z);
      // being pushed out past the bottom / top END of the wall is fine; ending up in or beyond the wall is not
      if (ls > -r && ls < p.length + r) expect(Math.abs(lt), `s=${s.toFixed(1)} side=${side}`).toBeLessThanOrEqual(half - r + 0.02);
      else expect(ls < 0 ? s : p.length - s).toBeLessThan(1.5);
      checked++;
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('every wall prism reaches at least the coping over its whole length and never dips under the steps', () => {
    for (let s = 0.05; s < p.length; s += 0.25) for (const side of [-1, 1]) {
      const z = p.toZone(s, side * (p.width / 2 + p.wallThickness / 2));
      const [ls, lt] = p.toLocal(z[0], z[1]);
      const hit = m.solids.filter((sd) => {
        const xs = sd.ring.map((q) => p.toLocal(q[0], q[1]));
        const s0 = Math.min(...xs.map((q) => q[0])), s1 = Math.max(...xs.map((q) => q[0]));
        const t0 = Math.min(...xs.map((q) => q[1])), t1 = Math.max(...xs.map((q) => q[1]));
        return ls >= s0 - 1e-6 && ls <= s1 + 1e-6 && lt >= t0 && lt <= t1;
      });
      expect(hit.length).toBeGreaterThan(0);
      const top = Math.max(...hit.map((h) => h.top)), bottom = Math.min(...hit.map((h) => h.bottom));
      expect(top).toBeGreaterThanOrEqual(p.surfaceAt(z[0], z[1])! - 1e-6); // wall-top surface
      expect(top).toBeGreaterThan(p.heightAtS(s) + 0.5);
      expect(top).toBeLessThan(p.heightAtS(s) + 2.0);                      // no absurd invisible wall
      expect(bottom).toBeLessThan(p.heightAtS(s) - 1);
    }
  });

  it('with carveGround applied, walking on or off the stair anywhere across its width never needs a step above 0.35 m', () => {
    const hf = uclaTerrain();
    const ground = (x: number, z: number): number => m.surfaceAt!(x, z) ?? m.carveGround(x, z, hf.heightAt(x, z));
    for (const t of [-10.5, -6, 0, 6, 10.5]) {
      let prev = ground(...p.toZone(-8, t));
      for (let s = -8; s <= p.length + 8; s += 0.1) {
        const h = ground(...p.toZone(s, t));
        expect(Math.abs(h - prev), `s=${s.toFixed(1)} t=${t}`).toBeLessThanOrEqual(0.35);
        prev = h;
      }
    }
  });
});

describe('Janss Steps: degenerate input', () => {
  it('a collapsed / NaN POI line or non-finite terrain falls back to the built-in geometry with a finite nominal rise', () => {
    for (const line of [[[5, 5], [5, 5]], [[NaN, 0], [10, 0]], []] as XZ[][]) {
      const m = createJanssSteps({ quality: 'phone', buildings: [], pois: [poi(JANSS_POI_ID, { kind: 'stairs', line })] });
      expect(m.profile.length).toBeCloseTo(61.7, 1);
      expect(m.profile.riser).toBeGreaterThan(0.12);
      expect(m.profile.riser).toBeLessThan(0.2);
      contractIsFinite(m);
      m.dispose();
    }
    for (const g of [() => NaN, (x: number) => (x > 70 ? NaN : x * 0.2)]) {
      const m = createJanssSteps({ quality: 'phone', buildings: [], pois: [], groundAt: g });
      contractIsFinite(m);
      expect(Number.isFinite(m.profile.riser)).toBe(true);
      expect(Number.isFinite(m.surfaceAt!(70, -132.2)!)).toBe(true);
      expect(Number.isFinite(m.carveGround(70, -120, 3))).toBe(true);
      m.dispose();
    }
  });

  it('flat, downhill and more-flights-than-steps lines give a finite, monotonic profile that reaches the top', () => {
    const cases: [XZ[], (x: number) => number, { stepCount?: number }, number][] = [
      [[[0, 0], [10, 0]], () => 2, {}, 2],
      [[[0, 0], [4, 0], [6, 0], [10, 0]], (x) => -x, {}, -10],
      [[[0, 0], [2, 0], [4, 0], [6, 0], [8, 0], [10, 0]], (x) => x, { stepCount: 2 }, 10],
    ];
    for (const [line, ground, opts, topY] of cases) {
      const pr = buildJanssProfile(line, ground, opts);
      expect(pr.sections.reduce((a, s) => a + s.steps, 0)).toBe(pr.stepCount);
      const dir = Math.sign(topY - pr.heightAtS(0));
      let prev = pr.heightAtS(0);
      for (let s = 0; s <= 10; s += 0.05) { const h = pr.heightAtS(s); expect(Number.isFinite(h)).toBe(true); expect((h - prev) * dir).toBeGreaterThanOrEqual(-1e-9); prev = h; }
      expect(pr.heightAtS(10)).toBeCloseTo(topY, 9);
    }
  });

  it('apportion shares steps exactly, every flight gets at least one, zero weights still sum', () => {
    expect(apportion(87, [5, 4.7, 3.7])).toEqual([32, 31, 24]);
    expect(apportion(3, [100, 1, 1])).toEqual([1, 1, 1]);
    expect(apportion(10, [0, 0, 0]).reduce((a, b) => a + b, 0)).toBe(10);
  });

  it('garbage options are clamped (no NaN, at least one step, positive width)', () => {
    for (const o of [{ stepCount: 0 }, { stepCount: NaN }, { width: NaN }, { wallThickness: -1 }, { blend: 0 }, { wallHeight: Infinity }]) {
      const pr = buildJanssProfile([[0, 0], [10, 0]], (x) => x, o);
      expect(pr.stepCount).toBeGreaterThanOrEqual(1);
      expect(pr.width).toBeGreaterThan(0);
      expect(pr.wallThickness).toBeGreaterThan(0);
      for (const v of [pr.riser, pr.heightAtS(5), pr.rampAtS(5), pr.surfaceAt(5, 0)!, pr.carveGround(5, 3, 1), pr.carveGround(5, 0.5 * pr.width + 2, 1), pr.wallHeight]) expect(Number.isFinite(v)).toBe(true);
    }
    const m = createJanssSteps({ quality: 'phone', buildings: [], pois: [] }, { stepCount: 3, width: 4 });
    expect(m.stepCount).toBe(3);
    contractIsFinite(m);
    m.dispose();
  });
});

describe('fountains: degenerate input and animation', () => {
  it('usableFountainRing rejects collapsed / tiny / NaN rings, and both fountains then fall back to the real outline', () => {
    const badRings: XZ[][] = [[[0, 0], [0, 0], [0, 0]], [[0, 0], [1, 0], [0, 1]], [[0, 0], [1, 0], [2, 0], [3, 0]], [[NaN, 0], [5, 0], [0, 5]], []];
    expect(usableFountainRing(undefined)).toBe(false);
    for (const id of [INVERTED_POI_ID, SHAPIRO_POI_ID]) expect(usableFountainRing(uclaPois().find((q) => q.id === id)!.ring)).toBe(true);
    for (const ring of badRings) {
      expect(usableFountainRing(ring)).toBe(false);
      const inv = createInvertedFountain({ quality: 'phone', buildings: [], pois: [poi(INVERTED_POI_ID, { ring })] });
      expect(inv.geom.rOuter).toBeCloseTo(7.62, 1);
      contractIsFinite(inv);
      inv.dispose();
      const sh = createShapiroFountain({ quality: 'desktop', buildings: [], pois: [poi(SHAPIRO_POI_ID, { ring })] });
      expect(sh.geom.basin.r).toBeCloseTo(4.77, 1);
      contractIsFinite(sh);
      sh.dispose();
    }
  });

  it('update() writes the time uniforms in place, wrapped to 3600 s and finite for huge / negative / non-finite input', () => {
    const timeMats = (m: LandmarkModel): THREE.ShaderMaterial[] => {
      const out: THREE.ShaderMaterial[] = [];
      m.group.traverse((o) => { const mt = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined; if (mt?.uniforms?.uTime) out.push(mt); });
      return out;
    };
    for (const f of [createInvertedFountain, createShapiroFountain] as const) {
      const m = f(input('desktop'));
      const mats = timeMats(m);
      expect(mats.length).toBeGreaterThanOrEqual(3);
      for (const [dt, t] of [[1e9, 1e9], [-1, -5], [NaN, NaN], [0.016, Infinity], [0.016, 3600.01]] as const) {
        m.update!(dt, t);
        for (const mt of mats) expect(Math.abs(mt.uniforms.uTime!.value as number)).toBeLessThanOrEqual(3600); // NaN fails too
      }
      m.update!(0.016, 12.5);
      expect(timeMats(m)).toEqual(mats); // same material objects, no reallocation
      for (const mt of mats) expect(mt.uniforms.uTime!.value).toBe(12.5);
      m.dispose();
    }
  });

  it('water shaders stay stable over long sessions (regressions: lattice precision, time-scaled noise frequency)', () => {
    for (const v of ['inward', 'fall', 'pool', 'basin', 'strip'] as const) {
      const mat = createWaterMaterial(v);
      // the hash wraps its lattice, so float32 precision does not depend on uTime
      expect(mat.fragmentShader).toMatch(/float hash21\(vec2 p\) \{[^}]*p = mod\(p, 289\.0\);/);
      // time may only TRANSLATE noise coordinates: a noise argument of the form dir * (… t …) scales the
      // tangential frequency with time (the inward sheet used to turn into static after a minute or two)
      expect(mat.fragmentShader).not.toMatch(/vnoise\(\s*dir \* \([^;]*\bt\b/);
      expect(mat.fragmentShader).not.toMatch(/vnoise\(\s*vPos\.xz \* \([^;]*\bt\b/);
      mat.dispose();
    }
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

  it('is pure, order-independent, keeps ids / plaque text, and only ever shrinks', () => {
    const before = JSON.stringify(raw);
    const rev = arrangeSculptures([...raw].reverse());
    expect(JSON.stringify(raw)).toBe(before);
    const byId = new Map(rev.map((s) => [s.id, s]));
    arranged.forEach((s, i) => {
      expect(s).toEqual(byId.get(s.id));
      const r = raw[i]!;
      expect(s.id).toBe(r.id); expect(s.plaqueText).toBe(r.plaqueText); expect(s.form).toBe(r.form); expect(s.material).toBe(r.material);
      expect(s.radius).toBeLessThanOrEqual(r.radius); expect(s.radius).toBeGreaterThanOrEqual(r.radius * 0.39);
      expect(s.plinth.width).toBeLessThanOrEqual(r.plinth.width); expect(s.height).toBeLessThanOrEqual(r.height);
    });
    expect(arrangeSculptures([])).toEqual([]);
  });

  it('coincident pieces and non-finite positions do not break the garden', () => {
    const twin = [0, 1, 2].map((i) => ({ ...art[0]!, id: `node/twin${i}`, pos: [10, 10] as XZ }));
    const bad = { ...art[1]!, id: 'node/bad', pos: [NaN, 3] as XZ };
    const m = createSculptureGarden({ quality: 'phone', buildings: [], pois: [...twin, bad], groundAt: () => NaN });
    expect(m.specs).toHaveLength(3);
    contractIsFinite(m);
    m.dispose();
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

const BUDGET: Record<string, { tris: Record<QualityPreset, number>; calls: number }> = {
  'janss-steps': { tris: { phone: 1800, laptop: 4500, desktop: 7000 }, calls: 3 },
  'inverted-fountain': { tris: { phone: 6500, laptop: 16000, desktop: 30000 }, calls: 7 },
  'shapiro-fountain': { tris: { phone: 2500, laptop: 4500, desktop: 7000 }, calls: 6 },
  'bruin-bear': { tris: { phone: 1800, laptop: 2600, desktop: 3600 }, calls: 2 },
  'sculptures': { tris: { phone: 14000, laptop: 24000, desktop: 36000 }, calls: 3 },
};
function drawCalls(g: THREE.Object3D): number {
  let n = 0;
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) n++; });
  return n;
}

describe('all factories', () => {
  it('real data on every preset: finite contract within triangle / draw-call budget, idempotent dispose; empty or non-finite input still finite', () => {
    const ids = new Set<string>();
    for (const f of OUTDOOR_LANDMARK_FACTORIES) for (const q of QUALITIES) {
      const m = f(input(q)) as LandmarkModel & { triangles: number };
      ids.add(m.id);
      const b = BUDGET[m.id]!;
      expect(m.triangles, `${m.id} ${q}`).toBeLessThan(b.tris[q]);
      expect(drawCalls(m.group), `${m.id} ${q}`).toBeLessThanOrEqual(b.calls);
      expect(drawCalls(m.lowGroup), `${m.id} ${q}`).toBe(1);
      expect(m.replaces).toEqual([]);
      contractIsFinite(m);
      m.update?.(0, 0);
      m.dispose();
      m.dispose();
      for (const groundAt of [undefined, () => NaN]) {
        const e = f({ quality: q, buildings: [], pois: [], groundAt });
        contractIsFinite(e);
        e.dispose();
      }
    }
    expect(ids).toEqual(new Set(Object.keys(BUDGET)));
  });

  it('every solid top can be stood on: surfaceAt at the centre of each solid is not below its top (Shapiro, bear)', () => {
    for (const f of [createShapiroFountain, createBruinBear] as const) {
      const m = f(input('laptop'));
      expect(m.solids.length).toBeGreaterThan(0);
      for (const s of m.solids) {
        let cx = 0, cz = 0;
        for (const p of s.ring) { cx += p[0]; cz += p[1]; }
        const h = m.surfaceAt!(cx / s.ring.length, cz / s.ring.length);
        expect(h).toBeDefined();
        expect(h!).toBeGreaterThanOrEqual(s.top - 1e-6);
      }
      m.dispose();
    }
  });

  it('building twice gives identical geometry (fountain stones and jets, sculpture garden)', () => {
    const geom = (m: LandmarkModel, name?: string): number[] => {
      const o = (name ? m.group.getObjectByName(name) : m.group.children[0]) as THREE.Mesh | THREE.InstancedMesh;
      const im = o as THREE.InstancedMesh;
      return im.isInstancedMesh ? [...im.instanceMatrix.array, ...im.instanceColor!.array] : Array.from(o.geometry.getAttribute('position').array);
    };
    for (const [f, name] of [[createInvertedFountain, 'inverted-stones'], [createShapiroFountain, 'shapiro-jets'], [createSculptureGarden, undefined]] as const) {
      const a = f(input('laptop')), b = f(input('laptop'));
      const ga = geom(a, name), gb = geom(b, name);
      expect(ga.length).toBeGreaterThan(0);
      expect(ga).toEqual(gb);
      a.dispose(); b.dispose();
    }
  });
});
