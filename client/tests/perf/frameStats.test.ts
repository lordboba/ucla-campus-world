import { describe, expect, it } from 'vitest';
import { FrameStats, formatPerfReport, percentileSorted, readHeapMB, type PerfReport } from '../../src/perf/frameStats.ts';
import { PerfMonitor } from '../../src/perf/monitor.ts';
import { overlayRequested } from '../../src/perf/overlay.ts';
import { applyOverrides, presetSettings } from '../../src/perf/settings.ts';

describe('FrameStats', () => {
  it('is empty-safe', () => {
    const fs = new FrameStats(8);
    expect(fs.summary()).toEqual({ frames: 0, avgMs: 0, minMs: 0, maxMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, fps: 0 });
    expect(fs.samples()).toEqual([]);
  });

  it('computes avg / percentiles / fps (nearest rank)', () => {
    const fs = new FrameStats(100);
    for (let i = 1; i <= 100; i++) fs.push(i);
    const s = fs.summary();
    expect(s.frames).toBe(100);
    expect(s.avgMs).toBeCloseTo(50.5, 5);
    expect(s.minMs).toBe(1); expect(s.maxMs).toBe(100);
    expect(s.p50Ms).toBe(50); expect(s.p95Ms).toBe(95); expect(s.p99Ms).toBe(99);
    expect(s.fps).toBeCloseTo(1000 / 50.5, 5);
  });

  it('p95 / p99 expose spikes that the average hides', () => {
    const fs = new FrameStats(200);
    for (let i = 0; i < 200; i++) fs.push(i % 20 === 0 ? 100 : 10); // 5% spikes
    const s = fs.summary();
    expect(s.avgMs).toBeCloseTo(14.5, 5);
    expect(s.p50Ms).toBe(10);
    expect(s.p95Ms).toBe(10);
    expect(s.p99Ms).toBe(100);
  });

  it('wraps around keeping the newest samples in order', () => {
    const fs = new FrameStats(4);
    for (const v of [1, 2, 3, 4, 5, 6]) fs.push(v);
    expect(fs.size).toBe(4);
    expect(fs.total).toBe(6);
    expect(fs.samples()).toEqual([3, 4, 5, 6]);
    expect(fs.summary().avgMs).toBeCloseTo(4.5, 5);
    fs.clear();
    expect(fs.size).toBe(0);
    expect(fs.summary().frames).toBe(0);
  });

  it('ignores invalid samples and reuses the output object', () => {
    const fs = new FrameStats(4);
    for (const v of [NaN, -1, 0, Infinity, 16]) fs.push(v);
    expect(fs.size).toBe(1);
    const out = fs.summary();
    expect(fs.summary(out)).toBe(out);
    expect(out.avgMs).toBe(16);
  });

  it('samples renderer.info and the heap', () => {
    const fs = new FrameStats();
    const c = fs.sampleRenderer({ render: { calls: 42, triangles: 123456 }, memory: { geometries: 7, textures: 9 } });
    expect(c).toEqual({ drawCalls: 42, triangles: 123456, geometries: 7, textures: 9 });
    expect(readHeapMB({ memory: { usedJSHeapSize: 52428800 } })).toBe(50);
    expect(readHeapMB({})).toBeNull();
    expect(readHeapMB(undefined)).toBeNull();
  });

  it('percentileSorted handles edges', () => {
    expect(percentileSorted([], 0, 95)).toBe(0);
    expect(percentileSorted([5], 1, 99)).toBe(5);
    expect(percentileSorted([1, 2, 3, 4], 4, 0)).toBe(1);
    expect(percentileSorted([1, 2, 3, 4], 4, 100)).toBe(4);
  });
});

describe('report formatting / overlay flag', () => {
  const report: PerfReport = {
    frames: 300, avgMs: 16.7, minMs: 15, maxMs: 40.2, p50Ms: 16.6, p95Ms: 18.1, p99Ms: 33.4, fps: 59.9,
    drawCalls: 212, triangles: 1234567, geometries: 80, textures: 31, preset: 'laptop', pixelRatio: 1.25, budgetMs: 16.67,
    totalFrames: 5000, heapMB: 91.2, postPasses: ['render', 'bloom', 'output', 'fxaa'], postFailed: [],
    drs: { enabled: true, load: 1, increases: 1, decreases: 2, suggestDowngrade: false },
  };
  it('formats the overlay text', () => {
    const text = formatPerfReport(report);
    expect(text).toContain('59.9 fps');
    expect(text).toContain('p95 18.1');
    expect(text).toContain('p99 33.4');
    expect(text).toContain('preset laptop  scale 1.25');
    expect(text).toContain('draws 212  tris 1.23M');
    expect(text).toContain('heap 91.2 MB');
    expect(text).toContain('post render>bloom>output>fxaa');
    expect(text).not.toContain('!');
    const bad = formatPerfReport({ ...report, heapMB: null, postPasses: [], postFailed: ['ao'], triangles: 999, drs: { ...report.drs, enabled: false, suggestDowngrade: true } });
    expect(bad).toContain('post off  failed: ao');
    expect(bad).toContain('(fixed)');
    expect(bad).toContain('tris 999');
    expect(bad).not.toContain('heap');
    expect(bad).toContain('sustained overload');
  });
  it('overlayRequested reads ?perf', () => {
    expect(overlayRequested('?perf=1')).toBe(true);
    expect(overlayRequested('?perf')).toBe(true);
    expect(overlayRequested('?perf=0')).toBe(false);
    expect(overlayRequested('?q=phone')).toBe(false);
  });
});

describe('PerfMonitor', () => {
  function fakeInfo() {
    return { autoReset: true, resets: 0, render: { calls: 0, triangles: 0 }, memory: { geometries: 3, textures: 4 }, reset() { this.resets++; this.render.calls = 0; this.render.triangles = 0; } };
  }

  it('applies the bounded pixel ratio at start and takes over renderer.info resets', () => {
    const info = fakeInfo();
    const ratios: number[] = [];
    const m = new PerfMonitor(presetSettings('desktop'), { devicePixelRatio: 1.5, info, onPixelRatio: (r) => ratios.push(r) });
    expect(ratios).toEqual([1.5]); // desktop max 2 capped by DPR 1.5
    expect(info.autoReset).toBe(false);
    m.beginFrame();
    info.render.calls = 10; info.render.triangles = 5000; // scene pass
    info.render.calls += 6; info.render.triangles += 12; // post passes accumulate within the frame
    m.endFrame(16.7);
    expect(info.resets).toBe(1);
    const r = m.getReport();
    expect(r).toMatchObject({ drawCalls: 16, triangles: 5012, geometries: 3, textures: 4, preset: 'desktop', pixelRatio: 1.5, frames: 1, totalFrames: 1 });
    expect(r.budgetMs).toBeCloseTo(16.67, 1);
    expect(r.postPasses).toEqual([]);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r); // plain JSON for page.evaluate
  });

  it('drives dynamic resolution, suggests the next lower preset once, re-arms after a preset switch', () => {
    const ratios: number[] = [];
    const sugg: [string, string | null][] = [];
    const m = new PerfMonitor(presetSettings('laptop'), {
      devicePixelRatio: 2, onPixelRatio: (r) => ratios.push(r), onSuggestDowngrade: (c, l) => sugg.push([c, l]),
      getPostStatus: () => ({ active: ['render', 'output'], failed: ['ao'] }),
    });
    for (let i = 0; i < 1500; i++) m.endFrame(50);
    expect(m.pixelRatio).toBeCloseTo(0.6, 6);
    expect(ratios[0]).toBe(1.5);
    expect(ratios[ratios.length - 1]).toBeCloseTo(0.6, 6);
    expect(sugg).toEqual([['laptop', 'phone']]);
    const rep = m.getReport();
    expect(rep.drs.suggestDowngrade).toBe(true);
    expect(rep.postPasses).toEqual(['render', 'output']);
    expect(rep.postFailed).toEqual(['ao']);

    m.setSettings(presetSettings('phone'));
    expect(m.pixelRatio).toBe(1.25);
    expect(m.getReport().frames).toBe(0);
    for (let i = 0; i < 1500; i++) m.endFrame(80);
    expect(m.pixelRatio).toBeCloseTo(0.5, 6);
    expect(sugg).toEqual([['laptop', 'phone'], ['phone', null]]);
  });

  it('keeps a fixed ratio when dynamic resolution is off', () => {
    const ratios: number[] = [];
    const m = new PerfMonitor(applyOverrides(presetSettings('laptop'), '?res=0.8'), { devicePixelRatio: 2, onPixelRatio: (r) => ratios.push(r) });
    for (let i = 0; i < 1500; i++) m.endFrame(80);
    expect(ratios).toEqual([0.8]);
    expect(m.getReport().drs.enabled).toBe(false);
    // re-applying the same settings re-sends the ratio (a rebuilt composer needs it)
    m.setSettings(applyOverrides(presetSettings('laptop'), '?res=0.8'));
    expect(ratios).toEqual([0.8, 0.8]);
  });
});
