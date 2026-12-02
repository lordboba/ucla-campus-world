import { describe, expect, it } from 'vitest';
import { FrameStats, percentileSorted, readHeapMB } from '../../src/perf/frameStats.ts';
import { PerfMonitor } from '../../src/perf/monitor.ts';
import { applyOverrides, presetSettings, setFeature } from '../../src/perf/settings.ts';

describe('FrameStats', () => {
  it('computes avg / percentiles / fps (nearest rank), empty-safe', () => {
    expect(new FrameStats(8).summary()).toEqual({ frames: 0, avgMs: 0, minMs: 0, maxMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, fps: 0 });
    const fs = new FrameStats(100);
    for (let i = 1; i <= 100; i++) fs.push(i);
    const s = fs.summary();
    expect(s).toMatchObject({ frames: 100, minMs: 1, maxMs: 100, p50Ms: 50, p95Ms: 95, p99Ms: 99 });
    expect(s.avgMs).toBeCloseTo(50.5, 5);
    expect(s.fps).toBeCloseTo(1000 / 50.5, 5);
    for (const [arr, n, p, want] of [[[], 0, 95, 0], [[5], 1, 99, 5], [[1, 2, 3], 3, 50, 2], [[1, 2, 3, 4], 4, 0, 1], [[1, 2, 3, 4], 4, 100, 4]] as [number[], number, number, number][]) {
      expect(percentileSorted(arr, n, p)).toBe(want);
    }
  });

  it('wraps around keeping the newest samples in order; clear() after wrap-around starts clean', () => {
    const fs = new FrameStats(4);
    for (const v of [1, 2, 3, 4, 5, 6]) fs.push(v);
    expect(fs.size).toBe(4);
    expect(fs.total).toBe(6);
    expect(fs.samples()).toEqual([3, 4, 5, 6]);
    expect(fs.summary().avgMs).toBeCloseTo(4.5, 5);
    fs.clear();
    expect(fs.summary().frames).toBe(0);
    fs.push(1); fs.push(3);
    expect(fs.samples()).toEqual([1, 3]);
    expect(fs.summary()).toMatchObject({ frames: 2, avgMs: 2, minMs: 1, maxMs: 3 });
  });

  it('ignores invalid samples and coerces a bad capacity', () => {
    const fs = new FrameStats(4);
    for (const v of [NaN, -1, 0, Infinity, 16]) fs.push(v);
    expect(fs.size).toBe(1);
    expect(fs.summary().avgMs).toBe(16);
    for (const cap of [0, 2.7, NaN]) {
      const f = new FrameStats(cap);
      for (let i = 1; i <= 5; i++) f.push(i);
      expect(f.summary()).toMatchObject({ frames: f.capacity, maxMs: 5 });
      expect(f.total).toBe(5);
    }
  });
});

it('readHeapMB converts bytes to MB or reports null', () => {
  expect(readHeapMB({ memory: { usedJSHeapSize: 52428800 } })).toBe(50);
  expect(readHeapMB({})).toBeNull();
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

  it('a devicePixelRatio change re-clamps the range (NaN keeps the last one)', () => {
    const m = new PerfMonitor(presetSettings('desktop'), { devicePixelRatio: 2 });
    expect(m.pixelRatio).toBe(2);
    m.setSettings(presetSettings('desktop'), 1);
    expect(m.pixelRatio).toBe(1);
    expect(m.getReport().drs.enabled).toBe(true);
    m.setSettings(presetSettings('desktop'), NaN);
    expect(m.pixelRatio).toBe(1);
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

  it('keeps a fixed ratio when dynamic resolution is off, yet sustained overload still suggests a downgrade', () => {
    const ratios: number[] = [];
    const sugg: (string | null)[] = [];
    const m = new PerfMonitor(applyOverrides(presetSettings('desktop'), '?dynres=0'), { devicePixelRatio: 2, onPixelRatio: (r) => ratios.push(r), onSuggestDowngrade: (_c, l) => sugg.push(l) });
    for (let i = 0; i < 1500; i++) m.endFrame(50);
    expect(ratios).toEqual([2]);
    expect(m.getReport().drs.enabled).toBe(false);
    expect(sugg).toEqual(['laptop']);
    // re-applying the same settings re-sends the ratio (a rebuilt composer needs it)
    m.setSettings(applyOverrides(presetSettings('desktop'), '?dynres=0'));
    expect(ratios).toEqual([2, 2]);
  });

  it('a per-feature tweak keeps the ratio the controller found; a range change or preset switch restarts', () => {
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
    expect(ratios[ratios.length - 1]).toBe(1.2); // a ratio forced by new bounds is reported
    m.setSettings(presetSettings('desktop'));
    expect(m.pixelRatio).toBe(2);
    expect(m.getReport().frames).toBe(0);
  });
});

describe('PerfMonitor.setScene (resolution per scene)', () => {
  // Uncapped frames whose cost is proportional to the pixel count: the campus fits the 16.7 ms budget at ratio
  // 1, a room is cheap enough for the maximum (desktop preset on a Retina display: 0.75 to 2).
  const campus = (r: number) => 15 * r * r;
  const room = (r: number) => 3 * r * r;
  const run = (m: PerfMonitor, cost: (r: number) => number, ms: number) => { for (let t = 0; t < ms;) { const f = cost(m.pixelRatio); m.endFrame(f); t += f; } };

  it('back on the campus after a building, the campus ratio comes back at once instead of the room\'s', () => {
    const ratios: number[] = [];
    const m = new PerfMonitor(presetSettings('desktop'), { devicePixelRatio: 2, onPixelRatio: (r) => ratios.push(r) });
    const campusScene = {}, roomScene = {};
    m.setScene(campusScene);
    run(m, campus, 20000);
    const settled = m.pixelRatio;
    expect(settled).toBeGreaterThan(0.75);
    expect(settled).toBeLessThanOrEqual(1.05);
    m.setScene(roomScene); // a scene not seen before starts where the last one was
    expect(m.pixelRatio).toBe(settled);
    run(m, room, 60000);
    expect(m.pixelRatio).toBe(2);
    m.setScene(campusScene);
    expect(m.pixelRatio).toBe(settled);
    expect(ratios[ratios.length - 1]).toBe(settled); // applied to the renderer at the switch, before the first frame
    // and it holds there: no step down, no probe up in the next seconds
    const changes = ratios.length;
    run(m, campus, 5000);
    expect(ratios.length).toBe(changes);
  });

  it('the same scene again only forgets the history; a preset switch since keeps the remembered ratio within the new bounds', () => {
    const m = new PerfMonitor(presetSettings('desktop'), { devicePixelRatio: 2 });
    const campusScene = {}, roomScene = {};
    m.setScene(campusScene);
    run(m, campus, 20000);
    const settled = m.pixelRatio;
    m.setScene(campusScene);
    expect(m.pixelRatio).toBe(settled);
    m.setScene(roomScene);
    run(m, room, 60000);
    m.setSettings(presetSettings('laptop'), 2); // laptop: 0.6 to 1.5, restarts at the top
    expect(m.pixelRatio).toBe(1.5);
    m.setScene(campusScene);
    expect(m.pixelRatio).toBe(settled);
  });
});
