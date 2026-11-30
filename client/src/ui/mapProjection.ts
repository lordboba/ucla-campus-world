// Pure map projection helpers shared by the minimap and the full map (unit tested).
// Maps are north-up: world +x → screen right, world +z (south) → screen down.

export interface MapTransform { scale: number; offX: number; offY: number; }
export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number; }

export const worldToMap = (t: MapTransform, x: number, z: number): [number, number] => [x * t.scale + t.offX, z * t.scale + t.offY];
export const mapToWorld = (t: MapTransform, sx: number, sy: number): [number, number] => [(sx - t.offX) / t.scale, (sy - t.offY) / t.scale];

/** Transform that fits `bounds` centred into a w×h viewport with a margin (px). */
export function fitTransform(bounds: Bounds, w: number, h: number, margin = 16): MapTransform {
  const bw = Math.max(1, bounds.maxX - bounds.minX), bh = Math.max(1, bounds.maxZ - bounds.minZ);
  const scale = Math.min((w - 2 * margin) / bw, (h - 2 * margin) / bh);
  return {
    scale,
    offX: w / 2 - ((bounds.minX + bounds.maxX) / 2) * scale,
    offY: h / 2 - ((bounds.minZ + bounds.maxZ) / 2) * scale,
  };
}

/** Zoom by `factor` keeping the screen point (sx, sy) fixed. */
export function zoomAt(t: MapTransform, sx: number, sy: number, factor: number, minScale = 0.05, maxScale = 12): MapTransform {
  const scale = Math.min(maxScale, Math.max(minScale, t.scale * factor));
  const f = scale / t.scale;
  return { scale, offX: sx - (sx - t.offX) * f, offY: sy - (sy - t.offY) * f };
}

/** Clamp an offset (dx, dy) from a circle's centre to radius r; returns [dx, dy, wasClamped]. */
export function clampToCircle(dx: number, dy: number, r: number): [number, number, boolean] {
  const d = Math.hypot(dx, dy);
  return d <= r ? [dx, dy, false] : [(dx / d) * r, (dy / d) * r, true];
}
