// Lamppost banners: the pairs of blue-and-gold pole banners that hang from street lamps all over campus ("#1 | UCLA",
// "GO | BRUINS") plus a Big Ten championship set. Each lamp carries two banners on iron arms, one on either side of
// the pole, in the vertical plane that points at the path the lamp faces, so people walking along the path see their
// faces. One canvas atlas holds every panel; an instanced attribute picks the pair per lamp, and the cloth sways a
// little in the sky's wind.
import * as THREE from 'three';
import type { PoiUniforms } from './materials.ts';
import { hash01 } from './util.ts';

/** Panels of the atlas, left to right. The last cell is plain iron for the arms. */
export const BANNER_PANELS = ['#1', 'UCLA', 'GO', 'BRUINS', 'BIG TEN', 'CHAMPIONS', 'TROPHY', 'IRON'] as const;
export type BannerPanel = (typeof BANNER_PANELS)[number];
const CELLS = BANNER_PANELS.length;
const IRON_CELL = CELLS - 1;
const CELL_W = 160, CELL_H = 384;

/** Which two panels hang on one lamp ([toward the path, away from it]) and how often each pair appears. */
export const BANNER_PAIRS: readonly { panels: readonly [BannerPanel, BannerPanel]; weight: number; theme: 'spirit' | 'big-ten' }[] = [
  { panels: ['#1', 'UCLA'], weight: 3, theme: 'spirit' },
  { panels: ['GO', 'BRUINS'], weight: 3, theme: 'spirit' },
  { panels: ['BIG TEN', 'CHAMPIONS'], weight: 2.5, theme: 'big-ten' },
  { panels: ['TROPHY', 'UCLA'], weight: 1.5, theme: 'big-ten' },
];

// Model (metres, lamp origin = ground centre, local -z faces the path): arms at two heights, cloth between them.
export const BANNER_TOP_Y = 3.32;
export const BANNER_BOTTOM_Y = 1.98;
const NEAR = 0.1, FAR = 0.66, ARM_OUT = 0.72, ARM_T = 0.035;

export interface BannerInstance { x: number; y: number; z: number; yaw: number; pair: number }

/**
 * Lamps that get banners, from a chunk's lamp list (x, y, z, yaw, scale per `stride`). Lamps standing well above the
 * terrain (parking-deck roofs) are skipped; the pair is a stable hash of the position.
 */
export function planBanners(lamps: ArrayLike<number>, stride: number, groundAt: (x: number, z: number) => number): BannerInstance[] {
  const total = BANNER_PAIRS.reduce((s, p) => s + p.weight, 0);
  const out: BannerInstance[] = [];
  for (let o = 0; o + stride <= lamps.length; o += stride) {
    const x = lamps[o], y = lamps[o + 1], z = lamps[o + 2], yaw = lamps[o + 3];
    const g = groundAt(x, z);
    if (Number.isFinite(g) && y - g > 1.5) continue;
    let r = hash01(`${x.toFixed(1)},${z.toFixed(1)}`, 41) * total, pair = 0;
    while (pair < BANNER_PAIRS.length - 1 && r >= BANNER_PAIRS[pair].weight) r -= BANNER_PAIRS[pair++].weight;
    out.push({ x, y, z, yaw, pair });
  }
  return out;
}

/**
 * Two banners + four arms. Attributes: position, normal, uv (inside a cell), `sel` (0 = first panel, 1 = second panel,
 * 2 = iron) and `sway` (0 at the arm, 1 at the free bottom edge).
 */
export function buildBannerGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], sel: number[] = [], sway: number[] = [], idx: number[] = [];
  const quad = (p: number[][], n: number[], u: number[][], s: number, w: number[]): void => {
    const b = pos.length / 3;
    for (let i = 0; i < 4; i++) { pos.push(...p[i]); nor.push(...n); uv.push(...u[i]); sel.push(s); sway.push(w[i]); }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  const T = BANNER_TOP_Y, B = BANNER_BOTTOM_Y;
  // cloth: local z from the pole outwards (near panel toward -z, the path), both faces with text reading the right way
  for (const [s, dir] of [[0, -1], [1, 1]] as const) {
    const a = NEAR * dir, c = FAR * dir;
    // face seen from +x: text runs left to right = from +z to -z. From this side the far cloth is on the left, so it
    // shows the first panel and the pair still reads in order ("#1 UCLA" from both sides).
    const [l, r] = a > c ? [a, c] : [c, a];
    quad([[0.004, B, l], [0.004, B, r], [0.004, T, r], [0.004, T, l]], [1, 0, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], 1 - s, [1, 1, 0, 0]);
    // face seen from -x: left to right = from -z to +z
    quad([[-0.004, B, r], [-0.004, B, l], [-0.004, T, l], [-0.004, T, r]], [-1, 0, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], s, [1, 1, 0, 0]);
  }
  // arms: thin boxes from the pole out past the cloth, top and bottom, both sides
  const box = (y: number, z0: number, z1: number): void => {
    const h = ARM_T / 2, u = [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5], [0.5, 0.5]];
    const lo = Math.min(z0, z1), hi = Math.max(z0, z1);
    quad([[-h, y + h, lo], [h, y + h, lo], [h, y + h, hi], [-h, y + h, hi]].reverse(), [0, 1, 0], u, 2, [0, 0, 0, 0]);
    quad([[-h, y - h, lo], [h, y - h, lo], [h, y - h, hi], [-h, y - h, hi]], [0, -1, 0], u, 2, [0, 0, 0, 0]);
    quad([[h, y - h, hi], [h, y - h, lo], [h, y + h, lo], [h, y + h, hi]], [1, 0, 0], u, 2, [0, 0, 0, 0]);
    quad([[-h, y - h, lo], [-h, y - h, hi], [-h, y + h, hi], [-h, y + h, lo]], [-1, 0, 0], u, 2, [0, 0, 0, 0]);
    const e = z1 > z0 ? hi : lo, n = z1 > z0 ? 1 : -1;
    const cap = [[-h, y - h, e], [h, y - h, e], [h, y + h, e], [-h, y + h, e]];
    quad(n > 0 ? cap : [...cap].reverse(), [0, 0, n], u, 2, [0, 0, 0, 0]);
  };
  for (const dir of [-1, 1]) {
    box(T + ARM_T / 2, 0.04 * dir, ARM_OUT * dir);
    box(B - ARM_T / 2, 0.04 * dir, ARM_OUT * dir);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('sel', new THREE.Float32BufferAttribute(sel, 1));
  g.setAttribute('sway', new THREE.Float32BufferAttribute(sway, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** Instanced banner mesh for one chunk: matrix = lamp position / yaw, `aPair` = the two atlas cells. */
export function buildBannerMesh(geom: THREE.BufferGeometry, mat: THREE.Material, list: readonly BannerInstance[]): THREE.InstancedMesh {
  const g = geom.clone();
  const cells = new Float32Array(list.length * 2);
  list.forEach((b, i) => {
    const [a, c] = BANNER_PAIRS[b.pair].panels;
    cells[i * 2] = BANNER_PANELS.indexOf(a);
    cells[i * 2 + 1] = BANNER_PANELS.indexOf(c);
  });
  g.setAttribute('aPair', new THREE.InstancedBufferAttribute(cells, 2));
  const mesh = new THREE.InstancedMesh(g, mat, list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  list.forEach((b, i) => mesh.setMatrixAt(i, m.compose(p.set(b.x, b.y, b.z), q.setFromAxisAngle(up, b.yaw), s)));
  return mesh;
}

/** Lit banner cloth: samples the atlas cell the instance picked and swings its bottom edge in the wind. */
export function createBannerMaterial(map: THREE.Texture, u: PoiUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.85, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = u.night;
    shader.uniforms.uWindStrength = u.wind.strength;
    shader.uniforms.uWindTime = u.wind.time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float sel;
        attribute float sway;
        attribute vec2 aPair;
        uniform float uWindStrength;
        uniform float uWindTime;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        {
          float cell = sel > 1.5 ? ${IRON_CELL.toFixed(1)} : mix(aPair.x, aPair.y, sel);
          vMapUv = vec2((cell + clamp(uv.x, 0.002, 0.998)) / ${CELLS.toFixed(1)}, uv.y);
        }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float st = clamp(uWindStrength, 0.0, 1.0);
          float phase = instanceMatrix[3][0] * 0.29 + instanceMatrix[3][2] * 0.17;
          transformed.x += sway * (0.025 + 0.11 * st) * sin(uWindTime * (1.3 + 1.6 * st) + phase + sel * 1.7);
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.18 * uNight;');
  };
  m.customProgramCacheKey = () => 'poi-banner';
  m.name = 'poi-banners';
  return m;
}

// ---- atlas ----

const BLUE = '#2774ae', DARK_BLUE = '#005587', NAVY = '#003b5c', GOLD = '#ffd100', DARK_GOLD = '#ffb81c', WHITE = '#ffffff';

type Ctx = CanvasRenderingContext2D;

/** Text fitted into a box, optionally turned to read bottom-to-top like the "UCLA" banners. */
function fitText(c: Ctx, text: string, cx: number, cy: number, maxW: number, maxH: number, color: string, turned = false, weight = 900): void {
  c.save();
  c.translate(cx, cy);
  if (turned) c.rotate(-Math.PI / 2);
  const w = turned ? maxH : maxW, h = turned ? maxW : maxH;
  let size = h;
  c.font = `${weight} ${size}px "Arial Black", Arial, Helvetica, sans-serif`;
  const tw = c.measureText(text).width;
  if (tw > w) size = Math.floor(size * (w / tw));
  c.font = `${weight} ${size}px "Arial Black", Arial, Helvetica, sans-serif`;
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, 0, size * 0.04);
  c.restore();
}

/** Faint paw-print / bear-claw texture behind the lettering, like the printed banners. */
function pawPattern(c: Ctx, x0: number, color: string): void {
  c.save();
  c.globalAlpha = 0.12;
  c.fillStyle = color;
  for (let i = 0; i < 5; i++) {
    const px = x0 + 40 + (i % 2) * 70, py = 50 + i * 72;
    c.beginPath(); c.ellipse(px, py + 10, 16, 13, 0, 0, Math.PI * 2); c.fill();
    for (const [dx, dy] of [[-15, -10], [-5, -18], [6, -18], [16, -10]]) { c.beginPath(); c.arc(px + dx, py + dy, 5.5, 0, Math.PI * 2); c.fill(); }
  }
  c.restore();
}

function star(c: Ctx, x: number, y: number, r: number, color: string): void {
  c.save();
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath();
  c.fill();
  c.restore();
}

function trophy(c: Ctx, cx: number, cy: number, s: number, color: string): void {
  c.save();
  c.fillStyle = color;
  c.beginPath();                                    // cup
  c.moveTo(cx - 34 * s, cy - 40 * s);
  c.lineTo(cx + 34 * s, cy - 40 * s);
  c.quadraticCurveTo(cx + 32 * s, cy + 10 * s, cx, cy + 18 * s);
  c.quadraticCurveTo(cx - 32 * s, cy + 10 * s, cx - 34 * s, cy - 40 * s);
  c.fill();
  c.lineWidth = 7 * s;
  c.strokeStyle = color;
  for (const d of [-1, 1]) {                        // handles
    c.beginPath();
    c.arc(cx + d * 34 * s, cy - 22 * s, 15 * s, d > 0 ? -Math.PI / 2 : Math.PI / 2, d > 0 ? Math.PI / 2 : (3 * Math.PI) / 2);
    c.stroke();
  }
  c.fillRect(cx - 6 * s, cy + 16 * s, 12 * s, 20 * s);   // stem
  c.fillRect(cx - 26 * s, cy + 34 * s, 52 * s, 12 * s);  // base
  c.restore();
}

function drawPanel(c: Ctx, panel: BannerPanel, x0: number): void {
  const W = CELL_W, H = CELL_H, cx = x0 + W / 2;
  const bg = (top: string, bottom: string): void => {
    const gr = c.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, top); gr.addColorStop(1, bottom);
    c.fillStyle = gr;
    c.fillRect(x0, 0, W, H);
  };
  const hem = (color: string): void => { c.fillStyle = color; c.fillRect(x0, 0, W, 10); c.fillRect(x0, H - 10, W, 10); };
  switch (panel) {
    case '#1':
      bg(BLUE, DARK_BLUE); pawPattern(c, x0, WHITE); hem(DARK_BLUE);
      fitText(c, '1', cx + 14, H * 0.52, W * 0.78, H * 0.62, GOLD);
      fitText(c, '#', x0 + 30, H * 0.6, 40, 56, GOLD);
      break;
    case 'UCLA':
      bg(BLUE, DARK_BLUE); pawPattern(c, x0, WHITE); hem(DARK_BLUE);
      fitText(c, 'UCLA', cx, H / 2, W * 0.72, H * 0.86, WHITE, true);
      break;
    case 'GO':
      bg(GOLD, DARK_GOLD); hem(DARK_BLUE);
      fitText(c, 'GO', cx, H * 0.5, W * 0.8, H * 0.5, BLUE, true);
      break;
    case 'BRUINS':
      bg(BLUE, DARK_BLUE); pawPattern(c, x0, WHITE); hem(GOLD);
      fitText(c, 'BRUINS', cx, H / 2, W * 0.7, H * 0.88, GOLD, true);
      break;
    case 'BIG TEN':
      bg(NAVY, DARK_BLUE); hem(GOLD);
      c.strokeStyle = GOLD; c.lineWidth = 4; c.strokeRect(x0 + 12, 18, W - 24, H - 36);
      fitText(c, 'BIG', cx, H * 0.27, W * 0.7, 80, WHITE);
      fitText(c, 'TEN', cx, H * 0.47, W * 0.7, 80, WHITE);
      star(c, cx, H * 0.72, 34, GOLD);
      star(c, cx - 44, H * 0.75, 12, GOLD);
      star(c, cx + 44, H * 0.75, 12, GOLD);
      break;
    case 'CHAMPIONS':
      bg(GOLD, DARK_GOLD); hem(NAVY);
      c.strokeStyle = NAVY; c.lineWidth = 4; c.strokeRect(x0 + 12, 18, W - 24, H - 36);
      fitText(c, 'CHAMPIONS', cx, H / 2, W * 0.62, H * 0.84, NAVY, true);
      break;
    case 'TROPHY':
      bg(BLUE, NAVY); pawPattern(c, x0, WHITE); hem(GOLD);
      trophy(c, cx, H * 0.36, 1.05, GOLD);
      fitText(c, 'BIG TEN', cx, H * 0.66, W * 0.78, 34, WHITE);
      fitText(c, 'CHAMPS', cx, H * 0.78, W * 0.78, 40, GOLD);
      star(c, cx, H * 0.9, 12, WHITE);
      break;
    case 'IRON':
      c.fillStyle = '#2b2f36';
      c.fillRect(x0, 0, W, H);
      break;
  }
}

/** The atlas canvas (CELLS panels side by side). */
export function drawBannerAtlas(canvas: HTMLCanvasElement): HTMLCanvasElement {
  canvas.width = CELL_W * CELLS;
  canvas.height = CELL_H;
  const c = canvas.getContext('2d');
  if (!c) return canvas;
  BANNER_PANELS.forEach((p, i) => drawPanel(c, p, i * CELL_W));
  return canvas;
}

export function createBannerTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(drawBannerAtlas(canvas));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.name = 'poi-banner-atlas';
  return t;
}
