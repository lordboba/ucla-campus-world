// Pure signal measurements used by the harness' offline verification (and unit-tested):
// peak, RMS, NaN count, active duration and spectral centroid of a rendered buffer.

export interface SignalStats {
  peak: number;
  rms: number;
  /** Count of NaN / infinite samples (must be 0). */
  bad: number;
  /** Seconds from the start to the last sample above -60 dBFS. */
  duration: number;
  /** Power-weighted mean frequency in Hz (0 for silence). */
  centroid: number;
}

/** In-place radix-2 FFT (length must be a power of two). */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const tr = re[i]; re[i] = re[j]; re[j] = tr; const ti = im[i]; im[i] = im[j]; im[j] = ti; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len >> 1; k++) {
        const a = i + k, b = a + (len >> 1);
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/** Power-weighted spectral centroid (Hz) over Hann-windowed frames of `size` samples. */
export function spectralCentroid(x: Float32Array, sampleRate: number, size = 2048): number {
  const re = new Float32Array(size), im = new Float32Array(size);
  const power = new Float64Array(size >> 1);
  const hop = size >> 1;
  for (let start = 0; start === 0 || start + size <= x.length; start += hop) {
    for (let i = 0; i < size; i++) {
      const v = start + i < x.length ? x[start + i] : 0;
      re[i] = (Number.isFinite(v) ? v : 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < size >> 1; k++) power[k] += re[k] * re[k] + im[k] * im[k];
  }
  let num = 0, den = 0;
  for (let k = 1; k < size >> 1; k++) { num += power[k] * k; den += power[k]; }
  return den > 0 ? (num / den) * (sampleRate / size) : 0;
}

export function analyse(x: Float32Array, sampleRate: number): SignalStats {
  let peak = 0, sum = 0, bad = 0, last = -1;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (!Number.isFinite(v)) { bad++; continue; }
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a > 0.001) last = i;
    sum += v * v;
  }
  return {
    peak, rms: Math.sqrt(sum / Math.max(1, x.length)), bad,
    duration: (last + 1) / sampleRate,
    centroid: spectralCentroid(x, sampleRate),
  };
}
