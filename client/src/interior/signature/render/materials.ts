// Procedural canvas textures and the material cache of one signature interior.
// Every texture is original and generated here (no photos, no downloaded art).
// Textures tile in metres: a mesh's uv is in metres and the texture repeats every
// `size` metres (texture.repeat = 1 / size).

import * as THREE from 'three';
import type { FloorKind, FloorSpec, WallKind, WallSpec } from '../types.ts';

/** Small deterministic PRNG. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const shade = (hex: string, k: number): string => { const c = new THREE.Color(hex); c.multiplyScalar(k); return `#${c.getHexString()}`; };
const mix = (a: string, b: string, t: number): string => `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;

type Painter = (g: CanvasRenderingContext2D, n: number, r: () => number) => void;

function canvasTex(n: number, seed: number, paint: Painter, wrap = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  paint(g, n, rng(seed));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function noise(g: CanvasRenderingContext2D, n: number, r: () => number, amount: number, count = n * n * 0.08, size = 2): void {
  for (let i = 0; i < count; i++) {
    const v = r() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${amount * r()})`;
    g.fillRect(r() * n, r() * n, size, size);
  }
}

// ------------------------------------------------------------------ painters (each returns [painter, size in metres])
function floorPainter(kind: FloorKind, c1: string, c2: string): [Painter, number] {
  switch (kind) {
    case 'terrazzo': return [(g, n, r) => {
      g.fillStyle = c1; g.fillRect(0, 0, n, n);
      const chips = [shade(c1, 0.6), shade(c1, 1.25), c2, '#f4efe6', '#6d655b'];
      for (let i = 0; i < 2600; i++) { g.fillStyle = chips[(r() * chips.length) | 0]; const s = 1 + r() * 4; g.beginPath(); g.ellipse(r() * n, r() * n, s, s * (0.5 + r() * 0.5), r() * 3, 0, 7); g.fill(); }
      noise(g, n, r, 0.06);
    }, 2];
    case 'marble': return [(g, n, r) => {
      const half = n / 2;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        g.fillStyle = (i + j) % 2 ? c1 : mix(c1, c2, 0.18); g.fillRect(i * half, j * half, half, half);
        g.strokeStyle = shade(c1, 0.72); g.globalAlpha = 0.35; g.lineWidth = 1.2;
        for (let v = 0; v < 5; v++) { g.beginPath(); let x = i * half + r() * half, y = j * half; g.moveTo(x, y); while (y < (j + 1) * half) { x += (r() - 0.5) * 18; y += 6 + r() * 10; g.lineTo(x, y); } g.stroke(); }
        g.globalAlpha = 1;
      }
      g.strokeStyle = shade(c1, 0.6); g.lineWidth = 2; g.strokeRect(1, 1, half - 2, half - 2); g.strokeRect(half + 1, half + 1, half - 2, half - 2); g.strokeRect(half + 1, 1, half - 2, half - 2); g.strokeRect(1, half + 1, half - 2, half - 2);
      // inlay dot at the corners
      g.fillStyle = c2; for (const [x, y] of [[0, 0], [half, 0], [0, half], [half, half]]) { g.beginPath(); g.arc(x, y, n * 0.03, 0, 7); g.fill(); }
    }, 1.6];
    case 'checker': return [(g, n, r) => {
      const h = n / 2;
      g.fillStyle = c1; g.fillRect(0, 0, n, n); g.fillStyle = c2; g.fillRect(h, 0, h, h); g.fillRect(0, h, h, h);
      noise(g, n, r, 0.08);
      g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 2; g.strokeRect(0, 0, h, h); g.strokeRect(h, h, h, h);
    }, 1.2];
    case 'wood': return [(g, n, r) => {
      const rows = 8, h = n / rows;
      for (let i = 0; i < rows; i++) {
        let x = -r() * n;
        while (x < n) {
          const w = n * (0.4 + r() * 0.5);
          g.fillStyle = shade(c1, 0.85 + r() * 0.3); g.fillRect(x, i * h, w, h);
          g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 1;
          for (let k = 0; k < 4; k++) { g.beginPath(); const yy = i * h + r() * h; g.moveTo(x, yy); g.bezierCurveTo(x + w / 3, yy + (r() - 0.5) * 4, x + (2 * w) / 3, yy + (r() - 0.5) * 4, x + w, yy); g.stroke(); }
          g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x, i * h, 1.5, h);
          x += w;
        }
        g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, i * h, n, 1.5);
      }
    }, 1.6];
    case 'parquet': return [(g, n, r) => {
      g.fillStyle = shade(c1, 0.7); g.fillRect(0, 0, n, n);
      const s = n / 8;
      for (let i = -1; i < 9; i++) for (let j = -1; j < 9; j++) {
        g.save(); g.translate(i * s, j * s);
        const flip = (i + j) % 2 === 0;
        g.fillStyle = shade(c1, 0.8 + r() * 0.35);
        if (flip) g.fillRect(0, 0, s * 2 - 1, s / 2 - 1); else g.fillRect(0, 0, s / 2 - 1, s * 2 - 1);
        g.restore();
      }
      noise(g, n, r, 0.05);
    }, 1.2];
    case 'carpet': return [(g, n, r) => {
      g.fillStyle = c1; g.fillRect(0, 0, n, n);
      g.strokeStyle = c2; g.globalAlpha = 0.35; g.lineWidth = 3;
      const s = n / 4;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.beginPath(); g.moveTo(i * s + s / 2, j * s + 4); g.lineTo(i * s + s - 4, j * s + s / 2); g.lineTo(i * s + s / 2, j * s + s - 4); g.lineTo(i * s + 4, j * s + s / 2); g.closePath(); g.stroke(); }
      g.globalAlpha = 1;
      noise(g, n, r, 0.12, n * n * 0.25, 1);
    }, 1.4];
    case 'tile': return [(g, n, r) => {
      const k = 8, s = n / k;
      g.fillStyle = shade(c2, 1); g.fillRect(0, 0, n, n);
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) { g.fillStyle = shade(c1, 0.92 + r() * 0.12); g.fillRect(i * s + 1.5, j * s + 1.5, s - 3, s - 3); }
    }, 1.2];
    case 'stone': return [(g, n, r) => {
      g.fillStyle = shade(c1, 0.75); g.fillRect(0, 0, n, n);
      const rows = 4, h = n / rows;
      for (let i = 0; i < rows; i++) { let x = i % 2 ? -n / 6 : 0; while (x < n) { const w = n / 3; g.fillStyle = shade(c1, 0.88 + r() * 0.22); g.fillRect(x + 2, i * h + 2, w - 4, h - 4); x += w; } }
      noise(g, n, r, 0.1);
    }, 2.4];
    case 'concrete': return [(g, n, r) => { g.fillStyle = c1; g.fillRect(0, 0, n, n); noise(g, n, r, 0.12, n * n * 0.3, 2); }, 2];
    case 'brick': return [(g, n, r) => {
      g.fillStyle = shade(c2, 1); g.fillRect(0, 0, n, n);
      const rows = 12, h = n / rows, w = n / 4;
      for (let i = 0; i < rows; i++) for (let x = (i % 2) * (-w / 2); x < n; x += w) { g.fillStyle = shade(c1, 0.8 + r() * 0.35); g.fillRect(x + 1.5, i * h + 1.5, w - 3, h - 3); }
    }, 1];
  }
}

function wallPainter(kind: WallKind, c1: string, c2: string): [Painter, number] {
  switch (kind) {
    case 'plaster': return [(g, n, r) => { g.fillStyle = c1; g.fillRect(0, 0, n, n); noise(g, n, r, 0.035, n * n * 0.2, 3); }, 3];
    case 'stone': return [(g, n, r) => {
      g.fillStyle = shade(c1, 0.8); g.fillRect(0, 0, n, n);
      const rows = 6, h = n / rows;
      for (let i = 0; i < rows; i++) { let x = i % 2 ? -n / 4 : 0; while (x < n) { const w = n / 2.5 + r() * n * 0.08; g.fillStyle = shade(c1, 0.92 + r() * 0.12); g.fillRect(x + 1.5, i * h + 1.5, w - 3, h - 3); x += w; } }
      noise(g, n, r, 0.05);
    }, 3.6];
    case 'brick': return floorPainter('brick', c1, c2);
    case 'tile': return floorPainter('tile', c1, c2);
    case 'wood': return floorPainter('wood', c1, c2);
    case 'panel': return [(g, n, r) => {
      g.fillStyle = shade(c1, 0.85); g.fillRect(0, 0, n, n);
      const p = n / 2, m = n * 0.06;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        g.fillStyle = shade(c1, 1.02 + r() * 0.06); g.fillRect(i * p + m, j * p + m, p - 2 * m, p - 2 * m);
        g.strokeStyle = shade(c1, 0.6); g.lineWidth = 3; g.strokeRect(i * p + m, j * p + m, p - 2 * m, p - 2 * m);
        g.strokeStyle = shade(c1, 1.3); g.lineWidth = 1; g.strokeRect(i * p + m + 3, j * p + m + 3, p - 2 * m - 6, p - 2 * m - 6);
      }
      noise(g, n, r, 0.04);
    }, 1.6];
  }
}

const FLOOR_DEFAULT: Record<FloorKind, [string, string]> = {
  terrazzo: ['#cfc6b4', '#8f7f66'], marble: ['#e3dccd', '#9a8f7a'], checker: ['#e9e3d4', '#2f2b27'], wood: ['#9a6a3e', '#5b3a1e'], parquet: ['#a87443', '#6b4422'],
  carpet: ['#6b2f35', '#c9a55f'], tile: ['#d8d2c4', '#8c867a'], stone: ['#c4b79c', '#8a7d66'], concrete: ['#a9a59c', '#7f7b72'], brick: ['#9a4f36', '#d2c6b0'],
};
const WALL_DEFAULT: Record<WallKind, [string, string]> = {
  plaster: ['#ebe3d2', '#c9bfa9'], stone: ['#d4c7ab', '#a3957a'], brick: ['#9a4f36', '#d2c6b0'], wood: ['#8a5a33', '#5b3a1e'], panel: ['#86603c', '#4e3420'], tile: ['#e9e4d8', '#bdb6a6'],
};

export interface MatOpts { map?: THREE.Texture; side?: THREE.Side; transparent?: boolean; opacity?: number; unlit?: boolean; additive?: boolean }

/**
 * Material cache of one interior. Materials are shared by key; dispose() frees every
 * material and texture created here. Lit materials use vertex colours (tint × baked AO).
 */
export class MaterialKit {
  private mats = new Map<string, THREE.Material>();
  private texs = new Map<string, THREE.Texture>();
  private seed = 1;

  /** Get or create a material. Lit materials are MeshLambertMaterial with vertex colours. */
  get(key: string, make: () => MatOpts = () => ({})): THREE.Material {
    let m = this.mats.get(key);
    if (!m) {
      const o = make();
      if (o.unlit) {
        m = new THREE.MeshBasicMaterial({ map: o.map ?? null, vertexColors: true, side: o.side ?? THREE.FrontSide, transparent: !!o.transparent || !!o.additive, opacity: o.opacity ?? 1, depthWrite: !o.additive && !o.transparent, blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending, fog: false });
      } else {
        m = new THREE.MeshLambertMaterial({ map: o.map ?? null, vertexColors: true, side: o.side ?? THREE.FrontSide, transparent: !!o.transparent, opacity: o.opacity ?? 1, depthWrite: !o.transparent });
      }
      m.name = key;
      this.mats.set(key, m);
    }
    return m;
  }

  tex(key: string, make: () => THREE.Texture): THREE.Texture {
    let t = this.texs.get(key);
    if (!t) { t = make(); this.texs.set(key, t); }
    return t;
  }

  /** Plain lit vertex-coloured material (colour comes from the geometry). */
  plain(side: THREE.Side = THREE.FrontSide): string { const k = `plain:${side}`; this.get(k, () => ({ side })); return k; }
  /** Unlit glow (bulbs, lit glass). */
  glow(): string { this.get('glow', () => ({ unlit: true })); return 'glow'; }
  /** Additive translucent (light shafts, halos). */
  additive(map?: THREE.Texture, key = 'additive'): string { this.get(key, () => ({ unlit: true, additive: true, map, side: THREE.DoubleSide, opacity: 1 })); return key; }

  floor(spec: FloorSpec): { key: string; size: number } {
    const o = typeof spec === 'string' ? { kind: spec } : spec;
    const [d1, d2] = FLOOR_DEFAULT[o.kind];
    const c1 = o.color ?? d1, c2 = o.color2 ?? d2;
    const [paint, size0] = floorPainter(o.kind, c1, c2);
    const size = (o as { scale?: number }).scale ?? size0;
    const key = `floor:${o.kind}:${c1}:${c2}`;
    this.get(key, () => ({ map: this.tex(key, () => canvasTex(256, this.seed++, paint)) }));
    return { key, size };
  }

  wall(spec: WallSpec): { key: string; size: number } {
    const o = typeof spec === 'string' ? { kind: spec } : spec;
    const [d1, d2] = WALL_DEFAULT[o.kind];
    const c1 = o.color ?? d1, c2 = o.color2 ?? d2;
    const [paint, size] = wallPainter(o.kind, c1, c2);
    const key = `wall:${o.kind}:${c1}:${c2}`;
    this.get(key, () => ({ map: this.tex(key, () => canvasTex(256, this.seed++, paint)) }));
    return { key, size };
  }

  /** Any custom painted texture material (key must be unique per pattern). */
  painted(key: string, paint: Painter, n = 256, opts: MatOpts = {}): string {
    this.get(key, () => ({ ...opts, map: this.tex(key, () => canvasTex(n, this.seed++, paint)) }));
    return key;
  }

  dispose(): void {
    for (const m of this.mats.values()) m.dispose();
    for (const t of this.texs.values()) t.dispose();
    this.mats.clear(); this.texs.clear();
  }
}

// ------------------------------------------------------------------ shared painters for parts
export const PAINT = {
  /** Book spines in shelves (a 1 m × 0.4 m shelf bay repeated). */
  books: ((g, n, r) => {
    const cols = ['#7a2b24', '#2f4a6b', '#2f5b3a', '#8a6a2e', '#4a2f52', '#6b4a32', '#1f2f3f', '#9a8a6a', '#5a1f1f', '#3a3a3a'];
    g.fillStyle = '#3a2516'; g.fillRect(0, 0, n, n);
    const shelves = 4, h = n / shelves;
    for (let s = 0; s < shelves; s++) {
      let x = 2;
      while (x < n - 2) {
        const w = 4 + r() * 9, bh = h * (0.62 + r() * 0.3);
        g.fillStyle = cols[(r() * cols.length) | 0]; g.fillRect(x, s * h + h - bh - 3, w - 1, bh);
        if (r() < 0.5) { g.fillStyle = 'rgba(230,200,120,0.6)'; g.fillRect(x + 1, s * h + h - bh + 4, w - 3, 2); }
        x += w;
      }
      g.fillStyle = '#5a3a22'; g.fillRect(0, s * h + h - 3, n, 3);
    }
  }) as Painter,
  /** Stencilled ceiling panel (abstract original motif). */
  stencil: (c1: string, c2: string, c3: string): Painter => (g, n) => {
    g.fillStyle = c1; g.fillRect(0, 0, n, n);
    g.strokeStyle = c2; g.lineWidth = n * 0.03; g.strokeRect(n * 0.06, n * 0.06, n * 0.88, n * 0.88);
    g.fillStyle = c3;
    for (let i = 0; i < 8; i++) { g.save(); g.translate(n / 2, n / 2); g.rotate((i * Math.PI) / 4); g.beginPath(); g.ellipse(0, n * 0.18, n * 0.05, n * 0.14, 0, 0, 7); g.fill(); g.restore(); }
    g.fillStyle = c2; g.beginPath(); g.arc(n / 2, n / 2, n * 0.07, 0, 7); g.fill();
    for (const [x, y] of [[0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]]) { g.beginPath(); g.arc(x * n, y * n, n * 0.03, 0, 7); g.fill(); }
  },
  /** Painted beam soffit: chevrons and bands. */
  beam: (c1: string, c2: string, c3: string): Painter => (g, n) => {
    g.fillStyle = c1; g.fillRect(0, 0, n, n);
    g.fillStyle = c2; g.fillRect(0, 0, n, n * 0.12); g.fillRect(0, n * 0.88, n, n * 0.12);
    g.fillStyle = c3;
    for (let x = 0; x < n; x += n / 4) { g.beginPath(); g.moveTo(x, n * 0.25); g.lineTo(x + n / 8, n * 0.5); g.lineTo(x, n * 0.75); g.lineTo(x + n / 16, n * 0.5); g.closePath(); g.fill(); }
  },
  /** Dome tiles / stars / rays (u around, v up). */
  dome: (pattern: 'plain' | 'tiles' | 'stars' | 'rays', c1: string, c2: string): Painter => (g, n, r) => {
    g.fillStyle = c1; g.fillRect(0, 0, n, n);
    if (pattern === 'tiles') {
      const k = 16, s = n / k;
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) { g.fillStyle = (i + j) % 3 === 0 ? c2 : (i + j) % 3 === 1 ? shade(c1, 0.92) : mix(c1, c2, 0.35); g.fillRect(i * s + 1, j * s + 1, s - 2, s - 2); }
    } else if (pattern === 'stars') {
      g.fillStyle = c2;
      for (let i = 0; i < 90; i++) { const x = r() * n, y = r() * n, s = 2 + r() * 4; g.beginPath(); for (let k = 0; k < 10; k++) { const a = (k * Math.PI) / 5, rr = k % 2 ? s * 0.45 : s; g.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a)); } g.fill(); }
    } else if (pattern === 'rays') {
      for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? c2 : shade(c1, 0.95); g.fillRect((i * n) / 16, 0, n / 16, n); }
    }
    noise(g, n, r, 0.04);
  },
  /** Leaded glass: diamond quarries; stained: abstract coloured panes (original pattern). */
  glass: (kind: 'clear' | 'leaded' | 'stained', palette: string[]): Painter => (g, n, r) => {
    if (kind === 'stained') {
      g.fillStyle = '#20242a'; g.fillRect(0, 0, n, n);
      const k = 6, s = n / k;
      for (let i = 0; i < k; i++) for (let j = 0; j < k * 2; j++) { g.fillStyle = palette[(r() * palette.length) | 0]; g.fillRect(i * s + 2, (j * s) / 2 + 2, s - 4, s / 2 - 4); }
      g.strokeStyle = '#20242a'; g.lineWidth = 5; g.beginPath(); g.arc(n / 2, n / 2, n * 0.3, 0, 7); g.stroke();
    } else {
      g.fillStyle = kind === 'clear' ? '#dfeaf2' : '#e9efe6'; g.fillRect(0, 0, n, n);
      if (kind === 'leaded') {
        g.strokeStyle = 'rgba(40,40,40,0.75)'; g.lineWidth = 2;
        const s = n / 6;
        for (let i = -6; i < 12; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s + n, n); g.stroke(); g.beginPath(); g.moveTo(i * s + n, 0); g.lineTo(i * s, n); g.stroke(); }
      } else {
        g.strokeStyle = 'rgba(60,60,60,0.6)'; g.lineWidth = 3; g.strokeRect(0, 0, n, n); g.beginPath(); g.moveTo(n / 2, 0); g.lineTo(n / 2, n); g.moveTo(0, n / 2); g.lineTo(n, n / 2); g.stroke();
      }
    }
  },
  /** Vertical gradient for light shafts (bright at the window, fading out). */
  shaft: ((g, n) => {
    const gr = g.createLinearGradient(0, 0, 0, n);
    gr.addColorStop(0, 'rgba(255,248,225,0.55)'); gr.addColorStop(0.6, 'rgba(255,248,225,0.18)'); gr.addColorStop(1, 'rgba(255,248,225,0)');
    g.fillStyle = gr; g.fillRect(0, 0, n, n);
    const gx = g.createLinearGradient(0, 0, n, 0);
    gx.addColorStop(0, 'rgba(0,0,0,1)'); gx.addColorStop(0.15, 'rgba(0,0,0,0)'); gx.addColorStop(0.85, 'rgba(0,0,0,0)'); gx.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = gx; g.fillRect(0, 0, n, n); g.globalCompositeOperation = 'source-over';
  }) as Painter,
  /** Original abstract artwork placeholder (blocks + arcs from a seeded palette). */
  abstract: (palette: string[]): Painter => (g, n, r) => {
    g.fillStyle = palette[0]; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 14; i++) { g.fillStyle = palette[1 + ((r() * (palette.length - 1)) | 0)]; g.globalAlpha = 0.55 + r() * 0.4; g.fillRect(r() * n, r() * n, n * (0.1 + r() * 0.35), n * (0.05 + r() * 0.25)); }
    g.globalAlpha = 0.8; g.lineWidth = n * 0.02;
    for (let i = 0; i < 5; i++) { g.strokeStyle = palette[1 + ((r() * (palette.length - 1)) | 0)]; g.beginPath(); g.arc(r() * n, r() * n, n * (0.1 + r() * 0.3), r() * 6, r() * 6 + 2); g.stroke(); }
    g.globalAlpha = 1;
  },
  /** Rug with border. */
  rug: (c1: string, c2: string): Painter => (g, n, r) => {
    g.fillStyle = c2; g.fillRect(0, 0, n, n);
    g.fillStyle = c1; g.fillRect(n * 0.06, n * 0.06, n * 0.88, n * 0.88);
    g.strokeStyle = c2; g.lineWidth = 3; g.strokeRect(n * 0.12, n * 0.12, n * 0.76, n * 0.76);
    g.fillStyle = c2; g.globalAlpha = 0.5;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { g.beginPath(); g.arc(n * (0.2 + i * 0.12), n * (0.2 + j * 0.12), n * 0.02, 0, 7); g.fill(); }
    g.globalAlpha = 1; noise(g, n, r, 0.1, n * n * 0.2, 1);
  },
};
export { shade, mix };
