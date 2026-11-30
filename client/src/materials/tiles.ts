// Procedural tile definitions for the campus material atlas. Pure (no DOM, no three.js).
//
// Every tile is a function of tile coordinates (u, v), periodic with period 1 in both (v = 0 is the
// BOTTOM of the tile, v grows upward on walls). A tile yields a height in [0, 1] (the relief the normal map
// is derived from), an sRGB albedo, and a roughness. `sampleTile` evaluates all of them in one go; the
// `xxxHeight(u, v)` exports are thin wrappers used by tests and by anyone who only wants the relief.

import { Cells, Fbm, clamp01, hash01, imod, lerp, smoothstep, wrap01 } from './noise.ts';

/** Atlas tile ids (also the per-vertex `aSurf.x` value). The atlas is a 4 x 4 grid: id = cellX + 4 * cellY. */
export const Tile = {
  /** Red-brown brick, running bond. */
  BrickRed: 0,
  /** The blended buff / salmon / red "UCLA brick". */
  BrickBlend: 1,
  /** Buff (tan) brick. */
  BrickBuff: 2,
  /** Cream cast-stone / limestone trim, ashlar blocks. */
  Stone: 3,
  /** Terracotta barrel (mission) roof tile; v runs up the roof slope. */
  RoofTile: 4,
  /** Board-formed concrete (horizontal boards). */
  ConcreteBoard: 5,
  /** White stucco / plaster. */
  Stucco: 6,
  /** Dark glass curtain wall (spandrel panels + mullions). */
  Glass: 7,
  Asphalt: 8,
  /** Herringbone brick pavers. */
  Pavers: 9,
  Grass: 10,
  /** Tree bark; u runs around the trunk. */
  Bark: 11,
  /** Standing-seam metal panel. */
  Metal: 12,
  /** Smooth cast concrete with panel joints. */
  ConcreteSmooth: 13,
  /** Gravel ballast for flat roofs. */
  Gravel: 14,
  /** Featureless white: tint-only surfaces. */
  White: 15,
} as const;
export type TileId = (typeof Tile)[keyof typeof Tile];
export const TILE_COUNT = 16;

export interface TileDef {
  id: TileId;
  name: string;
  /** World size of one repeat, metres [along u, along v]. */
  sizeM: [number, number];
  /** Relief represented by height 0..1, metres (scales the derived normal map). */
  bumpM: number;
  /** How strongly low areas are darkened in the albedo (baked micro-occlusion), 0..1. */
  cavity: number;
}

export const TILES: readonly TileDef[] = [
  { id: Tile.BrickRed, name: 'brick-red', sizeM: [1.626, 1.626], bumpM: 0.012, cavity: 0.35 },
  { id: Tile.BrickBlend, name: 'brick-ucla-blend', sizeM: [1.626, 1.626], bumpM: 0.012, cavity: 0.35 },
  { id: Tile.BrickBuff, name: 'brick-buff', sizeM: [1.626, 1.626], bumpM: 0.012, cavity: 0.35 },
  { id: Tile.Stone, name: 'stone-trim', sizeM: [2.4, 2.4], bumpM: 0.008, cavity: 0.3 },
  { id: Tile.RoofTile, name: 'roof-terracotta', sizeM: [1.6, 1.6], bumpM: 0.07, cavity: 0.5 },
  { id: Tile.ConcreteBoard, name: 'concrete-board', sizeM: [2.0, 2.0], bumpM: 0.006, cavity: 0.25 },
  { id: Tile.Stucco, name: 'stucco', sizeM: [2.0, 2.0], bumpM: 0.004, cavity: 0.12 },
  { id: Tile.Glass, name: 'glass-curtain', sizeM: [2.4, 2.4], bumpM: 0.02, cavity: 0.2 },
  { id: Tile.Asphalt, name: 'asphalt', sizeM: [3.0, 3.0], bumpM: 0.006, cavity: 0.25 },
  { id: Tile.Pavers, name: 'pavers', sizeM: [1.6, 1.6], bumpM: 0.01, cavity: 0.4 },
  { id: Tile.Grass, name: 'grass', sizeM: [4.0, 4.0], bumpM: 0.03, cavity: 0.35 },
  { id: Tile.Bark, name: 'bark', sizeM: [1.0, 1.0], bumpM: 0.03, cavity: 0.55 },
  { id: Tile.Metal, name: 'metal-panel', sizeM: [2.4, 2.4], bumpM: 0.02, cavity: 0.2 },
  { id: Tile.ConcreteSmooth, name: 'concrete-smooth', sizeM: [3.0, 3.0], bumpM: 0.005, cavity: 0.3 },
  { id: Tile.Gravel, name: 'gravel', sizeM: [2.0, 2.0], bumpM: 0.02, cavity: 0.5 },
  { id: Tile.White, name: 'white', sizeM: [4.0, 4.0], bumpM: 0.0, cavity: 0 },
];

/** Result of evaluating a tile at one point. Colour is sRGB 0..1. */
export interface TileSample { h: number; r: number; g: number; b: number; rough: number; }
export function createTileSample(): TileSample { return { h: 0.5, r: 1, g: 1, b: 1, rough: 0.8 }; }

// Cached noise lattices (built lazily on first use), one per call site below.
const F0 = [0, 1, 2].map((k) => new Fbm(48, 48, 3, 11 + k));
const F1 = [0, 1, 2].map((k) => new Fbm(12, 36, 3, 51 + k));
const F2 = new Fbm(24, 24, 4, 71);
const F3 = new Fbm(32, 32, 3, 81);
const F4 = new Fbm(6, 6, 3, 87);
const F5 = new Fbm(6, 112, 3, 93);
const F6 = new Fbm(5, 5, 4, 97);
const F7 = new Fbm(20, 3, 3, 101);
const F8 = new Fbm(64, 64, 3, 111);
const F9 = new Fbm(8, 8, 3, 113);
const F10 = new Fbm(4, 4, 2, 121);
const F11 = new Fbm(96, 96, 2, 133);
const F12 = new Fbm(4, 4, 3, 135);
const F13 = new Fbm(64, 64, 3, 141);
const F14 = new Fbm(10, 10, 4, 151);
const F15 = new Fbm(96, 40, 2, 153);
const F16 = new Fbm(40, 96, 2, 155);
const F17 = new Fbm(3, 3, 3, 157);
const BARK_WARP = new Fbm(3, 5, 2, 161);
const BARK_V = new Fbm(9, 2, 3, 163);
const BARK_H = new Fbm(3, 9, 2, 165);
const BARK_FINE = new Fbm(48, 12, 3, 167);
const F20 = new Fbm(128, 4, 2, 171);
const F21 = new Fbm(3, 3, 3, 173);
const F22 = new Fbm(6, 6, 4, 181);
const F23 = new Fbm(96, 96, 2, 183);
const GRAVEL_N = 44;
const F24 = new Fbm(GRAVEL_N, GRAVEL_N, 1, 195);
const C25 = new Cells(40, 40, 73);
const C26 = new Cells(72, 72, 131);
const C27 = new Cells(28, 28, 185);
const C28 = new Cells(GRAVEL_N, GRAVEL_N, 191);
const C29 = new Cells(GRAVEL_N * 2, GRAVEL_N * 2, 193);
const V30 = new Fbm(96, 96, 1, 5);
const V31 = new Fbm(64, 64, 1, 61);

// ---------------------------------------------------------------- colour helpers

type RGB = readonly [number, number, number];
function hex(s: string): RGB {
  const n = parseInt(s.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function setMix(o: TileSample, a: RGB, b: RGB, t: number): void {
  o.r = a[0] + (b[0] - a[0]) * t; o.g = a[1] + (b[1] - a[1]) * t; o.b = a[2] + (b[2] - a[2]) * t;
}
function scale(o: TileSample, k: number): void { o.r *= k; o.g *= k; o.b *= k; }
function mixTo(o: TileSample, c: RGB, t: number): void {
  o.r += (c[0] - o.r) * t; o.g += (c[1] - o.g) * t; o.b += (c[2] - o.b) * t;
}

// ---------------------------------------------------------------- brick (running bond)

/** Bricks per tile: 8 stretchers x 24 courses of a 203 x 68 mm module (tile = 1.626 m square). */
export const BRICK_COLS = 8;
export const BRICK_ROWS = 24;
const BRICK_W_MM = 203.2, BRICK_H_MM = 67.7, MORTAR_HALF_MM = 5;

const brick = { face: 0, col: 0, row: 0, fx: 0, fy: 0 };
/** Running-bond layout: which brick (col,row) and how far into the brick face (0 mortar .. 1 face). */
function brickLayout(u: number, v: number): void {
  const y = wrap01(v) * BRICK_ROWS;
  const row = Math.min(BRICK_ROWS - 1, Math.floor(y));
  const x = wrap01(u) * BRICK_COLS + (row & 1 ? 0.5 : 0);
  const cf = Math.floor(x);
  brick.row = row; brick.col = imod(cf, BRICK_COLS);
  brick.fx = x - cf; brick.fy = y - row;
  const dx = Math.min(brick.fx, 1 - brick.fx) * BRICK_W_MM;
  const dy = Math.min(brick.fy, 1 - brick.fy) * BRICK_H_MM;
  brick.face = smoothstep(0, 3.5, Math.min(dx, dy) - MORTAR_HALF_MM);
}

const BRICK_PALETTES: readonly (readonly RGB[])[] = [
  // red-brown
  ['#96462f', '#a24f36', '#8a3f2c', '#ad5a3d', '#7b3929', '#9c4a33', '#a85439', '#6f3527'].map(hex),
  // UCLA blend: mostly salmon / buff with red and a few burnt headers
  ['#b9694a', '#c98a5f', '#d2a274', '#a8553c', '#c47a52', '#dab387', '#b05e41', '#8a4531', '#cf9668', '#bd7450'].map(hex),
  // buff
  ['#cfae82', '#c6a273', '#d8bc94', '#bd9868', '#c9ad86', '#d2b58a', '#b89064', '#dcc39c'].map(hex),
];
const BRICK_MEANS: readonly RGB[] = BRICK_PALETTES.map((p) => [0, 1, 2].map((k) => p.reduce((a, c) => a + c[k], 0) / p.length) as unknown as RGB);
const MORTAR: RGB = hex('#b9ae9b');

function sampleBrick(variant: number, u: number, v: number, o: TileSample): void {
  brickLayout(u, v);
  const { face, col, row } = brick;
  const fine = F0[variant].at(u, v);
  const brickH = hash01(col, row, 21 + variant);
  // brick face: slightly uneven per brick, pitted surface; mortar: recessed and sandy
  const faceH = 0.74 + (brickH - 0.5) * 0.14 + (fine - 0.5) * 0.2;
  const mortarH = 0.26 + (V30.at(u, v) - 0.5) * 0.14;
  o.h = clamp01(lerp(mortarH, faceH, face));

  const pal = BRICK_PALETTES[variant];
  const pick = hash01(col, row, 31 + variant);
  const c = pal[Math.min(pal.length - 1, Math.floor(pick * pal.length))];
  const tone = 0.93 + hash01(col, row, 41) * 0.14;           // per-brick brightness
  const blotch = 0.9 + F1[variant].at(u, v) * 0.2; // kiln flashing across bricks
  // pull each brick part-way to the palette mean so the blend reads as one wall, not confetti
  const m = BRICK_MEANS[variant], keep = 0.55;
  o.r = lerp(m[0], c[0], keep) * tone * blotch; o.g = lerp(m[1], c[1], keep) * tone * blotch; o.b = lerp(m[2], c[2], keep) * tone * blotch;
  const speck = fine < 0.3 ? 0.88 : 1;
  scale(o, speck);
  const mt = 0.9 + V31.at(u, v) * 0.2;
  o.r = lerp(MORTAR[0] * mt, o.r, face); o.g = lerp(MORTAR[1] * mt, o.g, face); o.b = lerp(MORTAR[2] * mt, o.b, face);
  o.rough = lerp(0.95, 0.8 + (fine - 0.5) * 0.12, face);
}

// ---------------------------------------------------------------- cream stone trim (ashlar)

const STONE_COLS = 4, STONE_ROWS = 8;
const STONE_A: RGB = hex('#ddd0b6'), STONE_B: RGB = hex('#cdbd9f'), STONE_JOINT: RGB = hex('#a99d88');
function sampleStone(u: number, v: number, o: TileSample): void {
  const y = wrap01(v) * STONE_ROWS;
  const row = Math.min(STONE_ROWS - 1, Math.floor(y));
  const x = wrap01(u) * STONE_COLS + (row & 1 ? 0.5 : 0);
  const cf = Math.floor(x), col = imod(cf, STONE_COLS);
  const fx = x - cf, fy = y - row;
  const d = Math.min(Math.min(fx, 1 - fx) * 600, Math.min(fy, 1 - fy) * 300); // mm to the block edge
  const face = smoothstep(2.5, 7, d);
  const grain = F2.at(u, v);
  const pores = C25.at(u, v);
  o.h = clamp01(lerp(0.3, 0.72 + (grain - 0.5) * 0.22 - (pores < 0.12 ? 0.12 : 0) + (hash01(col, row, 75) - 0.5) * 0.06, face));
  setMix(o, STONE_A, STONE_B, clamp01(hash01(col, row, 77) * 0.7 + (grain - 0.5) * 0.9));
  scale(o, 0.94 + grain * 0.1);
  mixTo(o, STONE_JOINT, 1 - face);
  o.rough = 0.86;
}

// ---------------------------------------------------------------- terracotta barrel roof tile

const ROOF_COLS = 8, ROOF_ROWS = 4;
const TERRA: readonly RGB[] = ['#b8603a', '#c4703f', '#a95533', '#cc7d4c', '#b0673f', '#9c4d30', '#c98656'].map(hex);
const TERRA_DARK: RGB = hex('#4c2a1d');
function sampleRoof(u: number, v: number, o: TileSample): void {
  const x = wrap01(u) * ROOF_COLS;
  const col = Math.min(ROOF_COLS - 1, Math.floor(x));
  const cx = (x - col) * 2 - 1;                 // -1..1 across one pan+cover pitch
  const y = wrap01(v) * ROOF_ROWS;
  const row = Math.min(ROOF_ROWS - 1, Math.floor(y));
  const fy = y - row;                           // 0 = lower (exposed, thick) end of a tile
  const ax = Math.abs(cx);
  const COVER = 0.6;
  let prof: number, isCover: boolean;
  if (ax < COVER) { const t = ax / COVER; prof = 0.42 + 0.46 * Math.sqrt(1 - t * t); isCover = true; }
  else { const t = (1 - ax) / (1 - COVER); prof = 0.1 + 0.24 * (1 - Math.sqrt(Math.max(0, 1 - t * t))); isCover = false; }
  // each tile laps over the one below it: thickest at its lower edge, tucked under the next row at the top
  const lap = (1 - fy) * 0.12;
  const n = F3.at(u, v);
  o.h = clamp01(prof + lap + (n - 0.5) * 0.05);
  // pans and covers are separate tiles: hash them separately
  const id = isCover ? col * 2 : col * 2 + (cx > 0 ? 1 : -1);
  const pick = hash01(imod(id, ROOF_COLS * 2), row, isCover ? 83 : 85);
  const c = TERRA[Math.min(TERRA.length - 1, Math.floor(pick * TERRA.length))];
  const weather = 0.82 + F4.at(u, v) * 0.3;
  o.r = c[0] * weather; o.g = c[1] * weather; o.b = c[2] * weather;
  // shadow under the lap edge and soot in the pans
  const lapShadow = smoothstep(0.86, 1.0, fy);
  mixTo(o, TERRA_DARK, Math.max(lapShadow * 0.7, isCover ? 0 : 0.35 * (1 - prof / 0.34)));
  o.rough = 0.82 + (n - 0.5) * 0.1;
}

// ---------------------------------------------------------------- board-formed concrete

const BOARDS = 14;
const CONC_A: RGB = hex('#aeaaa1'), CONC_B: RGB = hex('#96928a'), CONC_STAIN: RGB = hex('#6f6c66');
function sampleConcreteBoard(u: number, v: number, o: TileSample): void {
  const y = wrap01(v) * BOARDS;
  const board = Math.min(BOARDS - 1, Math.floor(y));
  const fy = y - board;
  // wood grain imprint: long along u, fine across; each board has its own grain phase
  const grain = F5.at(u + hash01(board, 0, 91), v);
  const edge = Math.min(fy, 1 - fy);
  const fin = smoothstep(0.0, 0.07, edge);                 // groove at board joints
  const step = (hash01(board, 1, 95) - 0.5) * 0.18;        // boards sit at slightly different depths
  // form-tie holes on a 1 m grid
  const tx = wrap01(u * 2) - 0.5, ty = wrap01(v * 2 + 0.25) - 0.5;
  const tie = smoothstep(0.02, 0.012, Math.hypot(tx, ty) * 0.5);
  const mottle = F6.at(u, v);
  o.h = clamp01(0.55 + step + (grain - 0.5) * 0.3 - (1 - fin) * 0.25 - tie * 0.4);
  setMix(o, CONC_A, CONC_B, clamp01(mottle * 0.9 + hash01(board, 2, 99) * 0.35 - 0.1));
  scale(o, 0.93 + grain * 0.12);
  // rain streaks: darker vertical stains
  const streak = F7.at(u, v);
  mixTo(o, CONC_STAIN, smoothstep(0.55, 0.8, streak) * 0.25 + (1 - fin) * 0.3 + tie * 0.5);
  o.rough = 0.9;
}

// ---------------------------------------------------------------- stucco / plaster

const STUCCO: RGB = hex('#ece6da'), STUCCO_SHADE: RGB = hex('#d9d1c2');
function sampleStucco(u: number, v: number, o: TileSample): void {
  const sand = F8.at(u, v);
  const trowel = F9.at(u, v);
  o.h = clamp01(0.5 + (sand - 0.5) * 0.7 + (trowel - 0.5) * 0.25);
  setMix(o, STUCCO, STUCCO_SHADE, clamp01(trowel * 1.2 - 0.25));
  scale(o, 0.95 + sand * 0.08);
  o.rough = 0.92;
}

// ---------------------------------------------------------------- dark glass curtain wall

const GLASS_A: RGB = hex('#1c2a33'), GLASS_B: RGB = hex('#27383f'), MULLION: RGB = hex('#7d858a');
function sampleGlass(u: number, v: number, o: TileSample): void {
  const x = wrap01(u) * 2, y = wrap01(v) * 2;
  const ix = Math.min(1, Math.floor(x)), iy = Math.min(1, Math.floor(y));
  const fx = x - ix, fy = y - iy;
  const d = Math.min(Math.min(fx, 1 - fx), Math.min(fy, 1 - fy)) * 1200; // mm to the panel edge
  const m = smoothstep(34, 26, d);                                      // mullion cap
  const wav = F10.at(u, v);
  o.h = clamp01(lerp(0.3 + (wav - 0.5) * 0.04, 0.9, m));
  setMix(o, GLASS_A, GLASS_B, clamp01(hash01(ix, iy, 123) * 0.8 + wav * 0.3));
  mixTo(o, MULLION, m);
  o.rough = lerp(0.08, 0.45, m);
}

// ---------------------------------------------------------------- asphalt

const ASPHALT: RGB = hex('#3a3a3d'), ASPHALT_LIGHT: RGB = hex('#77756f');
function sampleAsphalt(u: number, v: number, o: TileSample): void {
  const agg = C26.at(u, v);
  const fine = F11.at(u, v);
  const patch = F12.at(u, v);
  const stone = smoothstep(0.34, 0.12, agg);
  o.h = clamp01(0.35 + stone * 0.4 + (fine - 0.5) * 0.3);
  const k = 0.85 + patch * 0.3;
  o.r = ASPHALT[0] * k; o.g = ASPHALT[1] * k; o.b = ASPHALT[2] * k;
  mixTo(o, ASPHALT_LIGHT, stone * (0.25 + 0.5 * hash01(Math.floor(wrap01(u) * 72), Math.floor(wrap01(v) * 72), 137)) * 0.6);
  o.rough = 0.93 - stone * 0.1;
}

// ---------------------------------------------------------------- herringbone brick pavers

const PAVER_UNITS = 16; // 0.1 m units per tile; a paver is 2 x 1 units, the pattern repeats every 4
const PAVER: readonly RGB[] = ['#a15f45', '#8f5540', '#b06c4e', '#96604c', '#a9694f', '#84503d'].map(hex);
const PAVER_JOINT: RGB = hex('#8a8172');
function samplePavers(u: number, v: number, o: TileSample): void {
  const x = wrap01(u) * PAVER_UNITS, y = wrap01(v) * PAVER_UNITS;
  const ix = Math.min(PAVER_UNITS - 1, Math.floor(x)), iy = Math.min(PAVER_UNITS - 1, Math.floor(y));
  const fx = x - ix, fy = y - iy;
  const d = imod(ix - iy, 4);
  let bx: number, by: number, lx: number, ly: number; // paver id + local coords in units (long side 2)
  if (d === 0) { bx = ix; by = iy; lx = fx; ly = fy; }
  else if (d === 1) { bx = ix - 1; by = iy; lx = fx + 1; ly = fy; }
  else if (d === 3) { bx = ix; by = iy; lx = fy; ly = fx; }
  else { bx = ix; by = iy - 1; lx = fy + 1; ly = fx; }
  const edge = Math.min(Math.min(lx, 2 - lx), Math.min(ly, 1 - ly)) * 100; // mm
  const face = smoothstep(2.5, 7, edge);
  const wx = imod(bx, PAVER_UNITS), wy = imod(by, PAVER_UNITS);
  const fine = F13.at(u, v);
  o.h = clamp01(lerp(0.25, 0.7 + (hash01(wx, wy, 143) - 0.5) * 0.12 + (fine - 0.5) * 0.18, face));
  const pick = hash01(wx, wy, 145 + (d >= 2 ? 1 : 0));
  const c = PAVER[Math.min(PAVER.length - 1, Math.floor(pick * PAVER.length))];
  const k = (0.88 + hash01(wx, wy, 147) * 0.2) * (0.92 + fine * 0.16);
  o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
  mixTo(o, PAVER_JOINT, 1 - face);
  o.rough = lerp(0.95, 0.84, face);
}

// ---------------------------------------------------------------- grass

const GRASS_A: RGB = hex('#3f6b2c'), GRASS_B: RGB = hex('#6a8f3e'), GRASS_DRY: RGB = hex('#8f8f4a');
function sampleGrass(u: number, v: number, o: TileSample): void {
  const clump = F14.at(u, v);
  const blades = F15.at(u, v);
  const blades2 = F16.at(u, v);
  const dry = F17.at(u, v);
  const b = Math.max(blades, blades2);
  o.h = clamp01(0.2 + clump * 0.45 + (b - 0.5) * 0.7);
  setMix(o, GRASS_A, GRASS_B, clamp01(b * 1.3 - 0.2 + (clump - 0.5) * 0.6));
  mixTo(o, GRASS_DRY, smoothstep(0.55, 0.8, dry) * 0.4);
  scale(o, 0.9 + clump * 0.2);
  o.rough = 0.9;
}

// ---------------------------------------------------------------- bark

const BARK_A: RGB = hex('#6b5440'), BARK_B: RGB = hex('#3a2c22'), BARK_C: RGB = hex('#85705a');
function sampleBark(u: number, v: number, o: TileSample): void {
  // long vertical plates separated by narrow dark furrows, broken by a few horizontal cracks
  const wob = (BARK_WARP.at(u, v) - 0.5) * 0.05;
  const a = BARK_V.at(u + wob, v);
  const b = BARK_H.at(u, v + wob);
  const furrow = smoothstep(0.0, 0.2, Math.abs(2 * a - 1));
  const crack = smoothstep(0.0, 0.07, Math.abs(2 * b - 1));
  const plate = Math.min(furrow, 0.45 + 0.55 * crack);
  const fine = BARK_FINE.at(u, v);
  o.h = clamp01(0.12 + plate * 0.62 + (fine - 0.5) * 0.3);
  setMix(o, BARK_B, BARK_A, plate);
  mixTo(o, BARK_C, clamp01((fine - 0.45) * 2.2) * plate * 0.55);
  o.rough = 0.95;
}

// ---------------------------------------------------------------- standing-seam metal panel

const METAL_A: RGB = hex('#8f979c'), METAL_B: RGB = hex('#a2a9ad');
function sampleMetal(u: number, v: number, o: TileSample): void {
  const x = wrap01(u) * 4;
  const ix = Math.min(3, Math.floor(x));
  const fx = x - ix;
  const seam = smoothstep(0.045, 0.02, Math.min(fx, 1 - fx));       // raised seam at panel edges
  const lapD = Math.abs(wrap01(v) - 0.5);
  const lap = smoothstep(0.008, 0.003, lapD);                        // one horizontal lap joint per tile
  const brushed = F20.at(u, v);
  const oil = F21.at(u, v);                               // oil-canning
  o.h = clamp01(0.4 + seam * 0.5 - lap * 0.25 + (oil - 0.5) * 0.12 + (brushed - 0.5) * 0.03);
  setMix(o, METAL_A, METAL_B, clamp01(hash01(ix, 0, 175) * 0.6 + oil * 0.5));
  scale(o, 0.95 + brushed * 0.08 - lap * 0.25);
  o.rough = 0.38 + brushed * 0.12;
}

// ---------------------------------------------------------------- smooth concrete

const SMOOTH_A: RGB = hex('#b7b3aa'), SMOOTH_B: RGB = hex('#a29e96');
function sampleConcreteSmooth(u: number, v: number, o: TileSample): void {
  const x = wrap01(u) * 2, y = wrap01(v) * 2;
  const fx = x - Math.floor(x), fy = y - Math.floor(y);
  const joint = smoothstep(0.012, 0.004, Math.min(Math.min(fx, 1 - fx), Math.min(fy, 1 - fy)));
  const mottle = F22.at(u, v);
  const fine = F23.at(u, v);
  const holes = C27.at(u, v) < 0.07 ? 1 : 0;
  o.h = clamp01(0.6 + (mottle - 0.5) * 0.12 + (fine - 0.5) * 0.15 - joint * 0.4 - holes * 0.3);
  setMix(o, SMOOTH_A, SMOOTH_B, clamp01(mottle * 1.4 - 0.2));
  scale(o, (0.95 + fine * 0.08) * (1 - joint * 0.3 - holes * 0.2));
  o.rough = 0.85;
}

// ---------------------------------------------------------------- gravel ballast

const GRAVEL: readonly RGB[] = ['#a39d90', '#8e897e', '#b5ad9c', '#7c786f', '#9a9484'].map(hex);
function sampleGravel(u: number, v: number, o: TileSample): void {
  const d = C28.at(u, v);
  const d2 = C29.at(u + 0.37, v + 0.61);
  const pebble = smoothstep(0.55, 0.1, d);
  const pick = F24.at(u, v);
  const c = GRAVEL[Math.min(GRAVEL.length - 1, Math.floor(pick * GRAVEL.length))];
  o.h = clamp01(0.15 + pebble * 0.6 + smoothstep(0.5, 0.1, d2) * 0.2);
  const k = 0.8 + pebble * 0.3;
  o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
  o.rough = 0.9;
}

// ---------------------------------------------------------------- public sampling API

/** Evaluate tile `tile` at tile coordinates (u, v) into `out` (no allocation). Periodic with period 1. */
export function sampleTile(tile: number, u: number, v: number, out: TileSample): void {
  switch (tile) {
    case Tile.BrickRed: sampleBrick(0, u, v, out); break;
    case Tile.BrickBlend: sampleBrick(1, u, v, out); break;
    case Tile.BrickBuff: sampleBrick(2, u, v, out); break;
    case Tile.Stone: sampleStone(u, v, out); break;
    case Tile.RoofTile: sampleRoof(u, v, out); break;
    case Tile.ConcreteBoard: sampleConcreteBoard(u, v, out); break;
    case Tile.Stucco: sampleStucco(u, v, out); break;
    case Tile.Glass: sampleGlass(u, v, out); break;
    case Tile.Asphalt: sampleAsphalt(u, v, out); break;
    case Tile.Pavers: samplePavers(u, v, out); break;
    case Tile.Grass: sampleGrass(u, v, out); break;
    case Tile.Bark: sampleBark(u, v, out); break;
    case Tile.Metal: sampleMetal(u, v, out); break;
    case Tile.ConcreteSmooth: sampleConcreteSmooth(u, v, out); break;
    case Tile.Gravel: sampleGravel(u, v, out); break;
    default: out.h = 0.5; out.r = out.g = out.b = 1; out.rough = 0.8; break;
  }
  out.r = clamp01(out.r); out.g = clamp01(out.g); out.b = clamp01(out.b);
  out.rough = clamp01(out.rough);
}

const scratch = createTileSample();
/** Height (0..1) of any tile; periodic with period 1 in u and v. */
export function tileHeight(tile: number, u: number, v: number): number {
  sampleTile(tile, u, v, scratch);
  return scratch.h;
}
/** Relief of the red / UCLA-blend / buff brick tile (`variant` 0, 1, 2): mortar joints low, brick faces high. */
export function brickHeight(u: number, v: number, variant = 1): number { return tileHeight(Tile.BrickRed + variant, u, v); }
export function stoneHeight(u: number, v: number): number { return tileHeight(Tile.Stone, u, v); }
export function roofTileHeight(u: number, v: number): number { return tileHeight(Tile.RoofTile, u, v); }
export function concreteBoardHeight(u: number, v: number): number { return tileHeight(Tile.ConcreteBoard, u, v); }
export function stuccoHeight(u: number, v: number): number { return tileHeight(Tile.Stucco, u, v); }
export function glassHeight(u: number, v: number): number { return tileHeight(Tile.Glass, u, v); }
export function asphaltHeight(u: number, v: number): number { return tileHeight(Tile.Asphalt, u, v); }
export function paverHeight(u: number, v: number): number { return tileHeight(Tile.Pavers, u, v); }
export function grassHeight(u: number, v: number): number { return tileHeight(Tile.Grass, u, v); }
export function barkHeight(u: number, v: number): number { return tileHeight(Tile.Bark, u, v); }
export function metalHeight(u: number, v: number): number { return tileHeight(Tile.Metal, u, v); }

/** True where (u, v) of a brick tile lies on mortar rather than a brick face (used by tests). */
export function brickIsMortar(u: number, v: number): boolean {
  brickLayout(u, v);
  return brick.face < 0.5;
}
