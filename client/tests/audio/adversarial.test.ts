// Adversarial edge cases: hostile inputs must never throw (real WebAudio throws on non-finite values
// and negative times — the strict fake does too), budgets must hold, long runs must stay bounded.
import { describe, expect, it, vi } from 'vitest';
import { AUDIO_BUDGET, AudioEngine } from '../../src/audio/engine.ts';
import { AmbienceDirector, BEDS, ambienceTargets, type AmbienceState } from '../../src/audio/director.ts';
import { Footsteps, stepInterval } from '../../src/audio/footsteps.ts';
import { Wind, windCutoff, windGain, windHiss } from '../../src/audio/wind.ts';
import { ONE_SHOT_NAMES, LOOP_NAMES, comboSemitones, envelopeValue, landingFor, type OneShotName } from '../../src/audio/recipes.ts';
import { createAudio } from '../../src/audio/index.ts';
import { FakeContext, asCtx } from './fakeAudio.ts';

const BAD = [NaN, Infinity, -Infinity, -1, 0, 1e-60, 1e60, Number.MAX_VALUE, -Number.MAX_VALUE];

function setup(preset: 'phone' | 'laptop' | 'desktop' = 'laptop', seed = 3) {
  const ctx = new FakeContext();
  const engine = new AudioEngine({ preset, storage: null, seed, contextFactory: () => asCtx(ctx) });
  engine.unlock();
  return { ctx, engine };
}
const outdoor = (over: Partial<AmbienceState> = {}): AmbienceState => ({
  zone: 'ucla', indoor: null, timeOfDay: 40, weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 3 },
  nearWater: Infinity, speed: 0, heightAboveGround: 0, crowd: 0, ...over,
});

describe('hostile inputs never throw (strict fake = real WebAudio argument checks)', () => {
  it('play / playAt with every bad gain, pitch, note, delay and position', () => {
    const { ctx, engine } = setup();
    for (const name of ['grapple.attach', 'ui.fact', 'step.tunnel', 'grapple.combo', 'world.thunder'] as OneShotName[]) {
      for (const v of BAD) {
        expect(() => engine.play(name, { gain: v })).not.toThrow();
        expect(() => engine.play(name, { pitch: v })).not.toThrow();
        expect(() => engine.play(name, { note: v })).not.toThrow();
        expect(() => engine.play(name, { delay: v })).not.toThrow();
        expect(() => engine.playAt(name, v, 0, 0)).not.toThrow();
        expect(() => engine.playAt(name, 0, v, v, { gain: v, pitch: v, delay: v })).not.toThrow();
        ctx.currentTime += 5; engine.update(5);
      }
    }
    // everything that was started has finite, non-negative times and every voice ends
    for (const n of ctx.nodes) if (n.started !== null) { expect(Number.isFinite(n.started)).toBe(true); expect(n.started).toBeGreaterThanOrEqual(0); }
    ctx.currentTime += 120; engine.update(1);
    expect(engine.activeVoices).toBe(0);
  });

  it('an absurd delay is clamped, so the slot is not held forever', () => {
    const { ctx, engine } = setup();
    expect(engine.play('ui.tick', { delay: 1e12 })).toBeGreaterThanOrEqual(0);
    expect(engine.activeVoices).toBe(1);
    ctx.currentTime += 61; engine.update(1);
    expect(engine.activeVoices).toBe(0);
  });

  it('listener: non-finite position is ignored, bad forward / up fall back to defaults', () => {
    const { ctx, engine } = setup();
    engine.setListener(1, 2, 3, 0, 0, -1);
    for (const v of [NaN, Infinity, -Infinity]) {
      expect(() => engine.setListener(v, 0, 0, 0, 0, -1)).not.toThrow();
      expect(() => engine.setListener(0, 0, 0, v, v, v, v, v, v)).not.toThrow();
      expect(() => engine.setListenerFromCamera({ matrixWorld: { elements: new Array(16).fill(v) } })).not.toThrow();
    }
    engine.setListener(Infinity, 0, 0, 0, 0, -1);
    expect(ctx.listener.positionX.value).toBe(0); // last finite one (0,0,0), not Infinity
    engine.setListener(4, 5, 6, NaN, 0, 0, 0, 0, 0);
    const l = ctx.listener;
    expect([l.positionX.value, l.forwardZ.value, l.upY.value]).toEqual([4, -1, 1]);
  });

  it('loops: bad gain / fade / time constants / positions / layer indices', () => {
    const { ctx, engine } = setup('desktop');
    for (const v of BAD) {
      const h = engine.startLoop('amb.wind', { gain: v, fade: v });
      expect(h).not.toBeNull();
      expect(() => { h!.setGain(v, v); h!.setLayer(0, v, v, v); h!.setLayer(99, 1, 1); h!.setLayer(-1, 1, 1); h!.setPosition(v, v, v); }).not.toThrow();
      expect(() => h!.stop(v)).not.toThrow();
      const p = engine.startLoopAt('amb.fountain', v, v, v, { gain: v, fade: v });
      expect(() => { p?.setPosition(v, 0, 0); p?.setGain(v, v); p?.stop(v); }).not.toThrow();
      ctx.currentTime += 31; engine.update(0.016);
    }
    // every stopped loop was really removed (a NaN stop time would have leaked it forever)
    expect(engine.registeredLoops).toBe(0);
    expect(engine.activeLoops).toBe(0);
  });

  it('a stopped handle is inert', () => {
    const { ctx, engine } = setup();
    const h = engine.startLoop('amb.rain', { fade: 0 })!;
    h.stop(0.2);
    const out = ctx.nodes.filter((n) => n.kind === 'gain').find((n) => n.gain.events.some((e) => e.type === 'target' && e.value === 0))!;
    const before = out.gain.events.length;
    h.setGain(1, 0.1); h.setLayer(0, 2, 500);
    expect(out.gain.events.length).toBe(before); // setGain after stop() must not bring it back
    expect(h.active).toBe(false);
  });

  it('volumes: NaN / Infinity are ignored, out-of-range clamps', () => {
    const { engine } = setup();
    engine.setVolume('sfx', 0.4);
    engine.setVolume('sfx', NaN); engine.setVolume('sfx', Infinity);
    expect(engine.getVolume('sfx')).toBe(0.4);
    engine.setVolume('sfx', 7); expect(engine.getVolume('sfx')).toBe(1);
    engine.setVolume('sfx', -7); expect(engine.getVolume('sfx')).toBe(0);
    expect(() => engine.setVolume('music' as never, 1)).not.toThrow();
  });

  it('update / scheduleAhead with degenerate dt', () => {
    const { engine } = setup();
    engine.startLoop('amb.rain', { fade: 0 });
    for (const v of BAD) expect(() => { engine.update(v); engine.scheduleAhead(v); }).not.toThrow();
    expect(engine.activeVoices).toBeLessThanOrEqual(engine.voiceCap);
  });

  it('a context that breaks mid-game is swallowed (warned once), and the engine recovers', () => {
    const { ctx, engine } = setup();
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
    const s = outdoor();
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
});

describe('budgets', () => {
  it('every one-shot and loop builds on every preset without tripping the strict fake', () => {
    for (const preset of ['phone', 'laptop', 'desktop'] as const) {
      const { ctx, engine } = setup(preset);
      for (const n of ONE_SHOT_NAMES) { engine.play(n, { pitch: 0.5 }); engine.play(n, { pitch: 3 }); ctx.currentTime += 10; engine.update(10); }
      for (const n of LOOP_NAMES) { const h = engine.startLoop(n, { fade: 0 }); expect(h).not.toBeNull(); engine.scheduleAhead(2); h!.stop(0); ctx.currentTime += 1; engine.update(1); }
      expect(engine.activeLoops).toBe(0);
      engine.dispose();
    }
  });

  it('the wind rush always gets a loop, even when ambience used the whole budget', () => {
    const { engine } = setup('phone');
    const n = AUDIO_BUDGET.phone.loops;
    for (let i = 0; i < n; i++) expect(engine.startLoop(LOOP_NAMES[i + 1])).not.toBeNull();
    expect(engine.startLoop('amb.crowd')).toBeNull();
    const wind = new Wind(engine);
    wind.setSpeed(40);
    expect(engine.activeLoops).toBe(n + 1);
  });

  it('positional emitters: any number can be registered, only in-range ones use the budget', () => {
    const { ctx, engine } = setup('phone');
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
    for (const preset of ['phone', 'desktop'] as const) {
      const { ctx, engine } = setup(preset, 99);
      const director = new AmbienceDirector(engine, { seed: 5 });
      const steps = new Footsteps(engine); steps.wetness = 0.8;
      const wind = new Wind(engine);
      const s = outdoor({ weather: { condition: 'thunderstorm', precipMmH: 12, windSpeedMs: 14 }, crowd: 0.9, nearWater: 6, timeOfDay: -2, edgeDistance: 10 });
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
      const live = ctx.nodes.filter((n) => n.reaches(ctx.destination));
      expect(live.length).toBe(preset === 'phone' ? 8 : 9); // master, compressor, limiter, 3 buses, reverb return, convolver(s)
    }
  });
});

describe('director edge cases', () => {
  it('phone: entering a room with a full loop budget starts the room tone within half a second', () => {
    const { ctx, engine } = setup('phone');
    const d = new AmbienceDirector(engine, { seed: 1 });
    const s = outdoor({ timeOfDay: 0, weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 10 }, nearWater: 5, crowd: 0.8, edgeDistance: 5 });
    const tick = (n: number): void => { for (let i = 0; i < n; i++) { ctx.currentTime += 1 / 30; engine.update(1 / 30); d.update(s, 1 / 30); } };
    tick(60);
    expect(engine.activeLoops).toBe(AUDIO_BUDGET.phone.loops); // saturated outdoors
    s.indoor = 'classroom';
    tick(15); // 0.5 s
    expect(d.playing('room.classroom')).toBe(true);
    tick(200);
    expect(BEDS.filter((b) => d.playing(b))).toEqual(['room.classroom']);
  });

  it('garbage state objects: no throw, targets finite in 0..1', () => {
    const { engine } = setup();
    const d = new AmbienceDirector(engine);
    const out = new Float32Array(BEDS.length);
    const garbage: unknown[] = [
      {}, { weather: null }, { indoor: 'spaceship', weather: {} }, { zone: 5, timeOfDay: 'noon', weather: { condition: 7, precipMmH: 'x', windSpeedMs: null } },
      ...BAD.map((v) => ({ zone: 'ucla', indoor: null, timeOfDay: v, weather: { condition: 'rain', precipMmH: v, windSpeedMs: v }, nearWater: v, speed: v, heightAboveGround: v, crowd: v, edgeDistance: v })),
    ];
    for (const g of garbage) {
      expect(() => ambienceTargets(g as AmbienceState, out)).not.toThrow();
      for (const v of out) { expect(Number.isFinite(v)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      for (const dt of BAD) expect(() => d.update(g as AmbienceState, dt)).not.toThrow();
    }
  });

  it('zero / huge / negative dt never fire event storms', () => {
    const { ctx, engine } = setup();
    const play = vi.spyOn(engine, 'play');
    const d = new AmbienceDirector(engine, { seed: 2 });
    const s = outdoor({ weather: { condition: 'thunderstorm', precipMmH: 10, windSpeedMs: 5 }, crowd: 1 });
    for (let i = 0; i < 2000; i++) { ctx.currentTime += 0.001; d.update(s, [0, -1, 1e9, NaN, Infinity][i % 5]); }
    expect(play).not.toHaveBeenCalled();
    for (let i = 0; i < 600; i++) { ctx.currentTime += 0.1; engine.update(0.1); d.update(s, 0.1); } // one minute
    const thunder = play.mock.calls.filter((c) => c[0] === 'world.thunder').length;
    const cheer = play.mock.calls.filter((c) => c[0] === 'world.cheer').length;
    expect(thunder).toBeGreaterThanOrEqual(1); expect(thunder).toBeLessThanOrEqual(8);
    expect(cheer).toBeGreaterThanOrEqual(2); expect(cheer).toBeLessThanOrEqual(8);
  });

  it('is deterministic for a seed across two full runs', () => {
    const run = (): string => {
      const { ctx, engine } = setup('laptop', 42);
      const d = new AmbienceDirector(engine, { seed: 9 });
      const s = outdoor({ weather: { condition: 'thunderstorm', precipMmH: 8, windSpeedMs: 9 }, crowd: 0.7 });
      for (let i = 0; i < 1200; i++) { ctx.currentTime += 1 / 30; engine.update(1 / 30); d.update(s, 1 / 30); if (i === 600) s.indoor = 'tunnel'; }
      return ctx.nodes.map((n) => `${n.kind}:${n.started ?? ''}:${n.offset}`).join('|');
    };
    expect(run()).toBe(run());
  });
});

describe('pure helpers, degenerate inputs', () => {
  it('curves are finite and bounded for anything', () => {
    for (const v of BAD) {
      for (const f of [windGain, windHiss, windCutoff]) expect(Number.isFinite(f(v))).toBe(true);
      expect(windGain(v)).toBeLessThanOrEqual(1);
      const iv = stepInterval(v); expect(iv === Infinity || (iv >= 0.22 && iv <= 0.75)).toBe(true);
      expect(Number.isInteger(comboSemitones(v))).toBe(true);
      const l = landingFor(v, { name: 'move.landSoft', gain: 0 }); expect(l.gain).toBeGreaterThan(0); expect(l.gain).toBeLessThanOrEqual(1.2);
      expect(Number.isFinite(envelopeValue({ a: 0.01, r: 0.1 }, 1, v))).toBe(true);
    }
    expect(envelopeValue({ a: 0, r: 0.1 }, 1, 0)).toBe(1); // zero attack: no 0/0
  });

  it('footsteps: bad speed / dt / intensity / surface never throw or spam', () => {
    const { engine } = setup();
    const play = vi.spyOn(engine, 'play');
    const f = new Footsteps(engine);
    for (const v of BAD) { f.update(v, 5, true, 'grass'); f.update(0.016, v, true, 'grass'); f.step('lava' as never, v); f.wetness = v; f.step('wood', 1); }
    expect(play.mock.calls.length).toBeLessThan(60);
    play.mockClear();
    for (let i = 0; i < 100; i++) f.update(1e6, 50, true, 'concrete'); // dt is clamped: at most one step per call
    expect(play.mock.calls.length).toBeLessThanOrEqual(200);
    play.mockClear();
    for (let i = 0; i < 600; i++) f.update(1 / 60, 4, true, 'concrete'); // 10 s of walking at 4 m/s
    const expected = 10 / stepInterval(4);
    expect(Math.abs(play.mock.calls.length - expected)).toBeLessThanOrEqual(1);
  });
});
