// Edge cases added by the adversarial review: degenerate inputs, slow displays, determinism, tweak behaviour.
import { describe, expect, it } from 'vitest';
import { DynamicResolution, drsStep, initialDrsState, makeDrsConfig, type DrsConfig } from '../../src/perf/dynamicResolution.ts';
import { FrameStats } from '../../src/perf/frameStats.ts';
import { PerfMonitor } from '../../src/perf/monitor.ts';
import { planPostChain } from '../../src/perf/postPlan.ts';
import {
  FEATURES, applyOverrideMap, applyOverrides, detectPreset, pixelRatioBounds, presetSettings, resolveQuality, setFeature,
  type QualitySettings,
} from '../../src/perf/settings.ts';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Frame-time trace on a display with the given refresh interval. */
function run(cfg: DrsConfig, durationMs: number, cost: (ratio: number, t: number) => number, refreshMs: number, drs = new DynamicResolution(cfg), log?: number[]): DynamicResolution {
  let t = 0;
  while (t < durationMs) {
    const c = cost(drs.ratio, t);
    const frame = refreshMs > 0 ? Math.max(1, Math.ceil(c / refreshMs - 1e-9)) * refreshMs : c;
    t += frame;
    drs.update(frame);
    log?.push(drs.ratio);
  }
  return drs;
}

describe('dynamic resolution: degenerate inputs', () => {
  it('sanitises a degenerate config (NaN / 0 / negative / inverted bounds)', () => {
    for (const [b, lo, hi] of [[0, 0.5, 1], [NaN, NaN, NaN], [-5, -1, -2], [16.6, 2, 1], [Infinity, 0, Infinity]] as const) {
      const cfg = makeDrsConfig(b, lo, hi);
      expect(cfg.budgetMs).toBeGreaterThan(0);
      expect(Number.isFinite(cfg.budgetMs)).toBe(true);
      expect(cfg.minRatio).toBeGreaterThanOrEqual(0.1);
      expect(cfg.maxRatio).toBeGreaterThanOrEqual(cfg.minRatio);
      expect(Number.isFinite(cfg.maxRatio)).toBe(true);
    }
    const o = makeDrsConfig(16.6, 0.5, 1, { quantum: 0, windowMs: NaN, budgetMs: -1, kp: NaN });
    expect(o.quantum).toBeGreaterThan(0);
    expect(o.windowMs).toBeGreaterThan(0);
    expect(o.budgetMs).toBeGreaterThan(0);
    expect(Number.isFinite(o.kp)).toBe(true);
  });

  it('never produces a NaN / out-of-range ratio whatever is fed in', () => {
    const r = rng(7);
    const cfgs = [makeDrsConfig(1000 / 60, 0.6, 1.5), makeDrsConfig(0, NaN, -3), makeDrsConfig(1e-9, 0.5, 2), makeDrsConfig(1e9, 0.5, 2), makeDrsConfig(33, 1, 1)];
    const weird = [0, -1, NaN, Infinity, -Infinity, 1e-12, 1e12, Number.MAX_VALUE, Number.MIN_VALUE];
    for (const cfg of cfgs) {
      const drs = new DynamicResolution(cfg);
      let s = initialDrsState(cfg);
      for (let i = 0; i < 20000; i++) {
        const v = r() < 0.2 ? weird[Math.floor(r() * weird.length)] : Math.exp((r() - 0.5) * 12);
        const ratio = drs.update(v);
        expect(ratio >= cfg.minRatio - 1e-9 && ratio <= cfg.maxRatio + 1e-9).toBe(true);
        s = drsStep(s, v, cfg);
        expect(s.ratio >= cfg.minRatio - 1e-9 && s.ratio <= cfg.maxRatio + 1e-9).toBe(true);
        expect(Number.isNaN(s.integral)).toBe(false);
      }
    }
  });

  it('is deterministic: the same trace gives the same ratio sequence', () => {
    const cfg = makeDrsConfig(1000 / 60, 0.6, 1.5);
    const traces = [0, 1].map(() => {
      const r = rng(42);
      const log: number[] = [];
      run(cfg, 120_000, (ratio, t) => (6 + 9 * ratio * ratio) * (0.9 + 0.3 * r()) + (t > 60_000 ? 6 : 0), 1000 / 60, undefined, log);
      return log;
    });
    expect(traces[0]).toEqual(traces[1]);
    expect(new Set(traces[0]).size).toBeGreaterThan(1); // the trace did exercise the controller
  });

  it('a fixed range (min == max) never moves and still raises the downgrade suggestion', () => {
    let sugg = 0, changes = 0;
    const drs = new DynamicResolution(makeDrsConfig(1000 / 60, 1, 1), { onRatio: () => changes++, onSuggestDowngrade: () => sugg++ });
    for (let i = 0; i < 3000; i++) drs.update(45);
    expect(changes).toBe(0);
    expect(drs.ratio).toBe(1);
    expect(sugg).toBe(1);
  });
});

describe('dynamic resolution: displays slower than the budget', () => {
  const laptop = makeDrsConfig(1000 / 60, 0.6, 1.5);

  it('a 50 Hz display with a light scene is not pinned at minimum resolution', () => {
    const log: number[] = [];
    const drs = run(laptop, 240_000, (r) => 3 + 4 * r * r, 20, undefined, log); // 12 ms at max: fits one 20 ms refresh
    expect(drs.ratio).toBe(1.5);
    expect(drs.state.budgetScale).toBeGreaterThan(1.1);
    expect(drs.state.suggestDowngrade).toBe(false);
    // and it stays there
    expect(log.slice(-2000).every((r) => r === 1.5)).toBe(true);
  });

  it('a 48 Hz display with a fill-bound scene settles where one refresh interval fits', () => {
    const cost = (r: number): number => 5 + 14 * r * r; // 20.8 ms fits up to r ~ 1.06
    const log: number[] = [];
    const drs = run(laptop, 600_000, cost, 1000 / 48, undefined, log);
    expect(cost(drs.ratio)).toBeLessThanOrEqual(1000 / 48);
    expect(drs.ratio).toBeGreaterThanOrEqual(0.9);
    // bounded probing: few changes in the last five minutes
    const tail = log.slice(Math.floor(log.length / 2));
    let changes = 0;
    for (let i = 1; i < tail.length; i++) if (tail[i] !== tail[i - 1]) changes++;
    expect(changes).toBeLessThanOrEqual(8);
  });

  it('the relaxation is dropped when frames meet the real budget again', () => {
    const drs = run(laptop, 120_000, () => 8, 20);
    expect(drs.state.budgetScale).toBeGreaterThan(1.1);
    run(laptop, 10_000, () => 8, 1000 / 60, drs);
    expect(drs.state.budgetScale).toBe(1);
  });

  it('real overload (30 fps on a 60 fps budget) is not relaxed away: the suggestion still fires', () => {
    let sugg = 0;
    const drs = new DynamicResolution(laptop, { onSuggestDowngrade: () => sugg++ });
    run(laptop, 60_000, () => 30, 1000 / 60, drs);
    expect(drs.state.budgetScale).toBe(1);
    expect(drs.ratio).toBeCloseTo(0.6, 6);
    expect(sugg).toBe(1);
  });
});

describe('PerfMonitor: tweaks vs preset switches', () => {
  it('a per-feature tweak keeps the ratio the controller found; a preset switch restarts at the top', () => {
    const ratios: number[] = [];
    const base = presetSettings('laptop');
    const m = new PerfMonitor(base, { devicePixelRatio: 2, onPixelRatio: (r) => ratios.push(r) });
    for (let i = 0; i < 400; i++) m.endFrame(30);
    const found = m.pixelRatio;
    expect(found).toBeLessThan(1.5);
    const frames = m.getReport().frames;
    m.setSettings(setFeature(base, 'bloomStrength', 0.5));
    expect(m.pixelRatio).toBe(found);
    expect(ratios[ratios.length - 1]).toBe(found); // re-applied, not reset to 1.5
    expect(m.getReport().frames).toBe(frames);
    m.setSettings(setFeature(base, 'pixelRatioMax', 1.2)); // the range itself changed
    expect(m.pixelRatio).toBe(1.2);
    m.setSettings(presetSettings('desktop'));
    expect(m.pixelRatio).toBe(2);
    expect(m.getReport().frames).toBe(0);
  });

  it('a devicePixelRatio change re-clamps the range', () => {
    const m = new PerfMonitor(presetSettings('desktop'), { devicePixelRatio: 2 });
    expect(m.pixelRatio).toBe(2);
    m.setSettings(presetSettings('desktop'), 1);
    expect(m.pixelRatio).toBe(1);
    expect(m.getReport().drs.enabled).toBe(true);
    m.setSettings(presetSettings('desktop'), NaN);
    expect(m.pixelRatio).toBe(1);
  });

  it('with dynamic resolution off the ratio is fixed but sustained overload still suggests a downgrade', () => {
    const sugg: (string | null)[] = [];
    const ratios: number[] = [];
    const m = new PerfMonitor(applyOverrides(presetSettings('desktop'), '?dynres=0'), { devicePixelRatio: 2, onPixelRatio: (r) => ratios.push(r), onSuggestDowngrade: (_c, l) => sugg.push(l) });
    for (let i = 0; i < 1500; i++) m.endFrame(50);
    expect(ratios).toEqual([2]);
    expect(m.getReport().drs.enabled).toBe(false);
    expect(sugg).toEqual(['laptop']);
  });

  it('survives garbage frame times', () => {
    const m = new PerfMonitor(presetSettings('phone'));
    for (const v of [NaN, Infinity, -1, 0, 1e300]) for (let i = 0; i < 50; i++) m.endFrame(v);
    const r = m.getReport();
    expect(Number.isFinite(r.pixelRatio)).toBe(true);
    expect(Number.isFinite(r.avgMs)).toBe(true);
  });
});

describe('FrameStats edges', () => {
  it('capacity 0 / fractional / negative is coerced to a working buffer', () => {
    for (const cap of [0, -3, 2.7, NaN]) {
      const f = new FrameStats(cap);
      for (let i = 1; i <= 5; i++) f.push(i);
      const s = f.summary();
      expect(s.frames).toBe(f.capacity);
      expect(s.maxMs).toBe(5);
      expect(f.total).toBe(5);
    }
  });

  it('clear() after wrap-around starts clean', () => {
    const f = new FrameStats(4);
    for (let i = 1; i <= 10; i++) f.push(i * 10);
    f.clear();
    f.push(1); f.push(3);
    expect(f.samples()).toEqual([1, 3]);
    expect(f.summary()).toMatchObject({ frames: 2, avgMs: 2, minMs: 1, maxMs: 3 });
  });
});

describe('settings edges', () => {
  it('every feature survives every hostile value without leaving its domain', () => {
    const hostile: unknown[] = [NaN, Infinity, -Infinity, -1, 1e9, '', ' ', 'abc', '1e400', '0x10', null, undefined, {}, [], [5], true, false, '__proto__', 'constructor'];
    for (const p of ['phone', 'laptop', 'desktop'] as const) {
      for (const f of FEATURES) for (const v of hostile) {
        const s = setFeature(presetSettings(p), f.key, v);
        check(s);
      }
    }
    function check(s: QualitySettings): void {
      expect(s.pixelRatioMin).toBeLessThanOrEqual(s.pixelRatioMax);
      expect(s.pixelRatioMin).toBeGreaterThan(0);
      expect(s.fogStart).toBeLessThanOrEqual(s.drawDistance);
      expect(s.buildingLodDistances[0]).toBeLessThanOrEqual(s.buildingLodDistances[1]);
      expect(s.buildingLodDistances[1]).toBeLessThanOrEqual(s.buildingLodDistances[2]);
      expect([0, 2, 4]).toContain(s.msaa);
      expect([0, 1, 2]).toContain(s.shadows);
      expect([512, 1024, 2048, 4096]).toContain(s.shadowMapSize);
      expect(['none', 'fxaa', 'smaa']).toContain(s.aa);
      expect(['low', 'medium', 'high']).toContain(s.remotePlayerDetail);
      for (const k of ['post', 'ao', 'bloom', 'toneMapping', 'interiorWindows', 'dynamicResolution'] as const) expect(typeof s[k]).toBe('boolean');
      for (const k of ['frameBudgetMs', 'bloomStrength', 'drawDistance', 'rainParticles', 'maxDynamicLights', 'propDensity', 'terrainLodBias', 'treeImpostorDistance'] as const) expect(Number.isFinite(s[k])).toBe(true);
      expect(Number.isInteger(s.rainParticles) && Number.isInteger(s.maxDynamicLights) && Number.isInteger(s.terrainLodBias)).toBe(true);
    }
  });

  it('saved overrides cannot pollute prototypes or smuggle unknown keys', () => {
    const evil = JSON.parse('{"__proto__":{"polluted":1},"constructor":"x","preset":"desktop","buildingLodDistances":"oops","shadows":2}');
    const s = applyOverrideMap(presetSettings('phone'), evil);
    expect(s.preset).toBe('phone');
    expect(s.shadows).toBe(2);
    expect(Array.isArray(s.buildingLodDistances)).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    for (const junk of [null, 5, 'x', [1, 2], undefined]) expect(applyOverrideMap(presetSettings('phone'), junk)).toEqual(presetSettings('phone'));
  });

  it('does not mutate its input and repeated URL parameters / odd query strings are harmless', () => {
    const base = presetSettings('laptop');
    const frozen = JSON.stringify(base);
    applyOverrides(base, '?shadows=0&shadows=2&post=&bloom&q=&res=abc&res=-1&draw=%%%&blod0=5000');
    expect(JSON.stringify(base)).toBe(frozen);
    const s = applyOverrides(base, '?blod0=5000');
    expect(s.buildingLodDistances[0]).toBe(1000);
    expect(s.buildingLodDistances[2]).toBeGreaterThanOrEqual(1000);
    expect(resolveQuality({ search: '?q=DESKTOP&res=0' }).preset).toBe('desktop');
    expect(resolveQuality({ search: '?q=ultra' }).source).toBe('auto');
  });

  it('pixelRatioBounds is sane for odd device pixel ratios', () => {
    const d = presetSettings('desktop');
    for (const dpr of [NaN, 0, -2, Infinity, 0.5, 1, 1.25, 3, 8]) {
      const b = pixelRatioBounds(d, dpr);
      expect(b.min).toBeGreaterThan(0);
      expect(b.min).toBeLessThanOrEqual(b.max);
      expect(b.max).toBeLessThanOrEqual(d.pixelRatioMax);
      expect(b.max).toBeGreaterThanOrEqual(Math.min(1, d.pixelRatioMax));
    }
  });

  it('detectPreset tolerates garbage navigator / caps values', () => {
    const junk = { userAgent: undefined, maxTouchPoints: NaN, deviceMemory: NaN, hardwareConcurrency: NaN, coarsePointer: undefined };
    const d = detectPreset(junk as never, { maxTextureSize: NaN, rendererString: undefined, isWebGL2: undefined });
    expect(['phone', 'laptop']).toContain(d.preset); // never desktop without evidence
    expect(detectPreset({ hardwareConcurrency: 64, deviceMemory: 8 }, { maxTextureSize: 16384, rendererString: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', isWebGL2: true }).preset).toBe('phone');
  });

  it('planPostChain: post off or zero-strength bloom never yields a bloom pass; every preset chain starts with render and has one output', () => {
    expect(planPostChain({ post: true, ao: false, bloom: true, bloomStrength: 0, aa: 'none' })).toEqual(['render', 'output']);
    for (const p of ['phone', 'laptop', 'desktop'] as const) {
      const c = planPostChain(presetSettings(p));
      if (c.length) { expect(c[0]).toBe('render'); expect(c.filter((x) => x === 'output').length).toBe(1); }
    }
  });
});
