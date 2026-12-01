import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_BUDGET, AUDIO_STORAGE_KEY, AudioEngine, DEFAULT_AUDIO_SETTINGS, SCHEDULE_LEAD, sanitizeAudioSettings } from '../../src/audio/engine.ts';
import { LOOP_NAMES, ONE_SHOT_NAMES, RECIPES, recipeDuration } from '../../src/audio/recipes.ts';
import { AmbienceDirector, type AmbienceState } from '../../src/audio/director.ts';
import { Footsteps } from '../../src/audio/footsteps.ts';
import { Wind } from '../../src/audio/wind.ts';
import { createAudio } from '../../src/audio/index.ts';
import { FakeContext, FakeNode, MemoryStore, asCtx } from './fakeAudio.ts';

function setup(opts: { preset?: 'phone' | 'laptop' | 'desktop'; seed?: number; store?: MemoryStore | null } = {}) {
  const ctx = new FakeContext();
  let made = 0;
  const engine = new AudioEngine({ preset: opts.preset ?? 'laptop', storage: opts.store ?? null, seed: opts.seed ?? 1, contextFactory: () => { made++; return asCtx(ctx); } });
  const graph = () => {
    const shaper = ctx.ofKind('shaper')[0], comp = ctx.ofKind('compressor')[0];
    const master = comp.inputs[0];
    const buses = master.inputs.filter((n) => n.kind === 'gain' && n.inputs.every((i) => i.kind !== 'convolver'));
    return { shaper, comp, master, sfx: buses[0], ambience: buses[1], ui: buses[2], ret: master.inputs[3] };
  };
  return { ctx, engine, graph, made: () => made };
}
/** Sources created after index `from`. */
const sourcesSince = (ctx: FakeContext, from: number): FakeNode[] => ctx.nodes.slice(from).filter((n) => n.started !== null);

afterEach(() => { vi.restoreAllMocks(); });

it('schedules clap contacts on the audio clock in one cancellable positional voice', () => {
  const { engine, ctx } = setup();
  engine.unlock();
  const before = ctx.nodes.length;
  const stop = engine.playBeatsAt('world.handclap', 0, 1.3, 0, [0.25, 0.53, 0.81])!;
  const layers = sourcesSince(ctx, before);
  expect(engine.activeVoices).toBe(1);
  expect(layers).toHaveLength(6);
  expect(layers[0].started).toBeCloseTo(0.25 + SCHEDULE_LEAD);
  expect(layers[2].started! - layers[0].started!).toBeCloseTo(0.28);
  expect(layers[4].started! - layers[0].started!).toBeCloseTo(0.56);
  stop();
  expect(layers.every(l => l.stopped === ctx.currentTime)).toBe(true);
  expect(engine.activeVoices).toBe(0);
  engine.play('ui.tick');
  stop();
  expect(engine.activeVoices).toBe(1);
});

describe('AudioEngine without WebAudio (node, old browsers)', () => {
  it('every engine call is a silent no-op and the whole kit runs without WebAudio', () => {
    const e = new AudioEngine({ storage: null });
    expect(e.available).toBe(false);
    expect(e.unlocked).toBe(false);
    expect(e.unlock()).toBe(false);
    expect(e.play('ui.tick')).toBe(-1);
    expect(e.playAt('sport.batCrack', 1, 2, 3, { gain: 2 })).toBe(-1);
    expect(e.startLoop('amb.rain')).toBeNull();
    expect(e.startLoopAt('amb.fountain', 0, 0, 0)).toBeNull();
    expect(() => {
      e.update(0.016); e.scheduleAhead(1); e.setListener(1, 2, 3, 0, 0, -1); e.setListenerFromCamera({ matrixWorld: { elements: new Array(16).fill(0) } });
      e.suspend(); e.resume(); e.setVolume('sfx', 0.5); e.setMuted(true); e.installUnlock()();
    }).not.toThrow();
    expect(e.getVolume('sfx')).toBe(0.5);
    expect(e.muted).toBe(true);
    expect(e.activeVoices).toBe(0);
    expect(e.now()).toBe(0);
    expect(e.output).toBeNull();
    expect(() => { e.dispose(); e.dispose(); }).not.toThrow();
    // the whole kit (director, footsteps, wind) runs without WebAudio
    const kit = createAudio({ storage: null });
    expect(() => {
      for (let i = 0; i < 5; i++) {
        kit.director.update({ zone: 'ucla', indoor: i % 2 ? 'tunnel' : null, timeOfDay: 20, weather: { condition: 'thunderstorm', precipMmH: 9, windSpeedMs: 12 }, nearWater: 3, speed: 30, heightAboveGround: 20, crowd: 1 }, 1);
        kit.footsteps.step('grass', 1);
        kit.footsteps.update(0.5, 5, true, 'wood');
        kit.wind.setSpeed(40);
        kit.engine.update(0.016);
      }
      kit.dispose();
    }).not.toThrow();
  });

  it('a throwing context factory disables audio instead of crashing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const e = new AudioEngine({ storage: null, contextFactory: () => { throw new Error('NotAllowed'); } });
    expect(e.available).toBe(true);
    expect(e.unlock()).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
    expect(e.available).toBe(false);
    expect(e.play('ui.tick')).toBe(-1);
  });
});

describe('lazy context + master graph', () => {
  it('creates the context only on unlock or the first gesture (autoplay policy), once, and resumes it', () => {
    const { engine, ctx, made } = setup();
    expect(engine.available).toBe(true);
    expect(made()).toBe(0);
    expect(engine.play('ui.tick')).toBe(-1); // before a gesture: dropped
    expect(ctx.nodes.length).toBe(0);
    expect(engine.unlock()).toBe(true);
    expect(made()).toBe(1);
    expect(ctx.calls).toEqual(['resume']);
    engine.unlock();
    expect(made()).toBe(1);
    expect(engine.unlocked).toBe(true);
    // installUnlock unlocks on the first gesture and removes itself once running
    const b = setup();
    const target = new EventTarget();
    b.engine.installUnlock(target);
    expect(b.made()).toBe(0);
    target.dispatchEvent(new Event('pointerdown'));
    expect(b.made()).toBe(1);
    const spy = vi.spyOn(b.engine, 'unlock');
    target.dispatchEvent(new Event('keydown'));
    expect(spy).not.toHaveBeenCalled(); // listener gone after the context reported running
  });

  it('buses -> master -> compressor -> soft-clip limiter -> destination (one shared reverb on phone)', () => {
    const { engine, ctx, graph } = setup();
    engine.unlock();
    const g = graph();
    expect(g.shaper.outputs).toEqual([ctx.destination]);
    expect(g.comp.outputs).toEqual([g.shaper]);
    expect(g.master.outputs).toEqual([g.comp]);
    expect(ctx.destination.inputs).toEqual([g.shaper]); // nothing bypasses the limiter
    expect(g.shaper.curve!.length).toBe(1025);
    expect(Math.max(...g.shaper.curve!)).toBeLessThan(1);
    expect(g.comp.ratio.value).toBeGreaterThanOrEqual(4);
    for (const b of [g.sfx, g.ambience, g.ui]) expect(b.outputs).toEqual([g.master]);
    expect(g.master.gain.value).toBe(DEFAULT_AUDIO_SETTINGS.master);
    expect(ctx.ofKind('convolver').length).toBe(2);
    for (const c of ctx.ofKind('convolver')) { expect(c.buffer!.numberOfChannels).toBe(2); expect(c.reaches(g.master)).toBe(true); }
    expect(engine.output).toBe(g.shaper);
    const phone = setup({ preset: 'phone' });                // phone shares one reverb and uses its own voice budget
    phone.engine.unlock();
    expect(phone.ctx.ofKind('convolver').length).toBe(1);
    expect(phone.engine.voiceCap).toBe(AUDIO_BUDGET.phone.voices);
  });

});

describe('one-shot voices', () => {
  it('builds the recipe graph on the right bus with exact scheduling', () => {
    const { engine, ctx, graph } = setup();
    engine.unlock();
    ctx.currentTime = 10;
    const before = ctx.nodes.length;
    expect(engine.play('ui.confirm')).toBeGreaterThanOrEqual(0); // 2 notes x (triangle + sine octave), no variation
    const t0 = 10 + SCHEDULE_LEAD;
    const src = sourcesSince(ctx, before);
    expect(src.map((s) => s.kind)).toEqual(['osc', 'osc', 'osc', 'osc']);
    expect(src.map((s) => s.type)).toEqual(['triangle', 'sine', 'triangle', 'sine']);
    expect(src[0].started).toBeCloseTo(t0, 9);
    expect(src[2].started).toBeCloseTo(t0 + 0.085, 9);             // second note
    expect(src[0].frequency.events[0]).toMatchObject({ type: 'set', time: src[0].started });
    expect(src[0].frequency.events[0].value).toBeCloseTo(659.26, 1); // E5
    expect(src[2].frequency.events[0].value).toBeCloseTo(987.77, 1); // B5
    expect(src[1].frequency.events[0].value).toBeCloseTo(659.26 * 2, 1);
    expect(src[0].stopped).toBeCloseTo(t0 + 0.004 + 0.14 + 0.01, 9);
    // envelope of the first layer: 0 -> peak (linear attack) -> -60 dB (exponential release)
    const env = src[0].outputs[0] as FakeNode;
    expect(env.kind).toBe('gain');
    expect(env.gain.events.map((e) => e.type)).toEqual(['set', 'lin', 'exp']);
    expect(env.gain.events[0]).toMatchObject({ value: 0, time: t0 });
    expect(env.gain.events[1].value).toBeCloseTo(0.22, 9);
    expect(env.gain.events[1].time).toBeCloseTo(t0 + 0.004, 9);
    expect(env.gain.events[2].value).toBeCloseTo(0.22 * 0.001, 9);
    expect(env.gain.events[2].time).toBeCloseTo(t0 + 0.144, 9);
    // routing: voice gain -> ui bus only
    const out = env.outputs[0] as FakeNode;
    expect(out.outputs).toEqual([graph().ui]);
    expect(src.every((s) => s.reaches(ctx.destination))).toBe(true);
    expect(src.every((s) => !s.reaches(graph().sfx) && !s.reaches(graph().ambience))).toBe(true);
    expect(ctx.nodes.slice(before).filter((n) => n.kind === 'panner').length).toBe(0);
    // the voice is held for exactly the whole recipe
    const d = recipeDuration(RECIPES['ui.confirm']);
    expect(engine.activeVoices).toBe(1);
    ctx.currentTime = t0 + d - 0.01;
    expect(engine.activeVoices).toBe(1);
    ctx.currentTime = t0 + d + 0.1;
    expect(engine.activeVoices).toBe(0);
  });

  it('applies gain, pitch, delay and the combo-ladder note', () => {
    const { engine, ctx } = setup();
    engine.unlock();
    let before = ctx.nodes.length;
    engine.play('ui.tick', { gain: 0.5, pitch: 2, delay: 0.25 });
    let src = sourcesSince(ctx, before);
    expect(src[0].started).toBeCloseTo(0.25, 9);
    expect(src[0].frequency.events[0].value).toBeCloseTo(3600, 6);
    const out = (src[0].outputs[0] as FakeNode).outputs[0] as FakeNode;
    expect(out.gain.value).toBeCloseTo(0.5 * (RECIPES['ui.tick'].gain ?? 1), 9); // opts.gain x recipe gain (ui.tick has no random variation)

    const freqs: number[] = [];
    for (let n = 0; n < 6; n++) {
      before = ctx.nodes.length;
      engine.play('grapple.combo', { note: n });
      src = sourcesSince(ctx, before);
      freqs.push(src[0].frequency.events[0].value);
    }
    expect(freqs[0]).toBeCloseTo(523.25, 1);
    expect(freqs[1] / freqs[0]).toBeCloseTo(Math.pow(2, 2 / 12), 6);
    expect(freqs[5] / freqs[0]).toBeCloseTo(2, 6);
    for (let i = 1; i < freqs.length; i++) expect(freqs[i]).toBeGreaterThan(freqs[i - 1]);
  });

  it('noise layers share the three noise buffers, with filters and glides scheduled', () => {
    const { engine, ctx } = setup();
    engine.unlock();
    const before = ctx.nodes.length;
    engine.play('grapple.release');
    engine.play('step.grass');
    engine.play('move.landHard');
    const bufs = ctx.nodes.slice(before).filter((n) => n.kind === 'buffer');
    expect(bufs.length).toBe(2 + 2 + 2);
    expect(new Set(bufs.map((b) => b.buffer)).size).toBe(3); // white, pink, brown: shared, not regenerated
    expect(bufs.every((b) => b.loop && b.buffer!.length === 3 * 8000)).toBe(true);
    expect(bufs.every((b) => b.stopped !== null), 'looping noise sources of a one-shot must be stopped').toBe(true);
    expect(new Set(bufs.map((b) => b.offset)).size).toBeGreaterThan(1); // random start offsets: layers are not correlated
    const f = bufs[0].outputs[0] as FakeNode;
    expect(f.kind).toBe('filter');
    expect(f.type).toBe('bandpass');
    expect(f.frequency.events.map((e) => e.type)).toEqual(['set', 'exp']); // whoosh sweeps up
    expect(f.frequency.events[1].value).toBeGreaterThan(f.frequency.events[0].value);
  });

  it('reverb sends go to the right convolver at the bus volume; dry sounds have none', () => {
    const { engine, ctx } = setup();
    engine.unlock();
    const [room, tunnel] = ctx.ofKind('convolver');
    let before = ctx.nodes.length;
    engine.play('step.tunnel');
    expect(sourcesSince(ctx, before).every((s) => s.reaches(tunnel) && !s.reaches(room))).toBe(true);
    before = ctx.nodes.length;
    engine.play('ui.fact');
    const fact = sourcesSince(ctx, before).filter((s) => s.reaches(ctx.destination)); // (the FM modulator only feeds a frequency param)
    expect(fact.length).toBe(2);
    expect(fact.every((s) => s.reaches(room) && !s.reaches(tunnel))).toBe(true);
    before = ctx.nodes.length;
    engine.play('step.concrete');
    expect(sourcesSince(ctx, before).some((s) => s.reaches(room) || s.reaches(tunnel))).toBe(false);
    engine.setVolume('ui', 0.5);                 // the send follows the bus volume at trigger time
    before = ctx.nodes.length;
    engine.play('ui.fact');
    const send = ctx.nodes.slice(before).find((n) => n.outputs.includes(room))!;
    expect(send.gain.value).toBeCloseTo(RECIPES['ui.fact'].reverb!.send * 0.5, 9);
  });

  it('is deterministic for a seed (variation + noise offsets)', () => {
    const run = (seed: number): number[] => {
      const { engine, ctx } = setup({ seed });
      engine.unlock();
      const before = ctx.nodes.length;
      for (let i = 0; i < 8; i++) engine.play('step.grass');
      return ctx.nodes.slice(before).flatMap((n) => (n.kind === 'buffer' ? [n.offset] : n.kind === 'filter' ? [n.frequency.events[0].value] : []));
    };
    expect(run(7)).toEqual(run(7));
    expect(run(7)).not.toEqual(run(8));
    const a = run(7);
    expect(new Set(a).size).toBeGreaterThan(a.length / 2); // steps are not identical to each other
  });

  it('enforces the voice cap: frees finished voices, steals the lowest priority, grains never steal', () => {
    const { engine, ctx } = setup({ preset: 'phone' });
    engine.unlock();
    const cap = engine.voiceCap;
    for (let i = 0; i < cap; i++) expect(engine.play('world.cheer')).toBeGreaterThanOrEqual(0); // long, priority 1
    expect(engine.activeVoices).toBe(cap);
    expect(engine.play('grain.birdA')).toBe(-1);            // priority 0: dropped, nobody is cut off
    expect(engine.activeVoices).toBe(cap);
    const before = ctx.nodes.length;
    expect(engine.play('ui.confirm')).toBeGreaterThanOrEqual(0); // priority 2 steals a cheer
    expect(engine.activeVoices).toBe(cap);
    expect(ctx.nodes.slice(0, before).filter((n) => n.stopped !== null && n.stopped <= 0.05).length).toBeGreaterThan(0); // victim cut with a short fade
    // a full pool of priority-2 voices cannot be stolen by a normal sound
    const e2 = setup({ preset: 'phone' });
    e2.engine.unlock();
    for (let i = 0; i < cap; i++) e2.engine.play('quest.complete');
    expect(e2.engine.play('step.grass')).toBe(-1);
    // the victim is the LOWEST priority voice, wherever it sits in the pool; grains do not even steal grains
    const e3 = setup({ preset: 'phone' });
    e3.engine.unlock();
    for (let i = 0; i < cap - 1; i++) e3.engine.play('quest.complete');
    const from = e3.ctx.nodes.length;
    e3.engine.play('world.cheer');
    const cheer = sourcesSince(e3.ctx, from);
    expect(e3.engine.play('ui.confirm')).toBeGreaterThanOrEqual(0);
    expect(cheer.every((n) => n.stopped !== null && n.stopped <= 0.05)).toBe(true);
    const e4 = setup({ preset: 'phone' });
    e4.engine.unlock();
    for (let i = 0; i < cap; i++) expect(e4.engine.play('grain.birdA')).toBeGreaterThanOrEqual(0);
    expect(e4.engine.play('grain.birdA')).toBe(-1);
    // time passes: everything ended, slots are reusable and nodes disconnected from the bus
    ctx.currentTime = 60;
    engine.update(0.016);
    expect(engine.activeVoices).toBe(0);
    expect(setupBusInputs(ctx)).toBe(0);
    for (let i = 0; i < cap; i++) expect(engine.play('ui.tick')).toBeGreaterThanOrEqual(0);
    expect(engine.play('ui.tick')).toBeGreaterThanOrEqual(0); // steals an equal-priority tick
    expect(engine.activeVoices).toBe(cap);
  });

  it('ignores loops passed to play, unknown names and bad gains', () => {
    const { engine, ctx } = setup();
    engine.unlock();
    const before = ctx.nodes.length;
    expect(engine.play('amb.rain' as never)).toBe(-1);
    expect(engine.play('nope' as never)).toBe(-1);
    expect(engine.play('ui.tick', { gain: 0 })).toBe(-1);
    expect(engine.play('ui.tick', { gain: NaN })).toBe(-1);
    expect(ctx.nodes.length).toBe(before);
    expect(engine.play('ui.tick', { pitch: NaN, delay: -5 })).toBeGreaterThanOrEqual(0); // sanitised
  });
});

function setupBusInputs(ctx: FakeContext): number {
  const master = ctx.ofKind('compressor')[0].inputs[0];
  return master.inputs.slice(0, 3).reduce((n, b) => n + b.inputs.length, 0);
}

describe('positional playback', () => {
  it('routes through an equal-power PannerNode and culls by distance', () => {
    const { engine, ctx, graph } = setup();
    engine.unlock();
    engine.setListener(100, 2, 50, 0, 0, -1);
    expect(ctx.listener.positionX.value).toBe(100);
    expect(ctx.listener.positionZ.value).toBe(50);
    expect(ctx.listener.forwardZ.value).toBe(-1);
    const before = ctx.nodes.length;
    expect(engine.playAt('sport.bbBounce', 110, 1, 50)).toBeGreaterThanOrEqual(0);
    const p = ctx.nodes.slice(before).filter((n) => n.kind === 'panner');
    expect(p.length).toBe(1);
    expect(p[0].panningModel).toBe('equalpower'); // HRTF is too expensive for the budget
    expect(p[0].distanceModel).toBe('linear');
    expect(p[0].maxDistance).toBe(RECIPES['sport.bbBounce'].maxDistance);
    expect([p[0].positionX.value, p[0].positionY.value, p[0].positionZ.value]).toEqual([110, 1, 50]);
    expect(p[0].outputs).toContain(graph().sfx);
    expect(sourcesSince(ctx, before).every((s) => s.reaches(p[0]))).toBe(true);
    // beyond maxDistance (50 m): nothing is created
    const n = ctx.nodes.length;
    expect(engine.playAt('sport.bbBounce', 100 + 51, 2, 50)).toBe(-1);
    expect(engine.playAt('sport.bbBounce', NaN, 2, 50)).toBe(-1);
    expect(ctx.nodes.length).toBe(n);
    expect(engine.playAt('sport.bbBounce', 100 + 49, 2, 50)).toBeGreaterThanOrEqual(0);
  });

  it('listener follows a camera matrix (forward = -Z column, up = Y column); non-finite input is ignored', () => {
    const { engine, ctx } = setup();
    engine.unlock();
    // camera at (5, 6, 7) looking east (+x): three.js camera looks down its local -Z, so the Z column is (-1, 0, 0)
    const e = [0, 0, -1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 5, 6, 7, 1].map((v, i) => (i === 8 ? -1 : i === 0 ? 0 : v));
    engine.setListenerFromCamera({ matrixWorld: { elements: e } });
    const l = ctx.listener;
    expect([l.positionX.value, l.positionY.value, l.positionZ.value]).toEqual([5, 6, 7]);
    expect([l.forwardX.value, l.forwardY.value, l.forwardZ.value]).toEqual([1, -0, -0]);
    expect([l.upX.value, l.upY.value, l.upZ.value]).toEqual([0, 1, 0]);
    engine.setListener(NaN, 0, 0, 0, 0, -1); // ignored
    expect(l.positionX.value).toBe(5);
    engine.setListener(1, 2, 3, 0, 0, 0);    // degenerate facing -> north
    expect(l.forwardZ.value).toBe(-1);
    engine.setListener(4, 5, 6, NaN, 0, 0, Infinity, 0, 0); // non-finite forward / up fall back to defaults
    expect([l.positionX.value, l.forwardZ.value, l.upY.value]).toEqual([4, -1, 1]);
    expect(() => engine.setListenerFromCamera({ matrixWorld: { elements: new Array(16).fill(NaN) } })).not.toThrow();
    expect(l.positionX.value).toBe(4);
  });
});

describe('loops', () => {
  it('builds continuous layers once, fades in, retunes and tears down after the fade', () => {
    const { engine, ctx, graph } = setup();
    engine.unlock();
    ctx.currentTime = 5;
    const before = ctx.nodes.length;
    const h = engine.startLoop('loop.windRush', { gain: 0.5, fade: 0.2 })!;
    expect(h).not.toBeNull();
    expect(engine.activeLoops).toBe(1);
    const src = sourcesSince(ctx, before);
    expect(src.length).toBe(2);
    expect(src.every((s) => s.kind === 'buffer' && s.started === 5 && s.stopped === null)).toBe(true);
    const out = ((src[0].outputs[0] as FakeNode).outputs[0] as FakeNode).outputs[0] as FakeNode;
    expect(out.outputs).toEqual([graph().sfx]);
    expect(out.gain.value).toBe(0);
    expect(out.gain.events).toEqual([{ type: 'target', value: 0.5, time: 5, tc: 0.2 }]);

    h.setGain(0.5);                              // unchanged: no automation spam
    expect(out.gain.events.length).toBe(1);
    h.setGain(0.9, 0.1);
    expect(out.gain.events[1]).toEqual({ type: 'target', value: 0.9, time: 5, tc: 0.1 });
    const filter = src[0].outputs[0] as FakeNode;
    h.setLayer(0, null, 1200, 0.05);
    expect(filter.frequency.events.at(-1)).toEqual({ type: 'target', value: 1200, time: 5, tc: 0.05 });
    const layerGain = (src[1].outputs[0] as FakeNode).outputs[0] as FakeNode;
    h.setLayer(1, 2, null);
    expect(layerGain.gain.events.at(-1)!.value).toBeCloseTo(2 * RECIPES['loop.windRush'].layers[1].g, 9);
    expect(() => { h.setLayer(9, 1, 1); h.setLayer(0, NaN, -5); h.setGain(NaN); }).not.toThrow();

    const nodes = ctx.nodes.length;
    for (let i = 0; i < 100; i++) { ctx.currentTime += 0.016; engine.update(0.016); }
    expect(ctx.nodes.length, 'update() with a steady loop creates no nodes').toBe(nodes);

    h.stop(0.4);
    expect(h.active).toBe(false);
    expect(out.gain.events.at(-1)).toMatchObject({ type: 'target', value: 0 });
    engine.update(0.016);
    expect(engine.activeLoops).toBe(1);          // still fading
    ctx.currentTime += 0.5;
    engine.update(0.016);
    expect(engine.activeLoops).toBe(0);
    expect(src.every((s) => s.stopped !== null)).toBe(true);
    expect(out.outputs).toEqual([]);
    h.stop(); h.setGain(1);                      // after the end: harmless
  });

  it('respects the loop budget and refuses one-shot names', () => {
    const { engine } = setup({ preset: 'phone' });
    engine.unlock();
    expect(engine.startLoop('ui.tick' as never)).toBeNull();
    const names = ['amb.rain', 'amb.wind', 'amb.crowd', 'amb.traffic', 'room.dorm', 'room.bus', 'amb.birds'] as const;
    const hs = names.map((n) => engine.startLoop(n));
    expect(hs.filter(Boolean).length).toBe(AUDIO_BUDGET.phone.loops);
    expect(hs.at(-1)).toBeNull();
  });

  it('schedules grains ahead of time, deterministically, only while audible', () => {
    const run = (seed: number): number[] => {
      const { engine, ctx } = setup({ seed, preset: 'desktop' });
      engine.unlock();
      engine.startLoop('amb.rain', { fade: 0 });
      const before = ctx.nodes.length;
      const times: number[] = [];
      for (let f = 0; f < 120; f++) { ctx.currentTime = f / 60; engine.update(1 / 60); }
      for (const n of ctx.nodes.slice(before)) if (n.kind === 'buffer' && n.started !== null) times.push(n.started);
      return times;
    };
    const a = run(11);
    expect(a).toEqual(run(11));
    expect(a).not.toEqual(run(12));
    expect(a.length).toBeGreaterThan(14);  // ~14 patters per second for 2 s (Poisson)
    expect(a.length).toBeLessThan(50);
    for (let i = 1; i < a.length; i++) expect(a[i]).toBeGreaterThanOrEqual(a[i - 1]);
    expect(a.at(-1)!).toBeLessThanOrEqual(119 / 60 + 0.2 + 1e-9); // never beyond the look-ahead horizon

    const { engine, ctx } = setup({ preset: 'desktop' });
    engine.unlock();
    const h = engine.startLoop('amb.rain', { gain: 0, fade: 0 })!;
    const before = ctx.nodes.length;
    for (let f = 0; f < 60; f++) { ctx.currentTime = f / 60; engine.update(1 / 60); }
    expect(ctx.nodes.length, 'a silent bed triggers no grains').toBe(before);
    h.setGain(1);
    ctx.currentTime = 30;                         // long hitch / tab was suspended: no backlog burst
    engine.update(1 / 60);
    expect(ctx.nodes.slice(before).filter((n) => n.kind === 'buffer').length).toBeLessThan(12);
  });

  it('phone thins out grains; teletype chatters in bursts', () => {
    const count = (preset: 'phone' | 'desktop'): number => {
      const { engine, ctx } = setup({ preset, seed: 4 });
      engine.unlock();
      engine.startLoop('amb.rain', { fade: 0 });
      const before = ctx.nodes.length;
      engine.scheduleAhead(20);
      return ctx.nodes.slice(before).filter((n) => n.kind === 'buffer').length;
    };
    expect(count('phone')).toBeLessThan(count('desktop') * 0.8);

    const ctx = new FakeContext();
    const e = new AudioEngine({ context: asCtx(ctx), storage: null, seed: 2, voices: 4096, preset: 'desktop' });
    e.startLoop('room.lab3420', { fade: 0 });
    const before = ctx.nodes.length;
    e.scheduleAhead(40);
    const tele = ctx.nodes.slice(before).filter((n) => n.kind === 'osc' && n.type === 'square').map((n) => n.started!);
    expect(tele.length).toBeGreaterThan(100);
    expect(tele.every((t) => t % 4 < 1.6 + SCHEDULE_LEAD + 1e-9)).toBe(true); // [1.6 s on, 2.4 s off]
  });

  it('positional loops exist only while the listener is in range (with hysteresis)', () => {
    const { engine, ctx } = setup();
    engine.unlock();
    engine.setListener(0, 0, 0, 0, 0, -1);
    const base = ctx.nodes.length;
    const h = engine.startLoopAt('amb.fountain', 500, 0, 0)!; // maxDistance 55
    expect(h).not.toBeNull();
    expect(ctx.nodes.length).toBe(base);                     // far away: costs nothing
    engine.update(0.016);
    expect(ctx.nodes.length).toBe(base);
    engine.setListener(460, 0, 0, 0, 0, -1);
    engine.update(0.016);
    const built = ctx.nodes.slice(base);
    expect(built.filter((n) => n.kind === 'buffer').length).toBe(2);
    const p = built.find((n) => n.kind === 'panner')!;
    expect(p.positionX.value).toBe(500);
    h.setPosition(480, 1, 2);
    expect([p.positionX.value, p.positionY.value, p.positionZ.value]).toEqual([480, 1, 2]);
    engine.setListener(480 - 60, 0, 0, 0, 0, -1);            // 60 m: outside 55 but inside the 15% hysteresis
    engine.update(0.016);
    expect(built.filter((n) => n.kind === 'buffer').every((s) => s.stopped === null)).toBe(true);
    engine.setListener(0, 0, 0, 0, 0, -1);
    engine.update(0.016);
    expect(built.filter((n) => n.kind === 'buffer').every((s) => s.stopped !== null)).toBe(true);
    expect(p.outputs).toEqual([]);
    expect(engine.activeLoops).toBe(0);                      // no nodes: nothing counted against the budget
    expect(engine.registeredLoops).toBe(1);                  // the handle stays valid
  });
});

describe('volumes, mute, persistence', () => {
  it('sanitises stored settings and survives corrupt, missing and throwing storage', () => {
    expect(sanitizeAudioSettings(null)).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(sanitizeAudioSettings('x')).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(sanitizeAudioSettings({ master: 2, sfx: -1, ambience: NaN, ui: '0.5', muted: 'yes' })).toEqual({ master: 1, sfx: 0, ambience: 0.7, ui: 0.8, muted: false });
    expect(sanitizeAudioSettings({ master: 0.25, muted: true })).toMatchObject({ master: 0.25, muted: true });
    const store = new MemoryStore();
    store.data.set(AUDIO_STORAGE_KEY, '{not json');
    expect(setup({ store }).engine.getSettings()).toEqual(DEFAULT_AUDIO_SETTINGS);
    const hostile = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceeded'); } };
    let e!: AudioEngine;
    expect(() => { e = new AudioEngine({ storage: hostile }); e.setVolume('sfx', 0.3); e.setMuted(true); }).not.toThrow();
    expect(e.getVolume('sfx')).toBe(0.3);
  });

  it('persists and broadcasts every real change and restores it in a new engine', () => {
    const store = new MemoryStore();
    const a = setup({ store });
    const seen: number[] = [];
    const off = a.engine.onChange((s) => seen.push(s.master));
    expect(store.writes).toBe(0);
    a.engine.setVolume('master', 0.4);
    a.engine.setVolume('ambience', 0.1);
    a.engine.setVolume('ui', 7);       // clamped
    a.engine.setMuted(true);
    expect(store.writes).toBe(4);
    a.engine.setVolume('master', 0.4); // unchanged: no write
    a.engine.setMuted(true);
    a.engine.setVolume('bogus' as never, 1);
    expect(store.writes).toBe(4);
    expect(seen).toEqual([0.4, 0.4, 0.4, 0.4]);       // subscribers (the settings widget) hear every real change
    off();
    a.engine.setVolume('sfx', 1);
    expect(seen.length).toBe(4);
    expect(JSON.parse(store.getItem(AUDIO_STORAGE_KEY)!)).toEqual({ master: 0.4, sfx: 1, ambience: 0.1, ui: 1, muted: true });

    const b = setup({ store });
    expect(b.engine.getSettings()).toEqual({ master: 0.4, sfx: 1, ambience: 0.1, ui: 1, muted: true });
    b.engine.unlock();                 // settings chosen before the context existed apply to the new graph
    expect(b.graph().master.gain.value).toBe(0);
    expect(b.graph().ambience.gain.value).toBe(0.1);
  });

  it('mute zeroes the master gain, unmute restores the volume; bus volumes hit their own gain, clamp and ignore non-finite', () => {
    const { engine, graph } = setup();
    engine.unlock();
    const g = graph();
    engine.setMuted(true);
    expect(g.master.gain.last).toBe(0);
    engine.setVolume('master', 0.6);   // while muted: remembered, still silent
    expect(g.master.gain.last).toBe(0);
    engine.setMuted(false);
    expect(g.master.gain.last).toBe(0.6);
    engine.setVolume('sfx', 0.25);
    expect(g.sfx.gain.last).toBe(0.25);
    expect(g.ui.gain.last).toBe(0.8);
    engine.setVolume('ui', 0);
    expect(g.ui.gain.last).toBe(0);
    engine.setVolume('sfx', NaN); engine.setVolume('sfx', Infinity); // ignored
    expect(engine.getVolume('sfx')).toBe(0.25);
    engine.setVolume('sfx', -7);
    expect(engine.getVolume('sfx')).toBe(0);
  });
});

describe('suspend / resume / dispose', () => {
  it('suspends on request and resumes only when not hidden', () => {
    const { engine, ctx } = setup();
    engine.unlock();
    engine.suspend();
    expect(ctx.calls).toEqual(['resume', 'suspend']);
    engine.unlock();                    // a gesture in a hidden tab must not restart audio
    expect(ctx.calls).toEqual(['resume', 'suspend']);
    engine.resume();
    expect(ctx.calls).toEqual(['resume', 'suspend', 'resume']);
    engine.resume();                    // already running
    expect(ctx.calls.length).toBe(3);
  });

  it('dispose stops everything, disconnects the graph and closes its own context', () => {
    const { engine, ctx } = setup();
    engine.unlock();
    engine.play('world.cheer');
    engine.startLoop('amb.rain');
    const target = new EventTarget();
    engine.installUnlock(target);
    engine.dispose();
    expect(ctx.calls.at(-1)).toBe('close');
    expect(ctx.nodes.filter((n) => n.started !== null).every((n) => n.stopped !== null)).toBe(true);
    expect(ctx.destination.inputs).toEqual([]);
    expect(engine.available).toBe(false);
    expect(engine.play('ui.tick')).toBe(-1);
    expect(engine.unlock()).toBe(false);
    expect(() => { target.dispatchEvent(new Event('pointerdown')); engine.update(0.1); engine.dispose(); }).not.toThrow();
  });
});

// ---- failure modes and budgets (the strict fake throws like real WebAudio on non-finite values and negative times)
function live(preset: 'phone' | 'laptop' | 'desktop' = 'laptop', seed = 3) {
  const ctx = new FakeContext();
  const engine = new AudioEngine({ preset, storage: null, seed, contextFactory: () => asCtx(ctx) });
  engine.unlock();
  return { ctx, engine };
}
const outdoorState = (over: Partial<AmbienceState> = {}): AmbienceState => ({
  zone: 'ucla', indoor: null, timeOfDay: 40, weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 3 },
  nearWater: Infinity, speed: 0, heightAboveGround: 0, crowd: 0, ...over,
});

describe('failure modes and budgets', () => {
  it('a NaN reaching a voice or a loop never throws into the game and never leaks a slot; a stopped handle is inert', () => {
    const { ctx, engine } = live();
    expect(() => { engine.play('grapple.attach', { gain: NaN, pitch: NaN, note: NaN, delay: NaN }); engine.playAt('ui.fact', NaN, NaN, NaN, { gain: NaN }); }).not.toThrow();
    expect(engine.play('ui.tick', { delay: 1e12 })).toBeGreaterThanOrEqual(0);    // an absurd delay is clamped
    ctx.currentTime += 120; engine.update(1);
    expect(engine.activeVoices).toBe(0);
    const bad = engine.startLoop('amb.wind', { gain: NaN, fade: NaN })!;
    expect(() => { bad.setGain(NaN, NaN); bad.setLayer(99, 1, 1); bad.setPosition(NaN, NaN, NaN); bad.stop(NaN); }).not.toThrow();
    ctx.currentTime += 31; engine.update(0.016);
    expect(engine.registeredLoops).toBe(0);              // a NaN stop time would have leaked it for ever
    const h = engine.startLoop('amb.rain', { fade: 0 })!;
    h.stop(0.2);
    const out = ctx.nodes.filter((n) => n.kind === 'gain').filter((n) => n.gain.events.some((ev) => ev.type === 'target' && ev.value === 0)).pop()!;
    const before = out.gain.events.length;
    h.setGain(1, 0.1); h.setLayer(0, 2, 500);
    expect(out.gain.events.length).toBe(before);         // setGain after stop() does not bring it back
    expect(h.active).toBe(false);
  });

  it('a context that breaks mid-game is swallowed (warned once), and the engine recovers', () => {
    const { ctx, engine } = live();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    ctx.broken = true;
    expect(engine.play('ui.confirm')).toBe(-1);
    expect(engine.playAt('sport.batCrack', 0, 0, 0)).toBe(-1);
    expect(engine.startLoop('amb.rain')).toBeNull();
    expect(engine.startLoopAt('amb.fountain', 0, 0, 0)).not.toBeNull(); // registered, just not built
    expect(() => engine.update(0.016)).not.toThrow();
    expect(engine.activeVoices).toBe(0);
    expect(engine.activeLoops).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    ctx.broken = false;
    expect(engine.play('ui.confirm')).toBeGreaterThanOrEqual(0);
    engine.update(0.016);
    expect(engine.activeLoops).toBe(1); // the emitter builds once the context works again
    warn.mockRestore();
  });

  it('everything is inert after dispose', () => {
    const ctx = new FakeContext();
    const kit = createAudio({ storage: null, contextFactory: () => asCtx(ctx) });
    kit.engine.unlock();
    const h = kit.engine.startLoop('amb.rain')!;
    const s = outdoorState();
    kit.director.update(s, 0.016);
    kit.dispose(); kit.dispose();
    const n = ctx.nodes.length;
    expect(() => {
      h.setGain(1); h.setLayer(0, 1, 100); h.setPosition(1, 2, 3); h.stop();
      kit.engine.play('ui.tick'); kit.engine.playAt('ui.tick', 0, 0, 0); kit.engine.update(0.016);
      kit.engine.setListener(0, 0, 0, 0, 0, -1); kit.engine.setVolume('master', 0.3); kit.engine.setMuted(true);
      kit.director.update(s, 0.016); kit.wind.setSpeed(40); kit.footsteps.step('grass'); kit.engine.unlock();
    }).not.toThrow();
    expect(ctx.nodes.length).toBe(n);
    expect(kit.engine.unlocked).toBe(false);
  });

  it('every one-shot and loop builds on every preset without tripping the strict fake', () => {
    for (const preset of ['phone', 'laptop', 'desktop'] as const) {
      const { ctx, engine } = live(preset);
      for (const n of ONE_SHOT_NAMES) { engine.play(n, { pitch: 0.5 }); engine.play(n, { pitch: 3 }); ctx.currentTime += 10; engine.update(10); }
      for (const n of LOOP_NAMES) { const h = engine.startLoop(n, { fade: 0 }); expect(h).not.toBeNull(); engine.scheduleAhead(2); h!.stop(0); ctx.currentTime += 1; engine.update(1); }
      expect(engine.activeLoops).toBe(0);
      engine.dispose();
    }
  });

  it('positional emitters: any number can be registered, only in-range ones use the budget', () => {
    const { ctx, engine } = live('phone');
    engine.setListener(0, 0, 0, 0, 0, -1);
    const base = ctx.nodes.length;
    const handles = [];
    for (let i = 0; i < 40; i++) handles.push(engine.startLoopAt('amb.sprinkler', 200 + i * 40, 0, 0)); // maxDistance 35
    expect(handles.every((h) => h !== null)).toBe(true);
    expect(ctx.nodes.length).toBe(base);
    expect(engine.activeLoops).toBe(0);
    for (let x = 0; x <= 1900; x += 5) { engine.setListener(x, 0, 0, 0, 0, -1); engine.update(0.016); expect(engine.activeLoops).toBeLessThanOrEqual(3); }
    expect(engine.activeLoops).toBe(0);
    // twenty emitters on one spot: capped by the budget, the rest wait
    for (let i = 0; i < 20; i++) engine.startLoopAt('amb.lampHum', 5000, 0, 0);
    engine.setListener(5000, 0, 0, 0, 0, -1); engine.update(0.016);
    expect(engine.activeLoops).toBe(AUDIO_BUDGET.phone.loops);
    expect(engine.registeredLoops).toBe(60);
  });

  it('voice count never exceeds the cap during a long chaotic session, and nothing leaks', () => {
    for (const preset of ['phone'] as const) {
      const { ctx, engine } = live(preset, 99);
      const director = new AmbienceDirector(engine, { seed: 5 });
      const steps = new Footsteps(engine); steps.wetness = 0.8;
      const wind = new Wind(engine);
      const s = outdoorState({ weather: { condition: 'thunderstorm', precipMmH: 12, windSpeedMs: 14 }, crowd: 0.9, nearWater: 6, timeOfDay: -2, edgeDistance: 10 });
      const kinds = [null, 'classroom', 'tunnel', 'lab3420', 'dining', null, 'bus'] as const;
      let maxV = 0, maxL = 0;
      for (let f = 0; f < 6000; f++) {
        const dt = f % 97 === 0 ? 0.5 : 1 / 60;
        ctx.currentTime += dt;
        s.indoor = kinds[Math.floor(f / 400) % kinds.length];
        s.speed = 20 + 20 * Math.sin(f / 50);
        engine.update(dt); director.update(s, dt); wind.setSpeed(s.speed); steps.update(dt, 6, true, 'tunnel');
        if (f % 7 === 0) engine.play(ONE_SHOT_NAMES[f % ONE_SHOT_NAMES.length]);
        if (f % 11 === 0) engine.playAt('sport.batCrack', 3, 0, 3);
        maxV = Math.max(maxV, engine.activeVoices); maxL = Math.max(maxL, engine.activeLoops);
      }
      expect(maxV).toBeLessThanOrEqual(engine.voiceCap);
      expect(maxL).toBeLessThanOrEqual(AUDIO_BUDGET[preset].loops + 1); // + the reserved wind rush
      director.stop(0); wind.stop();
      ctx.currentTime += 60; engine.update(1);
      expect(engine.activeVoices).toBe(0);
      expect(engine.registeredLoops).toBe(0);
      // nothing but the master graph is still connected to the buses
      const connected = ctx.nodes.filter((n) => n.reaches(ctx.destination));
      expect(connected.length).toBe(preset === 'phone' ? 8 : 9); // master, compressor, limiter, 3 buses, reverb return, convolver(s)
    }
  });
});
