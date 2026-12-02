// The ground under the venue models (world/apron.ts, world/covered.ts model floors) on the real data: the terrain
// is level with the model's base inside its apron and never above it, and the ground layers draw nothing of their
// own under a model's floor.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../../shared/types.ts';
import { levelApron, levelLandmarkAprons, modelFloorRings } from '../../src/world/apron.ts';
import { FLOOR_RECTS, MAX_FLOOR_MODELS, modelFloorAt, modelFloorRects, modelFloorUniforms, ringRects, setModelFloors } from '../../src/world/covered.ts';
import { loadZoneLandmarks, LANDMARKS, pointInRing, ringOutside } from '../../src/world/landmarks.ts';
import { Terrain, type TerrainMeta } from '../../src/world/terrain.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

const WORLD = new URL('../../public/world/', import.meta.url);
const text = (name: string): string => new TextDecoder().decode(readFileSync(new URL(name, WORLD) as unknown as string));
const zone = JSON.parse(text('ucla.json')) as Zone;
const meta = JSON.parse(text('ucla.terrain.json')) as TerrainMeta;
function heights(): Float32Array {
  const bytes = readFileSync(new URL(meta.file, WORLD) as unknown as string);
  const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const h = new Float32Array(raw.length);
  for (let k = 0; k < raw.length; k++) h[k] = raw[k] * meta.scale;
  return h;
}
const lm = (slug: string) => LANDMARKS.find((l) => l.slug === slug)!;

describe('apron levelling', () => {
  it('levels inside, only ever lowers outside, eases back over the skirt', () => {
    // 3 m grid, ground sloping up to the east (0.1 m per m), apron = a 12 x 12 m square in the middle
    const g = { x0: 0, z0: 0, cell: 3, nx: 21, nz: 21 }, h = new Float32Array(g.nx * g.nz);
    for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) h[j * g.nx + i] = i * 0.3;
    const before = h.slice(), ring: [number, number][] = [[24.5, 24.5], [36.5, 24.5], [36.5, 36.5], [24.5, 36.5]], level = 3;
    const r = levelApron(h, g, ring, level, 6);
    const t = new Terrain({ zone: 't', file: '', cell: 3, x0: 0, z0: 0, nx: g.nx, nz: g.nz, h0: 0, scale: 1, bases: {} }, h);
    for (let x = 24.6; x < 36.5; x += 0.7) for (let z = 24.6; z < 36.5; z += 0.7) expect(t.heightAt(x, z)).toBeLessThanOrEqual(level + 1e-6);
    expect(t.heightAt(30, 30)).toBeCloseTo(level, 6);          // well inside: exactly level
    expect(r.inside).toBe(16);
    for (let k = 0; k < h.length; k++) {
      const i = k % g.nx, j = Math.floor(k / g.nx), inside = pointInRing(ring, i * 3, j * 3);
      if (!inside) expect(h[k]).toBeLessThanOrEqual(before[k] + 1e-6);                  // never raised outside
      if (!inside && before[k] < level) expect(h[k]).toBe(before[k]);                   // lower ground beside it is left alone
      if (ringOutside(ring, i * 3, j * 3) > 3 + 6) expect(h[k]).toBe(before[k]);        // beyond cell + skirt: untouched
    }
    expect(r.lowered).toBeGreaterThan(0);
    // east of the apron the ground climbs back monotonically
    expect(t.heightAt(40, 30)).toBeGreaterThanOrEqual(level);
    expect(t.heightAt(48, 30)).toBeCloseTo(before[10 * g.nx + 16], 6);
  });

  it('UCLA: Wallis Annenberg and Pauley stand on level ground; nothing pokes through a floor or buries the plaza', () => {
    const raw = heights(), h = raw.slice();
    const done = levelLandmarkAprons('ucla', h, meta, meta.bases);
    expect(done.map((d) => d.slug).sort()).toEqual(['pauley_pavilion', 'wallis_annenberg_stadium']);
    const before = new Terrain(meta, raw), after = new Terrain(meta, h);
    for (const d of done) {
      const l = lm(d.slug), ring = l.apron!, base = meta.bases[l.buildingId];
      console.log(`[apron] ${d.slug}: level ${d.level}; ${d.moved}/${d.inside} nodes moved, ${d.lowered} lowered beside it, max -${d.maxDrop.toFixed(2)} / +${d.maxRise.toFixed(2)} m`);
      expect(d.level).toBe(base);
      let worstBefore = -Infinity, n = 0, deep = 0;
      const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
      for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.9) for (let z = Math.min(...zs); z <= Math.max(...zs); z += 0.9) {
        if (!pointInRing(ring, x, z)) continue;
        n++;
        worstBefore = Math.max(worstBefore, before.heightAt(x, z) - base);
        const t = after.heightAt(x, z) - base;
        expect(t, `${d.slug} at ${x.toFixed(1)}, ${z.toFixed(1)}`).toBeLessThanOrEqual(1e-4);
        // the model's floor (where it has one) is above the ground
        const floor = l.groundAt(x, z);
        if (floor !== null) expect(floor).toBeGreaterThan(t);
        if (t < -0.02) deep++;
      }
      console.log(`[apron] ${d.slug}: terrain was up to ${worstBefore.toFixed(2)} m above the base inside the apron; now <= 0 at all ${n} samples (${deep} at an edge lower outside)`);
      expect(n).toBeGreaterThan(5000);
      // only the rim (cells whose other corners are lower ground outside) is below the level
      expect(deep / n).toBeLessThan(0.12);
    }
    // Wallis: the north-east corner that poked 0.6 m through the floor
    expect(before.heightAt(-92.2, -236.4) - 2.5).toBeGreaterThan(0.5);
    expect(after.heightAt(-92.2, -236.4)).toBeCloseTo(2.5, 3);
    // Pauley: the plaza in front of the north entrance and at the statue
    expect(after.heightAt(-258.6, 10)).toBeCloseTo(-1.42, 3);
    expect(after.heightAt(-277.5, 11.1)).toBeCloseTo(-1.42, 3);
    // far from both nothing changed
    expect(after.heightAt(168, -150)).toBe(before.heightAt(168, -150));
  });
});

describe('model floors', () => {
  it('a ring as rectangles: exact for axis-aligned outlines, merged down to the budget', () => {
    const L: [number, number][] = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
    expect(ringRects(L)).toEqual([[0, 10, 0, 4], [0, 4, 4, 10]]);
    expect(ringRects(L, 1)).toEqual([[0, 10, 0, 10]]);
    expect(ringRects([[0, 0], [1, 1]])).toEqual([]);
    const circle = Array.from({ length: 40 }, (_, i) => [Math.cos((i / 40) * Math.PI * 2) * 50, Math.sin((i / 40) * Math.PI * 2) * 50] as [number, number]);
    const rects = ringRects(circle);
    expect(rects.length).toBe(FLOOR_RECTS);
    // covers the circle; overshoots it by less than a quarter of its area
    for (const p of circle) expect(rects.some((r) => p[0] >= r[0] - 1e-9 && p[0] <= r[1] + 1e-9 && p[1] >= r[2] - 1e-9 && p[1] <= r[3] + 1e-9)).toBe(true);
    const area = rects.reduce((s, r) => s + (r[1] - r[0]) * (r[3] - r[2]), 0);
    expect(area).toBeGreaterThan(Math.PI * 2500 * 0.98);
    expect(area).toBeLessThan(Math.PI * 2500 * 1.25);
  });

  it('UCLA: Drake (footprint), Wallis Annenberg and Pauley (aprons); the painted track and pitches under them are hidden', () => {
    const rings = modelFloorRings(zone);
    expect(rings.length).toBe(3);
    expect(rings.length).toBeLessThanOrEqual(MAX_FLOOR_MODELS);
    setModelFloors('ucla', rings);
    expect(modelFloorRects('ucla').length).toBeLessThanOrEqual(MAX_FLOOR_MODELS * FLOOR_RECTS);
    const u = modelFloorUniforms('ucla');
    expect(u.uFloorBox.value.length).toBe(MAX_FLOOR_MODELS * 4);
    expect(u.uFloorRect.value.length).toBe(MAX_FLOOR_MODELS * FLOOR_RECTS * 4);
    expect(modelFloorUniforms('nowhere').uFloorBox.value.slice(0, 4)).toEqual([1, 0, 1, 0]);
    // every point inside a ring is masked; the mask reaches little beyond the rings
    let inside = 0, over = 0;
    for (const ring of rings) {
      const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
      for (let x = Math.min(...xs) - 20; x <= Math.max(...xs) + 20; x += 1.3) for (let z = Math.min(...zs) - 20; z <= Math.max(...zs) + 20; z += 1.3) {
        const m = modelFloorAt('ucla', x, z);
        if (pointInRing(ring, x, z)) { inside++; expect(m, `${x.toFixed(1)}, ${z.toFixed(1)}`).toBe(true); }
        else if (m && !rings.some((r) => pointInRing(r, x, z))) { over++; expect(ringOutside(ring, x, z)).toBeLessThan(16); }
      }
    }
    console.log(`[model floors] ucla: ${modelFloorRects('ucla').length} rectangles for ${rings.length} models; ${inside} samples inside, ${over} masked outside an outline (${((over / inside) * 100).toFixed(1)} %)`);
    expect(over / inside).toBeLessThan(0.08);
    // the sites layer's features (the other pipeline's painted courts / fields / track)
    const sites = (JSON.parse(text('ucla.sites.json')) as { features: { kind: string; ring?: [number, number][]; sport?: string }[] }).features;
    const drake = zone.buildings.find((b) => b.id === 'way/665447306')!;
    const centre = (r: [number, number][]): [number, number] => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
    const inDrake = sites.filter((f) => f.ring && pointInRing(drake.footprint, ...centre(f.ring)));
    expect(inDrake.map((f) => f.kind).sort()).toEqual(['pitch', 'pitch', 'pitch', 'pitch', 'pitch', 'pitch', 'pitch', 'track', 'track', 'track', 'track', 'track']);
    for (const f of inDrake) for (const p of f.ring!) expect(modelFloorAt('ucla', p[0] + (centre(f.ring!)[0] - p[0]) * 0.02, p[1] + (centre(f.ring!)[1] - p[1]) * 0.02), `${f.kind} vertex ${p}`).toBe(true);
    // Wallis Annenberg's soccer pitch and Pauley's basketball court (mapped inside the building) too
    const hidden = sites.filter((f) => f.ring && modelFloorAt('ucla', ...centre(f.ring)));
    expect(hidden.length).toBe(14);
    expect(hidden.filter((f) => f.sport === 'soccer' || f.sport === 'basketball').length).toBeGreaterThanOrEqual(2);
    // not masked: the Intramural Field next to Drake, Bruin Walk north of Pauley's plaza, another zone
    expect(modelFloorAt('ucla', -266, -120)).toBe(false);
    expect(modelFloorAt('ucla', -258, 5)).toBe(false);
    expect(modelFloorAt('rosebowl', -393, -109)).toBe(false);
    // bed shrubs under the stadium floors are the ones Greenery.load drops
    const shrubs = (JSON.parse(text('ucla.shrubs.json')) as { trees: number[][] }).trees.filter((t) => modelFloorAt('ucla', t[0], t[1]));
    console.log(`[model floors] ucla: ${shrubs.length} bed shrubs stand under a model floor and are not planted`);
    expect(shrubs.length).toBeGreaterThan(10);
    expect(shrubs.length).toBeLessThan(80);
  });
});
