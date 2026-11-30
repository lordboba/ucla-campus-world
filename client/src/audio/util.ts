// Small pure helpers shared by the audio module (no DOM, no WebAudio).

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0); // NaN -> 0

/** Hermite smoothstep; edge0 may be greater than edge1 (falling edge). */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Finite number or the fallback (guards every value the integrator feeds us). */
export const fin = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Deterministic PRNG (mulberry32). Returns a function producing floats in [0, 1). */
export type Rng = () => number;
export function makeRng(seed: number): Rng {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Equal-tempered frequency of a MIDI note number (A4 = 69 = 440 Hz). */
export const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);
/** Frequency ratio of a number of semitones. */
export const semis = (n: number): number => Math.pow(2, n / 12);
