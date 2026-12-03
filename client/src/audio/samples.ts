// Recorded takes for the sounds where a synthesised recipe cannot sound like the real place: LA birds,
// the Inverted Fountain, impact sprinklers on the lawns, Big-Blue-Bus-style transit buses, a stadium
// crowd, a dining hall, the Powell Library bells and so on. The takes were generated with ElevenLabs
// sound effects (see tools/audio/README.md for the prompts and the build script) and live in
// client/public/audio/sfx/.
//
// A take REPLACES its recipe only once it has been downloaded and decoded. Until then (and wherever
// fetch / decodeAudioData are missing: node tests, offline verification) the synthesised recipe plays,
// so every sound still has a voice from the first frame and no game code knows which one it got.
//
// Loop files carry LOOP_MARGIN seconds of wrap-around audio on both sides of one seamless period; the
// engine loops [LOOP_MARGIN, LOOP_MARGIN + period]. Any MP3 decoder delay shorter than the margin only
// shifts which equal-length window gets looped, so the seam stays clean in every browser. Periods are
// whole multiples of 1/300 s: an integer number of samples at both 44.1 and 48 kHz.

import type { Grain, SoundName } from './recipes.ts';

export interface SampleSpec {
  /** File names under the sample base URL. One-shots pick a take at random (never the same twice running); loops use the first. */
  files: readonly string[];
  /** Linear gain of the take (replaces the recipe's `gain`; matched to the recipe's rendered loudness). */
  gain: number;
  /** Loops only: the seamless period inside the file, seconds. */
  period?: number;
  /** Per-trigger randomisation of the take (replaces the recipe's `vary`: recordings tolerate less pitch shift). */
  vary?: { pitch?: number; gain?: number };
  /** Loops only: grains that replace the recipe's synthesised grains while the take plays (none when absent). */
  grains?: readonly Grain[];
}

/** Seconds of wrap-around audio before and after the period in every loop file. */
export const LOOP_MARGIN = 0.15;
/** Where the game serves the files from (relative to the page, like './world/...'). */
export const SAMPLE_BASE = './audio/sfx/';

const ONE_SHOT_VARY = { pitch: 0.6, gain: 0.12 } as const;
const takes = (name: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${name}-${i + 1}.mp3`);

export const SAMPLES: Readonly<Partial<Record<SoundName, SampleSpec>>> = {
  // Gains: matched to the recipe each take replaces (A-weighted RMS for beds, loudest 50 ms for one-shots,
  // rendered through the engine; see tools/audio/README.md), one-shots capped at 1 so no take hits the limiter.
  // The four sounds the synth never had (bells, crow, parrots, helicopter) are set against the birds bed.
  // ---- outdoor beds
  'amb.birds': {
    files: ['amb.birds.mp3'], gain: 0.57, period: 40.5,
    // the LA layer on top of the songbirds: crows, a wild parrot flock passing over, a far helicopter
    grains: [
      { sound: 'grain.crow', rate: 1 / 40, gain: 0.7 },
      { sound: 'grain.parrots', rate: 1 / 180, gain: 0.8 },
      { sound: 'grain.helicopter', rate: 1 / 300, gain: 0.6 },
    ],
  },
  'amb.crickets': { files: ['amb.crickets.mp3'], gain: 0.2, period: 21 },
  'amb.traffic': { files: ['amb.traffic.mp3'], gain: 0.34, period: 27 },
  'amb.fountain': { files: ['amb.fountain.mp3'], gain: 1, period: 27 },
  'amb.fountainInverted': { files: ['amb.fountainInverted.mp3'], gain: 0.68, period: 27 },
  'amb.sprinkler': { files: ['amb.sprinkler.mp3'], gain: 0.55, period: 17 },
  'amb.busIdle': { files: ['amb.busIdle.mp3'], gain: 0.34, period: 17 },
  'amb.crowd': { files: ['amb.crowd.mp3'], gain: 0.53, period: 40.5 },
  // ---- interiors
  'room.dining': { files: ['room.dining.mp3'], gain: 0.76, period: 27 },
  'room.classroom': { files: ['room.classroom.mp3'], gain: 0.23, period: 27 },
  'room.lab3420': { files: ['room.lab3420.mp3'], gain: 0.23, period: 27 },
  'room.tunnel': { files: ['room.tunnel.mp3'], gain: 0.22, period: 27, grains: [{ sound: 'grain.drip', rate: 0.2 }] },
  // ---- one-shots
  'world.handclap': { files: takes('world.handclap', 4), gain: 0.78, vary: { pitch: 0.8, gain: 0.15 } },
  'world.cheer': { files: takes('world.cheer', 4), gain: 0.46, vary: ONE_SHOT_VARY },
  'world.powellBells': { files: takes('world.powellBells', 4), gain: 0.62, vary: { gain: 0.05 } },
  'world.busDoor': { files: takes('world.busDoor', 4), gain: 0.81, vary: ONE_SHOT_VARY },
  'world.busApproach': { files: takes('world.busApproach', 4), gain: 0.43, vary: ONE_SHOT_VARY },
  'sport.batCrack': { files: takes('sport.batCrack', 4), gain: 0.83, vary: ONE_SHOT_VARY },
  'sport.crowdOoh': { files: takes('sport.crowdOoh', 4), gain: 0.3, vary: ONE_SHOT_VARY },
  'sport.bbBounce': { files: takes('sport.bbBounce', 4), gain: 0.57, vary: ONE_SHOT_VARY },
  'sport.bbSwish': { files: takes('sport.bbSwish', 4), gain: 1, vary: ONE_SHOT_VARY },
  'sport.bbRim': { files: takes('sport.bbRim', 4), gain: 1, vary: ONE_SHOT_VARY },
  'sport.kick': { files: takes('sport.kick', 4), gain: 1, vary: ONE_SHOT_VARY },
  'sport.doink': { files: takes('sport.doink', 4), gain: 1, vary: ONE_SHOT_VARY },
  'grain.crow': { files: takes('grain.crow', 4), gain: 0.62, vary: ONE_SHOT_VARY },
  'grain.parrots': { files: takes('grain.parrots', 4), gain: 0.28, vary: ONE_SHOT_VARY },
  'grain.helicopter': { files: takes('grain.helicopter', 4), gain: 0.4, vary: ONE_SHOT_VARY },
};

/**
 * Decoded takes by `<sample rate>|<url>`, shared by every bank SampleBank.create() makes. Changing the graphics
 * preset rebuilds the whole audio kit with a new AudioContext (app/features/audio.ts); an AudioBuffer is not tied
 * to the context that decoded it, so the new kit reuses the takes instead of downloading and decoding them again.
 * The key holds the sample rate so a context running at another rate still decodes its own copy.
 */
export type DecodedCache = Map<string, Promise<AudioBuffer>>;
const decodedTakes: DecodedCache = new Map();
/** Forget every cached take (tests). */
export function clearDecodedTakes(): void { decodedTakes.clear(); }

/** Fetch + decode the takes of a sound once, on first request. Never throws; a failure leaves the synth recipe in charge. */
export class SampleBank {
  private readonly loaded = new Map<string, AudioBuffer[] | null>(); // null = loading or failed
  private readonly last = new Map<string, number>();

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly base: string,
    private readonly load: (url: string) => Promise<ArrayBuffer>,
    private readonly specs: Readonly<Partial<Record<string, SampleSpec>>> = SAMPLES,
    /** Decoded takes shared with other banks (null: this bank decodes its own). */
    private readonly cache: DecodedCache | null = null,
  ) {}

  /** A bank for `ctx`, or null where this context cannot decode files (node, fakes). */
  static create(ctx: BaseAudioContext, base: string): SampleBank | null {
    const f = (globalThis as { fetch?: typeof fetch }).fetch;
    if (typeof f !== 'function' || typeof (ctx as { decodeAudioData?: unknown }).decodeAudioData !== 'function') return null;
    return new SampleBank(ctx, base, async (url) => {
      const res = await f(url);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return res.arrayBuffer();
    }, SAMPLES, decodedTakes);
  }

  spec(name: string): SampleSpec | undefined { return this.specs[name]; }

  /** True once the takes of `name` are decoded (does not start a load). */
  ready(name: string): boolean { return !!this.loaded.get(name); }

  /** Decoded takes of `name`, or null; the first call for a sampled sound starts its download. */
  get(name: string): readonly AudioBuffer[] | null {
    const have = this.loaded.get(name);
    if (have !== undefined) return have;
    const spec = this.specs[name];
    if (!spec) return null;
    this.loaded.set(name, null);
    void Promise.all(spec.files.map((file) => this.take(this.base + file)))
      .then((bufs) => { this.loaded.set(name, bufs); })
      .catch((err) => { console.warn(`[audio] sample ${name} unavailable, keeping the synthesised sound`, err); });
    // a bed's grains (the crows over the birds bed) are heard within seconds of the bed: fetch them with it.
    // Every other one-shot loads on its first trigger, which plays the synthesised recipe meanwhile.
    for (const g of spec.grains ?? []) this.get(g.sound);
    return null;
  }

  /** One decoded take: from the shared cache when another bank (an earlier audio kit) already decoded it. */
  private take(url: string): Promise<AudioBuffer> {
    const cache = this.cache;
    if (!cache) return this.load(url).then((bytes) => this.decode(bytes));
    const key = `${this.ctx.sampleRate}|${url}`;
    let p = cache.get(key);
    if (!p) {
      p = this.load(url).then((bytes) => this.decode(bytes));
      cache.set(key, p);
      p.catch(() => { if (cache.get(key) === p) cache.delete(key); }); // a failed download is tried again by the next kit
    }
    return p;
  }

  /** A take index of `name` that differs from the previous pick when there is a choice. */
  pick(name: string, count: number, r: number): number {
    if (count <= 1) return 0;
    let i = Math.min(count - 1, Math.floor(r * count));
    if (i === this.last.get(name)) i = (i + 1) % count;
    this.last.set(name, i);
    return i;
  }

  private decode(bytes: ArrayBuffer): Promise<AudioBuffer> {
    // promise form where available, callbacks for old WebKit
    return new Promise((resolve, reject) => {
      const p = this.ctx.decodeAudioData(bytes, resolve, reject) as Promise<AudioBuffer> | undefined;
      if (p && typeof p.then === 'function') p.then(resolve, reject);
    });
  }
}
