// Mesh builder for a dining venue. Draw calls: shell (floors, walls, ceiling, trim) + furniture merged into ONE
// lit mesh, chairs/stools instanced (laptop/desktop), one unlit decal mesh (menu boards, signs, art, light
// panels) from one canvas atlas, one window-glass mesh (colour follows daylight), the outside backdrop and the
// closed-state shutters. Lighting is baked into vertex colours + a hemisphere light, one directional light and a
// preset-gated number of warm point lights.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { DiningVenue } from '../../../shared/dining.ts';
import { Geo } from '../dorms/geo.ts';
import { hashInts } from '../dorms/geom.ts';
import type { DiningItem, DiningItemKind, DiningLayout, DRect } from './types.ts';
import { diningPrototype } from './protos.ts';
import { DINING_WALL_T, diningColliders, wallPieces, type DiningBox } from './geom.ts';

export interface DiningBuild {
  group: THREE.Group;
  colliders: DiningBox[];
  lights: THREE.Light[];
  ceiling: THREE.Mesh;
  drawCalls: number;
  triangles: number;
  /** 0 = night, 1 = full day: window glass, backdrop, ambient + sun. */
  setDaylight(k: number): void;
  /** Open: counters uncovered, servery lit. Closed: roll-down shutters, servery dimmed. */
  setOpen(open: boolean): void;
  /** Redraw the hours sign (status line). */
  setStatusText(lines: string[]): void;
  dispose(): void;
}

let litMat: THREE.MeshLambertMaterial | null = null;
let live = 0;
function litMaterial(): THREE.MeshLambertMaterial {
  if (litMat) return litMat;
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', [
      '#if defined( USE_COLOR_ALPHA )',
      '  vColor = vec4( color.rgb, 1.0 );',
      '  #ifdef USE_INSTANCING_COLOR',
      '    vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, color.a );',
      '  #endif',
      '#else',
      '  #include <color_vertex>',
      '#endif',
    ].join('\n'));
  };
  m.customProgramCacheKey = () => 'dining-lit-tintmask';
  litMat = m;
  return m;
}

const hex = (s: string, fb: number): number => { const v = /^#?([0-9a-f]{6})$/i.exec(s ?? ''); return v ? parseInt(v[1], 16) : fb; };
const UPHOLSTERY = [0x2774ae, 0xc9a227, 0x8a3b3b, 0x3f6f5a, 0x5b4b8a, 0xd0763a, 0x2f4858, 0x9c6644];
const UMBRELLA = [0x2774ae, 0xe8e2d0, 0x3f6f5a, 0xc9a227];
const FOOD_TINTS = [0xd9553a, 0xe8c04a, 0x5d9a4a, 0x8a5a33, 0xf0e2c0, 0xe58a35];

// ------------------------------------------------------------------------------------------- atlas

interface Cell { x: number; y: number; w: number; h: number; }
class Atlas {
  readonly W = 1024;
  private rowY = 0; private rowH = 0; private x = 0;
  readonly cells: Cell[] = [];
  alloc(w: number, h: number): number {
    if (this.x + w > this.W) { this.rowY += this.rowH; this.x = 0; this.rowH = 0; }
    this.cells.push({ x: this.x, y: this.rowY, w, h });
    this.x += w; this.rowH = Math.max(this.rowH, h);
    return this.cells.length - 1;
  }
  get H(): number { return this.rowY + this.rowH; }
  uv(i: number, H: number): [number, number, number, number] {
    const c = this.cells[i], e = 1;
    return [(c.x + e) / this.W, 1 - (c.y + c.h - e) / H, (c.x + c.w - e) / this.W, 1 - (c.y + e) / H];
  }
}
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
function fit(g: CanvasRenderingContext2D, text: string, max: number, px: number, weight = 700, min = 12): void {
  g.font = `${weight} ${px}px ${FONT}`;
  while (px > min && g.measureText(text).width > max) { px -= 2; g.font = `${weight} ${px}px ${FONT}`; }
}

type Painter = (g: CanvasRenderingContext2D, c: Cell) => void;

function menuPainter(title: string, lines: string[], accent: string): Painter {
  return (g, c) => {
    g.fillStyle = '#1f2326'; g.fillRect(c.x, c.y, c.w, c.h);
    g.fillStyle = accent; g.fillRect(c.x, c.y, c.w, 10); g.fillRect(c.x, c.y + c.h - 6, c.w, 6);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff';
    fit(g, title, c.w - 40, 52);
    g.fillText(title, c.x + c.w / 2, c.y + 48);
    g.fillStyle = '#e8dcb8';
    const txt = lines.slice(0, 3).join('  ·  ');
    fit(g, txt, c.w - 40, 26, 500);
    g.fillText(txt, c.x + c.w / 2, c.y + c.h - 40);
  };
}
function signPainter(text: string, bg: string, fg: string, sub?: string): Painter {
  return (g, c) => {
    g.fillStyle = bg; g.fillRect(c.x, c.y, c.w, c.h);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = fg;
    fit(g, text, c.w - 30, Math.min(84, c.h * 0.62), 800);
    g.fillText(text, c.x + c.w / 2, c.y + (sub ? c.h * 0.4 : c.h / 2));
    if (sub) { g.globalAlpha = 0.85; fit(g, sub, c.w - 30, c.h * 0.22, 600); g.fillText(sub, c.x + c.w / 2, c.y + c.h * 0.78); g.globalAlpha = 1; }
  };
}
function artPainter(seed: number): Painter {
  // original abstract art: overlapping soft shapes in a campus-ish palette
  return (g, c) => {
    const pal = ['#2774ae', '#ffd100', '#8bb8e8', '#f2efe6', '#e0794a', '#3f6f5a', '#c9a227'];
    let s = seed >>> 0;
    const rnd = (): number => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    g.fillStyle = '#2b2b2b'; g.fillRect(c.x, c.y, c.w, c.h);
    g.fillStyle = pal[Math.floor(rnd() * pal.length)]; g.fillRect(c.x + 8, c.y + 8, c.w - 16, c.h - 16);
    g.save(); g.beginPath(); g.rect(c.x + 8, c.y + 8, c.w - 16, c.h - 16); g.clip();
    for (let i = 0; i < 7; i++) {
      g.fillStyle = pal[Math.floor(rnd() * pal.length)]; g.globalAlpha = 0.55 + rnd() * 0.4;
      const x = c.x + rnd() * c.w, y = c.y + rnd() * c.h, r = 20 + rnd() * c.h * 0.5;
      g.beginPath();
      if (i % 3 === 0) g.arc(x, y, r, 0, Math.PI * 2); else g.rect(x - r, y - r * 0.4, r * 1.6, r * 0.8);
      g.fill();
    }
    g.restore(); g.globalAlpha = 1;
  };
}

function muralPainter(seed: number, accent: string): Painter {
  // an imaginary sea with coastlines and islands (original; inspired by the dossier's "map mural" description only)
  return (g, c) => {
    let s = seed >>> 0;
    const rnd = (): number => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    g.fillStyle = accent; g.fillRect(c.x, c.y, c.w, c.h);
    g.fillStyle = '#efe6cf';
    const blob = (cx: number, cy: number, r: number): void => {
      g.beginPath();
      for (let a = 0; a <= 24; a++) { const t = (a / 24) * Math.PI * 2, rr = r * (0.7 + rnd() * 0.5); const x = cx + Math.cos(t) * rr * 1.6, y = cy + Math.sin(t) * rr; if (a) g.lineTo(x, y); else g.moveTo(x, y); }
      g.closePath(); g.fill();
    };
    // northern coast along the top, a long peninsula, islands
    g.beginPath(); g.moveTo(c.x, c.y); for (let x = 0; x <= c.w; x += 16) g.lineTo(c.x + x, c.y + 40 + Math.sin(x / 70 + seed) * 22 + rnd() * 10); g.lineTo(c.x + c.w, c.y); g.fill();
    blob(c.x + c.w * 0.35, c.y + c.h * 0.45, 34); blob(c.x + c.w * 0.62, c.y + c.h * 0.6, 22); blob(c.x + c.w * 0.8, c.y + c.h * 0.35, 26);
    for (let i = 0; i < 9; i++) blob(c.x + rnd() * c.w, c.y + c.h * (0.3 + rnd() * 0.6), 5 + rnd() * 9);
    g.beginPath(); g.moveTo(c.x, c.y + c.h); for (let x = 0; x <= c.w; x += 16) g.lineTo(c.x + x, c.y + c.h - 30 - Math.sin(x / 90) * 18 - rnd() * 8); g.lineTo(c.x + c.w, c.y + c.h); g.fill();
    g.strokeStyle = 'rgba(239,230,207,0.35)'; g.lineWidth = 2;
    for (let x = 60; x < c.w; x += 120) { g.beginPath(); g.moveTo(c.x + x, c.y); g.lineTo(c.x + x, c.y + c.h); g.stroke(); }
    for (let y = 50; y < c.h; y += 80) { g.beginPath(); g.moveTo(c.x, c.y + y); g.lineTo(c.x + c.w, c.y + y); g.stroke(); }
    g.lineWidth = 10; g.strokeStyle = '#2b2b2b'; g.strokeRect(c.x + 5, c.y + 5, c.w - 10, c.h - 10);
  };
}

// ------------------------------------------------------------------------------------------- builder

const POINTS: Record<QualityPreset, number> = { phone: 0, laptop: 3, desktop: 6 };
const INSTANCE_MIN = 24;
const CLUTTER: Record<QualityPreset, number> = { phone: 0, laptop: 0.35, desktop: 0.6 };

export interface DiningBuildOptions { open: boolean; daylight: number; statusLines: string[]; }

export function buildDiningInterior(layout: DiningLayout, venue: DiningVenue, quality: QualityPreset, opts: DiningBuildOptions): DiningBuild {
  live++;
  const H = layout.ceiling, W = layout.width, D = layout.depth, t = DINING_WALL_T / 2;
  const group = new THREE.Group();
  group.name = `dining:${layout.venueId}`;
  const lit = litMaterial();
  const shell = new Geo(), ceil = new Geo(), decal = new Geo(true), glass = new Geo(), shut = new Geo();
  const floorCol = hex(venue.look.floor, 0x9a8a74), wallCol = hex(venue.look.wall, 0xefe6d6), accent = hex(venue.look.accent, 0x2774ae);
  const accentCss = `#${accent.toString(16).padStart(6, '0')}`;
  const chairCol = hex(venue.look.chair ?? '', accent);
  const pendantCol = hex(venue.look.pendant ?? '', accent);
  const cell = quality === 'phone' ? 4 : 1.5;

  // ---- floors -------------------------------------------------------------------------------------
  const floorRect = (r: DRect, col: number, checker: boolean, y = 0): void => {
    const nx = Math.max(1, Math.ceil((r.x1 - r.x0) / cell)), nz = Math.max(1, Math.ceil((r.z1 - r.z0) / cell));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const xa = r.x0 + ((r.x1 - r.x0) * i) / nx, xb = r.x0 + ((r.x1 - r.x0) * (i + 1)) / nx;
      const za = r.z0 + ((r.z1 - r.z0) * j) / nz, zb = r.z0 + ((r.z1 - r.z0) * (j + 1)) / nz;
      const edge = (ii: number, jj: number): number => (ii === 0 || jj === 0 || ii === nx || jj === nz ? 0.78 : 1);
      const k = checker && (i + j) % 2 ? 0.92 : 1;
      shell.quad(xa, y, zb, xb, y, zb, xb, y, za, xa, y, za, 0, 1, 0, col, 0, edge(i, j + 1) * k, edge(i + 1, j + 1) * k, edge(i + 1, j) * k, edge(i, j) * k);
    }
  };
  const sv = layout.servery;
  floorRect({ x0: 0, z0: 0, x1: W, z1: sv.z1 }, 0xc9bfae, true);
  floorRect({ x0: 0, z0: sv.z1, x1: W, z1: D }, floorCol, false);
  if (venue.look.aisle) shell.box(layout.entry.x - 1.15, 0, sv.z1, layout.entry.x + 1.15, 0.006, D - 0.1, hex(venue.look.aisle, 0xd8d0c2));   // terrazzo walkway
  shell.box(layout.entry.x - 1.4, 0, D - 2.0, layout.entry.x + 1.4, 0.012, D - 0.05, 0x3a3532);           // entry mat
  // outside: ground plane all around (seen through the glass), patio deck
  const gx0 = Math.min(-30, layout.bounds.x0 - 20), gx1 = Math.max(W + 30, layout.bounds.x1 + 20), gz0 = -30, gz1 = D + 30;
  shell.quad(gx0, -0.05, gz1, gx1, -0.05, gz1, gx1, -0.05, gz0, gx0, -0.05, gz0, 0, 1, 0, 0x6f8f4e, 0);
  if (layout.patio) floorRect(layout.patio, 0xb9b2a6, true, 0.002);

  // ---- walls with windows / openings ----------------------------------------------------------------------
  const winY0 = venue.look.windows === 'tall' ? 0.5 : 1.15, winY1 = venue.look.windows === 'few' ? 2.4 : H - 0.45;
  const winStep = venue.look.windows === 'few' ? 5.0 : 2.6;
  const mounts = layout.items.filter((i) => i.y !== undefined && (i.kind === 'art-panel' || i.kind === 'hours-sign') || ['beverage-wall', 'grab-cooler', 'dish-return', 'hand-sink', 'cereal-bar'].includes(i.kind));
  /** Wall coordinate ranges blocked for windows on a side (tall wall-hugging things). */
  // the mural (when the venue has one) takes a stretch of one side wall: no windows there
  const muralOnE = layout.items.some((i) => i.kind === 'beverage-wall' && i.x < W / 2);
  const muralLen = Math.min(D - layout.servery.z1 - 3, 9), muralZ = (layout.servery.z1 + D) / 2;
  const blocked = (side: 'N' | 'S' | 'E' | 'W', a: number, b: number): boolean => {
    if (venue.look.mural && side === (muralOnE ? 'E' : 'W') && b > muralZ - muralLen / 2 - 0.3 && a < muralZ + muralLen / 2 + 0.3) return true;
    for (const it of mounts) {
      const near = side === 'S' ? it.z > D - 1.0 : side === 'N' ? it.z < 1.0 : side === 'W' ? it.x < 1.0 : it.x > W - 1.0;
      if (!near) continue;
      const c = side === 'S' || side === 'N' ? it.x : it.z;
      const q = (Math.round(it.rot / (Math.PI / 2)) & 1) === 1;
      const half = (side === 'S' || side === 'N') === !q ? it.w / 2 : it.d / 2;
      if (b > c - half - 0.2 && a < c + half + 0.2) return true;
    }
    return false;
  };
  const wallBox = (side: 'N' | 'S' | 'E' | 'W', a: number, b: number, y0: number, y1: number, col: number, grow = 0, top?: number): void => {
    if (side === 'N') shell.box(a, y0, -t - grow, b, y1, t + grow, col, 0, top);
    else if (side === 'S') shell.box(a, y0, D - t - grow, b, y1, D + t + grow, col, 0, top);
    else if (side === 'W') shell.box(-t - grow, y0, a, t + grow, y1, b, col, 0, top);
    else shell.box(W - t - grow, y0, a, W + t + grow, y1, b, col, 0, top);
  };
  const pane = (side: 'N' | 'S' | 'E' | 'W', a: number, b: number, y0: number, y1: number): void => {
    // glass on both faces (seen from inside and from the patio)
    const off = 0.01;
    if (side === 'N' || side === 'S') {
      const z = side === 'N' ? 0 : D;
      glass.quad(a, y0, z + off, b, y0, z + off, b, y1, z + off, a, y1, z + off, 0, 0, 1, 0xffffff, 0);
      glass.quad(b, y0, z - off, a, y0, z - off, a, y1, z - off, b, y1, z - off, 0, 0, -1, 0xffffff, 0);
    } else {
      const x = side === 'W' ? 0 : W;
      glass.quad(x + off, y0, b, x + off, y0, a, x + off, y1, a, x + off, y1, b, 1, 0, 0, 0xffffff, 0);
      glass.quad(x - off, y0, a, x - off, y0, b, x - off, y1, b, x - off, y1, a, -1, 0, 0, 0xffffff, 0);
    }
  };
  for (const side of ['N', 'S', 'W', 'E'] as const) {
    const len = side === 'N' || side === 'S' ? W : D;
    for (const [a0, b0] of wallPieces(layout, side, true)) {
      // window bays along this piece (never on the servery back wall, never inside the servery on side walls)
      const bays: [number, number][] = [];
      if (side !== 'N') {
        const lo = side === 'S' ? 0.8 : sv.z1 + 0.4, hi = len - 0.8;
        for (let c = Math.max(a0, lo) + 0.4; c + winStep - 0.6 <= Math.min(b0, hi); c += winStep) {
          const wa = c, wb = c + winStep - 0.6;
          if (!blocked(side, wa, wb)) bays.push([wa, wb]);
        }
      }
      let cur = a0;
      for (const [wa, wb] of bays) {
        if (wa > cur) wallBox(side, cur, wa, 0, H, wallCol);
        wallBox(side, wa, wb, 0, winY0, wallCol); wallBox(side, wa, wb, winY1, H, wallCol);
        wallBox(side, wa, wb, winY0 - 0.05, winY0, 0xe8e4da, 0.06);                   // sill
        wallBox(side, (wa + wb) / 2 - 0.03, (wa + wb) / 2 + 0.03, winY0, winY1, 0x3b3f45, 0.01); // mullion
        pane(side, wa, wb, winY0, winY1);
        cur = wb;
      }
      if (b0 > cur) wallBox(side, cur, b0, 0, H, wallCol);
      wallBox(side, a0, b0, 0, 0.12, 0x4a4038, 0.012);                                   // base
      wallBox(side, a0, b0, 2.2, 2.32, accent, 0.012);                                    // accent band
    }
  }
  // servery back wall: tiled backsplash
  shell.box(0.1, 0.9, t, W - 0.1, 2.2, t + 0.012, 0xe4e0d8);
  // openings: entry doors (closed glass, framed), patio doors (open)
  for (const o of layout.openings) {
    const top = o.kind === 'entry' ? 2.5 : 2.4;
    wallBox(o.side, o.a, o.b, top, H, wallCol);
    wallBox(o.side, o.a - 0.06, o.a, 0, top, 0x2f3338, 0.03); wallBox(o.side, o.b, o.b + 0.06, 0, top, 0x2f3338, 0.03);
    wallBox(o.side, o.a, o.b, top - 0.06, top, 0x2f3338, 0.03);
    if (o.kind === 'entry') {
      wallBox(o.side, (o.a + o.b) / 2 - 0.03, (o.a + o.b) / 2 + 0.03, 0, top, 0x2f3338, 0.01);
      wallBox(o.side, o.a, o.b, 0, 0.12, 0x2f3338, -0.02);
      wallBox(o.side, o.a, o.b, 1.0, 1.05, 0xc9ced3, 0.02);
      pane(o.side, o.a + 0.05, o.b - 0.05, 0.12, top - 0.06);
    }
  }
  // side door to the rest of the building (wood leaf, frame, sign)
  let sideSign = -1;
  if (layout.sideDoor) {
    const sd = layout.sideDoor, side = sd.wall, hw = 0.55;
    wallBox(side, sd.z - hw - 0.06, sd.z - hw, 0, 2.2, 0x4a3a2c, 0.04); wallBox(side, sd.z + hw, sd.z + hw + 0.06, 0, 2.2, 0x4a3a2c, 0.04);
    wallBox(side, sd.z - hw, sd.z + hw, 2.14, 2.2, 0x4a3a2c, 0.04);
    wallBox(side, sd.z - hw, sd.z + hw, 0.02, 2.14, 0x8a5a3c, 0.025);
  }
  // ceiling + soffit over the servery edge
  const ceilCol = venue.look.ceiling === 'open' ? 0x3a3d42 : venue.look.ceiling === 'wood' ? 0xb08a5e : 0xf1eee6;
  ceil.quad(0, H, 0, W, H, 0, W, H, D, 0, H, D, 0, -1, 0, ceilCol, 0);
  if (venue.look.ceiling === 'open') for (let z = 3; z < D - 1; z += 6) ceil.box(0.2, H - 0.5, z - 0.25, W - 0.2, H - 0.05, z + 0.25, 0x9aa0a6);
  if (venue.look.ceiling === 'wood') for (let x = 0.6; x < W - 0.3; x += 1.2) ceil.box(x - 0.08, H - 0.18, 0.1, x + 0.08, H - 0.01, D - 0.1, 0x8a6440);
  shell.box(0, H - 0.7, sv.z1 - 0.35, W, H, sv.z1, wallCol);
  shell.box(0, H - 0.72, sv.z1 - 0.37, W, H - 0.68, sv.z1 + 0.02, accent);

  // ---- decals (atlas) -----------------------------------------------------------------------------------
  const atlas = new Atlas();
  const painters: { i: number; p: Painter }[] = [];
  const light = atlas.alloc(16, 16);
  painters.push({ i: light, p: (g, c) => { g.fillStyle = '#fff6df'; g.fillRect(c.x, c.y, c.w, c.h); } });
  const soffit = atlas.alloc(1024, 128);
  painters.push({ i: soffit, p: signPainter(venue.name, accentCss, '#ffffff', venue.concept.length < 60 ? venue.concept : undefined) });
  if (layout.sideDoor) { sideSign = atlas.alloc(512, 96); painters.push({ i: sideSign, p: signPainter(`${venue.buildingName}: rooms upstairs`, '#2b2f36', '#ffffff') }); }
  let mural = -1;
  if (venue.look.mural) { mural = atlas.alloc(1024, 320); painters.push({ i: mural, p: muralPainter(layout.seed, accentCss) }); }
  const exitSign = atlas.alloc(128, 48);
  painters.push({ i: exitSign, p: signPainter('EXIT', '#1a6b32', '#ffffff') });
  let hoursCell = -1;
  const decalFor = new Map<DiningItem, number>();
  for (const it of layout.items) {
    if (it.kind === 'menu-board' || (it.label && (it.kind === 'beverage-wall' || it.kind === 'grab-cooler'))) {
      const st = layout.stations.find((s) => s.id === it.stationId);
      const i = atlas.alloc(512, 160);
      painters.push({ i, p: menuPainter(it.label ?? st?.name ?? '', st?.dishes ?? [], accentCss) });
      decalFor.set(it, i);
    } else if (it.kind === 'hours-sign') {
      hoursCell = atlas.alloc(256, 320);
      decalFor.set(it, hoursCell);
    } else if (it.kind === 'art-panel') {
      const i = atlas.alloc(256, 176);
      painters.push({ i, p: artPainter(hashInts(layout.seed, it.variant)) });
      decalFor.set(it, i);
    }
  }
  let statusLines = opts.statusLines;
  const paintHours: Painter = (g, c) => {
    g.fillStyle = '#f7f3ea'; g.fillRect(c.x, c.y, c.w, c.h);
    g.fillStyle = accentCss; g.fillRect(c.x, c.y, c.w, 64);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff';
    fit(g, venue.shortName || venue.name, c.w - 20, 30, 800); g.fillText(venue.shortName || venue.name, c.x + c.w / 2, c.y + 32);
    g.fillStyle = '#23272b';
    statusLines.slice(0, 7).forEach((ln, k) => { fit(g, ln, c.w - 24, k === 0 ? 24 : 18, k === 0 ? 800 : 500, 10); g.fillText(ln, c.x + c.w / 2, c.y + 92 + k * 32); });
  };
  if (hoursCell >= 0) painters.push({ i: hoursCell, p: paintHours });

  let canvas: HTMLCanvasElement | null = null, texture: THREE.CanvasTexture | null = null;
  const AH = Math.max(16, atlas.H);
  if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    canvas.width = atlas.W; canvas.height = AH;
    const g = canvas.getContext('2d')!;
    for (const { i, p } of painters) p(g, atlas.cells[i]);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
  }
  const uvOf = (i: number): [number, number, number, number] => atlas.uv(i, AH);
  /** A decal on a wall plane facing direction rot (0 = faces north / −z). */
  const wallDecal = (cx: number, y0: number, cz: number, w: number, h: number, rot: number, uv: [number, number, number, number]): void => {
    const s = Math.sin(rot), c = Math.cos(rot);
    // right vector (as seen by a viewer looking at the face): for rot 0 (facing −z) the viewer looks +z, right = −x
    const rx = -c, rz = s, nx = -s, nz = -c;
    const ax = cx - rx * w / 2, az = cz - rz * w / 2, bx = cx + rx * w / 2, bz = cz + rz * w / 2;
    decal.quad(ax + nx * 0.015, y0, az + nz * 0.015, bx + nx * 0.015, y0, bz + nz * 0.015, bx + nx * 0.015, y0 + h, bz + nz * 0.015, ax + nx * 0.015, y0 + h, az + nz * 0.015, nx, 0, nz, 0xffffff, 0, 1, 1, 1, 1, uv);
  };
  // soffit sign faces south over the servery edge
  wallDecal(W / 2, H - 0.66, sv.z1 + 0.025, Math.min(W - 2, 12), 0.6, Math.PI, uvOf(soffit));
  wallDecal(layout.entry.x, 2.62, D - 0.12, 0.9, 0.34, 0, uvOf(exitSign));
  if (mural >= 0) {
    // the long side wall away from the beverage wall, above the booths: an original stylised coastline map
    wallDecal(muralOnE ? W - t : t, 1.3, muralZ, muralLen, muralLen * 0.3125, muralOnE ? Math.PI / 2 : -Math.PI / 2, uvOf(mural));
  }
  if (layout.sideDoor && sideSign >= 0) {
    const sd = layout.sideDoor;
    wallDecal(sd.wall === 'W' ? t : W - t, 2.3, sd.z, 1.6, 0.3, sd.wall === 'W' ? -Math.PI / 2 : Math.PI / 2, uvOf(sideSign));
  }
  for (const [it, i] of decalFor) {
    const y = it.y ?? 2.3;
    if (it.kind === 'beverage-wall' || it.kind === 'grab-cooler') {
      // sign above the unit, on the wall it backs onto
      const fr = it.rot, s = Math.sin(fr), c = Math.cos(fr);
      wallDecal(it.x + s * (it.d / 2 - 0.02), 2.3, it.z + c * (it.d / 2 - 0.02), Math.min(2.4, it.w - 0.4), 0.7, fr, uvOf(i));
      continue;
    }
    if (it.kind === 'menu-board' && it.z > 0.5) {
      // hanging island sign: both faces
      wallDecal(it.x, y, it.z, it.w, it.h, Math.PI, uvOf(i)); wallDecal(it.x, y, it.z, it.w, it.h, 0, uvOf(i));
      shell.box(it.x - it.w / 2, y + it.h, it.z - 0.02, it.x - it.w / 2 + 0.02, H, it.z + 0.02, 0x2b2b2b);
      shell.box(it.x + it.w / 2 - 0.02, y + it.h, it.z - 0.02, it.x + it.w / 2, H, it.z + 0.02, 0x2b2b2b);
      continue;
    }
    if (it.kind === 'menu-board') wallDecal(it.x, y, t, it.w, it.h, Math.PI, uvOf(i));   // back wall, faces south
    else wallDecal(it.x, y, D - t, it.w, it.h, 0, uvOf(i));                                  // entry wall, faces north
  }
  // light panels / pendants
  const lampUv = uvOf(light);
  const lamp = (x: number, z: number, w: number, d: number): void => {
    const y = H - 0.012;
    decal.quad(x - w / 2, y, z - d / 2, x + w / 2, y, z - d / 2, x + w / 2, y, z + d / 2, x - w / 2, y, z + d / 2, 0, -1, 0, 0xffffff, 0, 1, 1, 1, 1, lampUv);
  };
  if (venue.look.ceiling === 'acoustic') {
    for (let x = 2; x < W - 1; x += 4) for (let z = 2; z < D - 1; z += 3.5) lamp(x, z, 1.2, 0.6);
  } else {
    // pendants over the seating, linear lights over the servery
    for (let x = 1.5; x < W - 1; x += 3) lamp(x, sv.z1 / 2, 2.2, 0.15);
    for (let x = 2.5; x < W - 1.5; x += 3.2) for (let z = sv.z1 + 2; z < D - 1.5; z += 3.2) {
      const drop = venue.look.ceiling === 'open' ? Math.max(1.0, H - 3.4) : 0.6;
      ceil.box(x - 0.01, H - drop, z - 0.01, x + 0.01, H, z + 0.01, 0x1b1c20);
      ceil.box(x - 0.22, H - drop - 0.25, z - 0.22, x + 0.22, H - drop, z + 0.22, pendantCol);
      const y = H - drop - 0.252;
      decal.quad(x - 0.18, y, z - 0.18, x + 0.18, y, z - 0.18, x + 0.18, y, z + 0.18, x - 0.18, y, z + 0.18, 0, -1, 0, 0xffffff, 0, 1, 1, 1, 1, lampUv);
    }
  }

  // ---- furniture -------------------------------------------------------------------------------------------
  const byKind = new Map<DiningItemKind, DiningItem[]>();
  for (const it of layout.items) {
    if (!diningPrototype(it.kind)) continue;
    let list = byKind.get(it.kind);
    if (!list) byKind.set(it.kind, (list = []));
    list.push(it);
  }
  const tintOf = (it: DiningItem): number => {
    switch (it.kind) {
      case 'chair': case 'stool': { col.set(chairCol).multiplyScalar(0.9 + (it.variant % 5) * 0.04); return col.getHex(); }
      case 'booth': case 'lounge-sofa': case 'armchair': return UPHOLSTERY[(layout.seed + (it.kind === 'booth' ? 0 : 2)) % UPHOLSTERY.length];
      case 'umbrella': return venue.look.umbrella ? hex(venue.look.umbrella, 0x6b4a30) : UMBRELLA[(layout.seed + Math.floor(it.variant / 7)) % UMBRELLA.length];
      case 'pizza-oven': return 0x9c4b34;
      case 'tray-stack': case 'dish-return': return 0x8b6b4a;
      case 'table-4': return 0xcfb48a;
      case 'pendant': return hex(venue.look.pendant ?? '', accent);
      case 'column': return hex(venue.look.column ?? '', 0xf3f1ea);
      case 'fireplace': return 0x8a6440;
      default: return accent;
    }
  };
  const owned: THREE.BufferGeometry[] = [];
  const merged = new Geo();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  const v = new THREE.Vector3(), nrm = new THREE.Vector3();
  let drawCalls = 0, triangles = 0;
  const minInst = quality === 'phone' ? Infinity : INSTANCE_MIN;
  for (const [kind, list] of byKind) {
    const proto = diningPrototype(kind)!;
    if (list.length >= minInst) {
      const mesh = new THREE.InstancedMesh(proto, lit, list.length);
      mesh.name = `dining:${kind}`;
      list.forEach((it, i) => {
        q.setFromAxisAngle(up, it.rot); m4.compose(pos.set(it.x, it.y ?? 0, it.z), q, scl.set(it.w, it.h, it.d));
        mesh.setMatrixAt(i, m4); mesh.setColorAt(i, col.set(tintOf(it)));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere(); mesh.matrixAutoUpdate = false;
      group.add(mesh); drawCalls++; triangles += (proto.getIndex()!.count / 3) * list.length;
      continue;
    }
    const P = proto.getAttribute('position'), N = proto.getAttribute('normal'), Cc = proto.getAttribute('color'), I = proto.getIndex()!;
    for (const it of list) {
      q.setFromAxisAngle(up, it.rot); m4.compose(pos.set(it.x, it.y ?? 0, it.z), q, scl.set(it.w, it.h, it.d));
      col.set(tintOf(it));
      const base = merged.vertexCount;
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(m4);
        nrm.fromBufferAttribute(N, i).applyQuaternion(q);
        const a = Cc.getW(i);
        merged.pos.push(v.x, v.y, v.z); merged.nor.push(nrm.x, nrm.y, nrm.z);
        merged.col.push(Cc.getX(i) * (1 - a + a * col.r), Cc.getY(i) * (1 - a + a * col.g), Cc.getZ(i) * (1 - a + a * col.b), 0);
      }
      for (let i = 0; i < I.count; i++) merged.idx.push(base + I.getX(i));
    }
  }
  // lived-in clutter: plates / cups / trays at some seats (quality-gated, deterministic)
  const clutter = CLUTTER[quality];
  if (clutter > 0) {
    for (const s of layout.seats) {
      if ((hashInts(layout.seed, Number(s.id.slice(1))) % 1000) / 1000 > clutter || s.zone === 'lounge') continue;
      const fx = -Math.sin(s.rot), fz = -Math.cos(s.rot);
      const tableY = s.zone === 'high-top' || s.zone === 'counter' ? 1.05 : 0.75;
      const px = s.x + fx * 0.55, pz = s.z + fz * 0.55;
      const fc = FOOD_TINTS[hashInts(layout.seed, Number(s.id.slice(1)), 3) % FOOD_TINTS.length];
      merged.box(px - 0.13, tableY, pz - 0.13, px + 0.13, tableY + 0.015, pz + 0.13, 0xf4f2ec);
      merged.box(px - 0.08, tableY + 0.015, pz - 0.07, px + 0.06, tableY + 0.04, pz + 0.07, fc);
      merged.box(px + 0.18 * (fz !== 0 ? 1 : 0) - 0.03, tableY, pz + 0.18 * (fx !== 0 ? 1 : 0) - 0.03, px + 0.18 * (fz !== 0 ? 1 : 0) + 0.03, tableY + 0.11, pz + 0.18 * (fx !== 0 ? 1 : 0) + 0.03, 0xd6e8f2);
    }
  }
  // shutters over every staffed counter (shown when closed)
  for (const it of layout.items) {
    if (!(it.kind === 'station-counter' || it.kind === 'pos-counter' || it.kind === 'coffee-bar' || it.kind === 'grill-hood' || it.kind === 'wok-range')) continue;
    const s = Math.sin(it.rot), c = Math.cos(it.rot);
    const fx = it.x - s * (it.d / 2 + 0.03), fz = it.z - c * (it.d / 2 + 0.03);
    const hw = it.w / 2;
    const y0 = it.kind === 'station-counter' ? 0.86 : 0.9, y1 = it.kind === 'station-counter' ? 1.5 : 1.9;
    if (Math.abs(c) > 0.5) shut.box(fx - hw, y0, fz - 0.02, fx + hw, y1, fz + 0.02, 0x8d949a); else shut.box(fx - 0.02, y0, fz - hw, fx + 0.02, y1, fz + hw, 0x8d949a);
  }

  const shellGeo = shell.build(), ceilGeo = ceil.build(), decalGeo = decal.build(), glassGeo = glass.build();
  owned.push(shellGeo, ceilGeo, decalGeo, glassGeo);
  const shellMesh = new THREE.Mesh(shellGeo, lit); shellMesh.name = 'shell';
  const ceiling = new THREE.Mesh(ceilGeo, lit); ceiling.name = 'ceiling';
  const decalMat = new THREE.MeshBasicMaterial({ vertexColors: true, map: texture });
  const decals = new THREE.Mesh(decalGeo, decalMat); decals.name = 'decals';
  const glassMat = new THREE.MeshBasicMaterial({ color: 0xcfe9f7, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.FrontSide });
  const glassMesh = new THREE.Mesh(glassGeo, glassMat); glassMesh.name = 'glass'; glassMesh.renderOrder = 2;
  group.add(shellMesh, ceiling, decals, glassMesh);
  drawCalls += 4;
  triangles += (shell.idx.length + ceil.idx.length + decal.idx.length + glass.idx.length) / 3;
  if (merged.vertexCount) {
    const g = merged.build(); owned.push(g);
    const mesh = new THREE.Mesh(g, lit); mesh.name = 'furniture';
    group.add(mesh); drawCalls++; triangles += merged.idx.length / 3;
  }
  let shutters: THREE.Mesh | null = null;
  if (shut.vertexCount) {
    const g = shut.build(); owned.push(g);
    shutters = new THREE.Mesh(g, lit); shutters.name = 'shutters';
    group.add(shutters); drawCalls++; triangles += shut.idx.length / 3;
  }
  // outside backdrop: a ring of distant silhouettes (original procedural skyline: trees, hills, roofs)
  const backdrop = buildBackdrop(layout, venue);
  group.add(backdrop.mesh); drawCalls++;
  for (const o of group.children) o.matrixAutoUpdate = false;

  // ---- lights ---------------------------------------------------------------------------------------------------
  const lights: THREE.Light[] = [];
  const hemi = new THREE.HemisphereLight(0xfff4e2, 0xb9ab95, 2.2);
  const sun = new THREE.DirectionalLight(0xfff0d8, 0.8);
  sun.position.set(W * 0.7, 12, D * 1.6); sun.target.position.set(W * 0.5, 0, D * 0.5);
  group.add(hemi, sun, sun.target); lights.push(hemi, sun);
  const points: THREE.PointLight[] = [];
  const want = POINTS[quality];
  const spots: [number, number, boolean][] = [];
  for (let i = 0; i < want; i++) {
    const servery = i < Math.ceil(want / 3);
    const n = servery ? Math.ceil(want / 3) : want - Math.ceil(want / 3), k = servery ? i : i - Math.ceil(want / 3);
    spots.push([(W * (k + 0.5)) / n, servery ? sv.z1 * 0.45 : sv.z1 + (D - sv.z1) * 0.5, servery]);
  }
  for (const [x, z] of spots) {
    const p = new THREE.PointLight(0xffd9a6, 6, 16, 1.2);
    p.position.set(x, H - 0.8, z); group.add(p); lights.push(p); points.push(p);
  }

  const day = new THREE.Color(0xcfe9f7), night = new THREE.Color(0x15223a), tmp = new THREE.Color();
  let isOpen = opts.open, daylight = opts.daylight;
  const apply = (): void => {
    const k = Math.min(1, Math.max(0, daylight));
    glassMat.color.copy(tmp.copy(night).lerp(day, k));
    glassMat.opacity = 0.35 + 0.45 * (1 - k);
    (backdrop.mesh.material as THREE.MeshBasicMaterial).color.setScalar(0.18 + 0.82 * k);
    hemi.intensity = (isOpen ? 1.6 : 1.1) + 1.0 * k;
    sun.intensity = 0.15 + 0.85 * k;
    points.forEach((p, i) => { p.intensity = spots[i][2] ? (isOpen ? 6 : 1.2) : 6; });
    if (shutters) shutters.visible = !isOpen;
  };
  apply();

  let disposed = false;
  return {
    group, colliders: diningColliders(layout), lights, ceiling, drawCalls, triangles,
    setDaylight(k: number): void { if (Math.abs(k - daylight) > 0.01) { daylight = k; apply(); } },
    setOpen(open: boolean): void { if (open !== isOpen) { isOpen = open; apply(); } },
    setStatusText(lines: string[]): void {
      statusLines = lines;
      if (!canvas || hoursCell < 0 || !texture) return;
      paintHours(canvas.getContext('2d')!, atlas.cells[hoursCell]);
      texture.needsUpdate = true;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      for (const g of owned) g.dispose();
      for (const o of group.children) if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      for (const l of lights) l.dispose();
      texture?.dispose(); decalMat.dispose(); glassMat.dispose();
      backdrop.dispose();
      if (--live <= 0) { live = 0; litMat?.dispose(); litMat = null; }
    },
  };
}

/** Distant skyline ring (original procedural silhouettes) so windows and the patio do not look into a void. */
function buildBackdrop(layout: DiningLayout, venue: DiningVenue): { mesh: THREE.Mesh; dispose(): void } {
  const cx = layout.width / 2, cz = layout.depth / 2, R = Math.max(layout.width, layout.depth) / 2 + 28, Hh = 16;
  const geo = new Geo(true);
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * R, z0 = cz + Math.sin(a0) * R, x1 = cx + Math.cos(a1) * R, z1 = cz + Math.sin(a1) * R;
    geo.quad(x0, -1, z0, x1, -1, z1, x1, Hh, z1, x0, Hh, z0, 0, 0, 1, 0xffffff, 0, 1, 1, 1, 1, [i / n, 0, (i + 1) / n, 1]);
  }
  const g = geo.build();
  let tex: THREE.CanvasTexture | null = null;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas'); c.width = 2048; c.height = 256;
    const x = c.getContext('2d')!;
    const sky = x.createLinearGradient(0, 0, 0, 256); sky.addColorStop(0, '#8fc3ea'); sky.addColorStop(1, '#dcebf3');
    x.fillStyle = sky; x.fillRect(0, 0, 2048, 256);
    let s = layout.seed >>> 0;
    const rnd = (): number => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    const view = (venue.seating.patio?.view ?? '').toLowerCase();
    // hills
    x.fillStyle = '#7e9a74'; x.beginPath(); x.moveTo(0, 256);
    for (let px = 0; px <= 2048; px += 32) x.lineTo(px, 120 + Math.sin(px / 210 + layout.seed) * 22 + Math.sin(px / 67) * 8);
    x.lineTo(2048, 256); x.fill();
    // buildings (brick + stucco blocks) and trees (rounded canopies)
    for (let i = 0; i < 46; i++) {
      const px = rnd() * 2048, w = 40 + rnd() * 120, h = 30 + rnd() * (view.includes('stadium') || view.includes('field') ? 40 : 90);
      x.fillStyle = ['#b98b6e', '#d8c7a9', '#a86d55', '#cfc3b0'][i % 4]; x.fillRect(px, 256 - 70 - h, w, h + 70);
      x.fillStyle = 'rgba(40,50,60,0.35)'; for (let wy = 256 - 60 - h; wy < 230; wy += 16) x.fillRect(px + 6, wy, w - 12, 5);
    }
    for (let i = 0; i < 90; i++) {
      const px = rnd() * 2048, r = 14 + rnd() * 30, py = 200 + rnd() * 40;
      x.fillStyle = ['#3f6b3a', '#4f7d44', '#365c32'][i % 3]; x.beginPath(); x.arc(px, py - r, r, 0, Math.PI * 2); x.fill();
      x.fillRect(px - 3, py - r, 6, r + 30);
    }
    x.fillStyle = '#6f8f4e'; x.fillRect(0, 236, 2048, 20);
    tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping;
  }
  const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff, side: THREE.BackSide, fog: false });
  if (!tex) mat.color.set(0x9fc0d8);
  const mesh = new THREE.Mesh(g, mat); mesh.name = 'backdrop';
  return { mesh, dispose: () => { g.dispose(); mat.dispose(); tex?.dispose(); } };
}
