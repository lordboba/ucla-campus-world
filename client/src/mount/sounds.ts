// Procedural bear sounds (WebAudio only, nothing downloaded): a weighty paw thud under the game's own surface-aware
// footsteps (the feature emits 'player:step' per footfall, so grass / concrete / brick / wood come from the audio
// layer), a breathy huff every other gallop stride, a roar for the dash and a scrape for a skid. Plays into the audio
// layer's engine (AudioService.kit().engine) when it exists, honouring its master / sfx volume and mute.
export interface EngineLike {
  readonly context: BaseAudioContext | null;
  readonly output: AudioNode | null;
  readonly muted: boolean;
  getVolume(ch: 'master' | 'sfx'): number;
}

export class BearSounds {
  private noise: AudioBuffer | null = null;
  private ctxOf: BaseAudioContext | null = null;
  /** Count of sounds started (tests / stats). */
  played = 0;

  constructor(private engine: () => EngineLike | null) {}

  private ready(): { ctx: BaseAudioContext; out: AudioNode; vol: number } | null {
    const e = this.engine();
    if (!e || e.muted) return null;
    const ctx = e.context, out = e.output;
    if (!ctx || !out) return null;
    const vol = e.getVolume('master') * e.getVolume('sfx');
    if (vol <= 0.001) return null;
    if (this.ctxOf !== ctx || !this.noise) {
      this.ctxOf = ctx;
      const n = Math.floor(ctx.sampleRate * 1.2), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
      let seed = 12345;
      for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) >>> 0; d[i] = (seed / 4294967296) * 2 - 1; }
      this.noise = buf;
    }
    return { ctx, out, vol };
  }

  private env(ctx: BaseAudioContext, peak: number, attack: number, decay: number, at: number): GainNode {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    return g;
  }

  private noiseSrc(ctx: BaseAudioContext, at: number, dur: number, offset = Math.random() * 0.8): AudioBufferSourceNode {
    const src = ctx.createBufferSource(); src.buffer = this.noise; src.start(at, offset, dur + 0.05);
    return src;
  }

  /** Low body thud of a paw (intensity 0..1.5: gallop and landings are heavier). */
  thud(intensity: number): void {
    const r = this.ready(); if (!r) return;
    const { ctx, out, vol } = r, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(95 + Math.random() * 15, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const g = this.env(ctx, 0.32 * intensity * vol, 0.004, 0.14, t);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.2);
    this.played++;
  }

  /** Breath on the gallop. */
  huff(intensity: number): void {
    const r = this.ready(); if (!r) return;
    const { ctx, out, vol } = r, t = ctx.currentTime;
    const src = this.noiseSrc(ctx, t, 0.25);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(520, t); bp.frequency.exponentialRampToValueAtTime(260, t + 0.2); bp.Q.value = 1.4;
    const g = this.env(ctx, 0.12 * intensity * vol, 0.03, 0.18, t);
    src.connect(bp).connect(g).connect(out);
    this.played++;
  }

  /** The dash roar: a growling sawtooth through a moving vocal formant + breath noise, ~0.9 s. */
  roar(): void {
    const r = this.ready(); if (!r) return;
    const { ctx, out, vol } = r, t = ctx.currentTime, dur = 0.9;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(92, t); o.frequency.linearRampToValueAtTime(128, t + 0.25); o.frequency.exponentialRampToValueAtTime(70, t + dur);
    // growl: fast amplitude wobble
    const lfo = ctx.createOscillator(); lfo.frequency.value = 31;
    const lfoG = ctx.createGain(); lfoG.gain.value = 0.35;
    const wob = ctx.createGain(); wob.gain.value = 0.65;
    lfo.connect(lfoG).connect(wob.gain);
    const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 3;
    f1.frequency.setValueAtTime(420, t); f1.frequency.linearRampToValueAtTime(720, t + 0.3); f1.frequency.exponentialRampToValueAtTime(380, t + dur);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
    const g = this.env(ctx, 0.5 * vol, 0.06, dur, t);
    o.connect(wob).connect(f1).connect(lp).connect(g).connect(out);
    const n = this.noiseSrc(ctx, t, dur), nb = ctx.createBiquadFilter(); nb.type = 'bandpass'; nb.frequency.value = 900; nb.Q.value = 0.8;
    const ng = this.env(ctx, 0.15 * vol, 0.05, dur * 0.8, t);
    n.connect(nb).connect(ng).connect(out);
    o.start(t); lfo.start(t); o.stop(t + dur + 0.1); lfo.stop(t + dur + 0.1);
    this.played++;
  }

  /** Claws scraping on a skid. */
  skid(intensity: number): void {
    const r = this.ready(); if (!r) return;
    const { ctx, out, vol } = r, t = ctx.currentTime;
    const src = this.noiseSrc(ctx, t, 0.45);
    const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 2400; hp.Q.value = 0.7;
    const g = this.env(ctx, 0.16 * Math.min(1.4, intensity) * vol, 0.02, 0.4, t);
    src.connect(hp).connect(g).connect(out);
    this.played++;
  }
}
