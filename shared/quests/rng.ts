// Seeded randomness for the quest core. Everything here is pure and deterministic.

export type Rng = () => number;

/** One mulberry32 step on an explicit 32-bit state: returns the next value in [0, 1) and the next state. */
export function mulberry32Step(state: number): { value: number; state: number } {
  const s = (state + 0x6d2b79f5) | 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, state: s };
}

/** Classic mulberry32 generator: same seed => same sequence of numbers in [0, 1). */
export function mulberry32(seed: number): Rng {
  let state = seed | 0;
  return () => {
    const r = mulberry32Step(state);
    state = r.state;
    return r.value;
  };
}

/** FNV-1a string hash => 32-bit seed (e.g. hashSeed(`${playerId}:${day}`)). */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Integer in [min, max] inclusive. */
export function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.min(max - min, Math.floor(rng() * (max - min + 1)));
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) throw new Error('pick: empty list');
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))]!;
}

/** Fisher-Yates on a copy. */
export function shuffled<T>(rng: Rng, items: readonly T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    const t = a[i]!;
    a[i] = a[j]!;
    a[j] = t;
  }
  return a;
}
