// The ONE quality system (perf/settings.ts) gating the lit exterior layer (world/worldQuality.ts), the unified
// terrain sampler (world/zoneTerrain.ts) and the terrain chunk LOD's inputs.
import { describe, expect, it } from 'vitest';
import type { Building, TerrainMeta } from '../../../shared/types.ts';
import { Heightfield } from '../../../shared/terrain.ts';
import { applyOverrides, presetSettings, resolveQuality } from '../../src/perf/settings.ts';
import { makeGroundAt, type TerrainData } from '../../src/terrain/load.ts';
import { buildingSolidRange } from '../../src/world/solids.ts';
import { Terrain } from '../../src/world/terrain.ts';
import { FULL_WORLD_QUALITY, worldQuality } from '../../src/world/worldQuality.ts';
import { raycastSampler, terrainFromUsgs } from '../../src/world/zoneTerrain.ts';

describe('world quality: presets gate the lit exterior', () => {
  const phone = worldQuality(presetSettings('phone')), laptop = worldQuality(presetSettings('laptop')), desktop = worldQuality(presetSettings('desktop'));
  it('phone: no shadows, no grass, no HDR, half the trees, no hero / wide mid tree models, small ground image, terrain LOD', () => {
    expect(phone).toMatchObject({ shadows: false, grassDensity: 0, envLighting: false, treeDensity: 0.5, treeMinLod: 1, groundTextureSize: 2048, anisotropy: 1, drawDistance: 500 });
    expect(phone.treeLodScale).toBeLessThan(0.25);
    expect(phone.terrainLod).not.toBeNull();
  });
  it('laptop: one small shadow map, thinner grass, mid tree models only', () => {
    expect(laptop).toMatchObject({ shadows: true, shadowMapSize: 1024, grassDensity: 0.5, envLighting: true, treeDensity: 1, treeMinLod: 1, groundTextureSize: 4096 });
    expect(laptop.terrainLod).not.toBeNull();
  });
  it('desktop: the authored look (LOD scale 0.7, hero trees, full terrain, 2048 shadow map, full grass)', () => {
    expect(desktop).toMatchObject({ shadows: true, shadowMapSize: 2048, grassDensity: 1, envLighting: true, treeDensity: 1, treeMinLod: 0, groundTextureSize: 4096, terrainLod: null, anisotropy: 8, landmarkModels: true });
    expect(desktop.treeLodScale).toBeCloseTo(FULL_WORLD_QUALITY.treeLodScale, 6);
  });
  it('the terrain is at full detail wherever the 80 m shadow catcher can reach', () => {
    for (const bias of [1, 2, 3]) expect(worldQuality({ ...presetSettings('phone'), terrainLodBias: bias }).terrainLod!.near).toBeGreaterThan(85);
  });
  it('URL overrides reach the layer: ?shadows=0 ?grass=0 ?env=0 ?landmarks=0 ?groundtex=1024 ?treedensity=0.3', () => {
    const s = resolveQuality({ search: '?q=desktop&shadows=0&grass=0&env=0&landmarks=0&groundtex=1024&treedensity=0.3', storage: null }).settings;
    expect(worldQuality(s)).toMatchObject({ shadows: false, grassDensity: 0, envLighting: false, landmarkModels: false, groundTextureSize: 1024, treeDensity: 0.3 });
    expect(worldQuality(applyOverrides(presetSettings('phone'), '?shadows=1&shadowmap=512')).shadowMapSize).toBe(512);
  });
});

/** 41 x 31 nodes of 2 m rising 0.25 m per metre towards +x; y = 0 at x = 0. */
function slope(buildingGround: TerrainData['buildingGround'] = {}): TerrainData {
  const meta: TerrainMeta = { zone: 'jrs', originX: -40, originZ: -30, cellSize: 2, cols: 41, rows: 31, minY: -20, maxY: 20, scale: 0.01, encoding: 'u16le', file: '', baseElevation: 100, verticalDatum: 'none', source: 'test', attribution: '' };
  const data = new Uint16Array(41 * 31);
  for (let r = 0; r < 31; r++) for (let c = 0; c < 41; c++) data[r * 41 + c] = Math.round(((-40 + c * 2) * 0.25 + 20) / 0.01);
  const heightfield = new Heightfield(meta, data);
  return { zone: 'jrs', heightfield, meta, buildingGround, flat: false, groundAt: makeGroundAt(heightfield) };
}
const box = (id: string, x0: number, x1: number, extra: Partial<Building> = {}): Building => ({ id, kind: 'yes', footprint: [[x0, -5], [x1, -5], [x1, 5], [x0, 5]], height: 10, levels: 3, centroid: [(x0 + x1) / 2, 0], entrances: [], ...extra } as Building);

describe('one terrain sampler (world/zoneTerrain.ts)', () => {
  it('our USGS heightfield becomes a world/terrain.ts Terrain with the same heights and seated buildings', () => {
    const t = terrainFromUsgs(slope(), { buildings: [box('a', 0, 10), box('b', -20, -10)] });
    expect(t.flat).toBe(false);
    expect([t.x0, t.z0, t.x1, t.z1, t.cell]).toEqual([-40, -30, 40, 30, 2]);
    for (const [x, z] of [[0, 0], [7.3, -4.1], [-33, 12], [39.9, 29.9]]) expect(t.heightAt(x, z)).toBeCloseTo(x * 0.25, 2);
    expect(t.baseOf('a')).toBeCloseTo(2.5, 2);   // floor level with the highest ground under the footprint (world/seats.ts)
    expect(t.baseOf('b')).toBeCloseTo(-2.5, 2);
    expect(t.baseOf('nope', [4, 0])).toBeCloseTo(1, 2);
    expect(t.meta!.h0).toBe(100);
  });
  it('re-seats inside `reseat` and ignores the stale table there (Rose Bowl pad)', () => {
    const data = slope({ a: { y: 50, yMax: 50 } });
    expect(terrainFromUsgs(data, { buildings: [box('a', 0, 10)] }).baseOf('a')).toBeCloseTo(50, 2);
    expect(terrainFromUsgs(data, { buildings: [box('a', 0, 10)] }, () => true).baseOf('a')).toBeCloseTo(2.5, 2);
  });
  it('a flat USGS terrain converts to Terrain.flat()', () => {
    const flat = { ...slope(), flat: true } as TerrainData;
    expect(terrainFromUsgs(flat, { buildings: [] }).flat).toBe(true);
  });
  it('raycast: hits the slope where the ray meets it, misses when it stays above, refuses a start below ground', () => {
    const t = terrainFromUsgs(slope(), { buildings: [] });
    const hit = raycastSampler(t, -20, 10, 0, 1, -0.5, 0, 200)!;   // y = 10 - 0.5 d ; ground = (-20 + d) * 0.25  ->  d = 20
    expect(hit.distance).toBeCloseTo(20 * Math.hypot(1, 0.5), 1);
    expect(hit.x).toBeCloseTo(0, 1); expect(hit.y).toBeCloseTo(0, 1);
    expect(raycastSampler(t, -20, 10, 0, -1, 0.1, 0, 100)).toBeNull();
    expect(raycastSampler(t, 20, 0, 0, 1, 0, 0, 100)).toBeNull();
    expect(raycastSampler(Terrain.flat(), 0, 5, 0, 0, -1, 0, 100)!.distance).toBeCloseTo(5, 3);
  });
  it('collision ranges follow the exterior rule: deep below the base for ground-floor buildings, open under raised parts', () => {
    expect(buildingSolidRange({ height: 10 }, 4)).toEqual({ bottom: -56, top: 14 });
    expect(buildingSolidRange({ height: 9, minHeight: 6 }, 4)).toEqual({ bottom: 10, top: 13 });
    expect(buildingSolidRange({ height: 1 }, 0).top).toBe(3);
  });
});
