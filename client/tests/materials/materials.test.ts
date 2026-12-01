import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createAtlasPixels, generateAtlasPixels } from '../../src/materials/atlas.ts';
import { CampusMaterials, setCampusAttributes } from '../../src/materials/campusMaterials.ts';
import { MaterialEnvironment } from '../../src/materials/environment.ts';
import { createCampusVertexBuffers } from '../../src/materials/facade.ts';
import { FRAGMENT_PARS, FRAGMENT_SURFACE } from '../../src/materials/shaders.ts';
import { TILE_COUNT } from '../../src/materials/tiles.ts';

describe('MaterialEnvironment', () => {
  it('update() changes only what is given, clamps scalars, normalises the sun direction and ignores non-finite input', () => {
    const env = new MaterialEnvironment();
    const u = env.uniforms;
    const zen = u.uSkyZenith.value.clone();
    env.update({ night: 2, wetness: -1 });
    expect(env.night).toBe(1); expect(env.wetness).toBe(0);
    expect(u.uSkyZenith.value.equals(zen)).toBe(true);
    env.update({ sunDir: { x: 0, y: 3, z: 4 }, skyHorizon: { r: 0.1, g: 0.2, b: 0.3 }, wetness: 0.4 });
    expect(u.uSunDir.value.toArray()).toEqual([0, 0.6, 0.8]);
    expect(u.uSkyHorizon.value.r).toBeCloseTo(0.1, 6); expect(u.uSkyHorizon.value.b).toBeCloseTo(0.3, 6);
    expect(env.wetness).toBeCloseTo(0.4, 9); expect(env.night).toBe(1);
    env.update({ sunDir: { x: 0, y: 0, z: 0 } });                       // degenerate: keep the old direction
    env.update({ night: NaN, wetness: Infinity, sunDir: { x: NaN, y: 1, z: 0 }, skyHorizon: { r: 1, g: Infinity, b: 0 } });
    expect(u.uSunDir.value.toArray()).toEqual([0, 0.6, 0.8]);
    expect(env.wetness).toBeCloseTo(0.4, 9); expect(env.night).toBe(1);
    expect(u.uSkyHorizon.value.g).toBeCloseTo(0.2, 6);
  });

  it('updateFromSky() maps a SkyState-shaped object, normalises, clamps and survives a broken sky state', () => {
    const env = new MaterialEnvironment();
    env.updateFromSky({ daylight: 0.25, wetness: 0.6, lightDir: { x: 0, y: 30, z: 40 }, zenithColor: { r: -1, g: 0.5, b: 2 }, horizonColor: { r: 0.5, g: 0.4, b: 0.3 } });
    expect(env.night).toBeCloseTo(0.75, 9); expect(env.wetness).toBeCloseTo(0.6, 9);
    expect(env.uniforms.uSunDir.value.length()).toBeCloseTo(1, 9);
    expect(env.uniforms.uSkyZenith.value.r).toBe(0);                 // negative radiance clamped
    expect(env.uniforms.uSkyZenith.value.b).toBe(2);                 // HDR sky colours pass through
    expect(env.uniforms.uSkyHorizon.value.r).toBeCloseTo(0.5, 6);
    env.updateFromSky({ daylight: 1.7, wetness: -2, lightDir: { x: 0, y: 0, z: 0 }, zenithColor: { r: NaN, g: NaN, b: NaN }, horizonColor: { r: NaN, g: 0, b: 0 } });
    expect(env.night).toBe(0); expect(env.wetness).toBe(0);
    expect(env.uniforms.uSunDir.value.length()).toBeCloseTo(1, 9);
    expect(env.uniforms.uSkyZenith.value.g).toBeCloseTo(0.5, 6);
    expect(env.uniforms.uSkyHorizon.value.r).toBeCloseTo(0.5, 6);
  });
});

/** Run a material's onBeforeCompile against the stock three.js shader source. */
function compile(mat: THREE.Material, lib: { vertexShader: string; fragmentShader: string }) {
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  (mat.onBeforeCompile as unknown as (s: typeof shader, r: unknown) => void)(shader, null);
  return shader;
}

describe('CampusMaterials (phone preset: 1024 atlas)', () => {
  const env = new MaterialEnvironment();
  const mats = new CampusMaterials({ preset: 'phone', environment: env, maxAnisotropy: 0 });

  it('creates the albedo atlas with a complete custom mip chain and no normal atlas', () => {
    expect(mats.albedo.image.width).toBe(1024);
    expect(mats.albedo.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(mats.albedo.generateMipmaps).toBe(false);
    expect(mats.albedo.mipmaps?.length).toBe(11);
    expect(mats.albedo.anisotropy).toBe(1);                              // clamped to the renderer's maximum, never below 1
    expect(mats.normalRough).toBeNull();
    expect(mats.env).toBe(env);
  });

  it('uses Lambert with the flat-window variant, injects into every hook and shares uniforms by reference', () => {
    expect(mats.building).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(Object.keys(mats.building.defines ?? {})).toEqual(['CAMPUS_FACADE']);
    expect(Object.keys(mats.surface.defines ?? {})).toEqual([]);
    expect(mats.building.customProgramCacheKey()).not.toBe(mats.surface.customProgramCacheKey());
    const s = compile(mats.building, THREE.ShaderLib.lambert);
    expect(s.vertexShader).toContain('attribute vec4 aWinA;');
    expect(s.vertexShader).toContain('vWPos = (campusModel');
    expect(s.fragmentShader).toContain('CampusSample campusSample(');
    expect(s.fragmentShader).toContain('vec3 cWorldN = normalize(');
    expect(s.fragmentShader).toContain('normal = normalize((viewMatrix * vec4(cWorldN, 0.0)).xyz);');
    expect(s.fragmentShader).toContain('totalEmissiveRadiance += cEmit;');
    expect(s.fragmentShader).not.toContain('#include <map_fragment>');
    expect(s.fragmentShader).not.toContain('#include <normal_fragment_maps>');
    expect(s.uniforms.uNight).toBe(env.uniforms.uNight);
    expect(s.uniforms.uWetness).toBe(env.uniforms.uWetness);
    expect(s.uniforms.uSunDir).toBe(env.uniforms.uSunDir);
    expect(s.uniforms.uAtlas.value).toBe(mats.albedo);
    expect((s.uniforms.uTileSize.value as Float32Array).length).toBe(32);
    expect((s.uniforms.uTileAvg.value as Float32Array).length).toBe(48);
    expect(s.uniforms.uAtlasMaxLod.value).toBe(5);
    // both materials reference the very same uniform objects
    const s2 = compile(mats.surface, THREE.ShaderLib.lambert);
    for (const k of ['uAtlas', 'uTileSize', 'uTileAvg', 'uGroundAO', 'uNight', 'uSunDir', 'uSkyZenith', 'uSkyHorizon']) expect(s2.uniforms[k], k).toBe(s.uniforms[k]);
    mats.setGroundAO(0.1); expect(s.uniforms.uGroundAO.value).toBe(0.1);
    mats.setGroundAO(NaN); expect(s.uniforms.uGroundAO.value).toBe(0.1);
    mats.setGroundAO(-2); expect(s.uniforms.uGroundAO.value).toBe(0);
    mats.setGroundAO(5); expect(s.uniforms.uGroundAO.value).toBe(1);
  });

  it('rejects an atlas of the wrong size; dispose() releases materials and textures and is idempotent', () => {
    expect(() => new CampusMaterials({ preset: 'phone', pixels: generateAtlasPixels(256, false) })).toThrow(/1024/);
    let disposed = 0;
    for (const o of [mats.building, mats.surface, mats.albedo]) o.addEventListener('dispose', () => { disposed++; });
    mats.dispose();
    expect(disposed).toBe(3);
    expect(() => mats.dispose()).not.toThrow();
  });
});

describe('CampusMaterials (PBR presets, blank 2048 atlas)', () => {
  it('laptop / desktop use MeshStandardMaterial with the normal atlas, interiors, triplanar and every hook of the stock standard shader', () => {
    const pixels = createAtlasPixels(2048, true);
    const lap = new CampusMaterials({ preset: 'laptop', pixels }), desk = new CampusMaterials({ preset: 'desktop', pixels });
    expect(lap.building).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(lap.normalRough?.colorSpace).toBe(THREE.NoColorSpace);
    expect(lap.normalRough?.mipmaps?.length).toBe(12);
    expect(lap.albedo.anisotropy).toBeLessThan(desk.albedo.anisotropy);
    expect(Object.keys(lap.building.defines ?? {})).toEqual(expect.arrayContaining(['CAMPUS_FACADE', 'CAMPUS_INTERIOR', 'CAMPUS_NORMAL']));
    expect(lap.surface.defines).not.toHaveProperty('CAMPUS_TRIPLANAR');
    expect(desk.surface.defines).toHaveProperty('CAMPUS_TRIPLANAR');
    expect(desk.building.defines).not.toHaveProperty('CAMPUS_TRIPLANAR');
    expect(lap.surface.customProgramCacheKey()).not.toBe(desk.surface.customProgramCacheKey());
    // a three.js upgrade that renames a chunk would silently turn the injection into a no-op
    const s = compile(lap.building, THREE.ShaderLib.standard);
    for (const inc of ['map_fragment', 'normal_fragment_maps', 'roughnessmap_fragment']) expect(s.fragmentShader, inc).not.toContain(`#include <${inc}>`);
    for (const code of ['CampusSample campusSample(', 'float roughnessFactor = clamp(cRough, 0.04, 1.0);', 'totalEmissiveRadiance += cEmit;']) expect(s.fragmentShader).toContain(code);
    expect(s.fragmentShader.indexOf('vec3 cWorldN = normalize(')).toBeLessThan(s.fragmentShader.indexOf('float roughnessFactor = clamp(cRough'));
    expect(s.vertexShader).toContain('vWPos = (campusModel');
    expect(s.uniforms.uAtlasN.value).toBe(lap.normalRough);
    expect(s.uniforms.uAtlasMaxLod.value).toBe(6);
    lap.dispose(); desk.dispose();
  });
});

describe('shader source guards', () => {
  it('tile ids are clamped before indexing the 16-entry uniform arrays; the hash mirrors the CPU constants', () => {
    expect(FRAGMENT_PARS).toContain('clamp(int(tile + 0.5), 0, 15)');
    expect(FRAGMENT_SURFACE).not.toMatch(/uTile(Avg|Rough|Size)\[int\(/);       // no unclamped float -> index conversions
    for (const c of ['0x9E3779B1u', '0x85EBCA77u', '0xC2B2AE3Du', '0x27D4EB2Fu', '0x2C1B3C6Du', '0x297A2D39u']) expect(FRAGMENT_PARS).toContain(c);
    expect(FRAGMENT_PARS).toContain(`uTileSize[${TILE_COUNT}]`);
  });
});

describe('setCampusAttributes / public API', () => {
  it('attaches the vertex format under the names the shader declares', () => {
    const buf = createCampusVertexBuffers(4);
    const g = setCampusAttributes(new THREE.BufferGeometry(), buf);
    expect(Object.keys(g.attributes).sort()).toEqual(['aSurf', 'aTint', 'aUv', 'aWinA', 'aWinB', 'normal', 'position']);
    expect(g.getAttribute('aUv').itemSize).toBe(4); expect(g.getAttribute('aSurf').itemSize).toBe(3);
    const s = setCampusAttributes(new THREE.BufferGeometry(), buf, false);
    expect(Object.keys(s.attributes).sort()).toEqual(['aSurf', 'aTint', 'normal', 'position']);
    g.dispose(); s.dispose();
  });
});
