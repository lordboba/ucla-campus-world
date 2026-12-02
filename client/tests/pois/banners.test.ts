// Lamppost banners: which lamps carry them, which pairs hang, the geometry, and that the layer builds them when it
// has a canvas (node has no 2D context, so the atlas stays blank, but the meshes are still made).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { PoiFile, TerrainMeta, Zone } from '../../../shared/types.ts';
import { decodeTerrain } from '../../../shared/terrain.ts';
import { BANNER_BOTTOM_Y, BANNER_PAIRS, BANNER_PANELS, buildBannerGeometry, planBanners } from '../../src/pois/banners.ts';
import { DEFAULT_EXCLUDE } from '../../src/pois/classify.ts';
import { PoiLayer } from '../../src/pois/layer.ts';
import { buildPoiPlan, PROP_STRIDE } from '../../src/pois/plan.ts';

interface Fs { readFileSync(p: URL): Uint8Array; readFileSync(p: URL, enc: 'utf8'): string }
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as Fs;
const world = (f: string): URL => new URL(`../../public/world/${f}`, import.meta.url);
const file = JSON.parse(fs.readFileSync(world('pois.json'), 'utf8')) as PoiFile;
const zone = JSON.parse(fs.readFileSync(world('ucla.json'), 'utf8')) as Zone;
const tj = JSON.parse(fs.readFileSync(world('terrain-ucla.json'), 'utf8')) as { meta: TerrainMeta };
const hf = decodeTerrain(tj.meta, fs.readFileSync(world('terrain-ucla.bin')));
const groundAt = (x: number, z: number): number => hf.heightAt(x, z);
const paths = [...zone.paths, ...zone.roads];

describe('lamppost banners', () => {
  it('hang on the campus lamps with spirit, Big Ten title game and national title pairs, but not on roof-deck lamps', () => {
    const plan = buildPoiPlan(file.pois, { zone: 'ucla', quality: 'desktop', exclude: DEFAULT_EXCLUDE, groundAt, paths });
    const lamps = [...plan.chunks.values()].flatMap((c) => c.props.get('lamp') ?? []);
    const list = planBanners(lamps, PROP_STRIDE, groundAt);
    expect(list.length).toBeGreaterThan(200);
    expect(list.length).toBeGreaterThan((lamps.length / PROP_STRIDE) * 0.8);
    const themes = new Set(list.map((b) => BANNER_PAIRS[b.pair].theme));
    expect(themes).toEqual(new Set(['spirit', 'big-ten-game', 'hoops-title']));
    const news = list.filter((b) => BANNER_PAIRS[b.pair].theme !== 'spirit').length / list.length;
    expect(news).toBeGreaterThan(0.25);
    expect(news).toBeLessThan(0.65);
    // stable: same lamps, same banners
    expect(planBanners(lamps, PROP_STRIDE, groundAt)).toEqual(list);
    // a lamp 6 m above the terrain (parking deck) gets none
    const [x, , z] = lamps;
    expect(planBanners([x, groundAt(x, z) + 6, z, 0, 1], PROP_STRIDE, groundAt)).toEqual([]);
  });

  it('every pair names panels of the atlas, and the cloth hangs above head height', () => {
    for (const p of BANNER_PAIRS) for (const panel of p.panels) expect(BANNER_PANELS).toContain(panel);
    expect(BANNER_BOTTOM_Y).toBeGreaterThan(1.9);
    const g = buildBannerGeometry();
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
    expect(g.boundingSphere!.radius).toBeGreaterThan(0.5);
  });

  it('the layer builds one banner mesh per chunk with lamps when it has a canvas, and none without', () => {
    const canvas = { width: 0, height: 0, getContext: () => null } as unknown as HTMLCanvasElement;
    const opts = { zone: 'ucla' as const, quality: 'laptop' as const, exclude: DEFAULT_EXCLUDE, groundAt, paths, signs: false };
    const layer = new PoiLayer(file.pois, { ...opts, createCanvas: () => canvas });
    let instances = 0;
    layer.group.traverse((o) => { if (o.name.startsWith('poi-banners-')) instances += (o as THREE.InstancedMesh).count; });
    expect(instances).toBe(layer.stats().banners);
    expect(instances).toBeGreaterThan(150);
    layer.dispose();
    const bare = new PoiLayer(file.pois, opts);
    expect(bare.stats().banners).toBe(0);
    bare.dispose();
    const off = new PoiLayer(file.pois, { ...opts, createCanvas: () => canvas, banners: false });
    expect(off.stats().banners).toBe(0);
    off.dispose();
  });
});
