// Canvas-texture helpers for interior signage (door signs, plaques, notice boards).

import * as THREE from 'three';

export interface SignLine {
  text: string;
  /** Font size in canvas pixels. */
  size: number;
  color?: string;
  weight?: number;
  /** Extra space above the line, px. */
  gap?: number;
  /** Wrap long text over several lines (default true); otherwise it is shrunk to fit. */
  wrap?: boolean;
  align?: 'left' | 'center';
}

export interface SignOptions {
  width: number; height: number;
  background?: string;
  border?: string;
  /** Accent bar along the top edge. */
  accent?: string;
  padding?: number;
  align?: 'left' | 'center';
  /** Centre the text block vertically (door signs). */
  vcenter?: boolean;
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

function wrapText(g: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/), out: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && g.measureText(next).width > maxW) { out.push(line); line = w; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/** Draw text lines onto a new canvas. Lines that would overflow the bottom are dropped. */
export function drawSign(lines: SignLine[], o: SignOptions): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = o.width; c.height = o.height;
  const g = c.getContext('2d')!;
  g.fillStyle = o.background ?? '#f4f1e8';
  g.fillRect(0, 0, c.width, c.height);
  if (o.border) { g.strokeStyle = o.border; g.lineWidth = 6; g.strokeRect(3, 3, c.width - 6, c.height - 6); }
  if (o.accent) { g.fillStyle = o.accent; g.fillRect(0, 0, c.width, Math.max(8, c.height * 0.035)); }
  const pad = o.padding ?? Math.round(Math.min(c.width, c.height) * 0.08);
  const maxW = c.width - pad * 2;
  // layout pass
  const rows: { text: string; font: string; color: string; h: number; gap: number; align: 'left' | 'center' }[] = [];
  for (const l of lines) {
    let size = l.size;
    const font = (): string => `${l.weight ?? 600} ${size}px ${FONT}`;
    g.font = font();
    let parts = [l.text];
    if (l.wrap === false) {
      while (size > 10 && g.measureText(l.text).width > maxW) { size -= 2; g.font = font(); }
    } else parts = wrapText(g, l.text, maxW);
    parts.forEach((text, i) => rows.push({ text, font: font(), color: l.color ?? '#1b2533', h: size * 1.22, gap: i === 0 ? (l.gap ?? 0) : 0, align: l.align ?? o.align ?? 'left' }));
  }
  const total = rows.reduce((s, r) => s + r.h + r.gap, 0);
  let y = o.vcenter ? Math.max(pad * 0.5, (c.height - total) / 2) : pad + (o.accent ? c.height * 0.035 : 0);
  g.textBaseline = 'top';
  for (const r of rows) {
    y += r.gap;
    if (y + r.h > c.height - 2) break;
    g.font = r.font; g.fillStyle = r.color; g.textAlign = r.align;
    g.fillText(r.text, r.align === 'center' ? c.width / 2 : pad, y);
    y += r.h;
  }
  return c;
}

export function signTexture(lines: SignLine[], o: SignOptions): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(drawSign(lines, o));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** A flat textured panel (unlit, so signs stay readable in any light). The caller owns the returned mesh and disposes it with disposeTree(). */
export function signMesh(tex: THREE.Texture, w: number, h: number, doubleSided = false): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({ map: tex });
  return new THREE.Mesh(doubleSided ? twoFacedPlane(w, h) : new THREE.PlaneGeometry(w, h), mat);
}

/**
 * Two back-to-back quads, each front-facing with its own un-mirrored UVs, so a hanging sign reads
 * correctly from both directions (a single DoubleSide plane shows the text reversed from behind).
 */
export function twoFacedPlane(w: number, h: number): THREE.BufferGeometry {
  const x = w / 2, y = h / 2;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    -x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0, // front (+z)
    x, -y, 0, -x, -y, 0, -x, y, 0, x, y, 0, // back (-z): left/right swapped so u still runs left to right for the viewer
  ], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return g;
}

/** Dispose every geometry, material and texture below `root`. */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    // InstancedMesh (classroom chairs / desks): tells the renderer to delete the per-instance matrix buffer
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    mesh.geometry?.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      const map = (m as THREE.MeshBasicMaterial).map;
      map?.dispose();
      m.dispose();
    }
  });
}

/** Rotation.y that makes a PlaneGeometry (front = +z) face the direction (nx, nz). */
export const faceYaw = (nx: number, nz: number): number => Math.atan2(nx, nz);
