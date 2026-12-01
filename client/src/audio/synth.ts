// Recipe -> WebAudio graph. The only file (with engine.ts) that calls WebAudio node factories.
// The data generators (noise, impulse, soft-clip curve) are pure and unit-tested; the graph
// builders take any BaseAudioContext (AudioContext, OfflineAudioContext or the test fake).

import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { RELEASE_FLOOR, isNoise, type Bus, type Layer, type Lfo, type NoiseColor, type Recipe, type ReverbSpace } from './recipes.ts';
import type { Rng } from './util.ts';

// ---------------------------------------------------------------------------------------------
// pure data generators

/**
 * Fills `out` with seamless-looping noise, peak-normalised to 0.95.
 * white: flat; pink: -3 dB/oct (Paul Kellet's filter); brown: -6 dB/oct (leaky integrator).
 */
export function fillNoise(color: NoiseColor, out: Float32Array, rng: Rng): void {
  const n = out.length;
  const fade = Math.min(n >> 1, 2048);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  const next = (): number => {
    const w = rng() * 2 - 1;
    if (color === 'white') return w;
    if (color === 'brown') { last = (last + 0.02 * w) / 1.02; return last * 3.5; }
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    const p = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
    return p * 0.11;
  };
  for (let i = 0; i < 256; i++) next(); // settle the filters
  for (let i = 0; i < n; i++) out[i] = next();
  // equal-power cross-fade of the samples that would follow the end into the head => no loop seam
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    out[i] = out[i] * Math.sqrt(t) + next() * Math.sqrt(1 - t);
  }
  let peak = 0;
  for (let i = 0; i < n; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
  const k = peak > 0 ? 0.95 / peak : 0;
  for (let i = 0; i < n; i++) out[i] *= k;
}

/**
 * Synthetic reverb impulse: pre-delay, optional early echoes, then noise decaying by 60 dB over
 * `decay` seconds that gets darker with time (a one-pole low-pass whose cutoff falls).
 */
export function fillImpulse(out: Float32Array, sampleRate: number, decay: number, preDelay: number, echoes: readonly number[], rng: Rng): void {
  const n = out.length;
  const pre = Math.min(n, Math.floor(preDelay * sampleRate));
  let lp = 0;
  for (let i = 0; i < n; i++) {
    if (i < pre) { out[i] = 0; continue; }
    const t = (i - pre) / sampleRate;
    const a = 0.15 + 0.8 * Math.exp(-t * 3 / decay); // low-pass coefficient: bright -> dark
    lp += a * ((rng() * 2 - 1) - lp);
    out[i] = lp * Math.pow(10, -3 * t / decay);
  }
  for (let e = 0; e < echoes.length; e++) {
    const i = Math.floor(echoes[e] * sampleRate);
    if (i < n) out[i] += (e % 2 === 0 ? 0.7 : -0.6) / (e + 1);
  }
  // fade the very end so the tail never truncates audibly
  const tail = Math.min(n, 256);
  for (let i = 0; i < tail; i++) out[n - 1 - i] *= i / tail;
}

/** Linear below the knee, tanh above; output never exceeds SOFT_CLIP_CEILING for any input in [-1, 1]. */
export const SOFT_CLIP_KNEE = 0.7;
export const SOFT_CLIP_CEILING = SOFT_CLIP_KNEE + (1 - SOFT_CLIP_KNEE) * Math.tanh(1); // ~0.928
export function softClip(x: number): number {
  if (!Number.isFinite(x)) return 0;
  const a = Math.abs(x);
  if (a <= SOFT_CLIP_KNEE) return x;
  const span = 1 - SOFT_CLIP_KNEE;
  const y = SOFT_CLIP_KNEE + span * Math.tanh((Math.min(a, 1) - SOFT_CLIP_KNEE) / span);
  return x < 0 ? -y : y;
}
export function softClipCurve(n = 1025) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = softClip((i / (n - 1)) * 2 - 1);
  return c;
}

// ---------------------------------------------------------------------------------------------
// shared resources

export interface NoiseBank { white: AudioBuffer; pink: AudioBuffer; brown: AudioBuffer; seconds: number }

export function createNoiseBank(ctx: BaseAudioContext, seconds: number, rng: Rng): NoiseBank {
  const make = (color: NoiseColor): AudioBuffer => {
    const buf = ctx.createBuffer(1, Math.max(2, Math.floor(seconds * ctx.sampleRate)), ctx.sampleRate);
    fillNoise(color, buf.getChannelData(0), rng);
    return buf;
  };
  return { white: make('white'), pink: make('pink'), brown: make('brown'), seconds };
}

export interface MasterGraph {
  /** Master volume (0 when muted). Everything reaches the destination through it. */
  master: GainNode;
  compressor: DynamicsCompressorNode;
  /** Soft clipper after the compressor: guarantees |sample| < 1. */
  limiter: WaveShaperNode;
  buses: Record<Bus, GainNode>;
  /** Inputs of the convolution reverbs (on 'phone' both names share one convolver). */
  reverb: Record<ReverbSpace, AudioNode>;
  all: AudioNode[];
}

export const BUSES: readonly Bus[] = ['sfx', 'ambience', 'ui'];

function makeConvolver(ctx: BaseAudioContext, seconds: number, decay: number, preDelay: number, echoes: readonly number[], rng: Rng): ConvolverNode {
  const len = Math.floor(seconds * ctx.sampleRate);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  fillImpulse(buf.getChannelData(0), ctx.sampleRate, decay, preDelay, echoes, rng);
  fillImpulse(buf.getChannelData(1), ctx.sampleRate, decay, preDelay * 1.15, echoes, rng);
  const conv = ctx.createConvolver();
  conv.buffer = buf;
  return conv;
}

/** master gain -> compressor -> soft-clip limiter -> destination, plus buses and reverbs. */
export function buildMaster(ctx: BaseAudioContext, preset: QualityPreset, rng: Rng): MasterGraph {
  const master = ctx.createGain();
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -8; compressor.knee.value = 6; compressor.ratio.value = 6;
  compressor.attack.value = 0.003; compressor.release.value = 0.25;
  const limiter = ctx.createWaveShaper();
  limiter.curve = softClipCurve();
  master.connect(compressor); compressor.connect(limiter); limiter.connect(ctx.destination);
  const all: AudioNode[] = [master, compressor, limiter];
  const buses = {} as Record<Bus, GainNode>;
  for (const b of BUSES) { const g = ctx.createGain(); g.connect(master); buses[b] = g; all.push(g); }

  const ret = ctx.createGain(); ret.gain.value = 0.55; ret.connect(master); all.push(ret);
  let room: ConvolverNode, tunnel: ConvolverNode;
  if (preset === 'phone') {
    room = tunnel = makeConvolver(ctx, 1.3, 1.3, 0.012, [0.031, 0.057], rng); // one mid-size space for everything
    room.connect(ret); all.push(room);
  } else {
    room = makeConvolver(ctx, 0.9, 0.9, 0.008, [], rng);
    tunnel = makeConvolver(ctx, 2.8, 2.8, 0.022, [0.045, 0.083, 0.131], rng);
    room.connect(ret); tunnel.connect(ret); all.push(room, tunnel);
  }
  return { master, compressor, limiter, buses, reverb: { room, tunnel }, all };
}

// ---------------------------------------------------------------------------------------------
// voices

/** Handles kept for continuous layers so a loop can retune them (wind cutoff, engine pitch). */
export interface LayerControl { gain: GainNode; base: number; filter: BiquadFilterNode | null; osc: OscillatorNode | null }

function addLfo(ctx: BaseAudioContext, lfo: Lfo, amount: number, target: AudioParam, start: number, stop: number, sources: AudioScheduledSourceNode[]): void {
  const o = ctx.createOscillator();
  o.type = lfo.wave ?? 'sine';
  o.frequency.value = lfo.rate;
  const g = ctx.createGain();
  g.gain.value = amount;
  o.connect(g); g.connect(target);
  o.start(start);
  if (stop < Infinity) o.stop(stop);
  sources.push(o);
}

/**
 * Builds every layer of `recipe` into `dest`, scheduled at t0. Sources are pushed to `sources`
 * (so the caller can stop them early); for loops pass `controls` to receive one entry per layer.
 * Returns the context time at which the voice is silent (Infinity for loops).
 */
export function buildLayers(
  ctx: BaseAudioContext, bank: NoiseBank, recipe: Recipe, dest: AudioNode, t0: number, pitch: number,
  sources: AudioScheduledSourceNode[], controls: LayerControl[] | null, rng: Rng,
): number {
  const nyq = ctx.sampleRate * 0.45;
  let end = t0;
  for (let i = 0; i < recipe.layers.length; i++) {
    const l: Layer = recipe.layers[i];
    const env = l.env;
    const st = t0 + (l.at ?? 0);
    const dur = env ? env.a + (env.h ?? 0) + env.r : Infinity;
    const stop = st + dur;
    if (env && stop > end) end = stop;

    let head: AudioNode;
    let osc: OscillatorNode | null = null;
    if (isNoise(l.src)) {
      const s = ctx.createBufferSource();
      s.buffer = bank[l.src];
      s.loop = true;
      s.start(st, rng() * bank.seconds * 0.9);
      if (env) s.stop(stop + 0.01);
      sources.push(s);
      head = s;
    } else {
      osc = ctx.createOscillator();
      osc.type = l.src;
      const f = Math.min(nyq, (l.f ?? 440) * pitch);
      osc.frequency.setValueAtTime(f, st);
      if (l.fEnd !== undefined && env) osc.frequency.exponentialRampToValueAtTime(Math.min(nyq, l.fEnd * pitch), st + Math.min(l.glide ?? dur, dur));
      if (l.fm) {
        const m = ctx.createOscillator();
        m.frequency.value = Math.min(nyq, f * l.fm.ratio);
        const mg = ctx.createGain();
        const dev = l.fm.index * f;
        mg.gain.setValueAtTime(dev, st);
        if (env) mg.gain.exponentialRampToValueAtTime(dev * 0.05, stop);
        m.connect(mg); mg.connect(osc.frequency);
        m.start(st); if (env) m.stop(stop + 0.01);
        sources.push(m);
      }
      osc.start(st);
      if (env) osc.stop(stop + 0.01);
      sources.push(osc);
      head = osc;
    }

    let filter: BiquadFilterNode | null = null;
    if (l.filter) {
      filter = ctx.createBiquadFilter();
      filter.type = l.filter.type;
      filter.Q.value = l.filter.q ?? 0.707;
      const ff = Math.min(nyq, l.filter.f * pitch);
      filter.frequency.setValueAtTime(ff, st);
      if (l.filter.fEnd !== undefined && env) filter.frequency.exponentialRampToValueAtTime(Math.min(nyq, l.filter.fEnd * pitch), stop);
      head.connect(filter);
      head = filter;
    }
    if (l.fLfo) {
      const target = filter ? filter.frequency : osc ? osc.frequency : null;
      const base = filter ? l.filter!.f : (l.f ?? 440);
      if (target) addLfo(ctx, l.fLfo, l.fLfo.depth * base * pitch, target, st, env ? stop + 0.01 : Infinity, sources);
    }

    const g = ctx.createGain();
    if (env) {
      g.gain.setValueAtTime(0, st);
      g.gain.linearRampToValueAtTime(l.g, st + env.a);
      if (env.h) g.gain.setValueAtTime(l.g, st + env.a + env.h);
      if (env.lin) g.gain.linearRampToValueAtTime(0, stop);
      else g.gain.exponentialRampToValueAtTime(l.g * RELEASE_FLOOR, stop);
    } else {
      g.gain.value = l.g;
    }
    head.connect(g);
    head = g;

    if (l.am) {
      for (const lfo of l.am) {
        const a = ctx.createGain();
        a.gain.value = 1 - lfo.depth * 0.5;
        addLfo(ctx, lfo, lfo.depth * 0.5, a.gain, st, env ? stop + 0.01 : Infinity, sources);
        head.connect(a);
        head = a;
      }
    }
    head.connect(dest);
    if (controls) controls.push({ gain: g, base: l.g, filter, osc });
  }
  return controls ? Infinity : end;
}
