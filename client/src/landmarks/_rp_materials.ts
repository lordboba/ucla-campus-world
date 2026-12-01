// Shared procedural materials for the Royce / Powell landmark models.
// Textures are small THREE.DataTextures generated from a deterministic hash, so nothing here
// needs a DOM or a WebGL context (unit tests run in plain node).
import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export type RPMatKey = 'brick' | 'band' | 'stone' | 'tile' | 'glass' | 'shadow' | 'corbel';
export const RP_MAT_KEYS: RPMatKey[] = ['brick', 'band', 'stone', 'tile', 'glass', 'shadow', 'corbel'];

/** Flat colours used by the far LOD (and as the average colour of each texture). */
export const RP_COLORS: Record<RPMatKey, number> = {
  brick: 0xb5664a, band: 0xbd7d62, stone: 0xdccdaa, tile: 0xb25f3a, glass: 0x1c2630, shadow: 0x3a2a22, corbel: 0xc49a78,
};

export interface RPMaterials {
  byKey: Record<RPMatKey, THREE.Material>;
  /** Vertex-coloured material of the far LOD mesh. */
  low: THREE.Material;
  dispose(): void;
}

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

type Shader = (x: number, y: number, size: number) => [number, number, number];

const BRICK: [number, number, number] = [190, 100, 66];
const MORTAR: [number, number, number] = [208, 170, 138];
const CREAM: [number, number, number] = [226, 211, 178];

function brickPixel(x: number, y: number, seed: number): [number, number, number] {
  const row = y >> 3;                               // 8 px courses
  const xo = (x + ((row & 1) ? 8 : 0)) & 127;
  const col = xo >> 4;                              // 16 px bricks
  if ((y & 7) === 0 || (xo & 15) === 0) return MORTAR;
  const v = hash(col, row, seed);
  const dark = hash(col, row, seed + 7) > 0.88 ? 0.8 : 1;       // occasional clinker
  const warm = hash(col, row, seed + 3) > 0.8 ? 22 : 0;          // occasional buff/orange brick
  const g = (hash(x, y, seed + 11) - 0.5) * 14;                  // grain
  const k = (0.88 + v * 0.22) * dark;
  return [BRICK[0] * k + warm + g, BRICK[1] * k + warm * 0.8 + g, BRICK[2] * k + warm * 0.4 + g];
}

const shadeBrick: Shader = (x, y) => brickPixel(x, y, 1);

/** Brick with cream stone courses and a chequer course every 2 m ("patterned brick banding"). */
const shadeBand: Shader = (x, y) => {
  const row = y >> 3;
  const g = (hash(x, y, 23) - 0.5) * 10;
  if (row === 0 || row === 1 || row === 8) {
    if ((y & 15) === 0 && row !== 8) return [190, 174, 146];
    return [CREAM[0] + g, CREAM[1] + g, CREAM[2] + g];
  }
  if (row === 4 || row === 12) {
    const xo = x & 127;
    if (((xo >> 3) & 1) === 0) return [CREAM[0] + g, CREAM[1] + g, CREAM[2] + g];
  }
  return brickPixel(x, y, 2);
};

const shadeStone: Shader = (x, y) => {
  const row = y >> 5;
  const xo = (x + ((row & 1) ? 32 : 0)) & 127;
  const joint = (y & 31) === 0 || (xo & 63) === 0;
  const blk = hash(xo >> 6, row, 5);
  const g = (hash(x, y, 9) - 0.5) * 12 + (blk - 0.5) * 14;
  const k = joint ? 0.86 : 1;
  return [(CREAM[0] + g) * k, (CREAM[1] + g) * k, (CREAM[2] + g) * k];
};

/** Terracotta barrel tiles: 16 px columns, 32 px courses; v runs up the slope. */
const shadeTile: Shader = (x, y) => {
  const row = y >> 5;
  const col = x >> 4;
  const fx = ((x & 15) + 0.5) / 16;
  const round = 0.62 + 0.38 * Math.sin(fx * Math.PI);            // barrel shading
  const fy = (y & 31) / 32;
  const lip = fy < 0.1 ? 0.6 : 0.9 + 0.1 * fy;                   // shadow under each course
  const v = 0.84 + hash(col, row, 31) * 0.3;
  const g = (hash(x, y, 37) - 0.5) * 10;
  const k = round * lip * v;
  return [196 * k + g, 98 * k + g, 58 * k + g];
};

/** One Lombard-band arch per tile: cream arch ring and corbels over a shadowed brick recess. */
const shadeCorbel: Shader = (x, y, size) => {
  const u = (x + 0.5) / size, v = (y + 0.5) / size;
  const g = (hash(x, y, 41) - 0.5) * 10;
  const d = Math.hypot(u - 0.5, (v - 0.42) * 1.0);
  const cream: [number, number, number] = [CREAM[0] + g, CREAM[1] + g, CREAM[2] + g];
  if (v > 0.84) return cream;                                    // cornice fillet
  if (v > 0.42 && d > 0.36) return cream;                        // spandrel
  if (v <= 0.42 && (u < 0.14 || u > 0.86) && v > 0.12) return cream; // corbel leg
  if (v > 0.42 || (u > 0.14 && u < 0.86)) {
    const b = brickPixel(x * 2, y * 2, 3);
    const sh = v > 0.42 ? 0.62 : 0.8;                            // recess shadow
    return [b[0] * sh, b[1] * sh, b[2] * sh];
  }
  const b = brickPixel(x * 2, y * 2, 3);
  return [b[0] * 0.9, b[1] * 0.9, b[2] * 0.9];
};

function makeTexture(size: number, shader: Shader, metresPerTile: number, anisotropy: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = shader(x, y, size);
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, c[0]));
      data[i + 1] = Math.max(0, Math.min(255, c[1]));
      data[i + 2] = Math.max(0, Math.min(255, c[2]));
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.repeat.set(1 / metresPerTile, 1 / metresPerTile);   // geometry UVs are in metres
  t.needsUpdate = true;
  return t;
}

/**
 * Create the material set (7 materials + 1 LOD material, 5 textures of 128x128 or smaller).
 * One set can be shared by both landmarks: pass it as `options.materials` to the factories;
 * the caller then owns it and must dispose() it.
 */
export function createRPMaterials(quality: QualityPreset): RPMaterials {
  let disposed = false;
  const aniso = quality === 'phone' ? 1 : quality === 'laptop' ? 4 : 8;
  const size = quality === 'phone' ? 64 : 128;
  // the brick/tile shaders are authored on a 128 px grid; at 64 px sample every other texel
  const sub = (s: Shader): Shader => (size === 128 ? s : (x, y) => s(x * 2, y * 2, 128));
  const tex = {
    brick: makeTexture(size, sub(shadeBrick), 2, aniso),
    band: makeTexture(size, sub(shadeBand), 2, aniso),
    stone: makeTexture(size, sub(shadeStone), 1.6, aniso),
    tile: makeTexture(size, sub(shadeTile), 2, aniso),
    corbel: makeTexture(64, shadeCorbel, 1, aniso),
  };
  const lit = (map: THREE.Texture | null, color: number, roughness: number, metalness = 0): THREE.Material =>
    new THREE.MeshStandardMaterial({ map, color, roughness, metalness });
  const byKey: Record<RPMatKey, THREE.Material> = {
    brick: lit(tex.brick, 0xffffff, 0.92),
    band: lit(tex.band, 0xffffff, 0.9),
    stone: lit(tex.stone, 0xffffff, 0.85),
    tile: lit(tex.tile, 0xffffff, 0.8),
    corbel: lit(tex.corbel, 0xffffff, 0.9),
    // dark blue-grey, non-metallic: a metallic surface without an environment map renders as a pure black hole
    glass: lit(null, 0x2a3846, 0.3),
    shadow: lit(null, RP_COLORS.shadow, 1),
  };
  byKey.tile.side = THREE.DoubleSide;   // eave overhangs are seen from below
  for (const k of RP_MAT_KEYS) byKey[k].name = `rp-${k}`;
  const low = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true });
  low.name = 'rp-low';
  return {
    byKey, low,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const t of Object.values(tex)) t.dispose();
      for (const k of RP_MAT_KEYS) byKey[k].dispose();
      low.dispose();
    },
  };
}
