import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, SAMPLE_PRELOAD_DELAY, SCHEDULE_LEAD } from '../../src/audio/engine.ts';
import { LOOP_NAMES, ONE_SHOT_NAMES, RECIPES, type SoundName } from '../../src/audio/recipes.ts';
import { LOOP_MARGIN, SAMPLES, SampleBank, clearDecodedTakes } from '../../src/audio/samples.ts';
import { FakeBuffer, FakeContext, asCtx } from './fakeAudio.ts';

const PUBLIC_SFX = fileURLToPath(new URL('../../public/audio/sfx/', import.meta.url));
const specs = Object.entries(SAMPLES) as Array<[SoundName, NonNullable<(typeof SAMPLES)[SoundName]>]>;

describe('sample table (data contract)', () => {
  it('every take belongs to a real sound of the right kind, and its files ship with the game', () => {
    expect(specs.length).toBeGreaterThan(0);
    for (const [name, spec] of specs) {
      expect(RECIPES[name], name).toBeDefined();
      expect(spec.files.length, name).toBeGreaterThan(0);
      expect(spec.gain > 0 && spec.gain <= 1.5, `${name} gain`).toBe(true);
      if (RECIPES[name].loop) {
        expect(LOOP_NAMES as string[]).toContain(name);
        expect(spec.files, `${name}: a bed is one seamless file`).toHaveLength(1);
        // whole samples at 44.1 and 48 kHz, so the loop points never fall between samples
        expect(spec.period! > 5, `${name} period`).toBe(true);
        expect(Math.abs(spec.period! * 300 - Math.round(spec.period! * 300)), `${name} period in 1/300 s`).toBeLessThan(1e-6);
      } else {
        expect(ONE_SHOT_NAMES as string[]).toContain(name);
        expect(spec.period, `${name}: one-shots have no loop period`).toBeUndefined();
        expect(spec.grains, name).toBeUndefined();
      }
      for (const g of spec.grains ?? []) {
        expect(ONE_SHOT_NAMES as string[], `${name} grain ${g.sound}`).toContain(g.sound);
        expect(RECIPES[g.sound as SoundName].priority, `${g.sound} must never steal`).toBe(0);
        expect(g.rate).toBeGreaterThan(0);
      }
      for (const f of spec.files) {
        expect(existsSync(PUBLIC_SFX + f), `public/audio/sfx/${f}`).toBe(true);
        expect(statSync(PUBLIC_SFX + f).size, f).toBeLessThan(700_000);
      }
    }
  });

  it('a decoded take is chosen at random but never twice running', () => {
    const bank = new SampleBank(asCtx(new FakeContext()), '/', () => Promise.reject(new Error('unused')));
    let last = -1;
    for (let i = 0; i < 200; i++) {
      const k = bank.pick('world.handclap', 4, (i * 0.37) % 1);
      expect(k).toBeGreaterThanOrEqual(0); expect(k).toBeLessThan(4);
      expect(k).not.toBe(last);
      last = k;
    }
    expect(bank.pick('x', 1, 0.9)).toBe(0);
  });
});

/** A context that can decode: every file becomes a 2.5 s stereo buffer (the noise bank is 3 s). */
class DecodingContext extends FakeContext {
  decoded = 0;
  decodeAudioData(_bytes: ArrayBuffer): Promise<FakeBuffer> {
    this.decoded++;
    return Promise.resolve(new FakeBuffer(2, this.sampleRate * 2.5, this.sampleRate));
  }
}
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

function setup(ok = true) {
  const ctx = new DecodingContext();
  const fetched: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url);
    return { ok, status: ok ? 200 : 404, arrayBuffer: async () => new ArrayBuffer(8) };
  });
  const engine = new AudioEngine({ preset: 'laptop', storage: null, seed: 5, contextFactory: () => asCtx(ctx), samples: '/sfx/' });
  engine.unlock();
  return { ctx, engine, fetched };
}
const buffers = (ctx: FakeContext, from: number) => ctx.nodes.slice(from).filter((n) => n.kind === 'buffer' && n.buffer && n.buffer.length === ctx.sampleRate * 2.5);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); clearDecodedTakes(); });

describe('engine with recorded takes', () => {
  it('fetches nothing on unlock: a bed (with its grains) when first heard, a one-shot when first played, and never without decodeAudioData', async () => {
    const { fetched, engine } = setup();
    expect(fetched).toEqual([]);
    engine.startLoop('amb.birds', { fade: 0 });
    expect(fetched).toContain('/sfx/amb.birds.mp3');
    expect(fetched).toContain('/sfx/grain.crow-4.mp3');
    expect(fetched).toContain('/sfx/grain.helicopter-1.mp3');
    expect(fetched.some((u) => u.includes('world.'))).toBe(false);
    engine.play('world.handclap');
    expect(fetched.filter((u) => u.includes('world.'))).toEqual([1, 2, 3, 4].map((i) => `/sfx/world.handclap-${i}.mp3`));
    expect(fetched).not.toContain('/sfx/world.powellBells-1.mp3');
    expect(fetched.some((u) => u.includes('amb.crickets'))).toBe(false);
    // a plain fake (node tests, offline verification) never touches the network
    const plain = new FakeContext();
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => { calls.push(u); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; });
    const e2 = new AudioEngine({ storage: null, contextFactory: () => asCtx(plain), samples: '/sfx/' });
    e2.unlock();
    expect(calls).toHaveLength(0);
    expect(e2.sampleState().enabled).toBe(false);
  });

  it('plays the recipe until the take is decoded, then one buffer source per trigger', async () => {
    const { ctx, engine } = setup();
    let from = ctx.nodes.length;
    expect(engine.play('sport.kick')).toBeGreaterThanOrEqual(0);
    expect(buffers(ctx, from)).toHaveLength(0); // synthesised: no decoded take yet
    await flush();
    expect(engine.sampleState().ready).toContain('sport.kick');
    from = ctx.nodes.length;
    expect(engine.play('sport.kick', { pitch: 1.2 })).toBeGreaterThanOrEqual(0);
    const src = buffers(ctx, from);
    expect(src).toHaveLength(1);
    expect(src[0].started).toBeCloseTo(ctx.currentTime + SCHEDULE_LEAD);
    expect(src[0].playbackRate.value).toBeGreaterThan(1.1);
    expect(src[0].playbackRate.value).toBeLessThan(1.3);
    expect(ctx.nodes.slice(from).filter((n) => n.kind === 'osc')).toHaveLength(0);
  });

  it('preloads every one-shot (never a bed) a few seconds after unlock, so a rare sound is recorded the first time', async () => {
    const { ctx, engine, fetched } = setup();
    ctx.currentTime += SAMPLE_PRELOAD_DELAY - 0.5; engine.update(0.016);
    expect(fetched).toEqual([]);
    ctx.currentTime += 1; engine.update(0.016);
    expect(fetched).toContain('/sfx/world.powellBells-4.mp3');
    expect(fetched).toContain('/sfx/world.busApproach-1.mp3');
    expect(fetched).toContain('/sfx/sport.kick-2.mp3');
    expect(fetched.some((u) => u.includes('amb.') || u.includes('room.'))).toBe(false);
    const n = fetched.length;
    ctx.currentTime += 10; engine.update(0.016);
    expect(fetched.length).toBe(n); // once
    await flush();
    const from = ctx.nodes.length;
    engine.play('world.powellBells');
    expect(buffers(ctx, from)).toHaveLength(1);
  });

  it('a clap rhythm schedules one take per beat in one cancellable voice', async () => {
    const { ctx, engine } = setup();
    ctx.currentTime += SAMPLE_PRELOAD_DELAY; engine.update(0.016); // the one-shots preload
    await flush();
    const from = ctx.nodes.length;
    const stop = engine.playBeatsAt('world.handclap', 0, 1.3, 0, [0.25, 0.53, 0.81])!;
    const src = buffers(ctx, from);
    expect(src).toHaveLength(3);
    expect(src[1].started! - src[0].started!).toBeCloseTo(0.28);
    expect(src[2].started! - src[0].started!).toBeCloseTo(0.56);
    expect(engine.activeVoices).toBe(1);
    stop();
    expect(src.every((s) => s.stopped === ctx.currentTime)).toBe(true);
  });

  it('a playing synthesised bed cross-fades to its seamless take once decoded', async () => {
    const { ctx, engine } = setup();
    const h = engine.startLoop('amb.birds', { fade: 0 })!;
    expect(engine.sampleState().loopsSampled).toHaveLength(0);
    await flush();
    const from = ctx.nodes.length;
    engine.update(0.016);
    const src = buffers(ctx, from);
    expect(src).toHaveLength(1);
    expect(src[0].loop).toBe(true);
    expect(src[0].loopStart).toBe(LOOP_MARGIN);
    expect(src[0].loopEnd).toBeCloseTo(LOOP_MARGIN + SAMPLES['amb.birds']!.period!);
    expect(engine.sampleState().loopsSampled).toEqual(['amb.birds']);
    expect(engine.activeLoops).toBe(1); // the old synth nodes are retired, not counted twice
    h.setGain(0.5, 0.1);
    expect(engine.activeLoops).toBe(1);
    h.stop(0);
    ctx.currentTime += 1; engine.update(1);
    expect(engine.activeLoops).toBe(0);
  });

  it('a second kit (graphics preset change) reuses the decoded takes: no new download, the same buffers', async () => {
    const { engine, fetched, ctx } = setup();
    engine.play('sport.kick');
    await flush();
    const decoded = ctx.decoded;
    engine.dispose();
    const ctx2 = new DecodingContext();
    const e2 = new AudioEngine({ preset: 'phone', storage: null, seed: 6, contextFactory: () => asCtx(ctx2), samples: '/sfx/' });
    e2.unlock();
    const before = fetched.length;
    const from = ctx2.nodes.length;
    expect(e2.play('sport.kick')).toBeGreaterThanOrEqual(0); // the recording on the first play: already decoded
    const src = buffers(ctx2, from);
    await flush();
    expect(fetched.length).toBe(before);
    expect(ctx2.decoded).toBe(0);
    expect(ctx.decoded).toBe(decoded);
    expect(e2.sampleState().ready).toContain('sport.kick');
    expect(src).toHaveLength(1);
    expect(src[0].buffer!.sampleRate).toBe(ctx.sampleRate);
    // a context at another sample rate decodes its own copy
    const ctx3 = new DecodingContext(); ctx3.sampleRate = 16000;
    const e3 = new AudioEngine({ storage: null, contextFactory: () => asCtx(ctx3), samples: '/sfx/' });
    e3.unlock();
    e3.play('sport.kick');
    await flush();
    expect(ctx3.decoded).toBe(4);
  });

  it('a decode left running on a closed context is started again by the next kit', async () => {
    const ctx = new DecodingContext();
    ctx.decodeAudioData = () => { ctx.decoded++; return new Promise<FakeBuffer>(() => {}); }; // never settles
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { fetched.push(url); return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) }; });
    const engine = new AudioEngine({ storage: null, contextFactory: () => asCtx(ctx), samples: '/sfx/' });
    engine.unlock();
    engine.play('sport.kick');
    await flush();
    expect(ctx.decoded).toBe(4);
    engine.dispose();
    ctx.state = 'closed';
    const ctx2 = new DecodingContext();
    const e2 = new AudioEngine({ storage: null, contextFactory: () => asCtx(ctx2), samples: '/sfx/' });
    e2.unlock();
    e2.play('sport.kick');
    await flush();
    expect(ctx2.decoded).toBe(4);
    expect(e2.sampleState().ready).toContain('sport.kick');
  });

  it('a failed download is tried again by the next kit', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { engine, fetched } = setup(false);
    engine.play('sport.kick');
    await flush();
    const n = fetched.length;
    expect(n).toBe(4);
    engine.dispose();
    const e2 = new AudioEngine({ storage: null, contextFactory: () => asCtx(new DecodingContext()), samples: '/sfx/' });
    e2.unlock();
    e2.play('sport.kick');
    expect(fetched.length).toBe(8);
  });

  it('a missing file keeps the recipe and never throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { ctx, engine } = setup(false);
    await flush();
    const from = ctx.nodes.length;
    expect(engine.play('sport.kick')).toBeGreaterThanOrEqual(0);
    expect(buffers(ctx, from)).toHaveLength(0);
    expect(engine.sampleState().ready).toHaveLength(0);
    expect(engine.startLoop('amb.birds', { fade: 0 })).not.toBeNull();
    await flush();
    engine.update(0.016);
    expect(engine.sampleState().loopsSampled).toHaveLength(0);
  });
});

describe('memory budget (the phone keeps the sounds near it)', () => {
  /** Bytes of one decoded take of DecodingContext: 2.5 s stereo float. */
  const TAKE = 8000 * 2.5 * 2 * 4;

  it('the phone preset decodes nothing up front and two takes of a one-shot; laptop keeps all of them', async () => {
    const ctx = new DecodingContext();
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { fetched.push(url); return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) }; });
    const phone = new AudioEngine({ preset: 'phone', storage: null, seed: 5, contextFactory: () => asCtx(ctx), samples: '/sfx/' });
    phone.unlock();
    expect(fetched).toHaveLength(0);
    phone.play('world.handclap');
    await flush();
    expect(fetched.sort()).toEqual(['/sfx/world.handclap-1.mp3', '/sfx/world.handclap-2.mp3']);
    expect(phone.sampleState().ready).toContain('world.handclap');
  });

  it('drops the least recently used sound past the budget, never one heard in the last seconds', async () => {
    let now = 0;
    const ctx = new DecodingContext();
    const bank = new SampleBank(asCtx(ctx), '/', async () => new ArrayBuffer(8), SAMPLES, { maxBytes: TAKE * 2.5, maxTakes: 1, inUseMs: 5000, now: () => now });
    const load = async (name: string) => { bank.get(name); await flush(); };
    await load('sport.kick'); now += 10_000;
    await load('sport.doink'); now += 10_000;
    await load('sport.bbRim');
    expect(bank.ready('sport.kick')).toBe(false); // the oldest went
    expect(bank.ready('sport.doink') && bank.ready('sport.bbRim')).toBe(true);
    expect(bank.decodedBytes).toBe(TAKE * 2);
    // both in use (just heard): over the budget rather than freeing nothing (a playing buffer stays in memory)
    bank.touch('sport.doink');
    await load('sport.bbSwish');
    expect(bank.ready('sport.doink') && bank.ready('sport.bbRim') && bank.ready('sport.bbSwish')).toBe(true);
    now += 10_000;
    bank.touch('sport.bbRim');
    await load('sport.kick'); // back again: fetched anew; the least recently used ones not in use go
    expect(bank.ready('sport.kick') && bank.ready('sport.bbRim')).toBe(true);
    expect(bank.decodedBytes).toBeLessThanOrEqual(TAKE * 2.5);
  });
});
