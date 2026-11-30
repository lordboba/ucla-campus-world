// Edge cases for the pure intro logic: garbage numbers, huge steps, re-entrancy, hostile storage.
import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMEOUTS, IntroDirector, type IntroSignal } from '../../src/intro/director.ts';
import { INTRO_STEPS } from '../../src/intro/glyphs.ts';
import { spawnShot } from '../../src/intro/spawnShot.ts';
import { IntroStore, MemoryStore } from '../../src/intro/storage.ts';
import { Tips, TIPS_KEY } from '../../src/intro/tips.ts';

describe('IntroDirector: adversarial', () => {
  it('NaN / negative / infinite amounts and time steps never poison a step: it still succeeds and still times out', () => {
    const d = new IntroDirector();
    d.start();
    for (const v of [NaN, Infinity, -Infinity]) { d.feed({ type: 'looked', radians: v }); d.update(v); }
    d.update(-5);
    expect(d.step).toBe('look'); expect(d.progress).toBe(0); expect(d.stepTime).toBe(0);
    d.feed({ type: 'looked', radians: -2 });               // turning left counts
    expect(d.phase).toBe('celebrate');
    d.update(1);
    expect(d.step).toBe('walk');
    for (const v of [NaN, -5, Infinity]) { d.feed({ type: 'moved', metres: v }); d.feed({ type: 'sprinted', seconds: v }); }
    expect(d.progress).toBe(0);
    d.update(NaN); d.update(DEFAULT_TIMEOUTS.walk + 0.01);
    expect(d.outcomes.walk).toBe('timeout');
    expect(d.step).toBe('sprint');
  });

  it('nobody can get stuck: with no input at all the card is up within the summed time-outs, then closes itself', () => {
    const d = new IntroDirector();
    d.start();
    const total = INTRO_STEPS.reduce((s, k) => s + DEFAULT_TIMEOUTS[k], 0);
    let t = 0;
    for (; d.phase !== 'card' && t < 200; t += 1 / 30) d.update(1 / 30);
    expect(t).toBeLessThanOrEqual(total + 0.5);
    expect(total).toBeLessThanOrEqual(60);
    for (const k of INTRO_STEPS) expect(DEFAULT_TIMEOUTS[k]).toBeLessThanOrEqual(10);
    for (let s = 0; s < 46 * 30; s++) d.update(1 / 30);
    expect(d.phase).toBe('done'); expect(d.doneReason).toBe('card-timeout');
  });

  it('one huge time step advances exactly one step (a background tab does not eat the whole intro)', () => {
    const d = new IntroDirector();
    d.start(); d.update(3600);
    expect(d.step).toBe('walk'); expect(d.stepTime).toBe(0);
  });

  it('hanging on the line: the swing time-out is pushed back once per attach, never forever', () => {
    const d = new IntroDirector({ celebrateS: 0 });
    d.start();
    d.feed({ type: 'looked', radians: 9 }); d.feed({ type: 'moved', metres: 99 }); d.feed({ type: 'sprinted', seconds: 9 }); d.feed({ type: 'jumped' });
    expect(d.step).toBe('swing');
    let t = 0;
    for (; d.step === 'swing' && t < 120; t += 0.1) { d.feed({ type: 'grappleAttached' }); d.update(0.1); }   // spamming attach
    // a player who keeps re-attaching is busy swinging: fine, but a single attach must run out
    const e = new IntroDirector({ celebrateS: 0 });
    e.start();
    e.feed({ type: 'looked', radians: 9 }); e.feed({ type: 'moved', metres: 99 }); e.feed({ type: 'sprinted', seconds: 9 }); e.feed({ type: 'jumped' });
    e.feed({ type: 'grappleAttached' });
    let u = 0;
    for (; e.step === 'swing' && u < 60; u += 0.1) e.update(0.1);
    expect(u).toBeLessThanOrEqual(DEFAULT_TIMEOUTS.swing + 0.2);
    expect(e.outcomes.swing).toBe('timeout');
    // a release without an attach (the line missed) is not a swing
    const f = new IntroDirector({ celebrateS: 0 });
    f.start(); f.feed({ type: 'swingReleased' });
    f.feed({ type: 'looked', radians: 9 }); f.feed({ type: 'moved', metres: 99 }); f.feed({ type: 'sprinted', seconds: 9 }); f.feed({ type: 'jumped' });
    expect(f.step).toBe('swing'); expect(f.progress).toBe(0);
  });

  it('is re-entrant: skipping / restarting from inside a signal handler, events after done, double skip', () => {
    const d = new IntroDirector({ celebrateS: 0 });
    const seen: IntroSignal['type'][] = [];
    d.onSignal((s) => { seen.push(s.type); if (s.type === 'complete' && s.step === 'walk') d.skip(); });
    d.start();
    d.feed({ type: 'looked', radians: 9 }); d.feed({ type: 'moved', metres: 99 });
    expect(d.phase).toBe('done'); expect(d.doneReason).toBe('skipped');
    const n = seen.length;
    d.skip(); d.closeCard(); d.choose('x'); d.feed({ type: 'jumped' }); d.feed({ type: 'interacted' }); d.update(100);
    expect(seen.length).toBe(n);                           // nothing fires once done
    expect(seen.filter((t) => t === 'done').length).toBe(1);
    d.start();                                             // replay after done
    expect(d.step).toBe('look'); expect(d.doneReason).toBeNull();
    d.start();                                             // replay while running
    expect(d.step).toBe('look'); expect(d.index).toBe(0);
  });

  it('suggestions can only be picked on the card, and exactly once', () => {
    const d = new IntroDirector({ celebrateS: 0 });
    const done: string[] = [];
    d.onSignal((s) => { if (s.type === 'done') done.push(`${s.reason}:${s.choice ?? ''}`); });
    d.start(); d.choose('royce-race');
    expect(d.phase).toBe('step');
    for (let i = 0; i < 20 && d.phase !== 'card'; i++) d.update(11);
    expect(d.phase).toBe('card');
    d.choose('royce-race'); d.choose('bear-plaque'); d.closeCard();
    expect(done).toEqual(['suggestion:royce-race']);
  });
});

describe('tips + storage: adversarial', () => {
  it('garbage clocks and hostile ids neither show a tip nor break the rate limit', () => {
    const tips = new Tips(new MemoryStore());
    expect(tips.offer('rain', { nowS: NaN })).toBeNull();
    expect(tips.offer('__proto__', { nowS: 1 }, 'x')).toBeNull();
    expect(tips.offer('unknown-without-text', { nowS: 1 })).toBeNull();
    expect(tips.offer('rain', { nowS: 100 })).not.toBeNull();
    expect(tips.offer('indoors', { nowS: 50 })).toBeNull();        // clock went backwards: still inside the gap
    expect(tips.offer('indoors', { nowS: 144.9 })).toBeNull();
    expect(tips.offer('indoors', { nowS: 145 })).not.toBeNull();
    expect(tips.offer('constructor', { nowS: 1000 }, 'custom')).not.toBeNull();   // an odd but legal custom id works once
    expect(tips.offer('constructor', { nowS: 2000 }, 'custom')).toBeNull();
  });

  it('never more than one tip per 45 s under a storm of offers', () => {
    const tips = new Tips(new MemoryStore());
    const shown: number[] = [];
    for (let t = 0; t < 600; t += 0.25) for (const id of ['quest-board', 'fact-plaque', 'indoors', 'rain', `custom-${Math.floor(t)}`]) if (tips.offer(id, { nowS: t }, 'text')) shown.push(t);
    for (let i = 1; i < shown.length; i++) expect(shown[i] - shown[i - 1]).toBeGreaterThanOrEqual(45);
    expect(shown.length).toBe(14);       // t = 0, 45, ... 585
  });

  it('corrupt persisted records fall back to defaults', () => {
    for (const raw of ['null', '[]', '"x"', '{"enabled":"nope","seen":7}', '{"seen":null}', '{', '{"seen":{"rain":true}}']) {
      const store = new MemoryStore(); store.setItem(TIPS_KEY, raw);
      const tips = new Tips(store);
      expect(tips.enabled).toBe(true);
      const got = tips.offer('rain', { nowS: 10 });
      if (raw.includes('"rain":true')) expect(got).toBeNull(); else expect(got).not.toBeNull();
    }
    const s = new MemoryStore(); s.setItem('ucw.intro.v1', '{"seen":"yes"}');
    expect(new IntroStore(s).seen).toBe(false);            // only a real `true` counts
  });
});

describe('spawnShot: adversarial', () => {
  it('always returns finite angles in range, even for landmarks on top of the spawn, NaN aspect or a single landmark', () => {
    const cases = [
      spawnShot([0, 0], [{ name: 'a', x: 0, z: 0 }]),
      spawnShot([0, 0], [{ name: 'a', x: 0, z: 0 }, { name: 'b', x: 0, z: 0, height: 1e9 }]),
      spawnShot([5, 5], [{ name: 'a', x: 5, z: -5 }, { name: 'b', x: 5, z: 500 }], { aspect: 0.2 }),
      spawnShot([5, 5], [{ name: 'a', x: 5, z: -5 }, { name: 'b', x: -500, z: 5 }], { aspect: 4, camDist: 0 }),
      spawnShot([1e6, -1e6], [{ name: 'a', x: 1e6 + 3, z: -1e6 }, { name: 'b', x: 0, z: 0 }]),
    ];
    for (const s of cases) {
      expect(Number.isFinite(s.yaw)).toBe(true); expect(Math.abs(s.yaw)).toBeLessThanOrEqual(Math.PI + 1e-9);
      expect(s.pitch).toBeGreaterThanOrEqual(0.05); expect(s.pitch).toBeLessThanOrEqual(0.31);
      expect(s.inView).toContain('a');
    }
    const bad = spawnShot([0, 0], [{ name: 'a', x: 0, z: -10 }], { aspect: NaN });
    expect(Number.isFinite(bad.yaw) && Number.isFinite(bad.pitch)).toBe(true);
  });
});
