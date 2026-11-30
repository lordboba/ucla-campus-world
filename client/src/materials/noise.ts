// Deterministic, tileable noise primitives for the procedural material atlas. Pure (no DOM, no three.js).
//
// Everything here is periodic by construction: lattice coordinates are wrapped with an integer period
// before hashing, so a tile function built from these is seamless in u and v (period 1).

/** Positive modulo for integers. */
export function imod(a: number, n: number): number {
  const r = a % n;
  return r < 0 ? r + n : r;
}

/** x - floor(x): wraps any real into [0, 1). */
export function wrap01(x: number): number {
  return x - Math.floor(x);
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * 32-bit integer hash of up to four integers. This exact sequence of operations is mirrored in GLSL
 * (`campusHash` in shaders.ts, using uint arithmetic), so window-cell hashes agree bit-for-bit on CPU and GPU.
 */
export function hashU32(a: number, b: number, c: number, d: number): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77) ^ Math.imul(c | 0, 0xc2b2ae3d) ^ Math.imul(d | 0, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

/** Hash to [0, 1) with 24 bits of resolution (exactly representable in a 32-bit float, as in the shader). */
export function hash01(a: number, b: number, c = 0, d = 0): number {
  return (hashU32(a, b, c, d) >>> 8) / 16777216;
}

/**
 * Periodic value noise in [0, 1]. (x, y) are lattice coordinates; the pattern repeats every `px`
 * lattice cells in x and `py` in y (both positive integers).
 */
export function valueNoise(x: number, y: number, px: number, py: number, seed: number): number {
  const fx0 = Math.floor(x), fy0 = Math.floor(y);
  const tx = x - fx0, ty = y - fy0;
  const x0 = imod(fx0, px), y0 = imod(fy0, py);
  const x1 = x0 + 1 === px ? 0 : x0 + 1, y1 = y0 + 1 === py ? 0 : y0 + 1;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const a = hash01(x0, y0, seed), b = hash01(x1, y0, seed);
  const c = hash01(x0, y1, seed), d = hash01(x1, y1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/**
 * Tileable fractal noise in [0, 1] over tile coordinates (u, v), period 1 in both.
 * `px`, `py` are the lattice periods of the first octave (integers; unequal values give stretched grain).
 */
export function fbm(u: number, v: number, px: number, py: number, octaves: number, seed: number, gain = 0.5): number {
  let amp = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(u * px, v * py, px, py, seed + o * 131);
    norm += amp;
    amp *= gain;
    px *= 2; py *= 2;
  }
  return sum / norm;
}

/**
 * Tileable cellular noise: distance (in cell units, 0..~1) to the nearest jittered feature point on a
 * `px` x `py` periodic grid. Small values = centre of a pebble / speck.
 */
export function cellNoise(u: number, v: number, px: number, py: number, seed: number): number {
  const x = u * px, y = v * py;
  const ix = Math.floor(x), iy = Math.floor(y);
  let best = 9;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = ix + i, cy = iy + j;
      const wx = imod(cx, px), wy = imod(cy, py);
      const dx = cx + hash01(wx, wy, seed, 1) - x;
      const dy = cy + hash01(wx, wy, seed, 2) - y;
      const d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}

// ---------------------------------------------------------------- cached lattices (same values, much faster)
//
// The atlas generator evaluates noise millions of times; hashing four lattice corners per octave per pixel is
// the dominant cost. These classes precompute the (small, periodic) lattices once and then only interpolate.
// `Fbm.at` returns exactly what `fbm()` returns for the same arguments, `Cells.at` what `cellNoise()` returns.

/** Cached equivalent of `fbm(u, v, px, py, octaves, seed, gain)`. */
export class Fbm {
  private lat: Float32Array[] | null = null;
  private readonly norm: number;
  constructor(private readonly px: number, private readonly py: number, private readonly octaves: number, private readonly seed: number, private readonly gain = 0.5) {
    let amp = 1, norm = 0;
    for (let o = 0; o < octaves; o++) { norm += amp; amp *= gain; }
    this.norm = norm;
  }

  private build(): Float32Array[] {
    const out: Float32Array[] = [];
    let px = this.px, py = this.py;
    for (let o = 0; o < this.octaves; o++) {
      const a = new Float32Array(px * py);
      const seed = this.seed + o * 131;
      for (let y = 0; y < py; y++) for (let x = 0; x < px; x++) a[y * px + x] = hash01(x, y, seed);
      out.push(a);
      px *= 2; py *= 2;
    }
    return out;
  }

  at(u: number, v: number): number {
    const lat = this.lat ?? (this.lat = this.build());
    let px = this.px, py = this.py, amp = 1, sum = 0;
    for (let o = 0; o < this.octaves; o++) {
      const a = lat[o];
      const x = u * px, y = v * py;
      const fx0 = Math.floor(x), fy0 = Math.floor(y);
      const tx = x - fx0, ty = y - fy0;
      let x0 = fx0 % px; if (x0 < 0) x0 += px;
      let y0 = fy0 % py; if (y0 < 0) y0 += py;
      const x1 = x0 + 1 === px ? 0 : x0 + 1, y1 = y0 + 1 === py ? 0 : y0 + 1;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const p = a[y0 * px + x0], q = a[y0 * px + x1], r = a[y1 * px + x0], s = a[y1 * px + x1];
      sum += amp * (p + (q - p) * sx + (r - p) * sy + (p - q - r + s) * sx * sy);
      amp *= this.gain;
      px *= 2; py *= 2;
    }
    return sum / this.norm;
  }
}

/** Cached equivalent of `cellNoise(u, v, px, py, seed)`. */
export class Cells {
  private jx: Float32Array | null = null;
  private jy: Float32Array | null = null;
  constructor(private readonly px: number, private readonly py: number, private readonly seed: number) {}

  at(u: number, v: number): number {
    const { px, py } = this;
    if (!this.jx || !this.jy) {
      this.jx = new Float32Array(px * py); this.jy = new Float32Array(px * py);
      for (let y = 0; y < py; y++) for (let x = 0; x < px; x++) {
        this.jx[y * px + x] = hash01(x, y, this.seed, 1); this.jy[y * px + x] = hash01(x, y, this.seed, 2);
      }
    }
    const jx = this.jx, jy = this.jy;
    const x = u * px, y = v * py;
    const ix = Math.floor(x), iy = Math.floor(y);
    let best = 9;
    for (let j = -1; j <= 1; j++) {
      const cy = iy + j;
      let wy = cy % py; if (wy < 0) wy += py;
      for (let i = -1; i <= 1; i++) {
        const cx = ix + i;
        let wx = cx % px; if (wx < 0) wx += px;
        const k = wy * px + wx;
        const dx = cx + jx[k] - x, dy = cy + jy[k] - y;
        const d = dx * dx + dy * dy;
        if (d < best) best = d;
      }
    }
    return Math.sqrt(best);
  }
}
