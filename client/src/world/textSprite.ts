// Text → sprite (canvas texture). Used for building labels and player name tags.

import * as THREE from 'three';

export interface TextSpriteOptions { fontPx?: number; color?: string; background?: string; accent?: string; depthTest?: boolean; }

export interface TextSprite {
  sprite: THREE.Sprite;
  /** width / height of the label, for scaling. */
  aspect: number;
  dispose(): void;
}

export function makeTextSprite(text: string, opts: TextSpriteOptions = {}): TextSprite {
  const fontPx = opts.fontPx ?? 34;
  const font = `600 ${fontPx}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  g.font = font;
  const label = text.length > 40 ? text.slice(0, 38) + '…' : text;
  const padX = fontPx * 0.5, padY = fontPx * 0.28;
  const w = Math.ceil(g.measureText(label).width + padX * 2), h = Math.ceil(fontPx + padY * 2);
  c.width = w; c.height = h;
  g.font = font;
  const r = h / 2.6;
  g.fillStyle = opts.background ?? 'rgba(16,28,44,0.78)';
  g.beginPath();
  g.moveTo(r, 0); g.arcTo(w, 0, w, h, r); g.arcTo(w, h, 0, h, r); g.arcTo(0, h, 0, 0, r); g.arcTo(0, 0, w, 0, r);
  g.fill();
  if (opts.accent) { g.fillStyle = opts.accent; g.fillRect(r, h - 4, w - 2 * r, 4); }
  g.fillStyle = opts.color ?? '#ffffff';
  g.textBaseline = 'middle'; g.textAlign = 'center';
  g.fillText(label, w / 2, h / 2 + 1);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: opts.depthTest ?? false, depthWrite: false, fog: false, toneMapped: false });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 1000;
  return { sprite, aspect: w / h, dispose() { tex.dispose(); mat.dispose(); } };
}
