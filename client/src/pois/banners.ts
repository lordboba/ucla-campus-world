// Lamppost banners: the pairs of UCLA pole banners that hang from street lamps all over campus, in the campus style
// (UCLA Blue cloth printed with a darker tonal foliage pattern, gold and white block type): "#1 | UCLA" and
// "GO | BRUINS", plus this season's news, the Big Ten Championship Game against Indiana (Dec 5, 2026, Indianapolis)
// and the 2026 NCAA women's basketball national title. Each lamp carries two banners on iron arms with finials, one
// on either side of the pole, in the vertical plane that points at the path the lamp faces, so people walking along
// the path see their faces. One canvas atlas holds every panel; an instanced attribute picks the pair per lamp, and
// the cloth (slightly bowed, with soft folds) sways a little in the sky's wind.
import * as THREE from 'three';
import type { PoiUniforms } from './materials.ts';
import { hash01 } from './util.ts';

/** Panels of the atlas, left to right. The last cell is plain iron for the arms. */
export const BANNER_PANELS = ['#1', 'UCLA', 'GO', 'BRUINS', 'TITLE GAME', 'BEAT IU', 'NATL CHAMPS', 'WBB', 'IRON'] as const;
export type BannerPanel = (typeof BANNER_PANELS)[number];
const CELLS = BANNER_PANELS.length;
const IRON_CELL = CELLS - 1;
const CELL_W = 256, CELL_H = 624;

export type BannerTheme = 'spirit' | 'big-ten-game' | 'hoops-title';
/** Which two panels hang on one lamp (in reading order) and how often each pair appears. */
export const BANNER_PAIRS: readonly { panels: readonly [BannerPanel, BannerPanel]; weight: number; theme: BannerTheme }[] = [
  { panels: ['#1', 'UCLA'], weight: 3, theme: 'spirit' },
  { panels: ['GO', 'BRUINS'], weight: 2, theme: 'spirit' },
  { panels: ['TITLE GAME', 'BEAT IU'], weight: 2.5, theme: 'big-ten-game' },
  { panels: ['NATL CHAMPS', 'WBB'], weight: 2.5, theme: 'hoops-title' },
];

// Model (metres, lamp origin = ground centre, local -z faces the path): arms at two heights, cloth between them.
// Proportions of the real banners: about 1 : 2.4, hung just under the lamp head.
export const BANNER_TOP_Y = 3.42;
export const BANNER_BOTTOM_Y = 1.98;
const NEAR = 0.08, FAR = 0.68, ARM_OUT = 0.76, ARM_T = 0.032, BOW = 0.035;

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
 * Two banners + arms. Attributes: position, normal, uv (inside a cell), `sel` (0 = first panel, 1 = second panel,
 * 2 = iron) and `sway` (0 at the top arm, 1 at the bottom edge).
 */
export function buildBannerGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], sel: number[] = [], sway: number[] = [], idx: number[] = [];
  const quad = (p: number[][], n: number[], u: number[][], s: number, w: number[]): void => {
    const b = pos.length / 3;
    for (let i = 0; i < 4; i++) { pos.push(...p[i]); nor.push(...n); uv.push(...u[i]); sel.push(s); sway.push(w[i]); }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  const T = BANNER_TOP_Y, B = BANNER_BOTTOM_Y, NU = 6, NV = 4;
  // cloth: a grid bowed out of the plane (the fabric pulls between the two rods), one face each side
  const cloth = (zl: number, zr: number, side: 1 | -1, s: number, bowSign: number): void => {
    const b = pos.length / 3;
    for (let j = 0; j <= NV; j++) {
      const v = j / NV, y = B + (T - B) * v;
      for (let i = 0; i <= NU; i++) {
        const u = i / NU, z = zl + (zr - zl) * u;
        const bow = bowSign * BOW * Math.sin(Math.PI * u) * (0.6 + 0.4 * Math.sin(Math.PI * v));
        pos.push(bow + side * 0.003, y, z); nor.push(side, 0, 0); uv.push(u, v); sel.push(s); sway.push(1 - v);
      }
    }
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
      const a = b + j * (NU + 1) + i, c = a + NU + 1;
      idx.push(a, a + 1, c + 1, a, c + 1, c);
    }
  };
  for (const [s, dir] of [[0, -1], [1, 1]] as const) {
    const a = NEAR * dir, c = FAR * dir;
    const [l, r] = a > c ? [a, c] : [c, a];
    const bowSign = dir;   // the two banners bow opposite ways, like real cloth does
    // face seen from +x: left to right = from +z to -z; the far cloth is on the left there, so it shows the first
    // panel and the pair still reads in order ("#1 UCLA") from both sides
    cloth(l, r, 1, 1 - s, bowSign);
    // face seen from -x: left to right = from -z to +z
    cloth(r, l, -1, s, bowSign);
  }
  const u = [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5], [0.5, 0.5]], still = [0, 0, 0, 0];
  /** Axis-aligned iron box (centre, half sizes). */
  const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): void => {
    const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy, z0 = cz - hz, z1 = cz + hz;
    quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], u, 2, still);
    quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], u, 2, still);
    quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], u, 2, still);
    quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], u, 2, still);
    quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], u, 2, still);
    quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], u, 2, still);
  };
  const h = ARM_T / 2;
  for (const y of [T + h, B - h]) {
    box(0, y, 0, 0.085, 0.05, 0.085);                                       // clamp collar on the pole
    for (const dir of [-1, 1]) {
      box(0, y, dir * (0.06 + ARM_OUT) / 2, h, h, (ARM_OUT - 0.06) / 2);    // rod
      box(0, y, dir * (ARM_OUT + 0.03), 0.03, 0.03, 0.03);                 // finial
    }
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

// UCLA brand colours
const BLUE = '#2774ae', GOLD = '#ffd100', WHITE = '#ffffff';
const FONT = '"Arial Black", "Helvetica Neue", Arial, "Liberation Sans", Helvetica, sans-serif';

type Ctx = CanvasRenderingContext2D;

/** Small deterministic random sequence (the atlas must look the same every load). */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
}

/**
 * Block type fitted into a box: heavy, slightly condensed, optionally turned to read bottom to top like the "UCLA"
 * banners. A stroke in the same colour thickens the strokes towards the athletic display face.
 */
function fitText(c: Ctx, text: string, cx: number, cy: number, maxW: number, maxH: number, color: string, o: { turned?: boolean; squeeze?: number; track?: number; heavy?: number } = {}): void {
  const turned = o.turned ?? false, squeeze = o.squeeze ?? 0.86, track = o.track ?? 0;
  c.save();
  c.translate(cx, cy);
  if (turned) c.rotate(-Math.PI / 2);
  const w = turned ? maxH : maxW, h = turned ? maxW : maxH;
  let size = h * 1.32;                                  // cap height is about 0.72 of the font size
  c.font = `900 ${size}px ${FONT}`;
  const width = (): number => (c.measureText(text).width + track * size * (text.length - 1)) * squeeze;
  if (width() > w) { size *= w / width(); c.font = `900 ${size}px ${FONT}`; }
  c.scale(squeeze, 1);
  c.fillStyle = color;
  c.strokeStyle = color;
  c.lineJoin = 'round';
  c.lineWidth = size * (o.heavy ?? 0.035);
  c.textBaseline = 'alphabetic';
  const total = width() / squeeze;
  let x = -total / 2;
  const base = size * 0.36;                             // centre the caps on cy
  for (const ch of track ? [...text] : [text]) {
    c.textAlign = 'left';
    c.fillText(ch, x, base);
    c.strokeText(ch, x, base);
    x += c.measureText(ch).width + track * size;
  }
  c.restore();
}

/**
 * The printed tonal artwork of the campus banners: soft darker-blue foliage (leaf clusters and branches, like the
 * eucalyptus and sycamores of campus) with a few lighter highlights, heaviest along the edges.
 */
function foliage(c: Ctx, x0: number, seed: number): void {
  const W = CELL_W, H = CELL_H, r = rng(seed);
  c.save();
  c.beginPath(); c.rect(x0, 0, W, H); c.clip();
  // broad soft shading first
  const g = c.createLinearGradient(x0, 0, x0 + W, 0);
  g.addColorStop(0, 'rgba(0,59,92,0.28)'); g.addColorStop(0.35, 'rgba(0,59,92,0.0)'); g.addColorStop(0.7, 'rgba(0,59,92,0.05)'); g.addColorStop(1, 'rgba(0,59,92,0.3)');
  c.fillStyle = g; c.fillRect(x0, 0, W, H);
  // branches
  c.strokeStyle = 'rgba(0,50,90,0.22)';
  c.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    let x = x0 + (r() < 0.5 ? r() * W * 0.3 : W - r() * W * 0.3), y = H * (0.15 + r() * 0.85);
    c.lineWidth = 3 + r() * 5;
    c.beginPath(); c.moveTo(x, y);
    for (let k = 0; k < 5; k++) { x += (r() - 0.5) * 60; y -= 30 + r() * 50; c.lineTo(x, y); }
    c.stroke();
  }
  // leaves
  for (let i = 0; i < 150; i++) {
    const edge = r() < 0.75;
    const x = x0 + (edge ? (r() < 0.5 ? r() * W * 0.32 : W - r() * W * 0.32) : r() * W), y = r() * H;
    const len = 10 + r() * 24, wid = len * (0.28 + r() * 0.15), a = r() * Math.PI * 2;
    const light = r() < 0.18;
    c.fillStyle = light ? `rgba(120,180,230,${0.08 + r() * 0.08})` : `rgba(0,${40 + Math.floor(r() * 30)},${80 + Math.floor(r() * 30)},${0.14 + r() * 0.16})`;
    c.save();
    c.translate(x, y); c.rotate(a);
    c.beginPath();
    c.moveTo(-len / 2, 0);
    c.quadraticCurveTo(0, -wid, len / 2, 0);
    c.quadraticCurveTo(0, wid, -len / 2, 0);
    c.fill();
    c.restore();
  }
  c.restore();
}

/** Soft vertical folds and the sewn pole pockets top and bottom (same cloth, a shade darker, with a stitch line). */
function finish(c: Ctx, x0: number, seed: number): void {
  const W = CELL_W, H = CELL_H, r = rng(seed * 7 + 3);
  c.save();
  for (let i = 0; i < 4; i++) {
    const fx = x0 + W * (0.15 + r() * 0.7), fw = 14 + r() * 22;
    const g = c.createLinearGradient(fx - fw, 0, fx + fw, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.5, `rgba(0,0,0,${0.05 + r() * 0.05})`); g.addColorStop(1, 'rgba(255,255,255,0.03)');
    c.fillStyle = g; c.fillRect(fx - fw, 0, fw * 2, H);
  }
  const pocket = 22;
  c.fillStyle = 'rgba(0,30,60,0.3)';
  c.fillRect(x0, 0, W, pocket); c.fillRect(x0, H - pocket, W, pocket);
  c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = 1.5; c.setLineDash([5, 4]);
  for (const y of [pocket + 3, H - pocket - 3]) { c.beginPath(); c.moveTo(x0 + 4, y); c.lineTo(x0 + W - 4, y); c.stroke(); }
  c.setLineDash([]);
  c.restore();
}

function star(c: Ctx, x: number, y: number, rad: number, color: string): void {
  c.save();
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? rad * 0.42 : rad;
    c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath(); c.fill();
  c.restore();
}

function football(c: Ctx, cx: number, cy: number, s: number): void {
  c.save();
  c.translate(cx, cy); c.rotate(-0.5);
  c.fillStyle = '#7a4a26';
  c.beginPath(); c.ellipse(0, 0, 52 * s, 30 * s, 0, 0, Math.PI * 2); c.fill();
  c.strokeStyle = WHITE; c.lineWidth = 4 * s;
  for (const d of [-1, 1]) { c.beginPath(); c.moveTo(d * 36 * s, -12 * s); c.lineTo(d * 36 * s, 12 * s); c.stroke(); }
  c.beginPath(); c.moveTo(-20 * s, 0); c.lineTo(20 * s, 0); c.stroke();
  c.lineWidth = 3 * s;
  for (let i = -3; i <= 3; i++) { c.beginPath(); c.moveTo(i * 6 * s, -6 * s); c.lineTo(i * 6 * s, 6 * s); c.stroke(); }
  c.restore();
}

function basketball(c: Ctx, cx: number, cy: number, rad: number): void {
  c.save();
  c.fillStyle = '#e8772e';
  c.beginPath(); c.arc(cx, cy, rad, 0, Math.PI * 2); c.fill();
  c.strokeStyle = '#2a1a10'; c.lineWidth = rad * 0.07;
  c.beginPath(); c.arc(cx, cy, rad, 0, Math.PI * 2); c.stroke();
  c.beginPath(); c.arc(cx, cy, rad, 0, Math.PI * 2); c.clip();
  c.beginPath(); c.moveTo(cx - rad, cy); c.lineTo(cx + rad, cy); c.stroke();
  c.beginPath(); c.moveTo(cx, cy - rad); c.lineTo(cx, cy + rad); c.stroke();
  for (const d of [-1, 1]) { c.beginPath(); c.arc(cx + d * rad * 1.25, cy, rad * 0.9, 0, Math.PI * 2); c.stroke(); }
  c.restore();
}

/** Thin gold rules framing a block of type. */
function rule(c: Ctx, x0: number, y: number, color = GOLD): void {
  c.fillStyle = color;
  c.fillRect(x0 + 34, y - 2.5, CELL_W - 68, 5);
}

function drawPanel(c: Ctx, panel: BannerPanel, x0: number, index: number): void {
  const W = CELL_W, H = CELL_H, cx = x0 + W / 2;
  if (panel === 'IRON') { c.fillStyle = '#23272d'; c.fillRect(x0, 0, W, H); return; }
  // every panel: UCLA Blue cloth (a touch deeper toward the bottom) with the tonal foliage print
  const bg = c.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, BLUE); bg.addColorStop(1, '#22679c');
  c.fillStyle = bg; c.fillRect(x0, 0, W, H);
  foliage(c, x0, 11 + index * 17);
  switch (panel) {
    case '#1':
      fitText(c, '1', cx + 20, H * 0.52, W * 0.5, H * 0.5, GOLD, { squeeze: 0.8, heavy: 0.05 });
      fitText(c, '#', x0 + 62, H * 0.6, 44, 60, GOLD, { squeeze: 0.9 });
      break;
    case 'UCLA':
      fitText(c, 'UCLA', cx, H * 0.5, W * 0.62, H * 0.82, WHITE, { turned: true, squeeze: 0.95, track: 0.02, heavy: 0.03 });
      break;
    case 'GO':
      fitText(c, 'GO', cx, H * 0.5, W * 0.66, H * 0.56, GOLD, { turned: true, squeeze: 0.95, heavy: 0.04 });
      break;
    case 'BRUINS':
      fitText(c, 'BRUINS', cx, H * 0.5, W * 0.6, H * 0.84, WHITE, { turned: true, squeeze: 0.9, heavy: 0.03 });
      break;
    case 'TITLE GAME':
      // Big Ten Championship Game, Dec 5 2026 in Indianapolis
      fitText(c, 'BIG TEN', cx, H * 0.15, W * 0.74, 50, WHITE);
      fitText(c, 'CHAMPIONSHIP', cx, H * 0.235, W * 0.74, 30, GOLD, { squeeze: 0.8 });
      fitText(c, 'GAME', cx, H * 0.3, W * 0.74, 30, GOLD, { squeeze: 0.8, track: 0.12 });
      football(c, cx, H * 0.46, 1.25);
      rule(c, x0, H * 0.58);
      fitText(c, 'UCLA', cx, H * 0.645, W * 0.7, 46, WHITE);
      fitText(c, 'VS', cx, H * 0.715, W * 0.7, 22, GOLD);
      fitText(c, 'INDIANA', cx, H * 0.78, W * 0.74, 38, WHITE, { squeeze: 0.8 });
      rule(c, x0, H * 0.835);
      fitText(c, 'DEC 5  INDIANAPOLIS', cx, H * 0.88, W * 0.76, 18, WHITE, { squeeze: 0.85 });
      break;
    case 'BEAT IU':
      fitText(c, 'BEAT', cx, H * 0.14, W * 0.7, 46, GOLD, { track: 0.08 });
      fitText(c, 'INDIANA', cx, H * 0.56, W * 0.6, H * 0.66, WHITE, { turned: true, squeeze: 0.88, heavy: 0.03 });
      break;
    case 'NATL CHAMPS':
      // 2026 NCAA women's basketball national champions (79-51 over South Carolina, 37-1)
      fitText(c, '2026', cx, H * 0.13, W * 0.66, 50, GOLD, { track: 0.04 });
      basketball(c, cx, H * 0.3, 46);
      fitText(c, 'NATIONAL', cx, H * 0.465, W * 0.74, 40, WHITE, { squeeze: 0.8 });
      fitText(c, 'CHAMPIONS', cx, H * 0.54, W * 0.76, 40, WHITE, { squeeze: 0.74 });
      rule(c, x0, H * 0.6);
      fitText(c, "WOMEN'S", cx, H * 0.66, W * 0.7, 28, GOLD);
      fitText(c, 'BASKETBALL', cx, H * 0.72, W * 0.74, 28, GOLD, { squeeze: 0.78 });
      rule(c, x0, H * 0.77);
      star(c, cx, H * 0.85, 22, GOLD);
      break;
    case 'WBB':
      fitText(c, 'CHAMPS', cx, H * 0.47, W * 0.6, H * 0.66, GOLD, { turned: true, squeeze: 0.9, heavy: 0.035 });
      fitText(c, '37-1', cx, H * 0.88, W * 0.66, 44, WHITE, { track: 0.04 });
      break;
  }
  finish(c, x0, index + 1);
}

/** The atlas canvas (CELLS panels side by side). */
export function drawBannerAtlas(canvas: HTMLCanvasElement): HTMLCanvasElement {
  canvas.width = CELL_W * CELLS;
  canvas.height = CELL_H;
  const c = canvas.getContext('2d');
  if (!c) return canvas;
  BANNER_PANELS.forEach((p, i) => drawPanel(c, p, i * CELL_W, i));
  return canvas;
}

export function createBannerTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(drawBannerAtlas(canvas));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.name = 'poi-banner-atlas';
  return t;
}
