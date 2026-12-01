import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMEOUTS, IntroDirector, type IntroEvent, type IntroSignal } from '../../src/intro/director.ts';
import { INTRO_STEPS, type IntroStepId } from '../../src/intro/glyphs.ts';

const DO: Record<IntroStepId, IntroEvent[]> = {
  look: [{ type: 'looked', radians: 0.7 }, { type: 'looked', radians: -0.7 }],
  walk: [{ type: 'moved', metres: 2 }, { type: 'moved', metres: 2.5 }],
  sprint: [{ type: 'sprinted', seconds: 0.7 }, { type: 'sprinted', seconds: 0.7 }],
  jump: [{ type: 'jumped' }],
  swing: [{ type: 'grappleAttached' }, { type: 'swingReleased' }],
  map: [{ type: 'mapOpened' }],
};
function make(o?: ConstructorParameters<typeof IntroDirector>[0]): { d: IntroDirector; log: IntroSignal[]; tags: () => string[] } {
  const d = new IntroDirector(o), log: IntroSignal[] = [];
  d.onSignal((s) => log.push(s));
  return { d, log, tags: () => log.map((s) => s.type === 'step' ? `step:${s.step}` : s.type === 'complete' ? `${s.how}:${s.step}` : s.type === 'done' ? `done:${s.reason}` : s.type === 'sub' ? `sub:${s.sub}` : s.type) };
}
const tick = (d: IntroDirector, seconds: number): void => { for (let t = 0; t < seconds - 1e-9; t += 0.05) d.update(0.05); };
const toSwing = (d: IntroDirector): void => { for (const s of ['look', 'walk', 'sprint', 'jump'] as const) { for (const e of DO[s]) d.feed(e); tick(d, 1); } };

describe('IntroDirector', () => {
  it('lifecycle: idle until started; replay (after done or while running) restarts from a clean slate', () => {
    const { d, log } = make();
    d.feed({ type: 'jumped' }); d.update(5); d.skip();
    expect(d.phase).toBe('idle'); expect(d.active).toBe(false); expect(log).toEqual([]);
    d.start(); for (const e of [...DO.look, ...DO.walk, ...DO.jump]) d.feed(e); d.skip();
    d.start();
    expect(d.phase).toBe('step'); expect(d.step).toBe('look'); expect(d.progress).toBe(0); expect(d.outcomes).toEqual({}); expect(d.doneReason).toBeNull();
    for (const e of DO.look) d.feed(e); tick(d, 1);
    expect(d.step).toBe('walk');                                    // the earlier walk does not count any more
    d.start();
    expect(d.step).toBe('look'); expect(d.index).toBe(0);
  });

  it('runs look -> walk -> sprint -> jump -> swing -> map -> card, advancing on success after a short celebration', () => {
    const { d, tags } = make();
    d.start();
    for (const s of INTRO_STEPS) {
      expect(d.step).toBe(s);
      const evs = DO[s];
      d.feed(evs[0]);
      if (evs.length > 1) { expect(d.phase).toBe('step'); expect(d.progress).toBeGreaterThan(0); expect(d.progress).toBeLessThan(1); d.feed(evs[1]); }
      expect(d.phase).toBe('celebrate');
      expect(d.outcomes[s]).toBe('success');
      tick(d, 0.5); expect(d.phase).toBe('celebrate');            // the chip shows "Nice!" for 0.9 s
      tick(d, 0.5);
    }
    expect(d.phase).toBe('card');
    expect(tags()).toEqual([
      'step:look', 'success:look', 'step:walk', 'success:walk', 'step:sprint', 'success:sprint', 'step:jump', 'success:jump',
      'step:swing', 'sub:attached', 'success:swing', 'step:map', 'success:map', 'card',
    ]);
    d.closeCard();
    expect(d.phase).toBe('done'); expect(d.doneReason).toBe('explore'); expect(d.active).toBe(false);
  });

  it('time-outs advance every step so nobody gets stuck (no celebration); one huge dt advances exactly one step', () => {
    const { d, tags } = make();
    d.start();
    let total = 0;
    for (const s of INTRO_STEPS) {
      expect(d.step).toBe(s);
      tick(d, DEFAULT_TIMEOUTS[s] - 0.1); expect(d.step).toBe(s);
      expect(d.timeShare).toBeGreaterThan(0.9);
      tick(d, 0.15); total += DEFAULT_TIMEOUTS[s];
      expect(d.outcomes[s]).toBe('timeout');
    }
    expect(d.phase).toBe('card');
    expect(total).toBeLessThanOrEqual(50);
    expect(tags().filter((t) => t.startsWith('timeout:')).length).toBe(6);
    expect(tags().some((t) => t.startsWith('success:'))).toBe(false);
    const bg = new IntroDirector();                                 // a background tab does not eat the whole intro
    bg.start(); bg.update(3600);
    expect(bg.step).toBe('walk'); expect(bg.stepTime).toBe(0);
  });

  it('garbage amounts and time steps are ignored (NaN/Infinity/negative), turning left counts, custom goals and time-outs apply', () => {
    const d = new IntroDirector();
    d.start();
    for (const v of [NaN, Infinity, -Infinity]) { d.feed({ type: 'looked', radians: v }); d.update(v); }
    d.update(-5);
    expect(d.step).toBe('look'); expect(d.progress).toBe(0); expect(d.stepTime).toBe(0);
    d.feed({ type: 'looked', radians: -2 });
    expect(d.phase).toBe('celebrate');

    const { d: c } = make({ goals: { walkMetres: 10, lookRadians: 0.1 }, timeouts: { walk: 2 }, celebrateS: 0 });
    c.start(); c.feed({ type: 'looked', radians: 0.2 });
    expect(c.step).toBe('walk');
    c.feed({ type: 'moved', metres: 9 }); expect(c.step).toBe('walk'); expect(c.progress).toBeCloseTo(0.9, 5);
    for (const v of [-50, NaN, Infinity]) { c.feed({ type: 'moved', metres: v }); c.feed({ type: 'sprinted', seconds: v }); }
    expect(c.progress).toBeCloseTo(0.9, 5);
    c.update(NaN);
    tick(c, 2.05); expect(c.step).toBe('sprint'); expect(c.outcomes.walk).toBe('timeout');
  });

  it('things the player already did are not asked again (learned early => step skipped)', () => {
    const { d, tags } = make();
    d.start();
    for (const e of [...DO.walk, ...DO.sprint, ...DO.jump]) d.feed(e);
    expect(d.step).toBe('look');
    for (const e of DO.look) d.feed(e);
    tick(d, 1);
    expect(d.step).toBe('swing');
    expect(d.outcomes).toMatchObject({ look: 'success', walk: 'early', sprint: 'early', jump: 'early' });
    expect(tags()).toEqual(['step:look', 'success:look', 'early:walk', 'early:sprint', 'early:jump', 'step:swing']);
  });

  it('swing needs an attach AND a release; the time-out waits for the arc once, but not forever', () => {
    const { d, tags } = make();
    d.start(); d.feed({ type: 'swingReleased' });                  // a release before the swing step is not remembered
    toSwing(d);
    expect(d.step).toBe('swing');
    d.feed({ type: 'swingReleased' });                              // release without a line: nothing
    expect(d.phase).toBe('step'); expect(d.progress).toBe(0);
    tick(d, DEFAULT_TIMEOUTS.swing - 1);                            // almost timed out ...
    d.feed({ type: 'grappleAttached' });                            // ... then the line attaches
    expect(d.attached).toBe(true); expect(d.progress).toBe(0.5);
    tick(d, 3); expect(d.step).toBe('swing');                       // at least 4 more seconds to finish the swing
    d.feed({ type: 'swingReleased' });
    expect(d.phase).toBe('celebrate'); expect(d.outcomes.swing).toBe('success');
    expect(tags().slice(-3)).toEqual(['step:swing', 'sub:attached', 'success:swing']);

    const e = new IntroDirector({ celebrateS: 0 });                 // hanging on the line forever still times out
    e.start(); toSwing(e); e.feed({ type: 'grappleAttached' });
    let u = 0;
    for (; e.step === 'swing' && u < 60; u += 0.1) e.update(0.1);
    expect(u).toBeLessThanOrEqual(DEFAULT_TIMEOUTS.swing + 0.2);
    expect(e.outcomes.swing).toBe('timeout');
  });

  it('Skip (any step, celebration, card, or from inside a signal handler) and interruption end it once, never showing the card', () => {
    for (let n = 0; n <= INTRO_STEPS.length; n++) {
      const { d, tags } = make();
      d.start();
      for (let i = 0; i < n; i++) { for (const e of DO[INTRO_STEPS[i]]) d.feed(e); tick(d, 1); }
      expect(d.phase).toBe(n === INTRO_STEPS.length ? 'card' : 'step');
      d.skip();
      expect(d.phase).toBe('done'); expect(d.doneReason).toBe('skipped');
      if (n < INTRO_STEPS.length) expect(tags()).not.toContain('card');
      const len = tags().length;
      d.feed({ type: 'jumped' }); d.feed({ type: 'interacted' }); d.update(60); d.skip(); d.closeCard(); d.choose('x');
      expect(tags().length).toBe(len);                              // dead after skipping
    }
    const { d } = make();
    d.start(); for (const e of DO.look) d.feed(e);
    expect(d.phase).toBe('celebrate');
    d.skip(); expect(d.phase).toBe('done');

    const r = new IntroDirector({ celebrateS: 0 });                 // re-entrant
    r.onSignal((s) => { if (s.type === 'complete' && s.step === 'walk') r.skip(); });
    r.start(); for (const e of [...DO.look, ...DO.walk]) r.feed(e);
    expect(r.phase).toBe('done'); expect(r.doneReason).toBe('skipped');

    const i = make();                                               // the player goes off to do something else
    i.d.start(); for (const e of DO.look) i.d.feed(e); tick(i.d, 1);
    i.d.feed({ type: 'interacted' });
    expect(i.d.phase).toBe('done'); expect(i.d.doneReason).toBe('interrupted');
    expect(i.tags()).not.toContain('card');
  });

  it('card: suggestions (picked once, only on the card), "Just explore" and a gentle auto-close', () => {
    const run = (): ReturnType<typeof make> => { const m = make({ celebrateS: 0 }); m.d.start(); for (const s of INTRO_STEPS) for (const e of DO[s]) m.d.feed(e); expect(m.d.phase).toBe('card'); return m; };
    const a = run(); a.d.choose('royce-race'); a.d.choose('bear-plaque'); a.d.closeCard();
    expect(a.log.filter((s) => s.type === 'done')).toEqual([{ type: 'done', reason: 'suggestion', choice: 'royce-race' }]);
    const b = run(); b.d.feed({ type: 'jumped' }); b.d.feed({ type: 'interacted' });   // events do nothing on the card
    expect(b.d.phase).toBe('card');
    tick(b.d, 44); expect(b.d.phase).toBe('card');
    tick(b.d, 1.5); expect(b.d.doneReason).toBe('card-timeout');
    const c = make({ celebrateS: 0, cardTimeoutS: 0 }); c.d.start(); for (const s of INTRO_STEPS) for (const e of DO[s]) c.d.feed(e);
    tick(c.d, 300); expect(c.d.phase).toBe('card');
    c.d.closeCard();
    expect(c.d.doneReason).toBe('explore');
    const e = make(); e.d.start(); e.d.choose('x'); e.d.closeCard(); expect(e.d.phase).toBe('step');   // ignored outside the card
  });
});

describe('IntroDirector: skipSteps (a game without the traversal feature)', () => {
  it('passes over the swing step as "early" and still reaches the card', () => {
    const d = new IntroDirector({ skipSteps: ['swing'], celebrateS: 0 });
    const steps: string[] = [];
    d.onSignal((s) => { if (s.type === 'step') steps.push(s.step); });
    d.start();
    for (const s of INTRO_STEPS) if (s !== 'swing') for (const ev of DO[s]) d.feed(ev);
    expect(steps).toEqual(['look', 'walk', 'sprint', 'jump', 'map']);
    expect(d.outcomes.swing).toBe('early');
    expect(d.phase).toBe('card');
  });
});
