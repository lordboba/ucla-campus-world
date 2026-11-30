// Adversarial / edge-case tests for the outdoor landmarks: degenerate inputs, non-finite terrain,
// collision of the Janss side walls against the real CollisionGrid, shader-precision regression,
// sculpture row arrangement, determinism and double dispose.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Poi, XZ } from '../../../shared/types.ts';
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
import { finiteGround, rectRing } from '../../src/landmarks/_outdoor_util.ts';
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
      const feet = p.heightAtS(s);
      grid.resolveCircle(pos, r, feet);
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
      const hit = m.solids.filter((sd) => {
        const xs = sd.ring.map((q) => p.toLocal(q[0], q[1]));
        const s0 = Math.min(...xs.map((q) => q[0])), s1 = Math.max(...xs.map((q) => q[0]));
        const t0 = Math.min(...xs.map((q) => q[1])), t1 = Math.max(...xs.map((q) => q[1]));
        const [ls, lt] = p.toLocal(z[0], z[1]);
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
  it('a collapsed or NaN POI line falls back to the built-in geometry instead of throwing', () => {
    for (const line of [[[5, 5], [5, 5]], [[NaN, 0], [10, 0]], [[0, 0]], []] as XZ[][]) {
      const m = createJanssSteps({ quality: 'phone', buildings: [], pois: [poi(JANSS_POI_ID, { kind: 'stairs', line })] });
      expect(m.profile.length).toBeCloseTo(61.7, 1);
      contractIsFinite(m);
      m.dispose();
    }
  });

  it('non-finite terrain samples do not poison the model', () => {
    for (const g of [() => NaN, () => Infinity, (x: number) => (x > 70 ? NaN : x * 0.2)]) {
      const m = createJanssSteps({ quality: 'phone', buildings: [], pois: [], groundAt: g });
      contractIsFinite(m);
      expect(Number.isFinite(m.profile.riser)).toBe(true);
      expect(Number.isFinite(m.surfaceAt!(70, -132.2)!)).toBe(true);
      expect(Number.isFinite(m.carveGround(70, -120, 3))).toBe(true);
      m.dispose();
    }
  });

  it('flat and downhill terrain give a finite, monotonic profile', () => {
    const flat = buildJanssProfile([[0, 0], [10, 0]], () => 2);
    expect(flat.riser).toBe(0);
    for (let s = -1; s <= 11; s += 0.3) expect(flat.heightAtS(s)).toBe(2);
    const down = buildJanssProfile([[0, 0], [4, 0], [6, 0], [10, 0]], (x) => -x);
    let prev = Infinity;
    for (let s = 0; s <= 10; s += 0.05) { const h = down.heightAtS(s); expect(h).toBeLessThanOrEqual(prev + 1e-9); prev = h; }
    expect(down.heightAtS(10)).toBeCloseTo(-10, 9);
  });

  it('garbage options are clamped (no NaN, at least one step, positive width)', () => {
    for (const o of [{ stepCount: 0 }, { stepCount: NaN }, { stepCount: -5 }, { width: 0 }, { width: NaN }, { wallThickness: -1 }, { blend: 0 }, { wallHeight: Infinity }]) {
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

  it('more flights than steps still shares every step out and reaches the top', () => {
    const pr = buildJanssProfile([[0, 0], [2, 0], [4, 0], [6, 0], [8, 0], [10, 0]], (x) => x, { stepCount: 2 });
    expect(pr.sections.reduce((a, s) => a + s.steps, 0)).toBe(2);
    expect(pr.heightAtS(10)).toBeCloseTo(10, 9);
    let prev = -Infinity;
    for (let s = 0; s <= 10; s += 0.05) { const h = pr.heightAtS(s); expect(Number.isFinite(h)).toBe(true); expect(h).toBeGreaterThanOrEqual(prev); prev = h; }
  });
});

describe('fountains: degenerate input and animation edge cases', () => {
  const badRings: XZ[][] = [[[0, 0], [0, 0], [0, 0]], [[0, 0], [1, 0], [0, 1]], [[0, 0], [1, 0], [2, 0], [3, 0]], [[NaN, 0], [5, 0], [0, 5]], []];

  it('usableFountainRing rejects collapsed / tiny / NaN rings and accepts the real ones', () => {
    for (const r of badRings) expect(usableFountainRing(r)).toBe(false);
    expect(usableFountainRing(undefined)).toBe(false);
    for (const id of [INVERTED_POI_ID, SHAPIRO_POI_ID]) expect(usableFountainRing(uclaPois().find((q) => q.id === id)!.ring)).toBe(true);
  });

  it('bad POI rings fall back to the real outline (finite geometry, real size)', () => {
    for (const ring of badRings) {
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

  it('non-finite terrain gives a finite base', () => {
    for (const f of [createInvertedFountain, createShapiroFountain, createBruinBear] as const) {
      const m = f({ quality: 'laptop', buildings: [], pois: [], groundAt: () => NaN });
      expect(Number.isFinite(m.baseY)).toBe(true);
      contractIsFinite(m);
      m.dispose();
    }
    expect(finiteGround(undefined)).toBeUndefined();
    expect(finiteGround(() => NaN, 7)!(0, 0)).toBe(7);
  });

  it('update() keeps every time uniform finite for zero, huge, negative and non-finite dt / time', () => {
    for (const f of [createInvertedFountain, createShapiroFountain] as const) {
      const m = f(input('desktop'));
      const times: number[] = [];
      const read = (): void => {
        times.length = 0;
        m.group.traverse((o) => { const u = ((o as THREE.Mesh).material as THREE.ShaderMaterial | undefined)?.uniforms?.uTime; if (u) times.push(u.value as number); });
      };
      for (const [dt, t] of [[0, 0], [1e9, 1e9], [-1, -5], [NaN, NaN], [0.016, Infinity], [0.016, 3599.99], [0.016, 3600.01]] as const) {
        m.update!(dt, t);
        read();
        expect(times.length).toBeGreaterThanOrEqual(3);
        for (const v of times) { expect(Number.isFinite(v)).toBe(true); expect(Math.abs(v)).toBeLessThanOrEqual(3600); }
      }
      m.update!(0.016, 12.5); read();
      for (const v of times) expect(v).toBe(12.5);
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

  it('building twice gives identical stones and geometry (deterministic)', () => {
    const a = createInvertedFountain(input('laptop')), b = createInvertedFountain(input('laptop'));
    const sa = a.group.getObjectByName('inverted-stones') as THREE.InstancedMesh, sb = b.group.getObjectByName('inverted-stones') as THREE.InstancedMesh;
    expect(Array.from(sa.instanceMatrix.array)).toEqual(Array.from(sb.instanceMatrix.array));
    expect(Array.from(sa.instanceColor!.array)).toEqual(Array.from(sb.instanceColor!.array));
    a.dispose(); b.dispose();
    const c = createShapiroFountain(input('laptop')), d = createShapiroFountain(input('laptop'));
    const pc = (c.group.getObjectByName('shapiro-jets') as THREE.Mesh).geometry.getAttribute('position'), pd = (d.group.getObjectByName('shapiro-jets') as THREE.Mesh).geometry.getAttribute('position');
    expect(Array.from(pc.array)).toEqual(Array.from(pd.array));
    c.dispose(); d.dispose();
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

  it('no two arranged plinths overlap', () => {
    const count = (list: typeof arranged): number => {
      let n = 0;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (rectsOverlap(plinth(list[i]!), plinth(list[j]!))) n++;
      return n;
    };
    expect(count(arranged)).toBe(0);
  });

  it('reliefs standing in a row share one yaw and stand side by side along the row', () => {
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

  it('the garden renders the arranged specs and its solids match the plinths', () => {
    const m = createSculptureGarden(input('phone'));
    expect(m.specs).toEqual(arranged.filter((s) => s.id !== BRUIN_BEAR_POI_ID));
    m.specs.forEach((s, i) => {
      const ring = m.solids[i]!.ring;
      const want = plinth(s);
      for (let k = 0; k < 4; k++) { expect(ring[k]![0]).toBeCloseTo(want[k]![0], 6); expect(ring[k]![1]).toBeCloseTo(want[k]![1], 6); }
    });
    m.dispose();
  });
});

describe('all factories', () => {
  it('real data: finite geometry on every preset, dispose is idempotent, empty input works', () => {
    for (const q of QUALITIES) for (const f of OUTDOOR_LANDMARK_FACTORIES) {
      const m = f(input(q));
      contractIsFinite(m);
      m.update?.(0, 0);
      m.dispose();
      expect(() => m.dispose()).not.toThrow();
      const e = f({ quality: q, buildings: [], pois: [] });
      contractIsFinite(e);
      e.dispose();
    }
  });

  it('every solid top can be stood on or is out of reach: surfaceAt at the centre of each solid is not below its top (fountains, bear)', () => {
    for (const f of [createShapiroFountain, createBruinBear] as const) {
      const m = f(input('laptop'));
      for (const s of m.solids) {
        let cx = 0, cz = 0;
        for (const p of s.ring) { cx += p[0]; cz += p[1]; }
        cx /= s.ring.length; cz /= s.ring.length;
        const h = m.surfaceAt!(cx, cz);
        expect(h).toBeDefined();
        expect(h!).toBeGreaterThanOrEqual(s.top - 1e-6);
      }
      m.dispose();
    }
  });
});
