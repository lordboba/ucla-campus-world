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

describe('IntroDirector', () => {
  it('is idle until started and ignores events while idle', () => {
    const { d, log } = make();
    d.feed({ type: 'jumped' }); d.update(5); d.skip();
    expect(d.phase).toBe('idle'); expect(d.active).toBe(false); expect(log).toEqual([]);
  });

  it('runs look -> walk -> sprint -> jump -> swing -> map -> card, advancing on success after a short celebration', () => {
    const { d, tags } = make();
    d.start();
    expect(d.phase).toBe('step'); expect(d.step).toBe('look'); expect(d.index).toBe(0);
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

  it('time-outs advance every step so nobody gets stuck (no celebration), ending at the card within the budget', () => {
    const { d, tags } = make();
    d.start();
    let total = 0;
    for (const s of INTRO_STEPS) {
      expect(d.step).toBe(s);
      tick(d, DEFAULT_TIMEOUTS[s] - 0.1); expect(d.step).toBe(s);
      expect(d.timeShare).toBeGreaterThan(0.9);
      tick(d, 0.15); total += DEFAULT_TIMEOUTS[s];
      expect(d.outcomes[s]).toBe('timeout');
      expect(DEFAULT_TIMEOUTS[s]).toBeLessThanOrEqual(10);
    }
    expect(d.phase).toBe('card');
    expect(total).toBeLessThanOrEqual(50);
    expect(tags().filter((t) => t.startsWith('timeout:')).length).toBe(6);
    expect(tags().some((t) => t.startsWith('success:'))).toBe(false);
  });

  it('a typical player (success every ~3 s) is through in about 30 seconds', () => {
    const { d } = make();
    d.start();
    let t = 0;
    for (const s of INTRO_STEPS) { tick(d, 3); t += 3; for (const e of DO[s]) d.feed(e); tick(d, 0.9); t += 0.9; if (s === 'swing') { t += 0; } }
    expect(d.phase).toBe('card');
    expect(t).toBeLessThanOrEqual(30);
  });

  it('things the player already did are not asked again (learned early => step skipped)', () => {
    const { d, tags } = make();
    d.start();
    // during "look" the player already walks, sprints and jumps
    for (const e of [...DO.walk, ...DO.sprint, ...DO.jump]) d.feed(e);
    expect(d.step).toBe('look');
    for (const e of DO.look) d.feed(e);
    tick(d, 1);
    expect(d.step).toBe('swing');
    expect(d.outcomes).toMatchObject({ look: 'success', walk: 'early', sprint: 'early', jump: 'early' });
    expect(tags()).toEqual(['step:look', 'success:look', 'early:walk', 'early:sprint', 'early:jump', 'step:swing']);
  });

  it('swing needs an attach AND a release; the prompt switches while attached and the time-out waits for the arc', () => {
    const { d, tags } = make();
    d.start();
    for (const s of ['look', 'walk', 'sprint', 'jump'] as const) { for (const e of DO[s]) d.feed(e); tick(d, 1); }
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
  });

  it('Skip works at every step, during a celebration and on the card - and never shows the card', () => {
    for (let n = 0; n <= INTRO_STEPS.length; n++) {
      const { d, tags } = make();
      d.start();
      for (let i = 0; i < n; i++) { for (const e of DO[INTRO_STEPS[i]]) d.feed(e); tick(d, 1); }
      expect(d.phase).toBe(n === INTRO_STEPS.length ? 'card' : 'step');
      d.skip();
      expect(d.phase).toBe('done'); expect(d.doneReason).toBe('skipped');
      expect(tags().at(-1)).toBe('done:skipped');
      if (n < INTRO_STEPS.length) expect(tags()).not.toContain('card');
      // dead after skipping
      d.feed({ type: 'jumped' }); d.update(60); d.skip();
      expect(tags().filter((t) => t.startsWith('done')).length).toBe(1);
    }
    const { d } = make();
    d.start(); for (const e of DO.look) d.feed(e);
    expect(d.phase).toBe('celebrate');
    d.skip(); expect(d.phase).toBe('done');
  });

  it('bows out when the player goes off to do something else (interacted)', () => {
    const { d, tags } = make();
    d.start(); for (const e of DO.look) d.feed(e); tick(d, 1);
    d.feed({ type: 'interacted' });
    expect(d.phase).toBe('done'); expect(d.doneReason).toBe('interrupted');
    expect(tags()).not.toContain('card');
  });

  it('card: suggestions, "Just explore" and a gentle auto-close', () => {
    const run = (): ReturnType<typeof make> => { const m = make({ celebrateS: 0 }); m.d.start(); for (const s of INTRO_STEPS) for (const e of DO[s]) m.d.feed(e); expect(m.d.phase).toBe('card'); return m; };
    const a = run(); a.d.choose('royce-race');
    expect(a.log.at(-1)).toEqual({ type: 'done', reason: 'suggestion', choice: 'royce-race' });
    const b = run(); b.d.feed({ type: 'jumped' }); b.d.feed({ type: 'interacted' });   // events do nothing on the card
    expect(b.d.phase).toBe('card');
    tick(b.d, 44); expect(b.d.phase).toBe('card');
    tick(b.d, 1.5); expect(b.d.doneReason).toBe('card-timeout');
    const c = make({ celebrateS: 0, cardTimeoutS: 0 }); c.d.start(); for (const s of INTRO_STEPS) for (const e of DO[s]) c.d.feed(e);
    tick(c.d, 300); expect(c.d.phase).toBe('card');
    c.d.closeCard(); c.d.choose('x');
    expect(c.d.doneReason).toBe('explore');
    // choose / closeCard outside the card are ignored
    const e = make(); e.d.start(); e.d.choose('x'); e.d.closeCard(); expect(e.d.phase).toBe('step');
  });

  it('replay restarts from the first step with a clean slate', () => {
    const { d } = make();
    d.start(); for (const e of [...DO.look, ...DO.walk, ...DO.jump]) d.feed(e); d.skip();
    d.start();
    expect(d.phase).toBe('step'); expect(d.step).toBe('look'); expect(d.progress).toBe(0); expect(d.outcomes).toEqual({}); expect(d.doneReason).toBeNull();
    for (const e of DO.look) d.feed(e); tick(d, 1);
    expect(d.step).toBe('walk');                                    // the earlier walk does not count any more
  });

  it('honours custom goals and time-outs', () => {
    const { d } = make({ goals: { walkMetres: 10, lookRadians: 0.1 }, timeouts: { walk: 2 }, celebrateS: 0 });
    d.start(); d.feed({ type: 'looked', radians: 0.2 });
    expect(d.step).toBe('walk');
    d.feed({ type: 'moved', metres: 9 }); expect(d.step).toBe('walk'); expect(d.progress).toBeCloseTo(0.9, 5);
    d.feed({ type: 'moved', metres: -50 }); expect(d.progress).toBeCloseTo(0.9, 5);    // garbage in: ignored
    tick(d, 2.05); expect(d.step).toBe('sprint'); expect(d.outcomes.walk).toBe('timeout');
  });
});
