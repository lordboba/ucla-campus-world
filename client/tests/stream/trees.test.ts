import { describe, expect, it } from 'vitest';
import type { Zone } from '../../../shared/types.ts';
import { distSqToSegment, pointInRing } from '../../src/stream/geom2d.ts';
import { TREE_SPECIES_COUNT, TreeExclusion, scatterTrees, treeScatterPreset, treesByChunk, type TreeSet } from '../../src/stream/treeScatter.ts';
import { TREE_FRAME, treeModels } from '../../src/stream/treeSpecies.ts';
import { chunkKeyAt } from '../../src/stream/chunks.ts';
import { uclaHeightfield, uclaZone } from './_data.ts';

const zone = uclaZone();
const exclusion = new TreeExclusion(zone);
const sets = {
  phone: scatterTrees(zone, treeScatterPreset('phone'), exclusion),
  laptop: scatterTrees(zone, treeScatterPreset('laptop'), exclusion),
  desktop: scatterTrees(zone, treeScatterPreset('desktop'), exclusion),
};
const keys = (s: TreeSet): string[] => Array.from({ length: s.count }, (_, i) => `${s.position[i * 3].toFixed(2)},${s.position[i * 3 + 2].toFixed(2)}`);

describe('tree scatter on the real ucla zone', () => {
  it('is deterministic, independent of the order of the areas in the file, but dependent on the seed', () => {
    const again = scatterTrees(zone, treeScatterPreset('laptop'));
    for (const f of ['position', 'species', 'height', 'yaw'] as const) expect(Array.from(again[f])).toEqual(Array.from(sets.laptop[f]));
    const shuffled: Zone = { ...zone, areas: [...zone.areas].reverse() };
    expect(keys(scatterTrees(shuffled, treeScatterPreset('laptop')))).toEqual(keys(sets.laptop));
    const reseeded = scatterTrees(zone, { ...treeScatterPreset('laptop'), seed: 7 }, exclusion);
    expect(keys(reseeded)).not.toEqual(keys(sets.laptop));
  });

  it('keeps the mapped trees, adds scatter per preset density within the cap, lower presets are subsets; nonsense options stay finite', () => {
    for (const p of ['phone', 'laptop', 'desktop'] as const) {
      const s = sets[p], o = treeScatterPreset(p);
      let mapped = 0;
      for (let i = 0; i < s.count; i++) mapped += s.mapped[i];
      expect(mapped).toBeGreaterThan(200);
      expect(mapped).toBeLessThanOrEqual(zone.trees.length);
      expect(s.count).toBeLessThanOrEqual(o.maxTrees);
      expect(s.count).toBeGreaterThan(mapped + 100);
    }
    expect(sets.phone.count).toBeLessThan(sets.laptop.count);
    expect(sets.laptop.count).toBeLessThan(sets.desktop.count);
    expect(scatterTrees(zone, { ...treeScatterPreset('desktop'), maxTrees: 300 }, exclusion).count).toBe(300);
    expect(scatterTrees(zone, { ...treeScatterPreset('desktop'), maxTrees: 0 }, exclusion).count).toBe(0);
    // lower presets are subsets of higher ones (no tree moves when the quality changes)
    const lap = new Set(keys(sets.laptop)), desk = new Set(keys(sets.desktop));
    for (const k of keys(sets.phone)) expect(lap.has(k)).toBe(true);
    for (const k of keys(sets.laptop)) expect(desk.has(k)).toBe(true);
    // empty zones and nonsense options yield a finite, capped scatter
    const emptyZone: Pick<Zone, 'id' | 'buildings' | 'roads' | 'paths' | 'areas' | 'trees'> = { id: 'e' as Zone['id'], buildings: [], roads: [], paths: [], areas: [], trees: [] };
    expect(scatterTrees(emptyZone, treeScatterPreset('laptop')).count).toBe(0);
    for (const o of [
      { forestArea: NaN, grassArea: -1, maxPerForest: NaN, maxPerGrass: Infinity, maxTrees: 400, minSpacing: NaN },
      { forestArea: 50, grassArea: 500, maxPerForest: 50, maxPerGrass: 50, maxTrees: NaN, minSpacing: 3, seed: NaN },
    ]) {
      const s = scatterTrees(zone, o);
      expect(s.count).toBeLessThanOrEqual(500);
      for (const v of s.position) expect(Number.isFinite(v)).toBe(true);
      for (const v of s.height) expect(v).toBeGreaterThan(1);
    }
  });

  it('never puts a tree in a building, on a road or path, or in water / pitches / parking', () => {
    const s = sets.desktop;
    const blocking = zone.areas.filter((a) => ['water', 'pitch', 'track', 'parking', 'plaza', 'sand'].includes(a.kind));
    for (let i = 0; i < s.count; i++) {
      const x = s.position[i * 3], z = s.position[i * 3 + 2];
      for (const b of zone.buildings) {
        if (pointInRing(x, z, b.footprint) && !(b.holes ?? []).some((h) => pointInRing(x, z, h))) throw new Error(`tree ${i} inside ${b.id}`);
      }
      for (const r of zone.roads) for (let k = 1; k < r.points.length; k++) {
        const d = Math.sqrt(distSqToSegment(x, z, r.points[k - 1][0], r.points[k - 1][1], r.points[k][0], r.points[k][1]));
        if (d < r.width / 2 + 1.5 - 1e-6) throw new Error(`tree ${i} on road ${r.id} (${d.toFixed(2)} m)`);
      }
      for (const p of zone.paths) for (let k = 1; k < p.points.length; k++) {
        const d = Math.sqrt(distSqToSegment(x, z, p.points[k - 1][0], p.points[k - 1][1], p.points[k][0], p.points[k][1]));
        if (d < p.width / 2 + 0.8 - 1e-6) throw new Error(`tree ${i} on path ${p.id}`);
      }
      for (const a of blocking) if (pointInRing(x, z, a.ring)) throw new Error(`tree ${i} in ${a.kind} ${a.id}`);
    }
  });

  it('scatters only inside forest / grass areas, 3 m apart, using all four species at plausible sizes', () => {
    const s = sets.desktop;
    const green = zone.areas.filter((a) => a.kind === 'forest' || a.kind === 'grass').sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const groups = new Map<string, [number, number][]>();
    const mapped: [number, number][] = [];
    for (let i = 0; i < s.count; i++) {
      const x = s.position[i * 3], z = s.position[i * 3 + 2];
      if (s.mapped[i]) { mapped.push([x, z]); continue; }
      const owner = green.find((a) => pointInRing(x, z, a.ring));
      if (!owner) throw new Error(`scattered tree ${i} outside every forest / grass area`);
      const g = groups.get(owner.id);
      if (g) g.push([x, z]); else groups.set(owner.id, [[x, z]]);
    }
    expect(groups.size).toBeGreaterThan(40);
    let minD = Infinity, minM = Infinity;
    for (const pts of groups.values()) {
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) minD = Math.min(minD, Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]));
        for (const m of mapped) minM = Math.min(minM, Math.hypot(pts[i][0] - m[0], pts[i][1] - m[1]));
      }
    }
    expect(minD).toBeGreaterThanOrEqual(3 - 1e-3);
    expect(minM).toBeGreaterThanOrEqual(3 - 1e-3);
    // all four species with plausible sizes; broadleaf dominates
    const count = new Array<number>(TREE_SPECIES_COUNT).fill(0);
    for (let i = 0; i < s.count; i++) {
      count[s.species[i]]++;
      expect(s.height[i]).toBeGreaterThanOrEqual(6);
      expect(s.height[i]).toBeLessThanOrEqual(19);
      expect(s.spread[i]).toBeGreaterThan(0.8);
      expect(s.spread[i]).toBeLessThan(1.25);
      expect(s.rand[i]).toBeGreaterThanOrEqual(0);
      expect(s.rand[i]).toBeLessThan(1);
    }
    for (const c of count) expect(c).toBeGreaterThan(s.count * 0.06);
    expect(count[0]).toBe(Math.max(...count)); // broadleaf dominates
  });

  it('stands every tree on the terrain (groundAt)', () => {
    const hf = uclaHeightfield();
    const s = scatterTrees(zone, { ...treeScatterPreset('phone'), groundAt: (x, z) => hf.heightAt(x, z) }, exclusion);
    let nonZero = 0;
    for (let i = 0; i < s.count; i++) {
      const y = s.position[i * 3 + 1];
      expect(y).toBeCloseTo(hf.heightAt(s.position[i * 3], s.position[i * 3 + 2]), 3);
      if (Math.abs(y) > 0.5) nonZero++;
    }
    expect(nonZero).toBeGreaterThan(s.count / 2);
    // a broken sampler falls back to y = 0 instead of NaN
    const broken = scatterTrees(zone, { ...treeScatterPreset('phone'), groundAt: () => NaN }, exclusion);
    for (let i = 0; i < broken.count; i++) expect(broken.position[i * 3 + 1]).toBe(0);
  });

  it('buckets every tree into exactly one 128 m chunk', () => {
    const by = treesByChunk(sets.laptop);
    let n = 0;
    for (const [key, list] of by) {
      n += list.length;
      for (const i of list) expect(chunkKeyAt(sets.laptop.position[i * 3], sets.laptop.position[i * 3 + 2])).toBe(key);
    }
    expect(n).toBe(sets.laptop.count);
  });

  it('TreeExclusion blocks footprints with their margin and leaves open lawn free', () => {
    const z: Pick<Zone, 'buildings' | 'roads' | 'paths' | 'areas'> = {
      buildings: [{ id: 'b', kind: 'yes', footprint: [[0, 0], [0, 10], [10, 10], [10, 0]], height: 5, levels: 1, centroid: [5, 5], entrances: [] }],
      roads: [{ id: 'r', kind: 'residential', width: 6, points: [[-50, 30], [50, 30]] }],
      paths: [{ id: 'p', kind: 'footway', width: 2, points: [[-50, -20], [50, -20]] }],
      areas: [{ id: 'w', kind: 'water', ring: [[30, 0], [30, 10], [40, 10], [40, 0]] }],
    };
    const ex = new TreeExclusion(z);
    expect(ex.blocked(5, 5)).toBe(true);
    expect(ex.blocked(-1, 5)).toBe(true);     // within 1.5 m of the wall
    expect(ex.blocked(-2, 5)).toBe(false);
    expect(ex.blocked(0, 34)).toBe(true);     // half width 3 + 1.5
    expect(ex.blocked(0, 35)).toBe(false);
    expect(ex.blocked(0, -21.5)).toBe(true);  // half width 1 + 0.8
    expect(ex.blocked(0, -22)).toBe(false);
    expect(ex.blocked(35, 5)).toBe(true);
    expect(ex.blocked(20, 5)).toBe(false);
  });
});

describe('tree species models', () => {
  const models = treeModels();
  it('four low-poly species within the unit frame; crowns sway, roots do not; jacaranda purple, others green', () => {
    expect(models.length).toBe(TREE_SPECIES_COUNT);
    models.forEach((m, sp) => {
      expect(m.species).toBe(sp);
      expect(m.triangleCount).toBeGreaterThan(30);
      expect(m.triangleCount).toBeLessThanOrEqual(220);
      expect(m.position.length).toBe(m.triangleCount * 9);
      expect(m.normal.length).toBe(m.position.length);
      expect(m.color.length).toBe(m.position.length);
      expect(m.sway.length).toBe(m.triangleCount * 3);
      let maxY = -Infinity, minY = Infinity;
      for (let v = 0; v < m.triangleCount * 3; v++) {
        const x = m.position[v * 3], y = m.position[v * 3 + 1], z = m.position[v * 3 + 2];
        expect(Number.isFinite(x + y + z)).toBe(true);
        expect(Math.abs(x)).toBeLessThanOrEqual(TREE_FRAME.halfWidth);
        expect(Math.abs(z)).toBeLessThanOrEqual(TREE_FRAME.halfWidth);
        expect(y).toBeGreaterThanOrEqual(TREE_FRAME.y0);
        expect(y).toBeLessThanOrEqual(TREE_FRAME.y1);
        maxY = Math.max(maxY, y); minY = Math.min(minY, y);
        expect(Math.hypot(m.normal[v * 3], m.normal[v * 3 + 1], m.normal[v * 3 + 2])).toBeCloseTo(1, 4);
        expect(m.sway[v]).toBeGreaterThanOrEqual(0);
        expect(m.sway[v]).toBeLessThan(2);
        for (let k = 0; k < 3; k++) { expect(m.color[v * 3 + k]).toBeGreaterThanOrEqual(0); expect(m.color[v * 3 + k]).toBeLessThanOrEqual(1); }
      }
      expect(minY).toBeCloseTo(0, 5);       // trunk base at the origin
      expect(maxY).toBeGreaterThan(0.85);   // about unit height
      expect(maxY).toBeLessThanOrEqual(1.05);
    });
    // roots do not sway; crowns do
    for (const m of models) {
      let rootSway = 0, topSway = 0;
      for (let v = 0; v < m.triangleCount * 3; v++) {
        const y = m.position[v * 3 + 1];
        if (y < 0.05) rootSway = Math.max(rootSway, m.sway[v]);
        if (y > 0.7) topSway = Math.max(topSway, m.sway[v]);
      }
      expect(rootSway).toBeLessThan(0.01);
      expect(topSway).toBeGreaterThan(0.15);
    }
    // the jacaranda blooms purple and the others are green
    const mean = (m: (typeof models)[number]): [number, number, number] => {
      let r = 0, g = 0, b = 0, n = 0;
      for (let v = 0; v < m.triangleCount * 3; v++) if (m.position[v * 3 + 1] > 0.6) { r += m.color[v * 3]; g += m.color[v * 3 + 1]; b += m.color[v * 3 + 2]; n++; }
      return [r / n, g / n, b / n];
    };
    const j = mean(models[3]);
    expect(j[2]).toBeGreaterThan(j[1] * 1.5);
    for (const sp of [0, 1, 2]) { const c = mean(models[sp]); expect(c[1]).toBeGreaterThan(c[0]); expect(c[1]).toBeGreaterThan(c[2]); }
  });
});
