// Minimap relief: hypsometric tint + hillshade + contour lines as a plain RGBA byte array (ImageData-compatible:
// `new ImageData(result.data, result.width, result.height)` or ctx.putImageData after wrapping). Pure, no DOM.
import type { Heightfield } from '../../../shared/terrain.ts';

export interface HillshadeOptions {
  width: number;
  height: number;
  /** Zone-local rectangle to draw (default: the whole heightfield). Row 0 is the north edge (minZ). */
  bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Compass bearing the light comes FROM, degrees clockwise from north (default 315 = north-west, the map convention). */
  azimuth?: number;
  /** Sun elevation above the horizon in degrees (default 45). */
  altitude?: number;
  /** Vertical exaggeration of the shading (default 2). */
  exaggeration?: number;
  /** Metres between contour lines (default 5); 0 disables contours. */
  contourInterval?: number;
  /** Every n-th contour is drawn stronger (default 5). */
  contourMajorEvery?: number;
  /** 'tint' = elevation colours (default); 'gray' = neutral shading only, to multiply over an existing map. */
  palette?: 'tint' | 'gray';
  /** Height range for the tint (default: the heightfield's meta.minY / meta.maxY). */
  minY?: number;
  maxY?: number;
  /** Alpha written to every pixel (default 255). */
  alpha?: number;
}

/** Largest image side renderHillshade produces (pixels). */
const MAX_SIZE = 4096;

export interface RgbaImage { width: number; height: number; data: Uint8ClampedArray; }

// elevation ramp stops: [t, r, g, b]
const RAMP: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 96, 148, 104], [0.3, 150, 184, 118], [0.55, 214, 208, 146], [0.8, 206, 170, 124], [1, 236, 226, 208],
];

function ramp(t: number, out: [number, number, number]): void {
  const u = t <= 0 ? 0 : t >= 1 ? 1 : t;
  for (let i = 1; i < RAMP.length; i++) {
    if (u <= RAMP[i][0]) {
      const a = RAMP[i - 1], b = RAMP[i], k = (u - a[0]) / (b[0] - a[0]);
      out[0] = a[1] + (b[1] - a[1]) * k; out[1] = a[2] + (b[2] - a[2]) * k; out[2] = a[3] + (b[3] - a[3]) * k;
      return;
    }
  }
  out[0] = RAMP[RAMP.length - 1][1]; out[1] = RAMP[RAMP.length - 1][2]; out[2] = RAMP[RAMP.length - 1][3];
}

/** Lambert shade 0..1 of a slope with gradient (gx = dy/dx east, gz = dy/dz south) for a light direction. */
export function hillshadeValue(gx: number, gz: number, azimuthDeg = 315, altitudeDeg = 45, exaggeration = 1): number {
  const az = (azimuthDeg * Math.PI) / 180, alt = (altitudeDeg * Math.PI) / 180;
  // unit vector TOWARDS the light: bearing az => x = sin(az) (east), z = -cos(az) (north is -z)
  const lx = Math.sin(az) * Math.cos(alt), ly = Math.sin(alt), lz = -Math.cos(az) * Math.cos(alt);
  const ex = gx * exaggeration, ez = gz * exaggeration;
  const inv = 1 / Math.sqrt(ex * ex + 1 + ez * ez);
  const d = (-ex * lx + ly - ez * lz) * inv;
  return d < 0 ? 0 : d > 1 ? 1 : d;
}

/** Hillshaded, contoured relief image of (part of) a heightfield. */
export function renderHillshade(hf: Heightfield, opts: HillshadeOptions): RgbaImage {
  // sizes are clamped to 1..MAX_SIZE pixels; non-finite options fall back to their defaults
  const size = (v: number): number => (v >= 1 ? Math.min(MAX_SIZE, Math.floor(v)) : 1);
  const num = (v: number | undefined, d: number): number => (v !== undefined && Number.isFinite(v) ? v : d);
  const w = size(opts.width), h = size(opts.height);
  const ob = opts.bounds;
  const b = ob && Number.isFinite(ob.minX + ob.maxX + ob.minZ + ob.maxZ) ? ob : { minX: hf.minX, maxX: hf.maxX, minZ: hf.minZ, maxZ: hf.maxZ };
  const azimuth = num(opts.azimuth, 315), altitude = num(opts.altitude, 45), exaggeration = num(opts.exaggeration, 2);
  const interval = num(opts.contourInterval, 5), majorEvery = Math.max(1, Math.floor(num(opts.contourMajorEvery, 5)));
  const gray = opts.palette === 'gray';
  const minY = opts.minY ?? hf.meta.minY, maxY = opts.maxY ?? hf.meta.maxY;
  const invRange = maxY > minY ? 1 / (maxY - minY) : 0;
  const alpha = opts.alpha ?? 255;
  const flatShade = hillshadeValue(0, 0, azimuth, altitude, exaggeration);

  const px = (b.maxX - b.minX) / w, pz = (b.maxZ - b.minZ) / h;   // metres per pixel
  // one extra row/column of heights so gradients and contour crossings use forward differences on the pixel grid
  const hw = w + 1, hh = h + 1;
  const ys = new Float32Array(hw * hh);
  for (let j = 0; j < hh; j++) {
    const z = b.minZ + (j + 0.5) * pz;
    for (let i = 0; i < hw; i++) ys[j * hw + i] = hf.heightAt(b.minX + (i + 0.5) * px, z);
  }
  const data = new Uint8ClampedArray(w * h * 4);
  const rgb: [number, number, number] = [0, 0, 0];
  const step = Math.max(Math.abs(px), hf.cellSize * 0.5), stepZ = Math.max(Math.abs(pz), hf.cellSize * 0.5);
  for (let j = 0; j < h; j++) {
    const z = b.minZ + (j + 0.5) * pz;
    for (let i = 0; i < w; i++) {
      const x = b.minX + (i + 0.5) * px;
      const y = ys[j * hw + i];
      const gx = (hf.heightAt(x + step, z) - hf.heightAt(x - step, z)) / (2 * step);
      const gz = (hf.heightAt(x, z + stepZ) - hf.heightAt(x, z - stepZ)) / (2 * stepZ);
      // shade relative to flat ground so level areas keep the palette's own brightness
      const shade = 1 + (hillshadeValue(gx, gz, azimuth, altitude, exaggeration) - flatShade) * 1.15;
      if (gray) { rgb[0] = rgb[1] = rgb[2] = 200; } else ramp((y - minY) * invRange, rgb);
      let r = rgb[0] * shade, g = rgb[1] * shade, bl = rgb[2] * shade;
      if (interval > 0) {
        // a contour passes through this pixel when the level index changes towards the east or south neighbour
        const l0 = Math.floor(y / interval);
        const lE = Math.floor(ys[j * hw + i + 1] / interval), lS = Math.floor(ys[(j + 1) * hw + i] / interval);
        if (l0 !== lE || l0 !== lS) {
          const level = Math.max(l0, l0 !== lE ? lE : lS);
          const k = level % majorEvery === 0 ? 0.55 : 0.8;
          r *= k; g *= k; bl *= k;
        }
      }
      const o = (j * w + i) * 4;
      data[o] = r; data[o + 1] = g; data[o + 2] = bl; data[o + 3] = alpha;
    }
  }
  return { width: w, height: h, data };
}
