import { describe, expect, it, vi } from 'vitest';
import { AmbienceDirector, BEDS, BED_INDEX, ambienceTargets, dayness, distanceToBounds, rainAmount, type AmbienceState, type BedName } from '../../src/audio/director.ts';
import { AUDIO_BUDGET, AudioEngine } from '../../src/audio/engine.ts';
import { LOOP_NAMES } from '../../src/audio/recipes.ts';
import { Footsteps } from '../../src/audio/footsteps.ts';
import { Wind, windCutoff } from '../../src/audio/wind.ts';
import { FakeContext, asCtx } from './fakeAudio.ts';

const base = (over: Partial<AmbienceState> = {}): AmbienceState => ({
  zone: 'ucla', indoor: null, timeOfDay: 40, weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 2 },
  nearWater: Infinity, speed: 0, heightAboveGround: 0, crowd: 0, ...over,
});
const T = (s: AmbienceState): Record<BedName, number> => {
  const out = ambienceTargets(s, new Float32Array(BEDS.length));
  return Object.fromEntries(BEDS.map((b, i) => [b, out[i]])) as Record<BedName, number>;
};
const rooms = BEDS.filter((b) => b.startsWith('room.'));

describe('ambienceTargets (pure state machine)', () => {
  it('day/night: birds by day, crickets by night, a monotonic dusk cross-fade, faint traffic, nothing else', () => {
    const t = T(base());
    expect(t['amb.birds']).toBeGreaterThan(0.8);
    for (const b of ['amb.crickets', 'amb.rain', 'amb.rainRoof', 'amb.crowd', 'amb.fountain', ...rooms] as BedName[]) expect(t[b], b).toBe(0);
    expect(t['amb.traffic']).toBeGreaterThan(0);    // faint city bed everywhere
    expect(t['amb.traffic']).toBeLessThan(0.1);
    const night = T(base({ timeOfDay: -20 }));
    expect(night['amb.birds']).toBe(0);
    expect(night['amb.crickets']).toBeGreaterThan(0.9);
    let pb = Infinity, pc = -1;
    for (let el = 12; el >= -12; el -= 0.5) {
      const d = T(base({ timeOfDay: el }));
      expect(d['amb.birds']).toBeLessThanOrEqual(pb + 1e-6);
      expect(d['amb.crickets']).toBeGreaterThanOrEqual(pc - 1e-6);
      pb = d['amb.birds']; pc = d['amb.crickets'];
    }
    const mid = T(base({ timeOfDay: -2 }));
    expect(mid['amb.birds']).toBeGreaterThan(0.05);  // both audible in twilight
    expect(mid['amb.crickets']).toBeGreaterThan(0.05);
    expect(dayness(-6)).toBe(0); expect(dayness(6)).toBe(1); expect(dayness(NaN)).toBe(1);
  });

  it('weather: rain replaces birds/crickets and scales with intensity, roofs indoors (not tunnels); wind follows speed and height', () => {
    const light = T(base({ weather: { condition: 'rain', precipMmH: 1, windSpeedMs: 2 } }));
    const heavy = T(base({ weather: { condition: 'rain', precipMmH: 9, windSpeedMs: 2 } }));
    expect(heavy['amb.birds']).toBe(0);
    expect(light['amb.birds']).toBeLessThan(0.1);
    expect(light['amb.rain']).toBeGreaterThan(0.2);
    expect(heavy['amb.rain']).toBeGreaterThan(0.9);
    expect(T(base({ timeOfDay: -20, weather: { condition: 'rain', precipMmH: 9, windSpeedMs: 0 } }))['amb.crickets']).toBe(0);
    expect(T(base({ weather: { condition: 'drizzle', precipMmH: 0, windSpeedMs: 0 } }))['amb.rain']).toBeCloseTo(0.15, 6);
    expect(T(base({ weather: { condition: 'cloudy', precipMmH: 0, windSpeedMs: 0 } }))['amb.rain']).toBe(0);
    let prev = 0;
    for (let p = 0; p <= 30; p += 0.5) { const r = rainAmount('rain', p); expect(r).toBeGreaterThanOrEqual(prev); expect(r).toBeLessThanOrEqual(1); prev = r; }
    expect(rainAmount('rain', NaN)).toBe(0.3);
    expect(rainAmount('clear', -4)).toBe(0);

    const storm = { condition: 'thunderstorm', precipMmH: 12, windSpeedMs: 9 };
    const cls = T(base({ indoor: 'classroom', weather: storm }));
    expect(cls['amb.rainRoof']).toBeCloseTo(0.7, 6);
    expect(cls['amb.rain']).toBe(0);
    expect(T(base({ indoor: 'bus', weather: storm }))['amb.rainRoof']).toBeCloseTo(0.9, 6);
    expect(T(base({ indoor: 'tunnel', weather: storm }))['amb.rainRoof']).toBe(0);
    expect(T(base({ weather: storm }))['amb.rainRoof']).toBe(0);

    const w = (ms: number | null, h = 0): number => T(base({ weather: { condition: 'clear', precipMmH: 0, windSpeedMs: ms }, heightAboveGround: h }))['amb.wind'];
    expect(w(0)).toBe(0);
    expect(w(null)).toBe(0);
    expect(w(5)).toBeGreaterThan(0.05);
    expect(w(12)).toBeGreaterThan(w(5));
    expect(w(40)).toBe(w(15));
    expect(w(8, 50)).toBeGreaterThan(w(8, 0));
    expect(T(base({ weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 15 } }))['amb.birds']).toBeLessThan(T(base())['amb.birds']);
  });

  it('every interior plays exactly its own room tone and nothing from outside', () => {
    const map = { classroom: 'room.classroom', corridor: 'room.corridor', dorm: 'room.dorm', dining: 'room.dining', lab3420: 'room.lab3420', tunnel: 'room.tunnel', bus: 'room.bus' } as const;
    for (const [kind, bed] of Object.entries(map) as Array<[keyof typeof map, BedName]>) {
      const t = T(base({ indoor: kind, crowd: 1, nearWater: 1, edgeDistance: 0, weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 15 } }));
      for (const b of BEDS) expect(t[b], `${kind}: ${b}`).toBe(b === bed ? 1 : 0);
    }
  });

  it('location beds: fountain variant by distance, traffic near the edge, stadium crowd; speed and height thin the ground beds', () => {
    expect(T(base({ nearWater: 3 }))['amb.fountain']).toBe(1);
    expect(T(base({ nearWater: 20 }))['amb.fountain']).toBeGreaterThan(T(base({ nearWater: 40 }))['amb.fountain']);
    expect(T(base({ nearWater: 60 }))['amb.fountain']).toBe(0);
    const inv = T(base({ nearWater: 3, waterKind: 'inverted' }));
    expect(inv['amb.fountainInverted']).toBe(1);
    expect(inv['amb.fountain']).toBe(0);

    const far = T(base({ edgeDistance: 400 }))['amb.traffic'];
    const near = T(base({ edgeDistance: 10 }))['amb.traffic'];
    expect(near).toBeGreaterThan(far * 5);
    expect(T(base({ edgeDistance: 10, timeOfDay: -30 }))['amb.traffic']).toBeLessThan(near);
    expect(distanceToBounds(0, 0, 737, 884)).toBe(737);
    expect(distanceToBounds(-700, 100, 737, 884)).toBe(37);
    expect(distanceToBounds(0, 880, 737, 884)).toBe(4);
    expect(distanceToBounds(900, 0, 737, 884)).toBe(0);
    const game = T(base({ zone: 'rosebowl', crowd: 0.8 }));
    expect(game['amb.crowd']).toBeCloseTo(0.8, 6);
    expect(game['amb.birds']).toBeLessThan(T(base())['amb.birds']);
    expect(T(base({ crowd: 7 }))['amb.crowd']).toBe(1);

    const still = T(base({ nearWater: 3 })), fast = T(base({ nearWater: 3, speed: 45 })), high = T(base({ heightAboveGround: 80 }));
    expect(fast['amb.birds']).toBeLessThan(still['amb.birds']);
    expect(fast['amb.fountain']).toBeLessThan(still['amb.fountain']);
    expect(fast['amb.birds']).toBeGreaterThan(0.3);
    expect(high['amb.birds']).toBeLessThan(still['amb.birds'] * 0.5);
  });
});

function live(seed = 5) {
  const ctx = new FakeContext();
  const engine = new AudioEngine({ context: asCtx(ctx), storage: null, seed, preset: 'desktop' });
  const director = new AmbienceDirector(engine, { seed });
  const run = (s: AmbienceState, seconds: number, dt = 0.05): void => {
    for (let t = 0; t < seconds - 1e-9; t += dt) { ctx.currentTime += dt; director.update(s, dt); engine.update(dt); }
  };
  return { ctx, engine, director, run };
}

describe('AmbienceDirector', () => {
  it('starts only the audible beds and cross-fades day -> night', () => {
    const { director, engine, run } = live();
    run(base({ edgeDistance: 50 }), 1);
    expect(director.playing('amb.birds')).toBe(true);
    expect(director.playing('amb.traffic')).toBe(true);
    expect(director.playing('amb.crickets')).toBe(false);
    expect(director.playing('room.classroom')).toBe(false);
    const loops = engine.activeLoops;
    run(base({ edgeDistance: 50, timeOfDay: -20 }), 1);
    expect(director.playing('amb.crickets')).toBe(true);
    expect(director.playing('amb.birds')).toBe(true);        // still fading out
    expect(director.level('amb.birds')).toBe(0);
    expect(engine.activeLoops).toBe(loops + 1);
    run(base({ edgeDistance: 50, timeOfDay: -20 }), 12);
    expect(director.playing('amb.birds')).toBe(false);        // faded: nodes released
    expect(engine.activeLoops).toBe(loops);
  });

  it('uses a slow fade for weather drift and a fast one through doors', () => {
    const { director, engine, run } = live();
    const spy = vi.spyOn(engine, 'startLoop');
    run(base(), 5);
    const birds = spy.mock.results[spy.mock.calls.findIndex((c) => c[0] === 'amb.birds')].value;
    const setGain = vi.spyOn(birds, 'setGain');
    run(base({ timeOfDay: -20 }), 0.5);
    expect(setGain).toHaveBeenLastCalledWith(0, 1.5);
    setGain.mockClear();
    run(base(), 5);
    run(base({ indoor: 'classroom' }), 0.5);
    expect(setGain).toHaveBeenLastCalledWith(0, 0.35);
    expect(director.playing('room.classroom')).toBe(true);
    expect(director.level('room.classroom')).toBe(1);
    run(base({ indoor: 'tunnel' }), 4);
    expect(director.playing('room.tunnel')).toBe(true);
    expect(director.playing('room.classroom')).toBe(false);
    expect(director.playing('amb.birds')).toBe(false);
    director.update(base(), 0.001);                           // a door is evaluated on that very frame, not at the next interval
    expect(director.playing('amb.birds')).toBe(true);
  });

  it('is allocation-free in steady state: no nodes, no redundant automation', () => {
    const { ctx, engine, run } = live();
    const s = base({ nearWater: 10, weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 0 } }); // no grains, no gust-driven changes
    s.timeOfDay = -30;
    run(s, 3);
    const nodes = ctx.nodes.length;
    const events = ctx.nodes.reduce((n, x) => n + x.gain.events.length, 0);
    const start = vi.spyOn(engine, 'startLoop');
    run(s, 20);
    expect(ctx.nodes.length).toBe(nodes);
    expect(ctx.nodes.reduce((n, x) => n + x.gain.events.length, 0)).toBe(events);
    expect(start).not.toHaveBeenCalled();
  });

  it('thunder: random delays in thunderstorms, quieter indoors, never in tunnels or fair weather', () => {
    const strikes = (s: AmbienceState, seed = 5): Array<number | undefined> => {
      const { engine, run } = live(seed);
      const play = vi.spyOn(engine, 'play');
      run(s, 120, 0.25);
      return play.mock.calls.filter((c) => c[0] === 'world.thunder').map((c) => c[1]?.gain);
    };
    const storm = { condition: 'thunderstorm', precipMmH: 8, windSpeedMs: 9 };
    const out = strikes(base({ weather: storm }));
    expect(out.length).toBeGreaterThanOrEqual(120 / 37 - 1);
    expect(out.length).toBeLessThanOrEqual(120 / 9 + 1);
    for (const g of out) { expect(g!).toBeGreaterThanOrEqual(0.6); expect(g!).toBeLessThanOrEqual(1); }
    expect(strikes(base({ weather: storm }))).toEqual(out);                    // seeded
    expect(strikes(base({ weather: storm }), 6)).not.toEqual(out);
    for (const g of strikes(base({ weather: storm, indoor: 'dorm' }))) expect(g!).toBeLessThanOrEqual(0.45);
    expect(strikes(base({ weather: storm, indoor: 'tunnel' }))).toEqual([]);
    expect(strikes(base({ weather: { condition: 'rain', precipMmH: 8, windSpeedMs: 9 } }))).toEqual([]);
  });

  it('cheer swells only with a crowd; gusts move the wind bed around its target', () => {
    const { engine, director, run } = live();
    const play = vi.spyOn(engine, 'play');
    run(base({ crowd: 0.2 }), 120, 0.25);
    expect(play.mock.calls.filter((c) => c[0] === 'world.cheer').length).toBe(0);
    run(base({ zone: 'rosebowl', crowd: 1 }), 120, 0.25);
    const cheers = play.mock.calls.filter((c) => c[0] === 'world.cheer').length;
    expect(cheers).toBeGreaterThanOrEqual(4);
    expect(cheers).toBeLessThanOrEqual(16);

    const seen = new Set<number>();
    const windy = base({ weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 9 } });
    const steady = ambienceTargets(windy, new Float32Array(BEDS.length))[BED_INDEX['amb.wind']];
    for (let i = 0; i < 60; i++) { run(windy, 1, 0.25); seen.add(director.level('amb.wind')); expect(director.gust).toBeGreaterThanOrEqual(0.65); expect(director.gust).toBeLessThanOrEqual(1.35); }
    expect(seen.size).toBeGreaterThan(5);
    expect(Math.min(...seen)).toBeLessThan(steady);
    expect(Math.max(...seen)).toBeGreaterThan(steady);
  });

  it('waits for the unlock, then starts by itself; stop() releases everything', () => {
    const ctx = new FakeContext();
    const engine = new AudioEngine({ storage: null, contextFactory: () => asCtx(ctx), seed: 1 });
    const director = new AmbienceDirector(engine);
    for (let i = 0; i < 20; i++) director.update(base(), 0.1);
    expect(director.playing('amb.birds')).toBe(false);
    expect(director.level('amb.birds')).toBeGreaterThan(0.8);  // the target is known, nothing can play yet
    engine.unlock();
    for (let i = 0; i < 5; i++) director.update(base(), 0.1);
    expect(director.playing('amb.birds')).toBe(true);
    director.stop(0);
    expect(director.playing('amb.birds')).toBe(false);
    engine.update(0.016);
    expect(engine.activeLoops).toBe(0);
    director.update(base(), 0.1);                              // usable again after stop()
    expect(director.playing('amb.birds')).toBe(true);
    director.update(base(), NaN); director.update(base(), -1); director.update(base(), 1e9);
    director.dispose();
  });
});

describe('Footsteps', () => {
  function rig() {
    const ctx = new FakeContext();
    const engine = new AudioEngine({ context: asCtx(ctx), storage: null, seed: 1 });
    const play = vi.spyOn(engine, 'play');
    return { engine, play, steps: new Footsteps(engine) };
  }
  it('maps surfaces to recipes, alternates the feet and adds the wet layer in proportion to wetness', () => {
    const { steps, play } = rig();
    const pitches: number[] = [];
    for (const [s, name] of [['grass', 'step.grass'], ['concrete', 'step.concrete'], ['brick', 'step.brick'], ['wood', 'step.wood'], ['tunnel', 'step.tunnel']] as const) {
      steps.step(s, 0.8);
      expect(play.mock.lastCall![0]).toBe(name);
      expect(play.mock.lastCall![1]!.gain).toBeCloseTo(0.8, 9);
      pitches.push(play.mock.lastCall![1]!.pitch!);
    }
    expect(pitches).toEqual([1.03, 0.97, 1.03, 0.97, 1.03]);
    expect(play).toHaveBeenCalledTimes(5);
    steps.step('lava' as never);                       // unknown surface falls back to concrete
    expect(play.mock.lastCall![0]).toBe('step.concrete');
    steps.step('grass', 0);                            // no intensity: no sound
    steps.step('grass', NaN);                          // NaN -> default 1
    expect(play).toHaveBeenCalledTimes(7);
    play.mockClear();
    steps.wetness = 0.5;
    steps.step('concrete', 0.8);
    expect(play.mock.calls.map((c) => c[0])).toEqual(['step.concrete', 'step.wet']);
    expect(play.mock.calls[1][1]!.gain).toBeCloseTo(0.4, 9);
    play.mockClear();
    steps.wetness = 0.01;
    steps.step('concrete');
    expect(play).toHaveBeenCalledTimes(1);
  });
  it('update() paces steps by speed and only on the ground', () => {
    const count = (speed: number, grounded = true): number => {
      const { steps, play } = rig();
      for (let i = 0; i < 600; i++) steps.update(1 / 60, speed, grounded, 'grass'); // 10 s
      return play.mock.calls.length;
    };
    expect(count(0)).toBe(0);
    expect(count(5, false)).toBe(0);
    const walk = count(1.4), run = count(6), sprint = count(10);
    expect(walk).toBeGreaterThanOrEqual(17); expect(walk).toBeLessThanOrEqual(20);  // ~1.9 steps/s
    expect(run).toBeGreaterThanOrEqual(32); expect(run).toBeLessThanOrEqual(36);
    expect(sprint).toBeGreaterThan(run);
    const { steps, play } = rig();
    steps.reset();
    expect(steps.update(1 / 60, 3, true, 'wood')).toBe(true);  // first step right after landing
    expect(play).toHaveBeenCalledTimes(1);
    expect(steps.update(NaN, 3, true, 'wood')).toBe(false);
  });
});

describe('Wind', () => {
  it('waits for the unlock, starts the rush loop lazily, tracks speed and frees it when calm', () => {
    const ctx = new FakeContext();
    const engine = new AudioEngine({ storage: null, contextFactory: () => asCtx(ctx), seed: 1 });
    const wind = new Wind(engine);
    for (let i = 0; i < 10; i++) wind.setSpeed(40);     // locked: nothing to start
    expect(engine.activeLoops).toBe(0);
    engine.unlock();
    wind.setSpeed(1);
    expect(engine.activeLoops).toBe(0);                 // walking: nothing built
    const start = vi.spyOn(engine, 'startLoop');
    wind.setSpeed(30);
    expect(start).toHaveBeenCalledWith('loop.windRush', { gain: 0, fade: 0, reserved: true });
    const h = start.mock.results[0].value;
    const setGain = vi.spyOn(h, 'setGain'), setLayer = vi.spyOn(h, 'setLayer');
    wind.setSpeed(30);
    wind.setSpeed(30.01);
    expect(setGain).not.toHaveBeenCalled();             // no change: no automation
    wind.setSpeed(42);
    expect(setGain).toHaveBeenLastCalledWith(1, 0.12);
    expect(setLayer).toHaveBeenCalledWith(0, null, windCutoff(42), 0.15);
    wind.scale = 0.3;
    wind.setSpeed(42);
    expect(setGain.mock.lastCall![0]).toBeCloseTo(0.3, 9);
    const nodes = ctx.nodes.length;
    for (let i = 0; i < 300; i++) { ctx.currentTime += 0.016; wind.setSpeed(42); engine.update(0.016); }
    expect(ctx.nodes.length).toBe(nodes);
    wind.setSpeed(0);
    expect(setGain).toHaveBeenLastCalledWith(0, 0.12);
    ctx.currentTime += 1; wind.setSpeed(0);
    expect(engine.activeLoops).toBe(1);
    ctx.currentTime += 3.1; wind.setSpeed(0);            // > 3 s of silence: stop
    ctx.currentTime += 1; engine.update(0.016);
    expect(engine.activeLoops).toBe(0);
    wind.setSpeed(25);                                   // and it comes back
    expect(engine.activeLoops).toBe(1);
    wind.dispose();
  });
});

describe('loop budget on phones', () => {
  const live = (preset: 'phone' | 'laptop') => {
    const ctx = new FakeContext();
    const engine = new AudioEngine({ preset, storage: null, seed: 3, contextFactory: () => asCtx(ctx) });
    engine.unlock();
    return { ctx, engine };
  };
  const outdoorState = base;

  it('the wind rush always gets a loop, even when ambience used the whole budget', () => {
    const { engine } = live('phone');
    const n = AUDIO_BUDGET.phone.loops;
    for (let i = 0; i < n; i++) expect(engine.startLoop(LOOP_NAMES[i + 1])).not.toBeNull();
    expect(engine.startLoop('amb.crowd')).toBeNull();
    const wind = new Wind(engine);
    wind.setSpeed(40);
    expect(engine.activeLoops).toBe(n + 1);
  });

  it('phone: entering a room with a full loop budget starts the room tone within half a second', () => {
    const { ctx, engine } = live('phone');
    const d = new AmbienceDirector(engine, { seed: 1 });
    const s = outdoorState({ timeOfDay: 0, weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 10 }, nearWater: 5, crowd: 0.8, edgeDistance: 5 });
    const tick = (n: number): void => { for (let i = 0; i < n; i++) { ctx.currentTime += 1 / 30; engine.update(1 / 30); d.update(s, 1 / 30); } };
    tick(60);
    expect(engine.activeLoops).toBe(AUDIO_BUDGET.phone.loops); // saturated outdoors
    s.indoor = 'classroom';
    tick(15); // 0.5 s
    expect(d.playing('room.classroom')).toBe(true);
    tick(200);
    expect(BEDS.filter((b) => d.playing(b))).toEqual(['room.classroom']);
  });

  it('a frame hitch is not a burst of footsteps (dt is clamped to 0.25 s)', () => {
    const { engine } = live('laptop');
    const play = vi.spyOn(engine, 'play');
    const f = new Footsteps(engine);
    for (let i = 0; i < 100; i++) f.update(1e6, 1.4, true, 'concrete');
    expect(play.mock.calls.length).toBeGreaterThan(30);
    expect(play.mock.calls.length).toBeLessThanOrEqual(50);
  });
});
