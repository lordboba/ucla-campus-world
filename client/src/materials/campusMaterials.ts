// CampusMaterials: the shared atlas textures + the two shared materials built on MeshStandardMaterial
// (MeshLambertMaterial on the phone preset) via onBeforeCompile. See index.ts for the integration notes.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { atlasSizeForPreset, buildMipChain, generateAtlasPixels, generateAtlasPixelsAsync, type AtlasPixels } from './atlas.ts';
import { MaterialEnvironment } from './environment.ts';
import type { CampusVertexBuffers } from './facade.ts';
import { FRAGMENT_EMISSIVE, FRAGMENT_NORMAL, FRAGMENT_PARS, FRAGMENT_ROUGHNESS, FRAGMENT_SURFACE, VERTEX_MAIN, VERTEX_PARS } from './shaders.ts';

export interface CampusMaterialsOptions {
  preset: QualityPreset;
  /** Shared uniforms; one is created when omitted (exposed as `.env`). */
  environment?: MaterialEnvironment;
  /** `renderer.capabilities.getMaxAnisotropy()`; the preset's anisotropy is clamped to it. Default 16. */
  maxAnisotropy?: number;
  /** Pre-generated atlas (e.g. from `generateAtlasPixelsAsync`); must match the preset's size. */
  pixels?: AtlasPixels;
  /** Strength of the analytic ground-contact darkening on facade walls, 0..1. Default 0.3. */
  groundAO?: number;
}

/** What each preset turns on. */
export interface PresetFeatures {
  atlasSize: number;
  /** Lit PBR (MeshStandardMaterial) with the normal/roughness atlas; false = albedo-only Lambert. */
  pbr: boolean;
  /** Ray-marched room interiors behind windows; false = flat windows. */
  interior: boolean;
  /** Blended three-axis projection on the `surface` material; false = dominant axis. */
  triplanar: boolean;
  macroVariation: boolean;
  anisotropy: number;
}

export function presetFeatures(preset: QualityPreset): PresetFeatures {
  switch (preset) {
    case 'phone': return { atlasSize: atlasSizeForPreset(preset), pbr: false, interior: false, triplanar: false, macroVariation: false, anisotropy: 2 };
    case 'laptop': return { atlasSize: atlasSizeForPreset(preset), pbr: true, interior: true, triplanar: false, macroVariation: true, anisotropy: 4 };
    default: return { atlasSize: atlasSizeForPreset(preset), pbr: true, interior: true, triplanar: true, macroVariation: true, anisotropy: 8 };
  }
}

function dataTexture(data: Uint8Array, size: number, srgb: boolean, anisotropy: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data as BufferSource, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  // our own aligned, gamma-correct mip chain (see atlas.ts buildMipChain); level 0 is the base image
  const levels = buildMipChain(data, size, srgb).map((d, i) => ({ data: d, width: size >> i, height: size >> i }));
  t.mipmaps = levels as unknown as typeof t.mipmaps;
  t.generateMipmaps = false;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

export class CampusMaterials {
  readonly preset: QualityPreset;
  readonly features: PresetFeatures;
  readonly env: MaterialEnvironment;
  readonly pixels: AtlasPixels;
  /** sRGB albedo atlas (A = height). */
  readonly albedo: THREE.DataTexture;
  /** Linear normal.xy + roughness atlas; null on the phone preset. */
  readonly normalRough: THREE.DataTexture | null;
  /**
   * Buildings: facade walls (window grid, interior mapping) AND their roofs / slabs in one draw call.
   * Needs the full campus vertex format (facade.ts).
   */
  readonly building: THREE.Material;
  /**
   * Everything else (ground, paving, props, trunks): tile projected from world position.
   * Needs only position, normal, aSurf, aTint. Works with InstancedMesh.
   */
  readonly surface: THREE.Material;

  private readonly atlasUniforms: Record<string, THREE.IUniform>;

  constructor(opts: CampusMaterialsOptions) {
    this.preset = opts.preset;
    this.features = presetFeatures(opts.preset);
    this.env = opts.environment ?? new MaterialEnvironment();
    const f = this.features;
    const px = opts.pixels ?? generateAtlasPixels(f.atlasSize, f.pbr);
    if (px.layout.size !== f.atlasSize) throw new Error(`atlas is ${px.layout.size}px but preset '${opts.preset}' needs ${f.atlasSize}px`);
    this.pixels = px;
    const maxAniso = opts.maxAnisotropy !== undefined && Number.isFinite(opts.maxAnisotropy) ? opts.maxAnisotropy : 16;
    const aniso = Math.max(1, Math.min(f.anisotropy, maxAniso));
    this.albedo = dataTexture(px.albedo, px.layout.size, true, aniso);
    this.normalRough = f.pbr && px.normal ? dataTexture(px.normal, px.layout.size, false, aniso) : null;

    const L = px.layout;
    this.atlasUniforms = {
      uAtlas: { value: this.albedo },
      uAtlasN: { value: this.normalRough },
      uAtlasInfo: { value: new THREE.Vector4(L.cells, L.gutterPx / L.cellPx, L.innerPx / L.cellPx, L.innerPx) },
      uAtlasMaxLod: { value: L.maxLod },
      uTileSize: { value: px.tileSize },
      uTileAvg: { value: px.avgColor },
      uTileRough: { value: px.avgRough },
      uGroundAO: { value: 0.3 },
    };
    if (opts.groundAO !== undefined) this.setGroundAO(opts.groundAO);
    this.building = this.make(true);
    this.surface = this.make(false);
  }

  /** Build a CampusMaterials without blocking the main thread for the whole atlas (yields between tiles). */
  static async createAsync(opts: CampusMaterialsOptions, onProgress?: (f: number) => void): Promise<CampusMaterials> {
    const f = presetFeatures(opts.preset);
    const pixels = opts.pixels ?? await generateAtlasPixelsAsync(f.atlasSize, f.pbr, onProgress);
    return new CampusMaterials({ ...opts, pixels });
  }

  private make(facade: boolean): THREE.Material {
    const f = this.features;
    const mat: THREE.Material = f.pbr
      ? new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 })
      : new THREE.MeshLambertMaterial({ color: 0xffffff });
    mat.name = facade ? 'campus-building' : 'campus-surface';
    const defines: Record<string, string> = {};
    if (facade) defines.CAMPUS_FACADE = '';
    if (facade && f.interior) defines.CAMPUS_INTERIOR = '';
    if (this.normalRough) defines.CAMPUS_NORMAL = '';
    if (!facade && f.triplanar) defines.CAMPUS_TRIPLANAR = '';
    if (f.macroVariation) defines.CAMPUS_MACRO = '';
    mat.defines = { ...(mat.defines ?? {}), ...defines };
    const key = `campus:${this.preset}:${Object.keys(defines).join(',')}`;
    mat.customProgramCacheKey = () => key;
    const shared = { ...this.atlasUniforms, ...this.env.uniforms };
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_MAIN}`);
      let fs = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
        .replace('#include <map_fragment>', FRAGMENT_SURFACE)
        .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAGMENT_EMISSIVE}`);
      if (f.pbr) fs = fs.replace('#include <roughnessmap_fragment>', FRAGMENT_ROUGHNESS);
      shader.fragmentShader = fs;
    };
    return mat;
  }

  /** Change the analytic ground-contact AO strength on facade walls (0..1). */
  setGroundAO(strength: number): void {
    if (Number.isFinite(strength)) this.atlasUniforms.uGroundAO.value = Math.min(1, Math.max(0, strength));
  }

  dispose(): void {
    this.building.dispose();
    this.surface.dispose();
    this.albedo.dispose();
    this.normalRough?.dispose();
  }
}

export function createCampusMaterials(opts: CampusMaterialsOptions): CampusMaterials {
  return new CampusMaterials(opts);
}

/**
 * Attach campus vertex buffers to a geometry under the attribute names the materials expect.
 * `facade = false` skips the wall-only attributes (enough for the `surface` material).
 */
export function setCampusAttributes(geometry: THREE.BufferGeometry, buf: CampusVertexBuffers, facade = true): THREE.BufferGeometry {
  geometry.setAttribute('position', new THREE.BufferAttribute(buf.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(buf.normal, 3));
  geometry.setAttribute('aSurf', new THREE.BufferAttribute(buf.aSurf, 3));
  geometry.setAttribute('aTint', new THREE.BufferAttribute(buf.aTint, 3));
  if (facade) {
    geometry.setAttribute('aUv', new THREE.BufferAttribute(buf.aUv, 4));
    geometry.setAttribute('aWinA', new THREE.BufferAttribute(buf.aWinA, 4));
    geometry.setAttribute('aWinB', new THREE.BufferAttribute(buf.aWinB, 4));
  }
  return geometry;
}
