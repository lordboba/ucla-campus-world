// three.js side of the tunnels: shared materials + procedural textures, one ClusterView (a handful of merged /
// instanced meshes) per streamed cluster, the sign atlas, the pooled point lights and the steam puffs.
// All static lighting is baked per vertex by geometry.ts, so the per-frame cost is a few draw calls per cluster
// plus at most `lights` real point lights that follow the player.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { bakeLight, type Fitting, type Lamp, type TunnelDecor, type Vent } from './decor.ts';
import { buildClusterGeometry, MeshBuf, obox, toMeshData, tube, type MeshData } from './geometry.ts';
import type { TunnelLayout } from './layout.ts';
import type { SignSpec, TunnelSignage } from './signage.ts';
import type { Cluster } from './stream.ts';

export interface TunnelQuality {
  /** Real point lights that follow the player (plus one lantern). */
  lights: number;
  /** Steam particles (0 = off). */
  steam: number;
  loadRadius: number; unloadRadius: number;
  fogDensity: number;
  /** Sign atlas resolution, pixels per metre. */
  signPx: number;
  textureSize: number;
  anisotropy: number;
}

export const TUNNEL_QUALITY: Record<QualityPreset, TunnelQuality> = {
  phone: { lights: 2, steam: 0, loadRadius: 80, unloadRadius: 120, fogDensity: 0.036, signPx: 150, textureSize: 256, anisotropy: 1 },
  laptop: { lights: 4, steam: 36, loadRadius: 110, unloadRadius: 160, fogDensity: 0.03, signPx: 220, textureSize: 512, anisotropy: 4 },
  desktop: { lights: 6, steam: 72, loadRadius: 150, unloadRadius: 210, fogDensity: 0.026, signPx: 300, textureSize: 512, anisotropy: 8 },
};

export const FOG_COLOR = 0x06090b;

// ---------------------------------------------------------------------------------------------- textures

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function concreteTexture(kind: 'wall' | 'floor', size: number, anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = rng(kind === 'wall' ? 11 : 29);
  g.fillStyle = kind === 'wall' ? '#9a958a' : '#77736c';
  g.fillRect(0, 0, size, size);
  // soft mottling (large, low-contrast clouds)
  for (let i = 0; i < 70; i++) {
    const x = r() * size, y = r() * size, s = size * (0.06 + r() * 0.16);
    const grad = g.createRadialGradient(x, y, 0, x, y, s);
    const dark = r() < 0.55;
    grad.addColorStop(0, dark ? `rgba(20,22,20,${0.05 + r() * 0.06})` : `rgba(255,248,230,${0.03 + r() * 0.05})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    // draw wrapped so the tile repeats without seams
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) g.fillRect(x - s + ox, y - s + oy, 2 * s, 2 * s);
  }
  // grain
  const img = g.getImageData(0, 0, size, size), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * 16;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  if (kind === 'wall') {
    // board-formed concrete: horizontal pour lines every quarter tile, a vertical joint, tie holes, drip stains
    for (let k = 0; k < 4; k++) {
      const y = Math.round((k / 4) * size) + 0.5;
      g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = Math.max(1, size / 256);
      g.beginPath(); g.moveTo(0, y); g.lineTo(size, y); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.08)';
      g.beginPath(); g.moveTo(0, y + 1.5); g.lineTo(size, y + 1.5); g.stroke();
    }
    g.strokeStyle = 'rgba(0,0,0,0.22)';
    g.beginPath(); g.moveTo(size * 0.5 + 0.5, 0); g.lineTo(size * 0.5 + 0.5, size); g.stroke();
    for (let k = 0; k < 8; k++) {
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.beginPath(); g.arc(((k % 4) + 0.5) * (size / 4), (Math.floor(k / 4) + 0.5) * (size / 2), size / 110, 0, Math.PI * 2); g.fill();
    }
    for (let k = 0; k < 5; k++) {
      const x = r() * size, len = size * (0.12 + r() * 0.3), w = 3 + r() * size * 0.03;
      const grad = g.createLinearGradient(0, 0, 0, len);
      const rust = r() < 0.4;
      grad.addColorStop(0, rust ? 'rgba(96,52,20,0.2)' : 'rgba(10,14,12,0.16)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.save(); g.translate(x, Math.round(r() * 4) * (size / 4)); g.fillRect(-w / 2, 0, w, len); g.restore();
    }
  } else {
    // worn slab: cracks, dark damp patches, an expansion joint
    for (let k = 0; k < 7; k++) {
      let x = r() * size, y = r() * size;
      g.strokeStyle = 'rgba(0,0,0,0.42)'; g.lineWidth = Math.max(0.8, size / 400);
      g.beginPath(); g.moveTo(x, y);
      for (let s = 0; s < 9; s++) { x += (r() - 0.5) * size * 0.12; y += (r() - 0.3) * size * 0.09; g.lineTo(x, y); }
      g.stroke();
    }
    for (let k = 0; k < 6; k++) {
      const x = r() * size, y = r() * size, s = size * (0.05 + r() * 0.12);
      const grad = g.createRadialGradient(x, y, 0, x, y, s);
      grad.addColorStop(0, 'rgba(0,0,0,0.3)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad; g.fillRect(x - s, y - s, 2 * s, 2 * s);
    }
    g.strokeStyle = 'rgba(0,0,0,0.38)'; g.lineWidth = Math.max(1, size / 200);
    g.beginPath(); g.moveTo(0, 0.5); g.lineTo(size, 0.5); g.moveTo(0.5, 0); g.lineTo(0.5, size); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

function puffTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)'); grad.addColorStop(0.4, 'rgba(255,255,255,0.35)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Lambert material whose indirect light is the per-vertex `bake` attribute (a vertex light map). */
function bakedMaterial(params: THREE.MeshLambertMaterialParameters): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial(params);
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 bake;\nvarying vec3 vBake;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBake = bake;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBake;')
      .replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n#if defined( RE_IndirectDiffuse )\n\tirradiance += vBake * PI;\n#endif');
  };
  m.customProgramCacheKey = () => 'tunnel-baked';
  return m;
}

function toGeometry(d: MeshData, withBake: boolean, withUv: boolean): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
  g.setAttribute('color', new THREE.BufferAttribute(d.colors, 3));
  if (withUv) g.setAttribute('uv', new THREE.BufferAttribute(d.uvs, 2));
  if (withBake) g.setAttribute('bake', new THREE.BufferAttribute(d.bake, 3));
  g.setIndex(new THREE.BufferAttribute(d.indices, 1));
  g.computeBoundingSphere();
  return g;
}

function unitGeometry(build: (b: MeshBuf) => void): THREE.BufferGeometry {
  const b = new MeshBuf();
  build(b);
  return toGeometry(toMeshData(b), false, false);
}

// ---------------------------------------------------------------------------------------------- sign atlas

interface AtlasSlot { x: number; y: number; w: number; h: number; }

function drawSign(g: CanvasRenderingContext2D, s: SignSpec, slot: AtlasSlot): void {
  const { x, y, w, h } = slot;
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  let ink = '#f2c230';
  if (s.style === 'plate') {
    g.fillStyle = '#1d2a22'; g.fillRect(x, y, w, h);
    g.strokeStyle = '#d9d2b8'; g.lineWidth = Math.max(2, h * 0.035); g.strokeRect(x + g.lineWidth, y + g.lineWidth, w - 2 * g.lineWidth, h - 2 * g.lineWidth);
    ink = '#efe9d2';
  } else if (s.style === 'notice') {
    g.fillStyle = '#d8cf9a'; g.fillRect(x, y, w, h);
    g.strokeStyle = '#2b2b2b'; g.lineWidth = Math.max(2, h * 0.012); g.strokeRect(x + 1, y + 1, w - 2, h - 2);
    ink = '#1c1c1c';
  }
  const n = s.lines.length;
  const notice = s.style === 'notice';
  const padX = w * 0.06, top = notice ? 0 : h * 0.1, bottom = h * (notice ? 0.05 : 0.1);
  const lineH = (h - top - bottom) / n;
  if (notice) { g.fillStyle = '#b3261e'; g.fillRect(x, y, w, lineH); }
  g.textBaseline = 'middle'; g.textAlign = 'center';
  const font = (p: number, header: boolean): string => `${notice && !header ? '600' : '800'} ${p}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`;
  // one size for all body lines: the largest that fits the longest of them
  let bodyPx = Math.floor(lineH * 0.74);
  for (let i = notice ? 1 : 0; i < n; i++) {
    const text = s.lines[i].replace(/^↑\s*/, '');
    const arrowW = s.lines[i].startsWith('↑') ? bodyPx * 0.9 : 0;
    g.font = font(bodyPx, false);
    const tw = g.measureText(text).width, avail = w - 2 * padX - arrowW;
    if (tw > avail) bodyPx = Math.max(6, Math.floor((bodyPx * avail) / tw));
  }
  for (let i = 0; i < n; i++) {
    let text = s.lines[i];
    const arrow = text.startsWith('↑');
    if (arrow) text = text.replace(/^↑\s*/, '');
    const header = notice && i === 0;
    const px = header ? Math.floor(lineH * 0.62) : bodyPx;
    g.font = font(px, header);
    const arrowW = arrow ? px * 0.9 : 0;
    const width = g.measureText(text).width;
    const cy = y + top + lineH * (i + 0.5), cx = x + w / 2 + arrowW / 2;
    g.fillStyle = header ? '#ffffff' : ink;
    g.fillText(text, cx, cy);
    if (arrow) {
      // own arrow glyph (does not depend on font coverage)
      const ax = cx - width / 2 - arrowW * 0.6, a = px * 0.42;
      g.beginPath();
      g.moveTo(ax, cy - a); g.lineTo(ax + a * 0.8, cy - a * 0.1); g.lineTo(ax + a * 0.28, cy - a * 0.1); g.lineTo(ax + a * 0.28, cy + a);
      g.lineTo(ax - a * 0.28, cy + a); g.lineTo(ax - a * 0.28, cy - a * 0.1); g.lineTo(ax - a * 0.8, cy - a * 0.1); g.closePath(); g.fill();
    }
    if (s.style === 'stencil' || s.style === 'floor') {
      // stencil bridges: thin gaps through the letters
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = '#000';
      for (let bx = cx - width / 2 + px * 0.33; bx < cx + width / 2; bx += px * 0.62) g.fillRect(bx, cy - px * 0.6, Math.max(1, px * 0.05), px * 1.2);
      g.globalCompositeOperation = 'source-over';
    }
  }
  if (s.style === 'stencil' || s.style === 'floor') {
    // worn paint
    g.globalCompositeOperation = 'destination-out';
    const r = rng(s.id.length * 977 + Math.round(s.x * 13 + s.z * 7));
    for (let i = 0; i < (w * h) / 500; i++) {
      g.globalAlpha = 0.25 + r() * 0.5;
      g.beginPath(); g.arc(x + r() * w, y + r() * h, 1 + r() * h * 0.03, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
  g.restore();
}

/** Canvas atlas + one quad per sign. Returns null when there are no signs. */
function buildSigns(signs: readonly SignSpec[], lampsFor: (s: SignSpec) => Lamp[], pxPerM: number, material: THREE.MeshBasicMaterial): { mesh: THREE.Mesh; texture: THREE.CanvasTexture } | null {
  if (!signs.length) return null;
  const W = 1024, pad = 2;
  const slots: AtlasSlot[] = [];
  let cx = 0, cy = 0, rowH = 0;
  const order = signs.map((_, i) => i).sort((a, b) => signs[b].h - signs[a].h);
  const sized = signs.map((s) => {
    const k = Math.min(1, (W - 2 * pad) / (s.w * pxPerM));
    return { w: Math.max(8, Math.round(s.w * pxPerM * k)), h: Math.max(8, Math.round(s.h * pxPerM * k)) };
  });
  for (const i of order) {
    const { w, h } = sized[i];
    if (cx + w + pad > W) { cx = 0; cy += rowH + pad; rowH = 0; }
    slots[i] = { x: cx + pad / 2, y: cy + pad / 2, w, h };
    cx += w + pad; rowH = Math.max(rowH, h);
  }
  const H = Math.max(16, cy + rowH + pad);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, W, H);
  const buf = new MeshBuf();
  const light = [0, 0, 0];
  signs.forEach((s, i) => {
    const slot = slots[i];
    drawSign(g, s, slot);
    const u0 = slot.x / W, u1 = (slot.x + slot.w) / W, v0 = 1 - (slot.y + slot.h) / H, v1 = 1 - slot.y / H;
    // light the sign like the surface it is on (signs are unlit materials)
    const nrm = s.floor ? [0, 1, 0] : [s.nx, 0, s.nz];
    bakeLight(lampsFor(s), s.x, s.y, s.z, nrm[0], nrm[1], nrm[2], light, 0);
    const k = s.style === 'floor' || s.style === 'stencil' ? 1.15 : 1.0;
    const c: [number, number, number] = [Math.min(1.2, light[0] * k + 0.02), Math.min(1.2, light[1] * k + 0.02), Math.min(1.2, light[2] * k + 0.02)];
    let p0: number[], p1: number[], p2: number[], p3: number[];
    if (s.floor) {
      // top of the text points along (nx, nz); right = (-nz, nx)
      const rx = -s.nz, rz = s.nx, hw = s.w / 2, hh = s.h / 2;
      p0 = [s.x - rx * hw - s.nx * hh, s.y, s.z - rz * hw - s.nz * hh];
      p1 = [s.x + rx * hw - s.nx * hh, s.y, s.z + rz * hw - s.nz * hh];
      p2 = [s.x + rx * hw + s.nx * hh, s.y, s.z + rz * hw + s.nz * hh];
      p3 = [s.x - rx * hw + s.nx * hh, s.y, s.z - rz * hw + s.nz * hh];
    } else {
      // viewer looks along -n: their right is (nz, -nx)
      const rx = s.nz, rz = -s.nx, hw = s.w / 2, hh = s.h / 2;
      p0 = [s.x - rx * hw, s.y - hh, s.z - rz * hw]; p1 = [s.x + rx * hw, s.y - hh, s.z + rz * hw];
      p2 = [s.x + rx * hw, s.y + hh, s.z + rz * hw]; p3 = [s.x - rx * hw, s.y + hh, s.z - rz * hw];
    }
    buf.flat(p0, p1, p2, p3, nrm, c, [u0, v0, u1, v0, u1, v1, u0, v1]);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const mat = material.clone();
  mat.map = texture;
  const mesh = new THREE.Mesh(toGeometry(toMeshData(buf), false, true), mat);
  mesh.renderOrder = 2;
  return { mesh, texture };
}

// ---------------------------------------------------------------------------------------------- renderer

export interface ClusterView {
  cluster: Cluster;
  group: THREE.Group;
  lamps: Lamp[];
  vents: Vent[];
  /** Bulb instances of flickering lamps: [instance index, lamp] pairs. */
  flickers: { i: number; lamp: Lamp }[];
  bulbs: THREE.InstancedMesh | null;
  vertexCount: number; triangleCount: number;
  dispose(): void;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const _y = new THREE.Vector3(0, 1, 0);

export class TunnelRenderer {
  readonly quality: TunnelQuality;
  private wallTex: THREE.CanvasTexture; private floorTex: THREE.CanvasTexture; private puffTex: THREE.CanvasTexture;
  private wallMat: THREE.MeshLambertMaterial; private floorMat: THREE.MeshLambertMaterial; private detailMat: THREE.MeshLambertMaterial;
  private glowMat: THREE.MeshBasicMaterial; private waterMat: THREE.MeshBasicMaterial; private signMat: THREE.MeshBasicMaterial;
  private propMat: THREE.MeshBasicMaterial; private bulbMat: THREE.MeshBasicMaterial; private boardMat: THREE.MeshBasicMaterial;
  private cageGeo: THREE.BufferGeometry; private bulbGeo: THREE.BufferGeometry; private hangerGeo: THREE.BufferGeometry;
  private bandGeo: THREE.BufferGeometry; private valveGeo: THREE.BufferGeometry;
  private disposables: { dispose(): void }[] = [];

  constructor(readonly layout: TunnelLayout, readonly decor: TunnelDecor, readonly signage: TunnelSignage, preset: QualityPreset, private mapTexture: THREE.Texture | null) {
    const q = this.quality = TUNNEL_QUALITY[preset];
    this.wallTex = concreteTexture('wall', q.textureSize, q.anisotropy);
    this.floorTex = concreteTexture('floor', q.textureSize, q.anisotropy);
    this.puffTex = puffTexture();
    this.wallMat = bakedMaterial({ map: this.wallTex, vertexColors: true });
    this.floorMat = bakedMaterial({ map: this.floorTex, vertexColors: true });
    this.detailMat = bakedMaterial({ vertexColors: true });
    this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });
    this.waterMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.signMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    this.propMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.bulbMat = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false });
    this.boardMat = new THREE.MeshBasicMaterial({ map: mapTexture, color: 0xb8b8b8 });
    // unit props (instanced)
    this.cageGeo = unitGeometry((b) => {
      const steel: [number, number, number] = [0.5, 0.5, 0.5];
      obox(b, 0, 0.1, 0, 1, 0, 0.09, 0.035, 0.09, steel);
      for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; obox(b, Math.cos(a) * 0.085, -0.03, Math.sin(a) * 0.085, 1, 0, 0.008, 0.1, 0.008, steel); }
      for (const y of [-0.13, -0.04]) for (let k = 0; k < 6; k++) { const a = ((k + 0.5) / 6) * Math.PI * 2; obox(b, Math.cos(a) * 0.075, y, Math.sin(a) * 0.075, -Math.sin(a), Math.cos(a), 0.045, 0.007, 0.007, steel); }
    });
    this.bulbGeo = new THREE.SphereGeometry(0.06, 8, 6);
    this.bulbGeo.translate(0, -0.035, 0);
    // hanger: cross bar along x (unit half-width 1, scaled per instance) + two rods up to the ceiling
    this.hangerGeo = unitGeometry((b) => {
      const c: [number, number, number] = [1, 1, 1];
      obox(b, 0, 0, 0, 1, 0, 1, 0.015, 0.02, c);
      obox(b, -0.92, 0.3, 0, 1, 0, 0.03, 0.3, 0.012, c);
      obox(b, 0.92, 0.3, 0, 1, 0, 0.03, 0.3, 0.012, c);
    });
    this.bandGeo = unitGeometry((b) => tube(b, [0, 0, -0.5, 0, 0, 0.5], 1, 8, [1, 1, 1], false, false));
    // valve: body on the pipe, stem towards +x, hand wheel in the y/z plane
    this.valveGeo = unitGeometry((b) => {
      obox(b, 0, 0, 0, 1, 0, 0.15, 0.15, 0.1, [0.4, 0.4, 0.43]);
      obox(b, 0, 0, 0.12, 1, 0, 0.17, 0.17, 0.015, [0.55, 0.55, 0.58]);
      obox(b, 0, 0, -0.12, 1, 0, 0.17, 0.17, 0.015, [0.55, 0.55, 0.58]);
      obox(b, 0.22, 0, 0, 1, 0, 0.09, 0.022, 0.022, [0.6, 0.6, 0.6]);
      for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; obox(b, 0.31, Math.cos(a) * 0.13, Math.sin(a) * 0.13, 1, 0, 0.016, 0.028, 0.028, [0.95, 0.16, 0.1]); }
      obox(b, 0.31, 0, 0, 1, 0, 0.011, 0.13, 0.013, [0.95, 0.16, 0.1]);
      obox(b, 0.31, 0, 0, 1, 0, 0.011, 0.013, 0.13, [0.95, 0.16, 0.1]);
    });
    this.disposables.push(this.wallTex, this.floorTex, this.puffTex, this.wallMat, this.floorMat, this.detailMat, this.glowMat, this.waterMat, this.signMat,
      this.propMat, this.bulbMat, this.boardMat, this.cageGeo, this.bulbGeo, this.hangerGeo, this.bandGeo, this.valveGeo);
  }

  get puff(): THREE.Texture { return this.puffTex; }

  /** Build every mesh of one cluster. */
  buildCluster(cluster: Cluster): ClusterView {
    const { layout, decor } = this;
    const geo = buildClusterGeometry(layout, decor, cluster.segs, cluster.nodes);
    const group = new THREE.Group();
    group.name = `tunnel-cluster:${cluster.key}`;
    group.matrixAutoUpdate = false;
    const owned: { dispose(): void }[] = [];
    const add = (data: MeshData, mat: THREE.Material, bake: boolean, uv: boolean, order = 0): void => {
      if (!data.indices.length) return;
      const g = toGeometry(data, bake, uv);
      const mesh = new THREE.Mesh(g, mat);
      mesh.matrixAutoUpdate = false; mesh.renderOrder = order;
      group.add(mesh); owned.push(g);
    };
    add(geo.walls, this.wallMat, true, true);
    add(geo.floor, this.floorMat, true, true);
    add(geo.detail, this.detailMat, true, false);
    add(geo.glow, this.glowMat, false, false);
    add(geo.water, this.waterMat, false, false, 1);

    // lamps
    const lamps: Lamp[] = [], vents: Vent[] = [], fits: Fitting[] = [], signs: SignSpec[] = [];
    for (const si of cluster.segs) { lamps.push(...decor.segLamps[si]); vents.push(...decor.segVents[si]); fits.push(...decor.segFittings[si]); signs.push(...this.signage.segSigns[si]); }
    for (const ni of cluster.nodes) { lamps.push(...decor.nodeLamps[ni]); signs.push(...this.signage.nodeSigns[ni]); }
    const fixtures = lamps.filter((l) => l.fixture);
    const flickers: { i: number; lamp: Lamp }[] = [];
    let bulbs: THREE.InstancedMesh | null = null;
    if (fixtures.length) {
      const cages = new THREE.InstancedMesh(this.cageGeo, this.propMat, fixtures.length);
      bulbs = new THREE.InstancedMesh(this.bulbGeo, this.bulbMat, fixtures.length);
      fixtures.forEach((l, i) => {
        _m.makeTranslation(l.x, l.y, l.z);
        cages.setMatrixAt(i, _m); bulbs!.setMatrixAt(i, _m);
        cages.setColorAt(i, _c.setRGB(0.16 + l.color[0] * 0.25 * (l.dead ? 0 : 1), 0.16 + l.color[1] * 0.25 * (l.dead ? 0 : 1), 0.16 + l.color[2] * 0.25 * (l.dead ? 0 : 1)));
        const k = l.dead ? 0.05 : 1.6;
        bulbs!.setColorAt(i, _c.setRGB(l.color[0] * k, l.color[1] * k, l.color[2] * k));
        if (l.flicker) flickers.push({ i, lamp: l });
      });
      for (const im of [cages, bulbs]) { im.matrixAutoUpdate = false; im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); group.add(im); owned.push(im); }
    }
    // pipe fittings, lit like their surroundings
    const light = [0, 0, 0];
    const byKind = (kind: Fitting['kind']): Fitting[] => fits.filter((f) => f.kind === kind);
    const lampsNear = (x: number, z: number): Lamp[] => lamps.filter((l) => Math.abs(l.x - x) < 14 && Math.abs(l.z - z) < 14);
    const place = (geoUnit: THREE.BufferGeometry, list: Fitting[], setup: (f: Fitting) => void): void => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geoUnit, this.propMat, list.length);
      list.forEach((f, i) => {
        setup(f);
        _m.compose(_p, _q, _s);
        im.setMatrixAt(i, _m);
        bakeLight(lampsNear(f.x, f.z), f.x, f.y - 0.1, f.z, 0, -0.6, 0, light, 0);
        im.setColorAt(i, _c.setRGB(f.color[0] * (light[0] + 0.02) * 1.5, f.color[1] * (light[1] + 0.02) * 1.5, f.color[2] * (light[2] + 0.02) * 1.5));
      });
      im.matrixAutoUpdate = false; im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere();
      group.add(im); owned.push(im);
    };
    place(this.hangerGeo, byKind('hanger'), (f) => {
      // bar across the tunnel: local x -> lateral
      _q.setFromAxisAngle(_y, Math.atan2(f.dx, f.dz));
      _p.set(f.x, f.y, f.z); _s.set(f.size, 1, 1);
    });
    place(this.bandGeo, byKind('band'), (f) => {
      _q.setFromAxisAngle(_y, Math.atan2(f.dx, f.dz));
      _p.set(f.x, f.y, f.z); _s.set(f.size * 1.12, f.size * 1.12, 0.28);
    });
    place(this.valveGeo, byKind('valve'), (f) => {
      // local +x (stem) points away from the wall, into the tunnel: -L * side, L = (dz, -dx)
      const ix = -f.dz * f.side, iz = f.dx * f.side;
      _q.setFromAxisAngle(_y, Math.atan2(-iz, ix));
      _p.set(f.x, f.y, f.z); _s.set(1, 1, 1);
    });
    // signs (own atlas texture per cluster)
    const built = buildSigns(signs, (s) => (s.owner === 'seg' ? decor.lampsForSegment(s.index) : decor.lampsForNode(s.index)), this.quality.signPx, this.signMat);
    if (built) { built.mesh.matrixAutoUpdate = false; group.add(built.mesh); owned.push(built.mesh.geometry, built.texture, built.mesh.material as THREE.Material); }
    // chamber map boards
    for (const b of decor.boards) {
      if (!cluster.nodes.includes(b.node) || !this.mapTexture) continue;
      const g = new THREE.PlaneGeometry(b.w, b.h);
      const mesh = new THREE.Mesh(g, this.boardMat);
      mesh.position.set(b.x, b.y, b.z);
      mesh.rotation.y = Math.atan2(b.nx, b.nz);
      mesh.updateMatrix(); mesh.matrixAutoUpdate = false;
      group.add(mesh); owned.push(g);
    }
    group.updateMatrixWorld(true);
    return {
      cluster, group, lamps, vents, flickers, bulbs, vertexCount: geo.vertexCount, triangleCount: geo.triangleCount,
      dispose: () => { group.removeFromParent(); for (const o of owned) o.dispose(); },
    };
  }

  dispose(): void { for (const d of this.disposables) d.dispose(); this.disposables.length = 0; }
}

// ---------------------------------------------------------------------------------------------- light pool

interface Slot { light: THREE.PointLight; lamp: Lamp | null; target: Lamp | null; level: number; }

/** A fixed number of real point lights re-assigned to the lamps nearest the player, cross-faded so nothing pops. */
export class LightPool {
  readonly lantern: THREE.PointLight;
  private slots: Slot[] = [];
  private timer = 0;
  private time = 0;
  private scratch: Lamp[] = [];
  /** Scales the pooled lights (static geometry already has its light baked in). */
  gain = 2.5;

  constructor(scene: THREE.Scene, count: number) {
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 14, 2);
      // lights stay visible at intensity 0: toggling visibility changes the scene's light count, and three.js
      // recompiles every lit material for each new count (a visible hitch while the pool cross-fades)
      scene.add(light);
      this.slots.push({ light, lamp: null, target: null, level: 0 });
    }
    this.lantern = new THREE.PointLight(0xffe2b8, 1.3, 8, 2);
    scene.add(this.lantern);
  }

  /** Flicker factor of a lamp at the pool's clock (also used for the bulb instances). */
  flicker(l: Lamp): number {
    if (!l.flicker) return 1;
    const t = this.time * 9 + l.phase;
    const n = Math.sin(t) * Math.sin(t * 2.31 + 1.7) * Math.sin(t * 0.47 + 0.3);
    return n > 0.25 ? 0.15 : n < -0.55 ? 0.55 : 1;
  }

  update(dt: number, px: number, py: number, pz: number, views: Iterable<ClusterView>): void {
    this.time += dt;
    this.lantern.position.set(px, py + 1.9, pz);
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.25;
      // nearest lit lamps (insertion into a small sorted scratch list; no allocation after warm-up)
      const best = this.scratch; best.length = 0;
      const n = this.slots.length;
      for (const v of views) {
        for (let i = 0; i < v.lamps.length; i++) {
          const l = v.lamps[i];
          if (l.intensity <= 0) continue;
          const d = (l.x - px) ** 2 + (l.z - pz) ** 2 + (l.y - py) ** 2 * 4;
          if (d > 40 * 40) continue;
          let k = best.length;
          if (k >= n && d >= lampDist(best[n - 1], px, py, pz)) continue;
          if (k < n) best.push(l); else k = n - 1;
          while (k > 0 && lampDist(best[k - 1], px, py, pz) > d) { best[k] = best[k - 1]; k--; }
          best[k] = l;
        }
      }
      // keep slots whose lamp is still wanted, hand the rest to newcomers
      for (let i = 0; i < this.slots.length; i++) { const s = this.slots[i]; if (s.target && best.indexOf(s.target) < 0) s.target = null; }
      for (let i = 0; i < best.length; i++) {
        const l = best[i];
        let has = false, free: Slot | null = null;
        for (let k = 0; k < this.slots.length; k++) { const s = this.slots[k]; if (s.target === l) has = true; else if (!s.target && !free) free = s; }
        if (!has && free) free.target = l;
      }
    }
    const rate = dt * 4;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.lamp !== s.target) {
        s.level -= rate;
        if (s.level <= 0) { s.level = 0; s.lamp = s.target; }
      } else if (s.lamp && s.level < 1) s.level = Math.min(1, s.level + rate);
      const l = s.lamp;
      if (!l || s.level <= 0) { s.light.intensity = 0; continue; }
      s.light.position.set(l.x, l.y - 0.15, l.z);
      s.light.color.setRGB(l.color[0], l.color[1], l.color[2]);
      s.light.distance = l.radius * 1.3;
      s.light.intensity = l.intensity * this.gain * s.level * this.flicker(l);
    }
  }

  dispose(): void {
    for (const s of this.slots) { s.light.removeFromParent(); s.light.dispose(); }
    this.lantern.removeFromParent(); this.lantern.dispose();
    this.slots.length = 0;
  }
}

function lampDist(l: Lamp, px: number, py: number, pz: number): number { return (l.x - px) ** 2 + (l.z - pz) ** 2 + (l.y - py) ** 2 * 4; }

// ---------------------------------------------------------------------------------------------- steam

/** Cheap additive point sprites drifting up from the leaky valves nearest the player. */
export class SteamPuffs {
  readonly points: THREE.Points;
  private pos: Float32Array; private col: Float32Array;
  private vents: Vent[] = [];
  private timer = 0; private time = 0;
  private perVent = 6;

  constructor(scene: THREE.Scene, count: number, texture: THREE.Texture) {
    this.pos = new Float32Array(count * 3); this.col = new Float32Array(count * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const m = new THREE.PointsMaterial({ map: texture, size: 0.8, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true, fog: true });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
  }

  update(dt: number, px: number, pz: number, views: Iterable<ClusterView>): void {
    this.time += dt;
    this.timer -= dt;
    const maxVents = Math.floor(this.pos.length / 3 / this.perVent);
    if (this.timer <= 0) {
      this.timer = 0.5;
      const v = this.vents; v.length = 0;
      for (const view of views) for (const vent of view.vents) if ((vent.x - px) ** 2 + (vent.z - pz) ** 2 < 45 * 45) v.push(vent);
      v.sort((a, b) => (a.x - px) ** 2 + (a.z - pz) ** 2 - ((b.x - px) ** 2 + (b.z - pz) ** 2));
      if (v.length > maxVents) v.length = maxVents;
    }
    const n = this.pos.length / 3;
    for (let i = 0; i < n; i++) {
      const vi = Math.floor(i / this.perVent), vent = this.vents[vi];
      if (!vent) { this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0; this.pos[i * 3 + 1] = -999; continue; }
      const k = i % this.perVent;
      // each vent hisses in bursts
      const burst = 0.3 + 0.7 * Math.max(0, Math.sin(this.time * 0.7 + vent.x * 0.37 + vent.z * 0.11));
      const age = (this.time * 0.45 + k / this.perVent + vent.x * 0.13) % 1;
      const sway = Math.sin(age * 5 + k * 2.1 + vent.z);
      this.pos[i * 3] = vent.x + sway * 0.18 * age;
      this.pos[i * 3 + 1] = vent.y - 0.05 + age * 0.55;
      this.pos[i * 3 + 2] = vent.z + Math.cos(age * 4 + k) * 0.18 * age;
      const a = Math.sin(age * Math.PI) * 0.3 * burst;
      this.col[i * 3] = a; this.col[i * 3 + 1] = a; this.col[i * 3 + 2] = a * 1.05;
    }
    (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void { this.points.removeFromParent(); this.points.geometry.dispose(); (this.points.material as THREE.Material).dispose(); }
}
