// Procedural canvas textures (no remote assets). Each is created once and shared.

import * as THREE from 'three';
import { mulberry32 } from '../core/math.ts';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}

function finish(c: HTMLCanvasElement, repeat = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  return t;
}

/** Number of window bays / floors contained in one repeat of the facade texture. */
export const FACADE_BAYS = 4;
export const FACADE_FLOORS = 4;

let facade: THREE.CanvasTexture | null = null;
/**
 * Facade tile: FACADE_BAYS x FACADE_FLOORS windows on a white wall, so that the
 * per-building vertex colour tints the wall. u=0 / v=0 lie on plain wall, which
 * lets windowless walls simply use uv (0,0).
 */
export function facadeTexture(): THREE.CanvasTexture {
  if (facade) return facade;
  const S = 512, cell = S / FACADE_BAYS;
  const [c, g] = canvas(S, S);
  const rnd = mulberry32(7);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
  // faint wall mottling
  for (let i = 0; i < 2600; i++) {
    const v = 232 + Math.floor(rnd() * 23);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(rnd() * S, rnd() * S, 4 + rnd() * 12, 2 + rnd() * 3);
  }
  for (let fy = 0; fy < FACADE_FLOORS; fy++) {
    // floor slab line
    g.fillStyle = 'rgba(0,0,0,0.10)'; g.fillRect(0, fy * cell, S, 3);
    for (let bx = 0; bx < FACADE_BAYS; bx++) {
      const x = bx * cell + cell * 0.2, y = fy * cell + cell * 0.22, w = cell * 0.6, h = cell * 0.52;
      g.fillStyle = '#d9d9d9'; g.fillRect(x - 4, y - 4, w + 8, h + 8); // frame
      const lit = rnd();
      const grad = g.createLinearGradient(0, y, 0, y + h);
      if (lit > 0.82) { grad.addColorStop(0, '#c2d3df'); grad.addColorStop(1, '#8fa5b6'); }
      else { grad.addColorStop(0, '#8fb0cc'); grad.addColorStop(1, '#4a6480'); }
      g.fillStyle = grad; g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x, y, w, 6); // sky glint
      g.fillStyle = '#d9d9d9'; g.fillRect(x + w / 2 - 2, y, 4, h); // mullion
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x - 4, y + h + 4, w + 8, 4); // sill shadow
    }
  }
  facade = finish(c);
  return facade;
}

let ground: THREE.CanvasTexture | null = null;
/** Soft greyscale noise, multiplied with the ground colour. */
export function groundTexture(): THREE.CanvasTexture {
  if (ground) return ground;
  const S = 256;
  const [c, g] = canvas(S, S);
  const rnd = mulberry32(11);
  g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 3200; i++) {
    const v = 226 + Math.floor(rnd() * 29);
    g.fillStyle = `rgba(${v},${v},${v},0.5)`;
    const r = 0.6 + rnd() * 2.2;
    g.beginPath(); g.arc(rnd() * S, rnd() * S, r, 0, Math.PI * 2); g.fill();
  }
  ground = finish(c);
  return ground;
}

let blob: THREE.CanvasTexture | null = null;
/** Radial soft shadow blob for avatars. */
export function blobShadowTexture(): THREE.CanvasTexture {
  if (blob) return blob;
  const S = 64;
  const [c, g] = canvas(S, S);
  const grad = g.createRadialGradient(S / 2, S / 2, 2, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.45)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, 0, S, S);
  blob = finish(c, false);
  return blob;
}

let busSign: THREE.CanvasTexture | null = null;
export function busSignTexture(): THREE.CanvasTexture {
  if (busSign) return busSign;
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#2774ae'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#ffd100'; g.lineWidth = 8; g.strokeRect(6, 6, 116, 116);
  g.fillStyle = '#ffffff'; g.font = 'bold 44px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('BUS', 64, 50);
  // little bus pictogram
  g.fillStyle = '#ffd100'; g.fillRect(34, 80, 60, 22);
  g.fillStyle = '#2774ae'; g.fillRect(40, 84, 12, 9); g.fillRect(58, 84, 12, 9); g.fillRect(76, 84, 12, 9);
  g.fillStyle = '#ffffff'; g.beginPath(); g.arc(46, 104, 5, 0, 7); g.arc(82, 104, 5, 0, 7); g.fill();
  busSign = finish(c, false);
  return busSign;
}
