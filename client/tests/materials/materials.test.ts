import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { generateAtlasPixels } from '../../src/materials/atlas.ts';
import { CampusMaterials, presetFeatures, setCampusAttributes } from '../../src/materials/campusMaterials.ts';
import { MaterialEnvironment } from '../../src/materials/environment.ts';
import { createCampusVertexBuffers } from '../../src/materials/facade.ts';
import * as api from '../../src/materials/index.ts';

describe('MaterialEnvironment', () => {
  it('update() changes only what is given, clamps scalars and normalises the sun direction', () => {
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
    expect(u.uSunDir.value.toArray()).toEqual([0, 0.6, 0.8]);
  });

  it('updateFromSky() maps a SkyState-shaped object', () => {
    const env = new MaterialEnvironment();
    env.updateFromSky({ daylight: 0.25, wetness: 0.6, lightDir: { x: 0, y: 1, z: 0 }, zenithColor: { r: 0.1, g: 0.1, b: 0.3 }, horizonColor: { r: 0.5, g: 0.4, b: 0.3 } });
    expect(env.night).toBeCloseTo(0.75, 9); expect(env.wetness).toBeCloseTo(0.6, 9);
    expect(env.uniforms.uSunDir.value.y).toBe(1);
    expect(env.uniforms.uSkyZenith.value.b).toBeCloseTo(0.3, 6);
    expect(env.uniforms.uSkyHorizon.value.r).toBeCloseTo(0.5, 6);
  });
});

describe('presets', () => {
  it('phone is albedo-only Lambert with flat windows; laptop / desktop are PBR with interiors', () => {
    expect(presetFeatures('phone')).toMatchObject({ atlasSize: 1024, pbr: false, interior: false, triplanar: false });
    expect(presetFeatures('laptop')).toMatchObject({ atlasSize: 2048, pbr: true, interior: true, triplanar: false });
    expect(presetFeatures('desktop')).toMatchObject({ atlasSize: 2048, pbr: true, interior: true, triplanar: true });
    expect(presetFeatures('phone').anisotropy).toBeLessThan(presetFeatures('laptop').anisotropy);
    expect(presetFeatures('laptop').anisotropy).toBeLessThan(presetFeatures('desktop').anisotropy);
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
  const mats = new CampusMaterials({ preset: 'phone', environment: env, maxAnisotropy: 1 });

  it('creates the albedo atlas with a complete custom mip chain and no normal atlas', () => {
    expect(mats.albedo.image.width).toBe(1024);
    expect(mats.albedo.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(mats.albedo.generateMipmaps).toBe(false);
    expect(mats.albedo.mipmaps?.length).toBe(11);
    expect(mats.albedo.anisotropy).toBe(1);                              // clamped to the renderer's maximum
    expect(mats.normalRough).toBeNull();
    expect(mats.env).toBe(env);
  });

  it('uses Lambert materials with the flat-window variant', () => {
    expect(mats.building).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(mats.surface).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(Object.keys(mats.building.defines ?? {})).toEqual(['CAMPUS_FACADE']);
    expect(Object.keys(mats.surface.defines ?? {})).toEqual([]);
    expect(mats.building.customProgramCacheKey()).not.toBe(mats.surface.customProgramCacheKey());
  });

  it('injects into every hook of the stock Lambert shader and shares the environment uniforms by reference', () => {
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
    mats.setGroundAO(0.1);
    expect(s.uniforms.uGroundAO.value).toBe(0.1);
  });

  it('rejects an atlas of the wrong size', () => {
    expect(() => new CampusMaterials({ preset: 'phone', pixels: generateAtlasPixels(256, false) })).toThrow(/1024/);
  });

  it('dispose() releases materials and textures', () => {
    let disposed = 0;
    for (const o of [mats.building, mats.surface, mats.albedo]) o.addEventListener('dispose', () => { disposed++; });
    mats.dispose();
    expect(disposed).toBe(3);
  });
});

describe('PBR shader injection (stock MeshStandardMaterial source)', () => {
  it('every replaced include exists in three r170 standard / lambert shaders', () => {
    for (const lib of [THREE.ShaderLib.standard, THREE.ShaderLib.lambert]) {
      for (const inc of ['#include <common>', '#include <begin_vertex>']) expect(lib.vertexShader).toContain(inc);
      for (const inc of ['#include <common>', '#include <map_fragment>', '#include <normal_fragment_maps>', '#include <emissivemap_fragment>']) expect(lib.fragmentShader).toContain(inc);
      // our normal override must come after three has declared `normal`, our surface block before it is used
      expect(lib.fragmentShader.indexOf('#include <map_fragment>')).toBeLessThan(lib.fragmentShader.indexOf('#include <normal_fragment_begin>'));
      expect(lib.fragmentShader.indexOf('#include <normal_fragment_begin>')).toBeLessThan(lib.fragmentShader.indexOf('#include <normal_fragment_maps>'));
      expect(lib.fragmentShader.indexOf('#include <normal_fragment_maps>')).toBeLessThan(lib.fragmentShader.indexOf('#include <emissivemap_fragment>'));
    }
    expect(THREE.ShaderLib.standard.fragmentShader).toContain('#include <roughnessmap_fragment>');
    expect(THREE.ShaderLib.standard.fragmentShader.indexOf('#include <map_fragment>')).toBeLessThan(THREE.ShaderLib.standard.fragmentShader.indexOf('#include <roughnessmap_fragment>'));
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

  it('index.ts exports the documented surface', () => {
    for (const name of ['CampusMaterials', 'createCampusMaterials', 'MaterialEnvironment', 'facadeAttributes', 'footprintWallSegments', 'facadeStyleFor',
      'fillSurfaceAttributes', 'bakeGroundAO', 'brickHeight', 'intersectRoom', 'windowCell', 'cellHash', 'generateAtlasPixels', 'atlasLayout', 'Tile', 'WindowStyle', 'setCampusAttributes']) {
      expect(api, name).toHaveProperty(name);
    }
  });
});
