// AudioEngine: lazy AudioContext, buses, limiter, voice pool, positional playback, loops with
// grain scheduling, persisted volumes. Every public method is a safe no-op when WebAudio is
// missing (node, old browsers) or the context has not been unlocked by a user gesture yet.

import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { RECIPES, comboSemitones, variation, type Bus, type Grain, type LoopName, type OneShotName, type Recipe, type Variation } from './recipes.ts';
import { LOOP_MARGIN, SAMPLE_BASE, SampleBank, type SampleSpec } from './samples.ts';
import { BUSES, buildLayers, buildMaster, createNoiseBank, type LayerControl, type MasterGraph, type NoiseBank } from './synth.ts';
import { clamp, clamp01, fin, makeRng, semis, type Rng } from './util.ts';

// ---------------------------------------------------------------------------------------------
// settings (pure)

export type VolumeChannel = 'master' | Bus;
export interface AudioSettings { master: number; sfx: number; ambience: number; ui: number; muted: boolean }
export const AUDIO_STORAGE_KEY = 'ucw.audio';
export const DEFAULT_AUDIO_SETTINGS: Readonly<AudioSettings> = { master: 0.8, sfx: 1, ambience: 0.7, ui: 0.8, muted: false };
export const VOLUME_CHANNELS: readonly VolumeChannel[] = ['master', 'sfx', 'ambience', 'ui'];

/** Coerce anything (old / corrupt storage) into valid settings. */
export function sanitizeAudioSettings(raw: unknown): AudioSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const vol = (k: VolumeChannel): number => (typeof r[k] === 'number' && Number.isFinite(r[k]) ? clamp01(r[k] as number) : DEFAULT_AUDIO_SETTINGS[k]);
  return { master: vol('master'), sfx: vol('sfx'), ambience: vol('ambience'), ui: vol('ui'), muted: r.muted === true };
}

export interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void }
function defaultStorage(): KeyValueStore | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

/** Per-preset budget: simultaneous one-shot voices, loops, grain density, noise buffer length. */
export interface AudioBudget {
  voices: number; loops: number; grainScale: number; noiseSeconds: number;
  /**
   * Recorded takes (samples.ts SampleLimits): decoded bytes kept, takes per one-shot, and whether every one-shot is
   * decoded up front. All of them at once is ~90 MB of PCM: a phone keeps the sounds near it and two takes of each.
   */
  sampleBytes: number; sampleTakes: number; preloadOneShots: boolean;
}
export const AUDIO_BUDGET: Readonly<Record<QualityPreset, AudioBudget>> = {
  phone: { voices: 10, loops: 6, grainScale: 0.6, noiseSeconds: 2, sampleBytes: 24 * 1024 * 1024, sampleTakes: 2, preloadOneShots: false },
  laptop: { voices: 20, loops: 10, grainScale: 1, noiseSeconds: 3, sampleBytes: Infinity, sampleTakes: Infinity, preloadOneShots: true },
  desktop: { voices: 28, loops: 12, grainScale: 1, noiseSeconds: 3, sampleBytes: Infinity, sampleTakes: Infinity, preloadOneShots: true },
};

// ---------------------------------------------------------------------------------------------
// public option / handle types

export interface AudioEngineOptions {
  preset?: QualityPreset;
  /** localStorage-like store; null disables persistence. Default: window.localStorage (guarded). */
  storage?: KeyValueStore | null;
  /** Use this context (OfflineAudioContext for rendering, a fake in tests). The engine is unlocked at once. */
  context?: BaseAudioContext;
  /** Factory used by unlock() instead of `new AudioContext()`. */
  contextFactory?: () => BaseAudioContext;
  /** Seed for the variation / grain randomness (deterministic sound for tests). */
  seed?: number;
  /** Override the preset's voice cap (offline rendering). */
  voices?: number;
  /**
   * Base URL of the recorded takes (samples.ts), or false for synthesis only. Default: SAMPLE_BASE when the
   * engine creates its own context, false with `context` (offline verification measures the recipes).
   */
  samples?: string | false;
}

export interface PlayOpts {
  /** Linear gain multiplier (default 1). */
  gain?: number;
  /** Pitch multiplier (default 1). */
  pitch?: number;
  /** Step on the rising pentatonic ladder (grapple.combo): 0, 1, 2 ... */
  note?: number;
  /** Seconds from now. */
  delay?: number;
}

export interface LoopOpts {
  gain?: number;
  /** Fade-in time constant in seconds (0 = immediate). */
  fade?: number;
  /** Exempt from the per-preset loop budget. Only for the one bed that must never be starved by ambience (the player's wind rush). */
  reserved?: boolean;
}

export interface LoopHandle {
  readonly name: LoopName;
  /** False once stop() was called. */
  readonly active: boolean;
  setGain(gain: number, timeConstant?: number): void;
  /** Retune a continuous layer: gain is a multiplier of the recipe's layer gain, freq its filter cutoff (or pitch) in Hz; null = leave. */
  setLayer(index: number, gain: number | null, freq: number | null, timeConstant?: number): void;
  setPosition(x: number, y: number, z: number): void;
  stop(fade?: number): void;
}

/** Anything with a three.js-style world matrix (a THREE.Camera). */
export interface CameraLike { matrixWorld: { elements: ArrayLike<number> } }

// ---------------------------------------------------------------------------------------------

interface VoiceSlot {
  end: number; prio: number; start: number;
  out: GainNode | null; panner: PannerNode | null; send: GainNode | null;
  sources: AudioScheduledSourceNode[];
}
interface Dying { t: number; a: AudioNode | null; b: AudioNode | null; c: AudioNode | null }

const GRAIN_LOOKAHEAD = 0.2;
/**
 * Seconds after unlock (context time) before the one-shot takes start downloading: the startup downloads (world,
 * landmarks) go first, and a rare event sound (the hourly Powell bells, a bus, a kick) still plays its recording
 * the first time it is heard.
 */
export const SAMPLE_PRELOAD_DELAY = 4;
/** Input clamps: WebAudio throws on non-finite / out-of-float-range values, the engine never does. */
const MAX_GAIN = 8;
const MIN_PITCH = 1 / 16, MAX_PITCH = 16;
const MAX_DELAY = 60;
const MAX_FADE = 30;
/** Positional loops that may be registered at once (out-of-range ones cost a distance check per frame, no nodes). */
const MAX_EMITTERS = 256;
const timeConst = (v: number, fallback: number): number => clamp(fin(v, fallback), 0.005, MAX_FADE);
const STEAL_FADE = 0.03;
/** Sounds never start exactly at currentTime, so sub-millisecond attacks are never cut by a render quantum that already began. */
export const SCHEDULE_LEAD = 0.004;

function setPannerPos(p: PannerNode, x: number, y: number, z: number): void {
  if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) return;
  if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
  else p.setPosition(x, y, z);
}

class Loop implements LoopHandle {
  active = true;
  built = false;
  stopAt = Infinity;
  target = 1;
  out: GainNode | null = null;
  panner: PannerNode | null = null;
  readonly sources: AudioScheduledSourceNode[] = [];
  readonly controls: LayerControl[] = [];
  readonly next: Float64Array;
  positional = false;
  reserved = false;
  /** Playing the recorded take (samples.ts) instead of the recipe's layers. */
  sampled = false;
  /** Level multiplier of what is playing: the take's gain or the recipe's. */
  scale = 1;
  /** Grains of what is playing (the take may bring its own or none). */
  grains: readonly Grain[] | undefined = undefined;
  x = 0; y = 0; z = 0;

  constructor(readonly engine: AudioEngine, readonly name: LoopName, readonly recipe: Recipe, grainSlots: number) {
    this.next = new Float64Array(grainSlots);
    this.scale = recipe.gain ?? 1;
  }

  setGain(gain: number, timeConstant = 0.4): void {
    if (!this.active) return;
    const g = Number.isFinite(gain) ? clamp(gain, 0, MAX_GAIN) : 0;
    if (Math.abs(g - this.target) < 1e-4) return;
    this.target = g;
    const ctx = this.engine.context;
    if (this.out && ctx) this.out.gain.setTargetAtTime(g * this.scale, ctx.currentTime, timeConst(timeConstant, 0.4));
  }

  setLayer(index: number, gain: number | null, freq: number | null, timeConstant = 0.15): void {
    const c = this.controls[index];
    const ctx = this.engine.context;
    if (!c || !ctx || !this.active) return;
    const tc = timeConst(timeConstant, 0.15);
    if (gain !== null && Number.isFinite(gain)) c.gain.gain.setTargetAtTime(clamp(gain, 0, MAX_GAIN) * c.base, ctx.currentTime, tc);
    if (freq !== null && Number.isFinite(freq) && freq > 0) {
      const p = c.filter ? c.filter.frequency : c.osc ? c.osc.frequency : null;
      if (p) p.setTargetAtTime(Math.min(freq, ctx.sampleRate * 0.45), ctx.currentTime, tc);
    }
  }

  setPosition(x: number, y: number, z: number): void {
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) return;
    this.x = x; this.y = y; this.z = z;
    if (this.panner) setPannerPos(this.panner, x, y, z);
  }

  stop(fade = 0.5): void {
    if (!this.active) return;
    this.active = false;
    const ctx = this.engine.context;
    const now = ctx ? ctx.currentTime : 0;
    const f = clamp(fin(fade, 0.5), 0, MAX_FADE);
    if (this.out && ctx) this.out.gain.setTargetAtTime(0, now, Math.max(0.005, f / 4));
    this.stopAt = now + f;
  }
}

export class AudioEngine {
  readonly preset: QualityPreset;
  readonly budget: AudioBudget;
  /** Simultaneous one-shot voices allowed (per preset; phone has the fewest). */
  readonly voiceCap: number;

  private ctx: BaseAudioContext | null = null;
  private ownsContext = false;
  private graph: MasterGraph | null = null;
  private bank: NoiseBank | null = null;
  private samples: SampleBank | null = null;
  /** Context time at which the one-shot takes start loading (Infinity: done or no bank). */
  private preloadAt = Infinity;
  private readonly sampleBase: string | false;
  private factory: (() => BaseAudioContext) | null;
  private storage: KeyValueStore | null;
  private settings: AudioSettings;
  private listeners = new Set<(s: Readonly<AudioSettings>) => void>();
  private rng: Rng;
  private readonly slots: VoiceSlot[] = [];
  private readonly dying: Dying[] = [];
  private readonly loops: Loop[] = [];
  private builtLoops = 0;
  private readonly tmpVar: Variation = { pitch: 1, gain: 1 };
  private lx = 0; private ly = 0; private lz = 0;
  private hiddenSuspended = false;
  private warned = false;
  private disposed = false;
  private unlockRemovers: Array<() => void> = [];
  private onVisibility: (() => void) | null = null;

  constructor(opts: AudioEngineOptions = {}) {
    this.preset = opts.preset ?? 'laptop';
    this.budget = AUDIO_BUDGET[this.preset];
    this.voiceCap = Math.max(1, Math.floor(opts.voices ?? this.budget.voices));
    this.rng = makeRng(opts.seed ?? ((Date.now() ^ 0x5bd1e995) >>> 0));
    this.storage = opts.storage === undefined ? defaultStorage() : opts.storage;
    this.sampleBase = opts.samples !== undefined ? opts.samples : opts.context ? false : SAMPLE_BASE;
    let raw: unknown = null;
    try { raw = JSON.parse(this.storage?.getItem(AUDIO_STORAGE_KEY) ?? 'null'); } catch { /* corrupt -> defaults */ }
    this.settings = sanitizeAudioSettings(raw);
    for (let i = 0; i < this.voiceCap; i++) this.slots.push({ end: -1, prio: 0, start: 0, out: null, panner: null, send: null, sources: [] });

    const g = globalThis as unknown as { AudioContext?: new () => BaseAudioContext; webkitAudioContext?: new () => BaseAudioContext };
    const Ctor = g.AudioContext ?? g.webkitAudioContext;
    this.factory = opts.contextFactory ?? (Ctor ? () => new Ctor() : null);
    if (opts.context) this.adopt(opts.context, false);

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this.onVisibility = () => { if (document.hidden) this.suspend(); else this.resume(); };
      document.addEventListener('visibilitychange', this.onVisibility);
    }
  }

  // ---- lifecycle ----------------------------------------------------------------------------

  /** True when a context exists or can be created (WebAudio is supported). */
  get available(): boolean { return !this.disposed && (this.ctx !== null || this.factory !== null); }
  /** True once the context exists (after the first user gesture). Sounds requested earlier are dropped. */
  get unlocked(): boolean { return this.ctx !== null; }
  /** The underlying context (null until unlocked). */
  get context(): BaseAudioContext | null { return this.ctx; }
  /** Final node before the destination (post-limiter) — tap it with an AnalyserNode for meters. Null until unlocked. */
  get output(): AudioNode | null { return this.graph ? this.graph.limiter : null; }
  /** Context time in seconds (0 before unlock). */
  now(): number { return this.ctx ? this.ctx.currentTime : 0; }

  /** Create / resume the context. MUST be called from a user-gesture handler (autoplay policy). */
  unlock(): boolean {
    if (this.disposed) return false;
    if (!this.ctx) {
      if (!this.factory) return false;
      try { this.adopt(this.factory(), true); }
      catch (err) { console.warn('[audio] WebAudio unavailable', err); this.factory = null; return false; }
    }
    if (!this.hiddenSuspended) this.resumeContext();
    return true;
  }

  /** Calls unlock() on the first pointer / key / touch event on `target` (default: window). Returns a remover. */
  installUnlock(target?: EventTarget): () => void {
    const t = target ?? (typeof window !== 'undefined' ? window : null);
    if (!t) return () => {};
    const types = ['pointerdown', 'keydown', 'touchend'];
    const handler = (): void => { if (this.unlock() && this.isRunning()) remove(); };
    const remove = (): void => { for (const ty of types) t.removeEventListener(ty, handler); };
    for (const ty of types) t.addEventListener(ty, handler, { passive: true } as AddEventListenerOptions);
    this.unlockRemovers.push(remove);
    return remove;
  }

  /** Pause all audio processing (tab hidden, game paused). */
  suspend(): void {
    this.hiddenSuspended = true;
    const c = this.ctx as AudioContext | null;
    if (c && this.ownsContext && typeof c.suspend === 'function' && c.state === 'running') void c.suspend().catch(() => {});
  }
  resume(): void {
    this.hiddenSuspended = false;
    this.resumeContext();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const r of this.unlockRemovers) r();
    this.unlockRemovers.length = 0;
    if (this.onVisibility) document.removeEventListener('visibilitychange', this.onVisibility);
    this.onVisibility = null;
    this.listeners.clear();
    for (const l of this.loops) this.teardownLoop(l);
    this.loops.length = 0; this.builtLoops = 0;
    for (const s of this.slots) { this.stopSources(s.sources, 0); this.releaseSlot(s); }
    for (const d of this.dying) { d.a?.disconnect(); d.b?.disconnect(); d.c?.disconnect(); }
    this.dying.length = 0;
    if (this.graph) for (const n of this.graph.all) { try { n.disconnect(); } catch { /* already gone */ } }
    this.graph = null; this.bank = null; this.samples = null;
    const c = this.ctx as AudioContext | null;
    if (c && this.ownsContext && typeof c.close === 'function') void c.close().catch(() => {});
    this.ctx = null; this.factory = null;
  }

  // ---- volumes ------------------------------------------------------------------------------

  getSettings(): Readonly<AudioSettings> { return this.settings; }
  getVolume(ch: VolumeChannel): number { return this.settings[ch]; }
  get muted(): boolean { return this.settings.muted; }

  setVolume(ch: VolumeChannel, v: number): void {
    if (!VOLUME_CHANNELS.includes(ch) || !Number.isFinite(v)) return;
    const x = clamp01(v);
    if (this.settings[ch] === x) return;
    this.settings = { ...this.settings, [ch]: x };
    this.applyVolumes(0.03);
    this.persist();
  }
  setMuted(muted: boolean): void {
    if (this.settings.muted === !!muted) return;
    this.settings = { ...this.settings, muted: !!muted };
    this.applyVolumes(0.02);
    this.persist();
  }
  /** Subscribe to settings changes (the settings widget uses this). Returns an unsubscribe function. */
  onChange(fn: (s: Readonly<AudioSettings>) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  // ---- listener -----------------------------------------------------------------------------

  /** Listener position and facing (zone coordinates, metres). Call once per frame; allocates nothing. */
  setListener(px: number, py: number, pz: number, fx: number, fy: number, fz: number, ux = 0, uy = 1, uz = 0): void {
    if (!(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz))) return;
    this.lx = px; this.ly = py; this.lz = pz;
    const l = this.ctx?.listener;
    if (!l) return;
    if (!(Number.isFinite(fx) && Number.isFinite(fy) && Number.isFinite(fz)) || (fx === 0 && fy === 0 && fz === 0)) { fx = 0; fy = 0; fz = -1; }
    if (!(Number.isFinite(ux) && Number.isFinite(uy) && Number.isFinite(uz)) || (ux === 0 && uy === 0 && uz === 0)) { ux = 0; uy = 1; uz = 0; }
    if (l.positionX) {
      l.positionX.value = px; l.positionY.value = py; l.positionZ.value = pz;
      l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = fz;
      l.upX.value = ux; l.upY.value = uy; l.upZ.value = uz;
    } else {
      l.setPosition(px, py, pz);
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }
  /** Listener follows a three.js camera (reads camera.matrixWorld; call after the camera was updated). */
  setListenerFromCamera(camera: CameraLike): void {
    const e = camera.matrixWorld.elements;
    this.setListener(e[12], e[13], e[14], -e[8], -e[9], -e[10], e[4], e[5], e[6]);
  }

  // ---- one-shots ----------------------------------------------------------------------------

  /** Play a non-positional one-shot. Returns a voice index, or -1 when nothing was played. */
  play(name: OneShotName, opts?: PlayOpts): number {
    const r: Recipe | undefined = RECIPES[name];
    if (!this.ctx || !r || r.loop) return -1;
    return this.trigger(r, name, this.ctx.currentTime + this.delayOf(opts), opts?.gain ?? 1, this.pitchOf(opts), false, 0, 0, 0, null);
  }

  /** Play a one-shot at a world position (PannerNode). Culled (-1) beyond the recipe's maxDistance. */
  playAt(name: OneShotName, x: number, y: number, z: number, opts?: PlayOpts): number {
    const r: Recipe | undefined = RECIPES[name];
    if (!this.ctx || !r || r.loop) return -1;
    return this.trigger(r, name, this.ctx.currentTime + this.delayOf(opts), opts?.gain ?? 1, this.pitchOf(opts), true, x, y, z, null);
  }

  /** Schedule a repeating one-shot on the audio clock. The group occupies one positional voice. */
  playBeatsAt(name: OneShotName, x: number, y: number, z: number, delays: readonly number[]): (() => void) | null {
    const r: Recipe | undefined = RECIPES[name];
    if (!this.ctx || !r || r.loop || !delays.length) return null;
    const layers = delays.flatMap(delay => r.layers.map(layer => ({ ...layer, at: delay + (layer.at ?? 0) })));
    const index = this.trigger({ ...r, layers }, name, this.ctx.currentTime, 1, 1, true, x, y, z, delays);
    if (index < 0) return null;
    const slot = this.slots[index], output = slot.out;
    return () => {
      if (slot.out !== output) return;  // already finished or this slot now belongs to another sound
      this.stopSources(slot.sources, this.now());
      this.releaseSlot(slot);
    };
  }

  /** Number of one-shot voices currently sounding. */
  get activeVoices(): number {
    const now = this.now();
    let n = 0;
    for (const s of this.slots) if (s.end > now) n++;
    return n;
  }

  // ---- loops --------------------------------------------------------------------------------

  /**
   * Start a continuous bed. Returns null before unlock or when the loop budget is exhausted (retry later).
   * The budget (AUDIO_BUDGET[preset].loops) counts loops that currently have nodes.
   */
  startLoop(name: LoopName, opts?: LoopOpts): LoopHandle | null {
    return this.makeLoop(name, opts, false, 0, 0, 0);
  }
  /**
   * Register a positional bed (fountain, sprinkler, lamp, bus). It has nodes only while the listener is within
   * maxDistance AND the loop budget has room (first registered wins), so every emitter of a zone can be
   * registered up front; out-of-range emitters cost one distance check per frame. Needs update() every frame.
   */
  startLoopAt(name: LoopName, x: number, y: number, z: number, opts?: LoopOpts): LoopHandle | null {
    return this.makeLoop(name, opts, true, x, y, z);
  }
  /** Loops that currently have nodes (what the loop budget counts). */
  get activeLoops(): number { return this.builtLoops; }
  /** All live loop handles, including positional ones that are out of range (no nodes). */
  get registeredLoops(): number { return this.loops.length; }
  /** Recorded takes: whether this engine loads them, and the sounds whose takes are decoded and in use. */
  sampleState(): { enabled: boolean; ready: string[]; loopsSampled: string[] } {
    const b = this.samples;
    const ready = b ? Object.keys(RECIPES).filter((n) => b.ready(n)) : [];
    return { enabled: b !== null, ready, loopsSampled: this.loops.filter((l) => l.built && l.sampled).map((l) => l.name) };
  }

  // ---- per frame ----------------------------------------------------------------------------

  /** Call once per frame: frees finished voices, schedules loop grains, culls positional loops. */
  update(_dt?: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.currentTime >= this.preloadAt) { this.preloadAt = Infinity; this.samples?.preloadOneShots(); }
    this.sweep(ctx.currentTime, ctx.currentTime + GRAIN_LOOKAHEAD);
  }

  /** Offline rendering helper: pre-schedule all loop grains for the next `seconds`. */
  scheduleAhead(seconds: number): void {
    const ctx = this.ctx;
    if (ctx) this.sweep(ctx.currentTime, ctx.currentTime + Math.max(0, seconds));
  }

  // ---- internals ----------------------------------------------------------------------------

  private adopt(ctx: BaseAudioContext, owns: boolean): void {
    this.ctx = ctx;
    this.ownsContext = owns;
    this.graph = buildMaster(ctx, this.preset, this.rng);
    this.bank = createNoiseBank(ctx, this.budget.noiseSeconds, this.rng);
    this.samples = this.sampleBase ? SampleBank.create(ctx, this.sampleBase, { maxBytes: this.budget.sampleBytes, maxTakes: this.budget.sampleTakes }) : null;
    // a bed's takes load when first heard (with its grains); one-shots preload only when the preset allows it,
    // SAMPLE_PRELOAD_DELAY seconds after unlock, or on first play when that comes sooner
    this.preloadAt = this.samples && this.budget.preloadOneShots ? ctx.currentTime + SAMPLE_PRELOAD_DELAY : Infinity;
    this.applyVolumes(0);
  }

  private isRunning(): boolean { return !!this.ctx && this.ctx.state === 'running'; }

  private resumeContext(): void {
    const c = this.ctx as AudioContext | null;
    // 'interrupted' (iOS: phone call, Siri) is not in the DOM typings; anything but running / closed needs a resume()
    if (c && typeof c.resume === 'function' && c.state !== 'running' && c.state !== 'closed' && typeof c.close === 'function') void c.resume().catch(() => {});
  }

  private applyVolumes(tc: number): void {
    const g = this.graph, ctx = this.ctx;
    if (g && ctx) {
      const s = this.settings;
      const set = (p: AudioParam, v: number): void => { if (tc > 0) p.setTargetAtTime(v, ctx.currentTime, tc); else p.value = v; };
      set(g.master.gain, s.muted ? 0 : s.master);
      for (const b of BUSES) set(g.buses[b].gain, s[b]);
    }
    for (const fn of this.listeners) { try { fn(this.settings); } catch (err) { console.error('[audio] settings listener threw', err); } }
  }

  private persist(): void {
    try { this.storage?.setItem(AUDIO_STORAGE_KEY, JSON.stringify(this.settings)); } catch { /* quota / private mode */ }
  }

  private pitchOf(opts: PlayOpts | undefined): number {
    if (!opts) return 1;
    let p = opts.pitch !== undefined && opts.pitch > 0 && Number.isFinite(opts.pitch) ? opts.pitch : 1;
    if (opts.note !== undefined) p *= semis(comboSemitones(opts.note));
    return clamp(p, MIN_PITCH, MAX_PITCH);
  }
  private delayOf(opts: PlayOpts | undefined): number {
    return opts && opts.delay !== undefined ? clamp(fin(opts.delay, 0), 0, MAX_DELAY) : 0;
  }

  private stopSources(sources: AudioScheduledSourceNode[], at: number): void {
    for (let i = 0; i < sources.length; i++) { try { sources[i].stop(at); } catch { /* not started / already stopped */ } }
    sources.length = 0;
  }

  private releaseSlot(s: VoiceSlot): void {
    if (s.out) { s.out.disconnect(); s.out = null; }
    if (s.panner) { s.panner.disconnect(); s.panner = null; }
    if (s.send) { s.send.disconnect(); s.send = null; }
    s.sources.length = 0;
    s.end = -1;
  }

  /** Free slot, or steal: lowest priority first, then the voice that ends soonest. Grains (prio 0) never steal. */
  private allocSlot(now: number, prio: number): VoiceSlot | null {
    let victim: VoiceSlot | null = null;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.end <= now) { if (s.out) this.releaseSlot(s); return s; }
      if (prio > 0 && s.prio <= prio && (!victim || s.prio < victim.prio || (s.prio === victim.prio && s.end < victim.end))) victim = s;
    }
    if (!victim) return null;
    // fade the stolen voice out on its own nodes, then hand the slot over
    const out = victim.out;
    if (out) { out.gain.cancelScheduledValues(now); out.gain.setTargetAtTime(0, now, STEAL_FADE / 4); }
    this.stopSources(victim.sources, now + STEAL_FADE);
    this.retire(victim.out, victim.panner, victim.send, now + STEAL_FADE + 0.02);
    victim.out = null; victim.panner = null; victim.send = null; victim.end = -1;
    return victim;
  }

  /** Disconnect these nodes at context time `t` (after their fade-out). */
  private retire(a: AudioNode | null, b: AudioNode | null, c: AudioNode | null, t: number): void {
    let d: Dying | null = null;
    for (let i = 0; i < this.dying.length; i++) if (this.dying[i].t < 0) { d = this.dying[i]; break; }
    if (!d) { d = { t: -1, a: null, b: null, c: null }; this.dying.push(d); }
    d.t = t; d.a = a; d.b = b; d.c = c;
  }

  /**
   * `name` picks the recorded take (when decoded), `r` is the recipe to synthesise otherwise (playBeatsAt passes
   * it with the beats already folded into its layers). `beats`: start offsets of a repeated sample, null = once.
   */
  private trigger(r: Recipe, name: string, when: number, gain: number, pitch: number, positional: boolean, x: number, y: number, z: number, beats: readonly number[] | null): number {
    const ctx = this.ctx, graph = this.graph, bank = this.bank;
    if (!ctx || !graph || !bank || this.disposed) return -1;
    if (!(gain > 0) || !Number.isFinite(gain)) return -1;
    if (gain > MAX_GAIN) gain = MAX_GAIN;
    const maxD = r.maxDistance ?? 60;
    if (positional) {
      const dx = x - this.lx, dy = y - this.ly, dz = z - this.lz;
      if (!(dx * dx + dy * dy + dz * dz < maxD * maxD)) return -1; // also rejects NaN positions
    }
    const now = ctx.currentTime;
    const t0 = when > now + SCHEDULE_LEAD ? when : now + SCHEDULE_LEAD;
    const slot = this.allocSlot(now, r.priority ?? 1);
    if (!slot) return -1;
    const spec = this.samples?.spec(name);
    const takes = spec ? this.samples!.get(name) : null;
    const v = variation(takes ? spec! : r, this.rng, this.tmpVar);
    try {
      if (takes) return this.buildSampleVoice(ctx, graph, slot, r, name, spec!, takes, t0, gain * v.gain, pitch * v.pitch, positional, x, y, z, beats);
      return this.buildVoice(ctx, graph, bank, slot, r, t0, gain * v.gain, pitch * v.pitch, positional, x, y, z);
    } catch (err) {
      // a context that was closed / broke under us must never take the game loop down
      this.stopSources(slot.sources, 0);
      this.releaseSlot(slot);
      if (!this.warned) { this.warned = true; console.warn('[audio] voice failed', err); }
      return -1;
    }
  }

  private buildVoice(
    ctx: BaseAudioContext, graph: MasterGraph, bank: NoiseBank, slot: VoiceSlot, r: Recipe,
    t0: number, gain: number, pitch: number, positional: boolean, x: number, y: number, z: number,
  ): number {
    const maxD = r.maxDistance ?? 60;
    const out = ctx.createGain();
    out.gain.value = (r.gain ?? 1) * gain;
    slot.out = out;
    if (positional) {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower'; p.distanceModel = 'linear';
      p.refDistance = r.refDistance ?? 4; p.maxDistance = maxD; p.rolloffFactor = 1;
      setPannerPos(p, x, y, z);
      out.connect(p); p.connect(graph.buses[r.bus]);
      slot.panner = p;
    } else {
      out.connect(graph.buses[r.bus]);
    }
    if (r.reverb) {
      const send = ctx.createGain();
      send.gain.value = r.reverb.send * this.settings[r.bus]; // bus volume snapshot: the reverb returns to master
      (slot.panner ?? out).connect(send); send.connect(graph.reverb[r.reverb.space]);
      slot.send = send;
    }
    slot.sources.length = 0;
    slot.end = buildLayers(ctx, bank, r, out, t0, pitch, slot.sources, null, this.rng) + 0.05;
    slot.prio = r.priority ?? 1;
    slot.start = t0;
    return this.slots.indexOf(slot);
  }

  private buildSampleVoice(
    ctx: BaseAudioContext, graph: MasterGraph, slot: VoiceSlot, r: Recipe, name: string, spec: SampleSpec, takes: readonly AudioBuffer[],
    t0: number, gain: number, pitch: number, positional: boolean, x: number, y: number, z: number, beats: readonly number[] | null,
  ): number {
    const out = ctx.createGain();
    out.gain.value = spec.gain * gain;
    slot.out = out;
    if (positional) {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower'; p.distanceModel = 'linear';
      p.refDistance = r.refDistance ?? 4; p.maxDistance = r.maxDistance ?? 60; p.rolloffFactor = 1;
      setPannerPos(p, x, y, z);
      out.connect(p); p.connect(graph.buses[r.bus]);
      slot.panner = p;
    } else {
      out.connect(graph.buses[r.bus]);
    }
    // no reverb send: a recording carries its own space
    slot.sources.length = 0;
    let end = t0;
    const n = beats ? beats.length : 1;
    for (let i = 0; i < n; i++) {
      const at = t0 + (beats ? clamp(fin(beats[i], 0), 0, MAX_DELAY) : 0);
      const buf = takes[this.samples!.pick(name, takes.length, this.rng())];
      // repeated beats (a clap rhythm) each get their own small pitch nudge on top of the voice's
      const rate = clamp(beats ? pitch * semis((this.rng() * 2 - 1) * (spec.vary?.pitch ?? 0) * 0.5) : pitch, MIN_PITCH, MAX_PITCH);
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.playbackRate.value = rate;
      s.connect(out);
      s.start(at);
      slot.sources.push(s);
      end = Math.max(end, at + buf.duration / rate);
    }
    slot.end = end + 0.05;
    slot.prio = r.priority ?? 1;
    slot.start = t0;
    return this.slots.indexOf(slot);
  }

  private makeLoop(name: LoopName, opts: LoopOpts | undefined, positional: boolean, x: number, y: number, z: number): LoopHandle | null {
    const r: Recipe | undefined = RECIPES[name];
    if (!this.ctx || !r || !r.loop || this.disposed) return null;
    const room = this.builtLoops < this.budget.loops || opts?.reserved === true;
    if (positional ? this.loops.length >= MAX_EMITTERS : !room) return null;
    const loop = new Loop(this, name, r, Math.max(r.grains?.length ?? 0, this.samples?.spec(name)?.grains?.length ?? 0));
    loop.positional = positional; loop.x = fin(x, NaN); loop.y = fin(y, NaN); loop.z = fin(z, NaN); // NaN = never in range
    loop.reserved = opts?.reserved === true;
    loop.target = clamp(fin(opts?.gain, 1), 0, MAX_GAIN);
    this.loops.push(loop);
    if (!positional || (room && this.inRange(loop, 1))) this.buildLoop(loop, clamp(fin(opts?.fade, 0.4), 0, MAX_FADE));
    if (!positional && !loop.built) { this.loops.pop(); return null; } // the context refused to build it
    return loop;
  }

  private inRange(l: Loop, k: number): boolean {
    const m = (l.recipe.maxDistance ?? 60) * k;
    const dx = l.x - this.lx, dy = l.y - this.ly, dz = l.z - this.lz;
    return dx * dx + dy * dy + dz * dz < m * m;
  }

  private buildLoop(l: Loop, fade: number): void {
    const ctx = this.ctx, graph = this.graph, bank = this.bank;
    if (!ctx || !graph || !bank || l.built) return;
    try {
      this.buildLoopNodes(ctx, graph, bank, l, fade);
      l.built = true;
      this.builtLoops++;
    } catch (err) {
      this.teardownLoop(l);
      if (!this.warned) { this.warned = true; console.warn('[audio] loop failed', err); }
    }
  }

  private buildLoopNodes(ctx: BaseAudioContext, graph: MasterGraph, bank: NoiseBank, l: Loop, fade: number): void {
    const now = ctx.currentTime;
    const spec = this.samples?.spec(l.name);
    const takes = spec?.period ? this.samples!.get(l.name) : null; // the first build starts the download
    l.sampled = takes !== null;
    l.scale = takes ? spec!.gain : (l.recipe.gain ?? 1);
    l.grains = takes ? spec!.grains : l.recipe.grains;
    const out = ctx.createGain();
    const level = l.target * l.scale;
    if (fade > 0) { out.gain.value = 0; out.gain.setTargetAtTime(level, now, fade); } else out.gain.value = level;
    l.out = out;
    if (l.positional) {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower'; p.distanceModel = 'linear';
      p.refDistance = l.recipe.refDistance ?? 4; p.maxDistance = l.recipe.maxDistance ?? 60; p.rolloffFactor = 1;
      setPannerPos(p, l.x, l.y, l.z);
      out.connect(p); p.connect(graph.buses[l.recipe.bus]);
      l.panner = p;
    } else out.connect(graph.buses[l.recipe.bus]);
    if (takes) {
      const period = spec!.period!;
      const s = ctx.createBufferSource();
      s.buffer = takes[0];
      s.loop = true;
      s.loopStart = LOOP_MARGIN;
      s.loopEnd = LOOP_MARGIN + period;
      s.connect(out);
      s.start(now, LOOP_MARGIN + this.rng() * period); // every bed starts somewhere else in its take
      l.sources.push(s);
    } else {
      buildLayers(ctx, bank, l.recipe, out, now, 1, l.sources, l.controls, this.rng);
    }
    const grains = l.grains;
    if (grains) for (let i = 0; i < grains.length; i++) l.next[i] = now + this.rng() / Math.max(0.01, grains[i].rate * this.budget.grainScale);
  }

  private teardownLoop(l: Loop): void {
    this.stopSources(l.sources, 0);
    l.controls.length = 0;
    if (l.out) { l.out.disconnect(); l.out = null; }
    if (l.panner) { l.panner.disconnect(); l.panner = null; }
    if (l.built) this.builtLoops--;
    l.built = false;
  }

  private sweep(now: number, horizon: number): void {
    for (let i = 0; i < this.slots.length; i++) { const s = this.slots[i]; if (s.out && s.end <= now) this.releaseSlot(s); }
    for (let i = 0; i < this.dying.length; i++) {
      const d = this.dying[i];
      if (d.t >= 0 && d.t <= now) { d.a?.disconnect(); d.b?.disconnect(); d.c?.disconnect(); d.a = d.b = d.c = null; d.t = -1; }
    }
    for (let i = this.loops.length - 1; i >= 0; i--) {
      const l = this.loops[i];
      if (!l.active) {
        if (now >= l.stopAt) { this.teardownLoop(l); this.loops[i] = this.loops[this.loops.length - 1]; this.loops.pop(); }
        continue;
      }
      if (l.positional) {
        if (l.built && !this.inRange(l, 1.15)) this.teardownLoop(l);
        else if (!l.built && this.builtLoops < this.budget.loops && this.inRange(l, 1)) this.buildLoop(l, 0.3);
      }
      if (l.built && !l.sampled && this.samples?.ready(l.name) && this.samples.spec(l.name)?.period !== undefined) this.upgradeLoop(l, now);
      if (l.built && l.sampled) this.samples?.touch(l.name); // playing: never the take the bank drops
      if (l.built && l.grains && l.grains.length > 0) this.scheduleGrains(l, now, horizon);
    }
  }

  /** The recorded take of a playing synthesised bed just finished decoding: cross-fade from the recipe to it. */
  private upgradeLoop(l: Loop, now: number): void {
    const out = l.out;
    if (out) { out.gain.cancelScheduledValues(now); out.gain.setTargetAtTime(0, now, 0.3); }
    this.stopSources(l.sources, now + 1.5);
    this.retire(out, l.panner, null, now + 1.6);
    l.out = null; l.panner = null; l.controls.length = 0;
    l.built = false; this.builtLoops--;
    this.buildLoop(l, 0.5);
  }

  private scheduleGrains(l: Loop, now: number, horizon: number): void {
    const grains = l.grains!;
    for (let i = 0; i < grains.length; i++) {
      const g = grains[i];
      const mean = 1 / Math.max(0.01, g.rate * this.budget.grainScale);
      const jitter = g.jitter ?? 1;
      let t = l.next[i];
      if (t < now - 0.1) t = now; // the tab was suspended / a frame hitched: do not replay the backlog
      let guard = 0;
      while (t < horizon && guard++ < 512) {
        const audible = l.target > 0.003 && (!g.burst || (t % (g.burst[0] + g.burst[1])) < g.burst[0]);
        if (audible) {
          const r: Recipe | undefined = RECIPES[g.sound as OneShotName];
          if (r) this.trigger(r, g.sound, t, (g.gain ?? 1) * l.target * (l.sampled ? 1 : (l.recipe.gain ?? 1)), 1, l.positional, l.x, l.y, l.z, null);
        }
        t += mean * (1 - jitter) + jitter * -Math.log(1 - this.rng()) * mean;
      }
      l.next[i] = t;
    }
  }
}
