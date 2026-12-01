// Tileable fbm value noise baked to bytes (pure; the dome uploads it as a repeating texture so the
// cloud shader costs a few texture fetches instead of procedural hashing per pixel).

function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ seed;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const xa = ((x0 % period) + period) % period, xb = (xa + 1) % period;
  const ya = ((y0 % period) + period) % period, yb = (ya + 1) % period;
  const a = hash2(xa, ya, seed), b = hash2(xb, ya, seed), c = hash2(xa, yb, seed), d = hash2(xb, yb, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * size x size single-channel fbm (4 octaves, lattice periods 4/8/16/32) that tiles seamlessly,
 * contrast-stretched to use the full 0..255 range.
 */
export function makeCloudNoise(size = 256, seed = 1337): Uint8Array {
  const f = new Float32Array(size * size);
  let lo = Infinity, hi = -Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0, amp = 0.5, period = 4;
      for (let o = 0; o < 4; o++) {
        v += amp * valueNoise((x / size) * period, (y / size) * period, period, seed + o * 101);
        amp *= 0.5; period *= 2;
      }
      f[y * size + x] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  const out = new Uint8Array(size * size);
  const k = 255 / (hi - lo || 1);
  for (let i = 0; i < f.length; i++) out[i] = Math.round((f[i] - lo) * k);
  return out;
}
