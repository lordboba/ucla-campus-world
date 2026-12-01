import { describe, expect, it } from 'vitest';
import { DynamicResolution, drsStep, initialDrsState, makeDrsConfig, type DrsConfig } from '../../src/perf/dynamicResolution.ts';

const VSYNC = 1000 / 60;

/** Deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

interface Trace { ratios: number[]; changes: { t: number; ratio: number }[]; suggestions: number; drs: DynamicResolution; }

/**
 * Feed a synthetic trace. `cost(ratio, tMs)` is the true render cost of a frame at that pixel ratio; with
 * `vsync` the observed frame time is rounded up to whole refresh intervals (what requestAnimationFrame shows).
 */
function simulate(cfg: DrsConfig, durationMs: number, cost: (ratio: number, tMs: number) => number, vsync = 0, drs?: DynamicResolution, trace?: Trace): Trace {
  const out: Trace = trace ?? { ratios: [], changes: [], suggestions: 0, drs: drs! };
  let t = out.changes.length ? out.changes[out.changes.length - 1].t : 0;
  if (!drs) {
    drs = new DynamicResolution(cfg, { onRatio: (r) => out.changes.push({ t, ratio: r }), onSuggestDowngrade: () => { out.suggestions++; } });
    out.drs = drs;
  }
  const end = t + durationMs;
  while (t < end) {
    const c = cost(drs.ratio, t);
    const frame = vsync > 0 ? Math.max(1, Math.ceil(c / vsync - 1e-9)) * vsync : c;
    t += frame;
    drs.update(frame);
    out.ratios.push(drs.ratio);
  }
  return out;
}

function reversals(changes: { ratio: number }[], start: number): number {
  let n = 0, prevDir = 0, prev = start;
  for (const c of changes) {
    const dir = Math.sign(c.ratio - prev);
    if (dir !== 0 && prevDir !== 0 && dir !== prevDir) n++;
    if (dir !== 0) prevDir = dir;
    prev = c.ratio;
  }
  return n;
}

const laptop = makeDrsConfig(1000 / 60, 0.6, 1.5);
const phone = makeDrsConfig(1000 / 30, 0.5, 1.25);

describe('drsStep (pure)', () => {
  it('does not mutate its input, skips warm-up windows and ignores invalid window values', () => {
    const s0 = initialDrsState(laptop);
    const frozen = JSON.stringify(s0);
    const s1 = drsStep(s0, 60, laptop);
    expect(JSON.stringify(s0)).toBe(frozen);
    expect(s1).not.toBe(s0);
    expect(s1.ratio).toBe(1.5); // warm-up: no reaction yet
    expect(s1.skip).toBe(s0.skip - 1);
    const hot = { ...s0, skip: 0 };
    for (const bad of [0, -5, NaN, Infinity]) expect(drsStep(hot, bad, laptop).ratio).toBe(1.5);
  });

  it('drops promptly on a heavy overload, needs confirmation for a mild one', () => {
    let s = { ...initialDrsState(laptop), skip: 0 };
    s = drsStep(s, 16.67 * 1.6, laptop);
    expect(s.ratio).toBeLessThan(1.5);
    expect(s.decreases).toBe(1);
    let m = { ...initialDrsState(laptop), skip: 0 };
    m = drsStep(m, 16.67 * 1.12, laptop);
    expect(m.ratio).toBe(1.5);
    m = drsStep(m, 16.67 * 1.12, laptop);
    expect(m.ratio).toBeLessThan(1.5);
  });

  it('limits a single step to maxStepDown and stays on the quantum grid', () => {
    let s = { ...initialDrsState(laptop), skip: 0 };
    s = drsStep(s, 500, laptop);
    expect(s.ratio).toBeGreaterThanOrEqual(1.5 * laptop.maxStepDown - 1e-9);
    expect(Math.abs(s.ratio / 0.05 - Math.round(s.ratio / 0.05))).toBeLessThan(1e-6);
  });

  it('does nothing inside the dead band', () => {
    let s = { ...initialDrsState(laptop, 1.0), skip: 0 };
    for (let i = 0; i < 200; i++) s = drsStep(s, 16.67 * 1.05, laptop);
    expect(s.ratio).toBe(1.0);
    expect(s.increases + s.decreases).toBe(0);
  });

  it('raises by the cost model when headroom is measurable, never predicting past the target', () => {
    let s = { ...initialDrsState(laptop, 0.8), skip: 0 };
    const load = 0.5;
    for (let i = 0; i < laptop.upHoldWindows; i++) s = drsStep(s, laptop.budgetMs * load, laptop);
    expect(s.ratio).toBeGreaterThan(0.8);
    const predicted = load * (s.ratio / 0.8) ** 2;
    expect(predicted).toBeLessThanOrEqual(laptop.targetLoad + 1e-6);
  });

  it('sanitises a degenerate config and clamps the starting ratio into range', () => {
    for (const [b, lo, hi] of [[0, 0.5, 1], [NaN, NaN, NaN], [-5, -1, -2], [16.6, 2, 1], [Infinity, 0, Infinity]] as const) {
      const cfg = makeDrsConfig(b, lo, hi);
      expect(cfg.budgetMs > 0 && Number.isFinite(cfg.budgetMs)).toBe(true);
      expect(cfg.minRatio).toBeGreaterThanOrEqual(0.1);
      expect(cfg.maxRatio).toBeGreaterThanOrEqual(cfg.minRatio);
      expect(Number.isFinite(cfg.maxRatio)).toBe(true);
    }
    const o = makeDrsConfig(16.6, 0.5, 1, { quantum: 0, windowMs: NaN, budgetMs: -1, kp: NaN });
    expect(o.quantum).toBeGreaterThan(0);
    expect(o.windowMs).toBeGreaterThan(0);
    expect(o.budgetMs).toBeGreaterThan(0);
    expect(Number.isFinite(o.kp)).toBe(true);
    expect(initialDrsState(laptop, 9).ratio).toBe(1.5);
    expect(initialDrsState(laptop, 0.1).ratio).toBe(0.6);
  });

  it('never produces a NaN / out-of-range ratio whatever is fed in', () => {
    const r = rng(7);
    const cfgs = [laptop, makeDrsConfig(0, NaN, -3), makeDrsConfig(1e-9, 0.5, 2), makeDrsConfig(1e9, 0.5, 2), makeDrsConfig(33, 1, 1)];
    const weird = [0, -1, NaN, Infinity, -Infinity, 1e-12, 1e12, Number.MAX_VALUE, Number.MIN_VALUE];
    for (const cfg of cfgs) {
      const drs = new DynamicResolution(cfg);
      let s = initialDrsState(cfg);
      for (let i = 0; i < 4000; i++) {
        const v = r() < 0.2 ? weird[Math.floor(r() * weird.length)] : Math.exp((r() - 0.5) * 12);
        const ratio = drs.update(v);
        s = drsStep(s, v, cfg);
        if (!(ratio >= cfg.minRatio - 1e-9 && ratio <= cfg.maxRatio + 1e-9 && s.ratio >= cfg.minRatio - 1e-9 && s.ratio <= cfg.maxRatio + 1e-9 && !Number.isNaN(s.integral))) {
          throw new Error(`out of range after ${v}: ${ratio} / ${s.ratio} / ${s.integral}`);
        }
      }
    }
  });
});

describe('DynamicResolution on synthetic traces', () => {
  it('holds still (zero changes, no suggestion) when frames are on budget, despite spikes, hitches and noise', () => {
    const spikes = rng(7), noise = rng(3);
    const cases: [string, DrsConfig, (r: number, t: number) => number, number][] = [
      ['light load, vsync 60 Hz', laptop, () => 6, VSYNC],
      ['isolated spikes and long hitches', laptop, (_r, t) => {
        const k = Math.floor(t / VSYNC);
        if (k % 120 === 60) return 120;       // a 120 ms spike every 2 s
        if (k % 1500 === 700) return 900;     // a GC / tab hitch
        return 5 + spikes() * 4;
      }, VSYNC],
      ['noise around the target, uncapped', laptop, () => 13.2 + noise() * 3.4, 0], // load 0.80 .. 1.0
      ['phone: 25 ms frames show as 33.3 ms on a 30 fps budget', phone, () => 25, VSYNC],
    ];
    for (const [name, cfg, cost, vsync] of cases) {
      const tr = simulate(cfg, 120_000, cost, vsync);
      expect(tr.changes, name).toEqual([]);
      expect(tr.drs.ratio, name).toBe(cfg.maxRatio);
      expect(tr.suggestions, name).toBe(0);
    }
  });

  it('converges down under sustained fill-bound overload and then holds still', () => {
    const cost = (r: number): number => 4 + 12 * r * r; // 31 ms at 1.5
    const tr = simulate(laptop, 180_000, cost, VSYNC);
    const final = tr.drs.ratio;
    expect(final).toBeLessThan(1.5);
    expect(cost(final)).toBeLessThanOrEqual(VSYNC); // frames are on time again
    expect(final).toBeGreaterThanOrEqual(0.9);      // and it did not give up far more than needed (ideal ~1.02)
    // initial descent is monotonic and quick
    const firstUp = tr.changes.findIndex((c, i) => i > 0 && c.ratio > tr.changes[i - 1].ratio);
    const down = firstUp < 0 ? tr.changes : tr.changes.slice(0, firstUp);
    expect(down.length).toBeGreaterThan(0);
    expect(down[down.length - 1].t).toBeLessThan(6_000);
    // once it has found the limit (first failed probe) only exponentially rarer probes remain, each undone
    const downs = tr.changes.filter((c, i) => i > 0 && c.ratio < tr.changes[i - 1].ratio && c.t > 6_000);
    expect(downs.length).toBeLessThanOrEqual(3); // ~36 s, ~74 s, ~136 s
    const late = tr.changes.filter((c) => c.t > downs[0].t);
    for (const c of late) expect(Math.abs(c.ratio - final)).toBeLessThanOrEqual(0.1 + 1e-9);
    for (const r of tr.ratios) { expect(r).toBeGreaterThanOrEqual(0.6 - 1e-9); expect(r).toBeLessThanOrEqual(1.5 + 1e-9); }
  });

  it('converges on an uncapped display without overshooting below the needed ratio', () => {
    const cost = (r: number): number => 3 + 10 * r * r; // 25.5 ms at 1.5; fits (<= 16.67*1.08) up to r ~ 1.22
    const tr = simulate(laptop, 120_000, cost);
    expect(cost(tr.drs.ratio) / laptop.budgetMs).toBeLessThanOrEqual(laptop.highLoad);
    expect(tr.drs.ratio).toBeGreaterThanOrEqual(1.0);
    expect(reversals(tr.changes, 1.5)).toBeLessThanOrEqual(6);
    // after the initial descent only rare one-quantum probes remain
    const late = tr.changes.filter((c) => c.t > 6_000);
    expect(late.length).toBeLessThanOrEqual(6);
    for (const c of late) expect(Math.abs(c.ratio - tr.drs.ratio)).toBeLessThanOrEqual(0.05 + 1e-9);
  });

  it('settles where frames fit without suggesting a downgrade (60 Hz, phone 30 fps budget, 48 Hz display)', () => {
    const cases: [string, DrsConfig, (r: number) => number, number, number, number, number][] = [
      // name, config, cost, refresh, duration, minimum acceptable ratio, frame time that must fit
      ['minimum resolution is enough', laptop, (r) => 6 + 20 * r * r, VSYNC, 120_000, 0.6, VSYNC], // 13.2 ms at 0.6
      ['phone: 45 ms at max must come down until two vsyncs fit', phone, (r) => 10 + 22.4 * r * r, VSYNC, 120_000, 0.5, 2 * VSYNC],
      ['48 Hz display, fill-bound', laptop, (r) => 5 + 14 * r * r, 1000 / 48, 600_000, 0.9, 1000 / 48], // fits up to r ~ 1.06
    ];
    for (const [name, cfg, cost, refresh, dur, minRatio, fit] of cases) {
      const tr = simulate(cfg, dur, cost, refresh);
      expect(cost(tr.drs.ratio), name).toBeLessThanOrEqual(fit);
      expect(tr.drs.ratio, name).toBeGreaterThanOrEqual(minRatio);
      expect(tr.suggestions, name).toBe(0);
      // bounded probing in the second half of the run
      expect(tr.changes.filter((c) => c.t > dur / 2).length, name).toBeLessThanOrEqual(8);
    }
  });

  it('does not oscillate at a performance cliff (exponential back-off of probes)', () => {
    const cost = (r: number): number => (r <= 1.0 + 1e-9 ? 9 : 30); // anything above 1.0 misses vsync
    const tr = simulate(laptop, 600_000, cost, VSYNC); // ten minutes
    expect(tr.drs.ratio).toBeLessThanOrEqual(1.0 + 1e-9);
    expect(tr.drs.ratio).toBeGreaterThanOrEqual(0.95);
    // failed probes (a decrease after the initial descent) are few and exponentially further apart
    const fails = tr.changes.filter((c, i) => i > 0 && c.ratio < tr.changes[i - 1].ratio && c.t > 6_000);
    expect(fails.length).toBeLessThanOrEqual(5);
    const gaps = fails.slice(1).map((u, i) => u.t - fails[i].t);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1] * 1.5);
    // a failed probe is undone, not over-corrected
    for (const f of fails) expect(f.ratio).toBeGreaterThanOrEqual(0.95);
    // time spent above the cliff is tiny
    const above = tr.ratios.filter((r) => r > 1.0 + 1e-9).length / tr.ratios.length;
    expect(above).toBeLessThan(0.02);
  });

  it('falls to the minimum under CPU-bound overload and suggests a downgrade exactly once', () => {
    const cases: [string, DrsConfig, number][] = [
      ['40 ms frames', laptop, 40],
      ['30 fps on a 60 fps budget is not relaxed away as a slow display', laptop, 30],
      ['fixed range (min == max) never moves but still suggests', makeDrsConfig(1000 / 60, 1, 1), 45],
    ];
    for (const [name, cfg, ms] of cases) {
      const tr = simulate(cfg, 60_000, () => ms, VSYNC);
      expect(tr.drs.ratio, name).toBeCloseTo(cfg.minRatio, 6);
      expect(tr.suggestions, name).toBe(1);
      expect(tr.drs.state.suggestDowngrade, name).toBe(true);
      expect(tr.drs.state.budgetScale, name).toBe(1);
      // strictly monotonic and quick way down, no probing while overloaded
      for (let i = 1; i < tr.changes.length; i++) expect(tr.changes[i].ratio).toBeLessThan(tr.changes[i - 1].ratio);
      if (tr.changes.length) expect(tr.changes[tr.changes.length - 1].t, name).toBeLessThan(10_000);
    }
  });

  it('recovers to the maximum after the overload ends (monotonically on a vsync display, quickly when uncapped)', () => {
    const cases: [number, (r: number) => number][] = [[VSYNC, (r) => 2 + 3 * r * r], [0, (r) => 1 + 2 * r * r]];
    for (const [vsync, light] of cases) {
      let heavy = true;
      const cost = (r: number): number => (heavy ? 8 + 14 * r * r : light(r));
      const tr = simulate(laptop, 30_000, cost, vsync);
      expect(tr.drs.ratio).toBeLessThan(1.0);
      heavy = false;
      const n = tr.changes.length;
      const t0 = tr.changes[n - 1].t;
      simulate(laptop, vsync ? 240_000 : 90_000, cost, vsync, tr.drs, tr);
      expect(tr.drs.ratio).toBe(1.5);
      const rec = tr.changes.slice(n);
      if (vsync) for (let i = 1; i < rec.length; i++) expect(rec[i].ratio).toBeGreaterThan(rec[i - 1].ratio);
      else expect(tr.changes[tr.changes.length - 1].t - t0).toBeLessThan(90_000);
    }
  });

  it('a slower display with a light scene is not pinned low; the relaxation is dropped once frames meet the real budget', () => {
    const cost = (r: number): number => 3 + 4 * r * r; // 12 ms at max: fits one 20 ms refresh (50 Hz)
    const tr = simulate(laptop, 240_000, cost, 20);
    expect(tr.drs.ratio).toBe(1.5);
    expect(tr.drs.state.budgetScale).toBeGreaterThan(1.1);
    expect(tr.drs.state.suggestDowngrade).toBe(false);
    expect(tr.ratios.slice(-2000).every((r) => r === 1.5)).toBe(true);
    simulate(laptop, 10_000, cost, VSYNC, tr.drs, tr);
    expect(tr.drs.state.budgetScale).toBe(1);
  });

  it('is deterministic: the same trace gives the same ratio sequence', () => {
    const traces = [0, 1].map(() => {
      const r = rng(42);
      return simulate(laptop, 120_000, (ratio, t) => (6 + 9 * ratio * ratio) * (0.9 + 0.3 * r()) + (t > 60_000 ? 6 : 0), VSYNC).ratios;
    });
    expect(traces[0]).toEqual(traces[1]);
    expect(new Set(traces[0]).size).toBeGreaterThan(1); // the trace did exercise the controller
  });

  it('respects enabled=false, ignores isolated frames above ignoreAboveMs but not uniformly slow ones, reset re-arms the suggestion', () => {
    const calls: number[] = [];
    let sugg = 0;
    const drs = new DynamicResolution(laptop, { onRatio: (r) => calls.push(r), onSuggestDowngrade: () => sugg++ });
    drs.enabled = false;
    for (let i = 0; i < 2000; i++) drs.update(50);
    expect(calls).toEqual([]);
    drs.enabled = true;
    for (let i = 0; i < 2000; i++) drs.update(i % 2 ? 400 : 10); // isolated long frames: ignored
    expect(calls).toEqual([]);
    for (let i = 0; i < 2000; i++) drs.update(50);
    expect(drs.ratio).toBeCloseTo(0.6, 6);
    expect(sugg).toBe(1);
    drs.reset();
    expect(drs.ratio).toBeCloseTo(0.6, 6);
    for (let i = 0; i < 2000; i++) drs.update(50);
    expect(sugg).toBe(2);
    // slide-show frame rates (every frame slow) are not mistaken for hitches
    let slowSugg = 0;
    const slow = new DynamicResolution(laptop, { onSuggestDowngrade: () => slowSugg++ });
    for (let i = 0; i < 200; i++) slow.update(480);
    expect(slow.ratio).toBeCloseTo(0.6, 6);
    expect(slowSugg).toBe(1);
  });

  it('configure() applies new bounds immediately and reports the clamped ratio', () => {
    const calls: number[] = [];
    const drs = new DynamicResolution(laptop, { onRatio: (r) => calls.push(r) });
    drs.configure(phone);
    expect(drs.ratio).toBe(1.25);
    expect(calls).toEqual([1.25]);
    drs.configure(makeDrsConfig(33, 0.5, 2), 2);
    expect(drs.ratio).toBe(2);
  });
});
