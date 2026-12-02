// Sound design as plain data. Every sound in the game is a `Recipe`: a handful of layers (one
// oscillator or one shared-noise-buffer player each, an optional biquad filter and an envelope).
// synth.ts turns a recipe into a WebAudio graph; nothing here touches WebAudio, so the recipes,
// envelopes, variation and note ladders are unit-testable in node and easy to tweak.
//
// All motifs (quest stingers, medal fanfares, chimes) are original note sequences written for this
// game; nothing is sampled, downloaded or quoted from an existing melody.

import { clamp, midiHz, semis, type Rng } from './util.ts';

export type Bus = 'sfx' | 'ambience' | 'ui';
export type NoiseColor = 'white' | 'pink' | 'brown';
export type Wave = 'sine' | 'triangle' | 'square' | 'sawtooth';
export type FilterKind = 'lowpass' | 'highpass' | 'bandpass';
export type ReverbSpace = 'room' | 'tunnel';

/** Attack / hold / release in seconds. Release is exponential (to -60 dB) unless `lin`. */
export interface Env { a: number; h?: number; r: number; lin?: boolean }
export interface FilterSpec { type: FilterKind; f: number; fEnd?: number; q?: number }
/** Low-frequency modulator. For `am`: gain swings between 1-depth and 1. For `fLfo`: +-depth*f. */
export interface Lfo { rate: number; depth: number; wave?: Wave }

export interface Layer {
  src: Wave | NoiseColor;
  /** Oscillator frequency in Hz (ignored for noise). */
  f?: number;
  /** Exponential glide target reached after `glide` seconds (default: the whole layer). */
  fEnd?: number;
  glide?: number;
  /** Start offset from the voice start, seconds. */
  at?: number;
  /** Peak linear gain of the layer. */
  g: number;
  /** Absent => continuous layer (loop recipes only). */
  env?: Env;
  filter?: FilterSpec;
  /** 2-operator FM: modulator at f*ratio, deviation index*f decaying with the envelope (bells, metal). */
  fm?: { ratio: number; index: number };
  /** Amplitude modulators chained in series (crickets, engine chug, sprinkler ticks). */
  am?: Lfo[];
  /** Modulates the filter cutoff (or the oscillator pitch when there is no filter). */
  fLfo?: Lfo;
}

/** A randomly re-triggered one-shot inside a loop (bird calls, drips, relay clicks ...). */
export interface Grain {
  sound: string;
  /** Mean triggers per second. */
  rate: number;
  gain?: number;
  /** 0 = metronomic .. 1 = Poisson (default 1). */
  jitter?: number;
  /** [on, off] seconds: grains only fire during the "on" part of each cycle (teletype bursts). */
  burst?: [number, number];
}

export interface Recipe {
  bus: Bus;
  layers: Layer[];
  gain?: number;
  /** Per-trigger randomisation: pitch in +-semitones, gain as +-fraction. */
  vary?: { pitch?: number; gain?: number };
  reverb?: { space: ReverbSpace; send: number };
  /** 0 = grains (never steal), 1 = normal, 2 = important (UI, stingers). Default 1. */
  priority?: number;
  /** Positional playback: full volume inside refDistance, culled beyond maxDistance (metres). */
  refDistance?: number;
  maxDistance?: number;
  /** Continuous bed: started with engine.startLoop(), not play(). */
  loop?: boolean;
  grains?: Grain[];
}

// ---------------------------------------------------------------------------------------------
// pure helpers

export const NOISE_COLORS: readonly string[] = ['white', 'pink', 'brown'];
export const isNoise = (src: string): src is NoiseColor => src === 'white' || src === 'pink' || src === 'brown';

/** Seconds from voice start until the layer is silent (Infinity for continuous layers). */
export function layerDuration(l: Layer): number {
  if (!l.env) return Infinity;
  return (l.at ?? 0) + l.env.a + (l.env.h ?? 0) + l.env.r;
}
/** Length of a one-shot recipe in seconds (Infinity for loops). */
export function recipeDuration(r: Recipe): number {
  let d = 0;
  for (const l of r.layers) d = Math.max(d, layerDuration(l));
  return d;
}

/** Level the synth's envelope reaches at the end of an exponential release (-60 dB). */
export const RELEASE_FLOOR = 0.001;

/**
 * Value of an envelope `t` seconds after the layer starts — the same shape synth.ts schedules
 * (linear attack, hold, exponential or linear release). Used by tests and the harness plots.
 */
export function envelopeValue(env: Env, peak: number, t: number): number {
  const h = env.h ?? 0;
  if (!(t >= 0)) return 0;
  if (t < env.a) return peak * (t / env.a);
  if (t <= env.a + h) return peak;
  const u = (t - env.a - h) / env.r;
  if (u >= 1) return 0;
  return env.lin ? peak * (1 - u) : peak * Math.pow(RELEASE_FLOOR, u);
}

/** Result of `variation()`; reuse one object to avoid allocating per trigger. */
export interface Variation { pitch: number; gain: number }
/** Deterministic per-trigger randomisation: always draws exactly two numbers from `rng`. */
export function variation(recipe: Pick<Recipe, 'vary'>, rng: Rng, out: Variation): Variation {
  const a = rng() * 2 - 1, b = rng() * 2 - 1;
  out.pitch = semis(a * (recipe.vary?.pitch ?? 0));
  out.gain = Math.max(0, 1 + b * (recipe.vary?.gain ?? 0));
  return out;
}

/** Major-pentatonic scale degrees in semitones. */
export const PENTATONIC: readonly number[] = [0, 2, 4, 7, 9];
/** Highest step of the combo ladder (two octaves above the base note). */
export const COMBO_MAX_STEP = 10;
/** Base note of the combo chime (C5). */
export const COMBO_BASE_HZ = midiHz(72);
/** Semitones above the base for combo step n (0 = first chained swing); clamps at COMBO_MAX_STEP. */
export function comboSemitones(step: number): number {
  const n = clamp(Math.floor(Number.isFinite(step) ? step : 0), 0, COMBO_MAX_STEP);
  return 12 * Math.floor(n / 5) + PENTATONIC[n % 5];
}
export const comboFrequency = (step: number): number => COMBO_BASE_HZ * semis(comboSemitones(step));

/** Which landing sound to use for an impact speed (m/s, positive down) and how loud. */
export function landingFor(impactSpeed: number, out: { name: SoundName; gain: number }): { name: SoundName; gain: number } {
  const v = Math.abs(Number.isFinite(impactSpeed) ? impactSpeed : 0);
  if (v < 7) { out.name = 'move.landSoft'; out.gain = clamp(0.35 + v / 11, 0.35, 1); }
  else { out.name = 'move.landHard'; out.gain = clamp(0.55 + (v - 7) / 18, 0.55, 1.2); }
  return out;
}

// ---------------------------------------------------------------------------------------------
// builders for the tables below

const E = (a: number, r: number, h = 0): Env => ({ a, h, r });
/** One pitched note of a motif: fundamental + a quiet octave partial. */
function note(wave: Wave, midi: number, at: number, r: number, g: number, h = 0): Layer[] {
  const f = midiHz(midi);
  return [
    { src: wave, f, at, g, env: { a: 0.004, h, r } },
    { src: 'sine', f: f * 2, at, g: g * 0.28, env: { a: 0.003, h: h * 0.5, r: r * 0.6 } },
  ];
}
/** A sequence of notes [midi, at, release, gain?, hold?]. */
function motif(wave: Wave, g: number, notes: ReadonlyArray<readonly [number, number, number, number?, number?]>): Layer[] {
  const out: Layer[] = [];
  for (const n of notes) out.push(...note(wave, n[0], n[1], n[2], g * (n[3] ?? 1), n[4] ?? 0));
  return out;
}
/** High sine pings (sparkle). */
function sparkle(at: number, g: number, midis: readonly number[], step = 0.045, r = 0.2): Layer[] {
  return midis.map((m, i) => ({ src: 'sine' as const, f: midiHz(m), at: at + i * step, g, env: { a: 0.002, r } }));
}
/** Warm filtered-saw "brass" note for the fanfares. */
function brass(midi: number, at: number, h: number, r: number, g: number): Layer {
  const f = midiHz(midi);
  return { src: 'sawtooth', f, at, g, env: { a: 0.018, h, r }, filter: { type: 'lowpass', f: Math.min(5200, f * 5), fEnd: f * 2, q: 0.9 } };
}

// ---------------------------------------------------------------------------------------------
// ONE-SHOTS
// Recipe-level `gain` values were trimmed against OfflineAudioContext renders taken with the master
// compressor settled (see verify.ts VERIFY_LEAD); footsteps peak ~0.15-0.25, heavy impacts ~0.65.
// Footsteps play several times a second for the whole session, so they stay soft and dull: 3-4 ms
// attacks (no click), noise centred below ~1.2 kHz, and wide pitch/gain variation so no two match.

const ONE_SHOTS = {
  // ---- footsteps (Footsteps.step picks these; 'step.wet' is layered on top when wetness > 0)
  'step.grass': {
    bus: 'sfx', vary: { pitch: 2.5, gain: 0.25 }, gain: 0.26,
    layers: [
      { src: 'pink', g: 2.4, env: E(0.008, 0.1), filter: { type: 'bandpass', f: 750, q: 0.7 } },
      { src: 'brown', g: 1.2, env: E(0.004, 0.07), filter: { type: 'lowpass', f: 300 } },
    ],
  },
  'step.concrete': {
    bus: 'sfx', vary: { pitch: 3.5, gain: 0.3 }, gain: 0.22,
    layers: [
      { src: 'white', g: 1.4, env: E(0.004, 0.045), filter: { type: 'bandpass', f: 1100, q: 1 } },
      { src: 'sine', f: 150, fEnd: 85, g: 0.5, env: E(0.003, 0.06) },
    ],
  },
  'step.brick': {
    bus: 'sfx', vary: { pitch: 3.5, gain: 0.3 }, gain: 0.25,
    layers: [
      { src: 'white', g: 1.4, env: E(0.004, 0.05), filter: { type: 'bandpass', f: 900, q: 1.4 } },
      { src: 'triangle', f: 190, fEnd: 110, g: 0.45, env: E(0.003, 0.05) },
    ],
  },
  'step.wood': {
    bus: 'sfx', vary: { pitch: 3.5, gain: 0.3 }, gain: 0.22,
    layers: [
      { src: 'sine', f: 115, fEnd: 65, g: 0.7, env: E(0.003, 0.09) },
      { src: 'triangle', f: 300, g: 0.2, env: E(0.003, 0.03) },
      { src: 'white', g: 0.4, env: E(0.003, 0.02), filter: { type: 'bandpass', f: 1500, q: 1 } },
    ],
  },
  'step.tunnel': {
    bus: 'sfx', vary: { pitch: 3.5, gain: 0.3 }, gain: 0.22, reverb: { space: 'tunnel', send: 0.5 },
    layers: [
      { src: 'white', g: 1.4, env: E(0.004, 0.05), filter: { type: 'bandpass', f: 1000, q: 1.2 } },
      { src: 'sine', f: 140, fEnd: 75, g: 0.5, env: E(0.003, 0.07) },
    ],
  },
  'step.wet': {
    bus: 'sfx', vary: { pitch: 3, gain: 0.3 }, gain: 0.28,
    layers: [
      { src: 'white', g: 1.5, env: E(0.008, 0.09), filter: { type: 'bandpass', f: 2600, fEnd: 1600, q: 0.8 } },
      { src: 'sine', f: 520, fEnd: 1150, glide: 0.04, g: 0.2, env: E(0.002, 0.05) },
    ],
  },

  // ---- movement
  'move.jump': {
    bus: 'sfx', gain: 0.573, vary: { pitch: 1, gain: 0.1 },
    layers: [
      { src: 'sine', f: 180, fEnd: 430, glide: 0.12, g: 0.3, env: E(0.005, 0.15) },
      { src: 'white', g: 0.7, env: E(0.012, 0.11), filter: { type: 'bandpass', f: 1200, fEnd: 3000, q: 1 } },
    ],
  },
  'move.landSoft': {
    bus: 'sfx', gain: 0.596, vary: { pitch: 1.5, gain: 0.1 },
    layers: [
      { src: 'sine', f: 140, fEnd: 60, g: 0.55, env: E(0.002, 0.13) },
      { src: 'brown', g: 0.45, env: E(0.002, 0.1), filter: { type: 'lowpass', f: 500 } },
    ],
  },
  'move.landHard': {
    bus: 'sfx', gain: 0.59, vary: { pitch: 1.5, gain: 0.1 },
    layers: [
      { src: 'sine', f: 112, fEnd: 38, g: 0.9, env: E(0.002, 0.26) },
      { src: 'brown', g: 0.7, env: E(0.002, 0.2), filter: { type: 'lowpass', f: 700 } },
      { src: 'white', g: 0.2, env: E(0.001, 0.05), filter: { type: 'bandpass', f: 2000, q: 1 } },
    ],
  },
  'move.roll': {
    bus: 'sfx', gain: 0.576, vary: { pitch: 1.5, gain: 0.1 },
    layers: [
      { src: 'pink', g: 0.5, env: E(0.05, 0.25, 0.15), filter: { type: 'bandpass', f: 500, fEnd: 1300, q: 0.9 }, am: [{ rate: 9, depth: 0.7 }] },
      { src: 'sine', f: 92, fEnd: 50, g: 0.5, env: E(0.002, 0.12) },
    ],
  },

  // ---- grapple
  'grapple.fire': {
    bus: 'sfx', gain: 0.583, vary: { pitch: 1, gain: 0.1 },
    layers: [
      { src: 'sawtooth', f: 900, fEnd: 2700, glide: 0.09, g: 0.4, env: E(0.002, 0.1), filter: { type: 'bandpass', f: 2000, fEnd: 5200, q: 1.2 } },
      { src: 'white', g: 0.4, env: E(0.002, 0.07), filter: { type: 'highpass', f: 4000 } },
    ],
  },
  'grapple.attach': {
    bus: 'sfx', gain: 0.505, vary: { pitch: 1, gain: 0.08 },
    layers: [
      { src: 'sine', f: 150, fEnd: 55, g: 0.9, env: E(0.001, 0.15) },                       // thunk
      { src: 'brown', g: 0.5, env: E(0.001, 0.08), filter: { type: 'lowpass', f: 420 } },
      { src: 'white', g: 0.8, env: E(0.0005, 0.012), filter: { type: 'bandpass', f: 2600, q: 1.5 } },
      { src: 'sawtooth', f: 208, fEnd: 196, glide: 0.08, at: 0.012, g: 0.16, env: E(0.002, 0.42), filter: { type: 'lowpass', f: 1500, fEnd: 380, q: 3 } }, // tension twang
    ],
  },
  'grapple.creak': {
    bus: 'sfx', vary: { pitch: 3, gain: 0.2 }, gain: 1.3,
    layers: [
      { src: 'sawtooth', f: 72, fEnd: 96, g: 0.5, env: E(0.05, 0.25, 0.2), filter: { type: 'bandpass', f: 900, q: 8 }, am: [{ rate: 23, depth: 0.9 }] },
      { src: 'sawtooth', f: 113, fEnd: 101, g: 0.25, env: E(0.08, 0.2, 0.15), filter: { type: 'bandpass', f: 1500, q: 10 }, am: [{ rate: 31, depth: 0.9 }] },
    ],
  },
  'grapple.release': {
    bus: 'sfx', gain: 0.649, vary: { pitch: 1.5, gain: 0.1 },
    layers: [
      { src: 'white', g: 1.3, env: E(0.03, 0.28), filter: { type: 'bandpass', f: 600, fEnd: 2600, q: 0.9 } },
      { src: 'pink', g: 0.6, env: E(0.02, 0.2), filter: { type: 'lowpass', f: 900 } },
    ],
  },
  'grapple.boost': {
    bus: 'sfx', priority: 2,
    layers: [
      { src: 'white', g: 0.8, env: E(0.02, 0.25), filter: { type: 'bandpass', f: 900, fEnd: 4200, q: 0.9 } },
      ...sparkle(0.02, 0.11, [96, 100, 103, 108]),
      { src: 'white', at: 0.02, g: 0.05, env: E(0.01, 0.3), filter: { type: 'highpass', f: 7000 } },
    ],
  },
  // pitch comes from PlayOpts.note (combo ladder step) — see comboSemitones()
  'grapple.combo': {
    bus: 'sfx', priority: 2, gain: 0.797, reverb: { space: 'room', send: 0.25 },
    layers: [
      { src: 'triangle', f: COMBO_BASE_HZ, g: 0.3, env: E(0.003, 0.38) },
      { src: 'sine', f: COMBO_BASE_HZ * 2, g: 0.1, env: E(0.002, 0.22) },
      { src: 'sine', f: COMBO_BASE_HZ * 3.01, g: 0.035, env: E(0.002, 0.1) },
    ],
  },

  // ---- UI
  'ui.tick': { bus: 'ui', gain: 0.502, priority: 2, layers: [{ src: 'sine', f: 1800, g: 0.22, env: E(0.001, 0.028) }] },
  'ui.open': {
    bus: 'ui', gain: 0.547, priority: 2,
    layers: [
      { src: 'sine', f: 420, fEnd: 780, glide: 0.09, g: 0.28, env: E(0.005, 0.13) },
      { src: 'white', g: 0.3, env: E(0.004, 0.06), filter: { type: 'bandpass', f: 2500, q: 1 } },
    ],
  },
  'ui.close': { bus: 'ui', gain: 0.545, priority: 2, layers: [{ src: 'sine', f: 720, fEnd: 380, glide: 0.09, g: 0.28, env: E(0.005, 0.13) }] },
  'ui.confirm': { bus: 'ui', gain: 0.881, priority: 2, layers: motif('triangle', 0.22, [[76, 0, 0.14], [83, 0.085, 0.2]]) },
  'ui.error': {
    bus: 'ui', priority: 2,
    layers: [
      { src: 'square', f: 196, g: 0.14, env: E(0.004, 0.1, 0.03), filter: { type: 'lowpass', f: 900 } },
      { src: 'square', f: 185, at: 0.15, g: 0.14, env: E(0.004, 0.14, 0.04), filter: { type: 'lowpass', f: 800 } },
    ],
  },
  'ui.stamp': {
    bus: 'ui', gain: 0.497, priority: 2, reverb: { space: 'room', send: 0.15 },
    layers: [
      { src: 'sine', f: 130, fEnd: 50, g: 0.9, env: E(0.001, 0.15) },                        // stamp thud
      { src: 'brown', g: 0.5, env: E(0.001, 0.1), filter: { type: 'lowpass', f: 420 } },
      { src: 'white', g: 0.7, env: E(0.0005, 0.012), filter: { type: 'bandpass', f: 2500, q: 1.2 } },
      ...sparkle(0.13, 0.07, [100, 105, 110], 0.05, 0.22),
    ],
  },
  'ui.fact': {
    bus: 'ui', gain: 0.585, priority: 2, reverb: { space: 'room', send: 0.35 },
    layers: [
      { src: 'sine', f: 880, g: 0.24, env: E(0.004, 1.2), fm: { ratio: 3.01, index: 1.1 } },   // soft bell
      { src: 'sine', f: 1764, g: 0.06, env: E(0.004, 0.7) },
    ],
  },
  // G4 D5 C5 A5: an opening call that dips before it lands
  'quest.start': {
    bus: 'ui', priority: 2, reverb: { space: 'room', send: 0.25 },
    layers: motif('triangle', 0.2, [[67, 0, 0.16], [74, 0.11, 0.16], [72, 0.22, 0.18], [81, 0.36, 0.5, 1.1]]),
  },
  // E5 A5 + a single high ping
  'quest.objective': {
    bus: 'ui', gain: 0.902, priority: 2, reverb: { space: 'room', send: 0.2 },
    layers: [...motif('triangle', 0.2, [[76, 0, 0.13], [81, 0.09, 0.3]]), ...sparkle(0.2, 0.06, [100], 0.05, 0.25)],
  },
  // A4 E5 C#5 F#5 B5, then an open A chord
  'quest.complete': {
    bus: 'ui', priority: 2, reverb: { space: 'room', send: 0.3 },
    layers: [
      ...motif('triangle', 0.18, [[69, 0, 0.16], [76, 0.12, 0.16], [73, 0.24, 0.16], [78, 0.36, 0.18], [83, 0.5, 0.26]]),
      ...motif('triangle', 0.13, [[69, 0.7, 0.7, 1, 0.12], [76, 0.7, 0.7, 1, 0.12], [85, 0.7, 0.8, 1, 0.12]]),
      ...sparkle(0.74, 0.04, [97, 100, 105], 0.06, 0.3),
    ],
  },
  'ui.countdown': { bus: 'ui', gain: 0.829, priority: 2, layers: [{ src: 'sine', f: 880, g: 0.25, env: E(0.002, 0.08, 0.06) }] },
  'ui.countdownGo': {
    bus: 'ui', priority: 2,
    layers: [
      { src: 'sine', f: 1318.5, g: 0.22, env: E(0.002, 0.28, 0.18) },
      { src: 'triangle', f: 1760, g: 0.12, env: E(0.002, 0.25, 0.18) },
    ],
  },
  // medal fanfares: one family (D major colour), each tier longer and brighter
  'medal.bronze': {
    bus: 'ui', priority: 2, reverb: { space: 'room', send: 0.25 },
    layers: [brass(62, 0, 0.05, 0.12, 0.16), brass(66, 0.14, 0.05, 0.12, 0.16), brass(69, 0.28, 0.25, 0.4, 0.18)],
  },
  'medal.silver': {
    bus: 'ui', priority: 2, reverb: { space: 'room', send: 0.3 },
    layers: [
      brass(62, 0, 0.05, 0.1, 0.15), brass(66, 0.12, 0.05, 0.1, 0.15), brass(69, 0.24, 0.05, 0.1, 0.15),
      brass(74, 0.38, 0.32, 0.5, 0.17), brass(66, 0.38, 0.32, 0.5, 0.09),
      ...sparkle(0.5, 0.04, [98, 102, 105], 0.07, 0.3),
    ],
  },
  'medal.gold': {
    bus: 'ui', priority: 2, reverb: { space: 'room', send: 0.35 },
    layers: [
      brass(62, 0, 0.04, 0.09, 0.14), brass(69, 0.11, 0.04, 0.09, 0.14), brass(66, 0.22, 0.04, 0.09, 0.14),
      brass(74, 0.33, 0.1, 0.1, 0.15), brass(76, 0.52, 0.04, 0.08, 0.14),
      brass(78, 0.64, 0.6, 0.9, 0.16), brass(69, 0.64, 0.6, 0.9, 0.08), brass(50, 0.64, 0.6, 0.9, 0.1),
      ...sparkle(0.7, 0.04, [98, 102, 105, 110, 114], 0.07, 0.35),
      { src: 'white', at: 0.64, g: 0.03, env: E(0.02, 0.9), filter: { type: 'highpass', f: 6500 } },
    ],
  },

  // ---- world one-shots
  'world.handclap': {
    bus: 'sfx', refDistance: 3, maxDistance: 32, vary: { pitch: 1.2, gain: 0.12 },
    layers: [
      { src: 'white', g: 0.62, env: E(0.002, 0.045), filter: { type: 'bandpass', f: 1600, q: 0.8 } },
      { src: 'pink', at: 0.009, g: 0.43, env: E(0.001, 0.09), filter: { type: 'bandpass', f: 1050, q: 0.9 } },
    ],
  },
  'world.thunder': {
    bus: 'ambience', priority: 2, vary: { pitch: 3, gain: 0.25 }, reverb: { space: 'tunnel', send: 0.4 },
    layers: [
      { src: 'white', g: 0.3, env: E(0.004, 0.5), filter: { type: 'lowpass', f: 2200, fEnd: 250 } },           // crack
      { src: 'brown', g: 1.0, env: E(0.08, 3.2, 0.5), filter: { type: 'lowpass', f: 190, fEnd: 60 }, am: [{ rate: 5.3, depth: 0.35 }] },
      { src: 'brown', at: 0.9, g: 0.7, env: E(0.35, 2.6), filter: { type: 'lowpass', f: 120 } },               // rolling tail
    ],
  },
  'world.cheer': {
    bus: 'ambience', vary: { pitch: 1.5, gain: 0.2 },
    layers: [
      { src: 'pink', g: 0.5, env: E(0.5, 1.6, 0.8), filter: { type: 'bandpass', f: 1100, q: 0.6 } },
      { src: 'white', g: 0.16, env: E(0.7, 1.4, 0.5), filter: { type: 'bandpass', f: 2600, q: 0.8 }, am: [{ rate: 6, depth: 0.25 }] },
    ],
  },
  'world.busDoor': {
    bus: 'sfx', gain: 0.897, refDistance: 4, maxDistance: 45,
    layers: [
      { src: 'white', g: 0.15, env: E(0.02, 0.35, 0.15), filter: { type: 'highpass', f: 3600, fEnd: 1800 } },  // pneumatic hiss
      { src: 'sine', f: 92, fEnd: 60, at: 0.45, g: 0.4, env: E(0.002, 0.1) },
    ],
  },
  // Powell Library's cupola chimes the hour, 7 am to 10 pm (a carillon in Schoenberg Hall drives speakers in the
  // cupola). The recorded take (samples.ts) is the real voice; this struck-bell phrase stands in until it loads.
  'world.powellBells': {
    bus: 'ambience', priority: 2, refDistance: 60, maxDistance: 700,
    layers: ([[67, 0], [72, 0.7], [76, 1.4], [74, 2.1]] as const).map(([m, at]) => ({
      src: 'sine' as const, f: midiHz(m), at, g: 0.22, env: E(0.003, 2.6), fm: { ratio: 2.76, index: 1.2 },
    })),
  },
  'world.busApproach': {
    bus: 'sfx', gain: 0.917, refDistance: 8, maxDistance: 90,
    layers: [
      { src: 'sawtooth', f: 55, fEnd: 84, g: 0.3, env: E(1.2, 1.2, 0.3), filter: { type: 'lowpass', f: 300, fEnd: 700 }, am: [{ rate: 26, depth: 0.4 }] },
      { src: 'brown', g: 0.3, env: E(1.0, 1.5, 0.2), filter: { type: 'lowpass', f: 260 } },
      { src: 'sine', f: 2300, fEnd: 2080, at: 1.7, g: 0.025, env: E(0.1, 0.5) },                                // brake squeal
    ],
  },

  // ---- sports minigames
  'sport.batCrack': {
    bus: 'sfx', gain: 0.505, priority: 2, vary: { pitch: 1, gain: 0.1 }, reverb: { space: 'room', send: 0.2 }, refDistance: 6, maxDistance: 120,
    layers: [
      { src: 'white', g: 2.4, env: E(0.0005, 0.035), filter: { type: 'bandpass', f: 2200, q: 1.5 } },
      { src: 'triangle', f: 1100, fEnd: 600, g: 0.5, env: E(0.0005, 0.05) },
      { src: 'sine', f: 300, fEnd: 180, g: 0.4, env: E(0.001, 0.06) },
    ],
  },
  'sport.crowdOoh': {
    bus: 'ambience', priority: 2,
    layers: [
      { src: 'pink', g: 0.9, env: E(0.25, 1.0, 0.5), filter: { type: 'bandpass', f: 340, fEnd: 450, q: 3 } },   // "oo" formants
      { src: 'pink', g: 0.45, env: E(0.3, 0.9, 0.45), filter: { type: 'bandpass', f: 780, fEnd: 900, q: 3.5 } },
      { src: 'sawtooth', f: 131, fEnd: 165, g: 0.05, env: E(0.3, 0.9, 0.4), filter: { type: 'lowpass', f: 520 }, fLfo: { rate: 5, depth: 0.15 } },
      { src: 'sawtooth', f: 174, fEnd: 196, g: 0.04, env: E(0.35, 0.9, 0.4), filter: { type: 'lowpass', f: 520 } },
    ],
  },
  'sport.bbBounce': {
    bus: 'sfx', gain: 0.46, vary: { pitch: 1, gain: 0.15 }, reverb: { space: 'room', send: 0.25 }, refDistance: 3, maxDistance: 50,
    layers: [
      { src: 'sine', f: 190, fEnd: 85, g: 0.8, env: E(0.001, 0.09) },
      { src: 'triangle', f: 420, fEnd: 300, g: 0.22, env: E(0.001, 0.03) },
      { src: 'white', g: 0.6, env: E(0.0005, 0.012), filter: { type: 'bandpass', f: 1500, q: 1 } },
    ],
  },
  'sport.bbSwish': {
    bus: 'sfx', gain: 0.732, vary: { pitch: 1, gain: 0.1 }, refDistance: 3, maxDistance: 50,
    layers: [
      { src: 'white', g: 1.1, env: E(0.015, 0.18, 0.03), filter: { type: 'bandpass', f: 4200, fEnd: 2400, q: 1.2 } },
      { src: 'white', at: 0.08, g: 0.5, env: E(0.02, 0.16), filter: { type: 'bandpass', f: 3000, fEnd: 1800, q: 1.5 } },
    ],
  },
  'sport.bbRim': {
    bus: 'sfx', gain: 0.535, vary: { pitch: 1, gain: 0.1 }, reverb: { space: 'room', send: 0.2 }, refDistance: 3, maxDistance: 50,
    layers: [
      { src: 'sine', f: 520, g: 0.35, env: E(0.001, 0.35), fm: { ratio: 2.76, index: 2.5 } },
      { src: 'sine', f: 1340, g: 0.15, env: E(0.001, 0.25) },
      { src: 'sine', f: 2210, g: 0.1, env: E(0.001, 0.15) },
      { src: 'white', g: 0.9, env: E(0.0005, 0.012), filter: { type: 'bandpass', f: 3000, q: 1 } },
    ],
  },
  'sport.kick': {
    bus: 'sfx', gain: 0.481, vary: { pitch: 1, gain: 0.1 }, refDistance: 4, maxDistance: 70,
    layers: [
      { src: 'sine', f: 170, fEnd: 48, g: 0.9, env: E(0.001, 0.14) },
      { src: 'brown', g: 0.5, env: E(0.001, 0.08), filter: { type: 'lowpass', f: 600 } },
      { src: 'white', g: 0.8, env: E(0.0005, 0.015), filter: { type: 'bandpass', f: 1200, q: 1 } },
    ],
  },
  'sport.doink': {
    bus: 'sfx', gain: 0.556, priority: 2, vary: { pitch: 0.7, gain: 0.1 }, reverb: { space: 'room', send: 0.3 }, refDistance: 6, maxDistance: 120,
    layers: [
      { src: 'sine', f: 392, g: 0.4, env: E(0.001, 0.9), fm: { ratio: 1.41, index: 1.4 } },    // hollow upright
      { src: 'sine', f: 1087, g: 0.12, env: E(0.001, 0.5) },
      { src: 'sine', f: 2380, g: 0.06, env: E(0.001, 0.2) },
      { src: 'sine', f: 140, fEnd: 80, g: 0.4, env: E(0.001, 0.05) },
    ],
  },

  // ---- grains (triggered by loops; quiet, short, never steal a voice)
  'grain.birdA': {
    bus: 'ambience', priority: 0, vary: { pitch: 4, gain: 0.4 },
    layers: [0, 0.09, 0.18].map((at) => ({ src: 'sine' as const, f: 3000, fEnd: 4400, at, g: 0.06, env: E(0.008, 0.06) })),
  },
  'grain.birdB': {
    bus: 'ambience', priority: 0, vary: { pitch: 3, gain: 0.4 },
    layers: [
      { src: 'sine', f: 2500, fEnd: 1950, g: 0.05, env: E(0.02, 0.1, 0.1), fLfo: { rate: 24, depth: 0.04 } },
      { src: 'sine', f: 2750, fEnd: 2500, at: 0.27, g: 0.04, env: E(0.02, 0.12, 0.06) },
    ],
  },
  'grain.birdC': {
    bus: 'ambience', priority: 0, vary: { pitch: 3, gain: 0.4 },
    layers: [{ src: 'sine', f: 5200, fEnd: 4800, g: 0.045, env: E(0.02, 0.1, 0.28), am: [{ rate: 28, depth: 0.95 }] }],
  },
  // LA layer of the birds bed (its grains only while the recorded bed plays): campus crows, a wild parrot flock
  // passing over (lilac- and red-crowned parrots roost around Westwood), a far helicopter (the medical center's pad).
  'grain.crow': {
    bus: 'ambience', priority: 0, vary: { pitch: 1, gain: 0.3 },
    layers: [0, 0.42, 0.84].map((at) => ({ src: 'sawtooth' as const, f: 620, fEnd: 540, at, g: 0.03, env: E(0.02, 0.06, 0.18), filter: { type: 'bandpass' as const, f: 1300, q: 1.4 } })),
  },
  'grain.parrots': {
    bus: 'ambience', priority: 0, vary: { pitch: 2, gain: 0.3 },
    layers: [0, 0.3, 0.55, 0.9, 1.3, 1.7].map((at, i) => ({ src: 'sawtooth' as const, f: 1900 + (i % 3) * 260, fEnd: 2500, at, g: 0.025 * (1 - i * 0.12), env: E(0.01, 0.12), filter: { type: 'bandpass' as const, f: 2600, q: 1.2 } })),
  },
  'grain.helicopter': {
    bus: 'ambience', priority: 0, vary: { pitch: 1, gain: 0.2 },
    layers: [{ src: 'brown', g: 0.25, env: E(1.6, 2.6, 0.4), filter: { type: 'lowpass', f: 160 }, am: [{ rate: 11, depth: 0.85 }] }],
  },
  'grain.drip': {
    bus: 'ambience', priority: 0, vary: { pitch: 5, gain: 0.4 }, reverb: { space: 'tunnel', send: 0.8 },
    layers: [{ src: 'sine', f: 900, fEnd: 1900, glide: 0.03, g: 0.25, env: E(0.001, 0.07) }],
  },
  'grain.relay': {
    bus: 'ambience', priority: 0, vary: { pitch: 3, gain: 0.3 },
    layers: [
      { src: 'white', g: 0.8, env: E(0.0005, 0.012), filter: { type: 'bandpass', f: 2800, q: 3 } },
      { src: 'sine', f: 420, g: 0.1, env: E(0.0005, 0.015) },
    ],
  },
  'grain.teletype': {
    bus: 'ambience', priority: 0, vary: { pitch: 2, gain: 0.3 },
    layers: [
      { src: 'white', g: 0.7, env: E(0.0005, 0.02), filter: { type: 'bandpass', f: 1800, q: 2 } },
      { src: 'square', f: 140, g: 0.07, env: E(0.0005, 0.025), filter: { type: 'lowpass', f: 800 } },
    ],
  },
  'grain.dish': {
    bus: 'ambience', priority: 0, vary: { pitch: 6, gain: 0.5 }, reverb: { space: 'room', send: 0.3 },
    layers: [{ src: 'sine', f: 2900, g: 0.1, env: E(0.001, 0.12), fm: { ratio: 2.3, index: 0.8 } }],
  },
  'grain.patter': {
    bus: 'ambience', priority: 0, vary: { pitch: 5, gain: 0.5 },
    layers: [{ src: 'white', g: 0.35, env: E(0.0005, 0.014), filter: { type: 'bandpass', f: 5000, q: 2 } }],
  },
  'grain.roofTap': {
    bus: 'ambience', priority: 0, vary: { pitch: 5, gain: 0.5 },
    layers: [
      { src: 'sine', f: 310, fEnd: 200, g: 0.14, env: E(0.0005, 0.03) },
      { src: 'white', g: 0.3, env: E(0.0005, 0.015), filter: { type: 'bandpass', f: 1100, q: 2 } },
    ],
  },
} satisfies Record<string, Recipe>;

// ---------------------------------------------------------------------------------------------
// LOOPS (beds). Continuous layers have no envelope; the loop's level is set by its handle.

const LOOPS = {
  // Player wind rush. Wind (wind.ts) drives layer 0's cutoff and the handle gain from speed.
  'loop.windRush': {
    bus: 'sfx', loop: true,
    layers: [
      { src: 'pink', g: 0.9, filter: { type: 'bandpass', f: 400, q: 0.8 } },
      { src: 'white', g: 0.035, filter: { type: 'highpass', f: 3000 } },
    ],
  },
  'amb.birds': {
    bus: 'ambience', loop: true,
    layers: [{ src: 'pink', g: 0.012, filter: { type: 'bandpass', f: 3200, q: 0.5 }, am: [{ rate: 0.11, depth: 0.6 }] }], // leaf rustle
    grains: [{ sound: 'grain.birdA', rate: 0.4 }, { sound: 'grain.birdB', rate: 0.28 }, { sound: 'grain.birdC', rate: 0.14 }],
  },
  'amb.crickets': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'sine', f: 4300, g: 0.035, am: [{ rate: 58, depth: 1 }, { rate: 2.4, depth: 1, wave: 'square' }] },
      { src: 'sine', f: 4650, g: 0.024, am: [{ rate: 63, depth: 1 }, { rate: 1.9, depth: 1, wave: 'square' }] },
      { src: 'sine', f: 3900, g: 0.014, am: [{ rate: 51, depth: 1 }, { rate: 3.1, depth: 1, wave: 'square' }] },
    ],
  },
  'amb.traffic': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'brown', g: 0.28, filter: { type: 'lowpass', f: 220 }, am: [{ rate: 0.12, depth: 0.4 }] },
      { src: 'pink', g: 0.07, filter: { type: 'bandpass', f: 700, q: 0.5 }, am: [{ rate: 0.07, depth: 0.5 }] },
    ],
  },
  'amb.wind': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'pink', g: 0.3, filter: { type: 'bandpass', f: 520, q: 0.7 }, fLfo: { rate: 0.13, depth: 0.5 }, am: [{ rate: 0.21, depth: 0.5 }] },
      { src: 'brown', g: 0.2, filter: { type: 'lowpass', f: 200 } },
    ],
  },
  'amb.rain': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'white', g: 0.09, filter: { type: 'highpass', f: 1600 } },
      { src: 'pink', g: 0.25, filter: { type: 'lowpass', f: 900 } },
    ],
    grains: [{ sound: 'grain.patter', rate: 14 }],
  },
  'amb.rainRoof': {
    bus: 'ambience', loop: true,
    layers: [{ src: 'brown', g: 0.4, filter: { type: 'bandpass', f: 350, q: 0.8 } }],
    grains: [{ sound: 'grain.roofTap', rate: 7 }],
  },
  'amb.fountain': {
    bus: 'ambience', loop: true, refDistance: 5, maxDistance: 55,
    layers: [
      { src: 'white', g: 0.14, filter: { type: 'bandpass', f: 2300, q: 0.5 }, am: [{ rate: 0.9, depth: 0.25 }] },
      { src: 'pink', g: 0.16, filter: { type: 'bandpass', f: 800, q: 0.7 }, fLfo: { rate: 0.37, depth: 0.3 } },
    ],
  },
  'amb.fountainInverted': {
    bus: 'ambience', loop: true, refDistance: 7, maxDistance: 70,
    layers: [
      { src: 'white', g: 0.14, filter: { type: 'bandpass', f: 1500, q: 0.5 } },
      { src: 'brown', g: 0.45, filter: { type: 'lowpass', f: 140 }, am: [{ rate: 0.5, depth: 0.3 }] },     // deep rumble
      { src: 'pink', g: 0.22, filter: { type: 'bandpass', f: 500, q: 1 }, fLfo: { rate: 0.3, depth: 0.4 } }, // inward rush
    ],
  },
  'amb.sprinkler': {
    bus: 'ambience', loop: true, refDistance: 3, maxDistance: 35,
    layers: [{ src: 'white', g: 0.2, filter: { type: 'bandpass', f: 6000, q: 0.7 }, am: [{ rate: 6, depth: 0.9, wave: 'square' }, { rate: 0.25, depth: 0.7 }] }], // band-pass: a bare 5 kHz high-pass rendered with a 12 kHz centroid (pure hiss)
  },
  'amb.busIdle': {
    bus: 'ambience', loop: true, refDistance: 6, maxDistance: 60,
    layers: [
      { src: 'sawtooth', f: 42, g: 0.2, filter: { type: 'lowpass', f: 220 }, am: [{ rate: 21, depth: 0.5 }] },
      { src: 'brown', g: 0.2, filter: { type: 'lowpass', f: 150 } },
      { src: 'sine', f: 84, g: 0.08 },
    ],
  },
  'amb.lampHum': {
    bus: 'ambience', loop: true, refDistance: 2, maxDistance: 14,
    layers: [{ src: 'sine', f: 120, g: 0.014 }, { src: 'sine', f: 240, g: 0.005 }, { src: 'triangle', f: 360, g: 0.002 }],
  },
  'amb.crowd': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'pink', g: 0.28, filter: { type: 'bandpass', f: 600, q: 0.5 }, am: [{ rate: 0.3, depth: 0.3 }] },
      { src: 'pink', g: 0.1, filter: { type: 'bandpass', f: 1400, q: 0.7 }, am: [{ rate: 0.17, depth: 0.4 }] },
      { src: 'brown', g: 0.12, filter: { type: 'lowpass', f: 250 } },
    ],
  },
  // ---- interior room tones
  'room.classroom': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'brown', g: 0.14, filter: { type: 'lowpass', f: 180 } },                                   // HVAC
      { src: 'sine', f: 60, g: 0.012 },
      { src: 'pink', g: 0.008, filter: { type: 'bandpass', f: 4000, q: 0.5 } },                         // air diffuser
    ],
  },
  'room.corridor': {
    bus: 'ambience', loop: true,
    layers: [{ src: 'brown', g: 0.16, filter: { type: 'lowpass', f: 140 } }, { src: 'sine', f: 120, g: 0.008 }],
  },
  'room.dorm': {
    bus: 'ambience', loop: true,
    layers: [{ src: 'brown', g: 0.12, filter: { type: 'lowpass', f: 160 } }, { src: 'sine', f: 100, g: 0.01, am: [{ rate: 0.1, depth: 0.5 }] }],
  },
  'room.dining': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'pink', g: 0.14, filter: { type: 'bandpass', f: 450, q: 0.6 }, am: [{ rate: 0.23, depth: 0.4 }] },   // murmur
      { src: 'pink', g: 0.07, filter: { type: 'bandpass', f: 1100, q: 0.8 }, am: [{ rate: 0.31, depth: 0.5 }] },
      { src: 'brown', g: 0.08, filter: { type: 'lowpass', f: 200 } },
    ],
    grains: [{ sound: 'grain.dish', rate: 0.8 }],
  },
  // 1969 computer lab: fan whir + relay clicks + teletype chatter in bursts
  'room.lab3420': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'sawtooth', f: 118, g: 0.03, filter: { type: 'lowpass', f: 600 } },
      { src: 'pink', g: 0.045, filter: { type: 'bandpass', f: 1800, q: 0.5 } },
      { src: 'sine', f: 60, g: 0.015 },
    ],
    grains: [{ sound: 'grain.relay', rate: 4 }, { sound: 'grain.teletype', rate: 10, jitter: 0.15, burst: [1.6, 2.4] }],
  },
  'room.tunnel': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'sine', f: 55, g: 0.06 },                                                                  // low drone
      { src: 'sine', f: 82.4, g: 0.03, am: [{ rate: 0.08, depth: 0.7 }] },
      { src: 'white', g: 0.012, filter: { type: 'bandpass', f: 6000, q: 2 }, am: [{ rate: 0.15, depth: 0.5 }] }, // pipe hiss
      { src: 'brown', g: 0.12, filter: { type: 'lowpass', f: 100 } },
    ],
    grains: [{ sound: 'grain.drip', rate: 0.45 }],
  },
  'room.bus': {
    bus: 'ambience', loop: true,
    layers: [
      { src: 'sawtooth', f: 42, g: 0.12, filter: { type: 'lowpass', f: 160 }, am: [{ rate: 21, depth: 0.5 }] },
      { src: 'brown', g: 0.18, filter: { type: 'lowpass', f: 120 } },
    ],
  },
} satisfies Record<string, Recipe>;

export type OneShotName = keyof typeof ONE_SHOTS;
export type LoopName = keyof typeof LOOPS;
export type SoundName = OneShotName | LoopName;

/** Every recipe by name. */
export const RECIPES: Readonly<Record<SoundName, Recipe>> = { ...ONE_SHOTS, ...LOOPS };
export const ONE_SHOT_NAMES = Object.keys(ONE_SHOTS) as OneShotName[];
export const LOOP_NAMES = Object.keys(LOOPS) as LoopName[];
export const SOUND_NAMES = Object.keys(RECIPES) as SoundName[];
export const isSoundName = (s: string): s is SoundName => Object.prototype.hasOwnProperty.call(RECIPES, s);
