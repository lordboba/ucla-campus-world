import { describe, expect, it } from 'vitest';
import { BENCH_PATH, BenchPath, BenchRecorder, formatBenchReport, frameTimeStats, isSoftwareRenderer, parseBenchRequest, type BenchReport } from '../../src/perf/benchmark.ts';

describe('benchmark path', () => {
  const path = new BenchPath();
  it('is a closed tour from the spawn that visits the quad and the Hill', () => {
    const a = path.at(0), b = path.at(1);
    expect([a.x, a.z]).toEqual([BENCH_PATH[0].x, BENCH_PATH[0].z]);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(1e-6);
    expect(path.length).toBeGreaterThan(1200);
    expect(path.length).toBeLessThan(2400);
    expect(BENCH_PATH.some((p) => p.label === 'Royce quad')).toBe(true);
    expect(BENCH_PATH.some((p) => p.label === 'The Hill')).toBe(true);
  });
  it('moves at constant speed, continuously, and is deterministic', () => {
    let prev = path.at(0, { x: 0, z: 0, yaw: 0, leg: 0 });
    const step = path.length / 400;
    for (let i = 1; i <= 400; i++) {
      const s = path.at(i / 400, { x: 0, z: 0, yaw: 0, leg: 0 });
      const d = Math.hypot(s.x - prev.x, s.z - prev.z);
      expect(d).toBeLessThanOrEqual(step + 1e-6);          // corners cut the chord, never lengthen it
      expect(d).toBeGreaterThan(step * 0.2);                  // a sharp corner (the turn at the quad) shortens the chord
      expect(s.leg).toBeGreaterThanOrEqual(prev.leg);
      expect(Number.isFinite(s.yaw)).toBe(true);
      prev = s;
    }
    expect(path.at(0.37)).toEqual(path.at(0.37));
  });
  it('clamps progress and heads along the leg (yaw 0 = north = -z, PI/2 = west)', () => {
    expect(path.at(-3)).toEqual(path.at(0));
    expect(path.at(7)).toEqual(path.at(1));
    expect(path.at(Number.NaN)).toEqual(path.at(0));
    const p = new BenchPath([{ x: 0, z: 0 }, { x: 0, z: -100 }, { x: -100, z: -100 }]);
    expect(p.at(0.25).yaw).toBeCloseTo(0, 6);
    expect(p.at(0.75).yaw).toBeCloseTo(Math.PI / 2, 6);
    expect(p.at(0.5).yaw).toBeCloseTo(Math.PI / 4, 6); // blended at the corner
    expect(() => new BenchPath([{ x: 0, z: 0 }])).toThrow();
  });
});

describe('frameTimeStats', () => {
  it('computes fps, percentiles and the 1% low', () => {
    const ms = Array.from({ length: 200 }, () => 10);
    ms[17] = 100; ms[101] = 60;
    const s = frameTimeStats(ms);
    expect(s.frames).toBe(200);
    expect(s.avgMs).toBeCloseTo((198 * 10 + 160) / 200, 6);
    expect(s.avgFps).toBeCloseTo(1000 / s.avgMs, 6);
    expect(s.low1Fps).toBeCloseTo(1000 / 80, 6);          // slowest 1% = 2 frames: 100 and 60
    expect(s.p50Ms).toBe(10);
    expect(s.p95Ms).toBe(10);
    expect(s.p99Ms).toBe(10);                              // nearest rank 198 of 200
    expect(s.worstMs).toBe(100);
    expect(s.seconds).toBeCloseTo(2.14, 6);
  });
  it('handles empty, single and junk input', () => {
    expect(frameTimeStats([])).toMatchObject({ frames: 0, avgFps: 0, low1Fps: 0, worstMs: 0 });
    expect(frameTimeStats([20])).toMatchObject({ frames: 1, avgFps: 50, low1Fps: 50, p99Ms: 20, worstMs: 20 });
    expect(frameTimeStats([Number.NaN, -1, 0, Infinity, 25]).frames).toBe(1);
  });
});

describe('BenchRecorder', () => {
  it('accumulates frames, renderer counters and the pixel-ratio range (growing past its first buffer)', () => {
    const r = new BenchRecorder();
    for (let i = 0; i < 5000; i++) r.push(16, 100 + (i % 2) * 100, 1000 + (i % 2) * 2000, i < 2500 ? 1.5 : 0.75);
    r.push(Number.NaN, 0, 0, Number.NaN); // ignored
    const s = r.stats();
    expect(r.frames).toBe(5000);
    expect(s.frames).toBe(5000);
    expect(s.avgFps).toBeCloseTo(62.5, 3);
    expect(s.drawCallsAvg).toBe(150);
    expect(s.drawCallsMax).toBe(200);
    expect(s.trianglesAvg).toBe(2000);
    expect(s.trianglesMax).toBe(3000);
    expect([s.pixelRatioMin, s.pixelRatioMax]).toEqual([0.75, 1.5]);
  });
  it('is all zeros when nothing was recorded', () => {
    expect(new BenchRecorder().stats()).toMatchObject({ frames: 0, drawCallsAvg: 0, drawCallsMax: 0, pixelRatioMin: 0, pixelRatioMax: 0 });
  });
});

describe('report text', () => {
  const report: BenchReport = {
    env: { gpu: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', userAgent: 'UA/1.0', devicePixelRatio: 2, viewport: [1280, 720], timeToFirstFrameMs: 4321, seconds: 40, zone: 'ucla', date: '2026-01-02T03:04:05.000Z' },
    runs: [{
      preset: 'laptop', custom: true, aborted: false, frames: 2400, seconds: 40, avgFps: 60, low1Fps: 31.26, avgMs: 16.67, p50Ms: 16, p95Ms: 20, p99Ms: 30, worstMs: 80.04,
      drawCallsAvg: 250, drawCallsMax: 400, trianglesAvg: 512_345, trianglesMax: 1_234_567, pixelRatioMin: 0.6, pixelRatioMax: 1.5, pixelRatioRange: [0.6, 1.5], dynamicResolution: true,
      resolution: [1920, 1080], geometries: 321, textures: 45, heapMB: 123.4, postPasses: ['render', 'bloom', 'fxaa', 'output'],
    }, {
      preset: 'phone', custom: false, aborted: true, frames: 0, seconds: 0, avgFps: 0, low1Fps: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, worstMs: 0,
      drawCallsAvg: 0, drawCallsMax: 0, trianglesAvg: 0, trianglesMax: 0, pixelRatioMin: 0, pixelRatioMax: 0, pixelRatioRange: [0.5, 1.25], dynamicResolution: false,
      resolution: [640, 360], geometries: 0, textures: 0, heapMB: null, postPasses: [],
    }],
  };
  it('has one block per preset with every requested number', () => {
    const t = formatBenchReport(report);
    const lines = t.split('\n');
    expect(lines[0]).toBe('=== UCLA Campus World benchmark ===');
    expect(lines[lines.length - 1]).toBe('=== end ===');
    expect(t).toContain('SOFTWARE renderer');
    expect(t).toContain('time to first frame: 4.32 s');
    expect(t).toContain('viewport: 1280x720 css px  devicePixelRatio: 2.00');
    expect(t).toContain('user agent: UA/1.0');
    expect(t).toContain('--- preset: laptop (custom overrides) ---');
    expect(t).toContain('fps: avg 60.0  1% low 31.3  (2400 frames in 40.0 s)');
    expect(t).toContain('frame ms: avg 16.7  p50 16.0  p95 20.0  p99 30.0  worst 80.0');
    expect(t).toContain('draw calls: avg 250  max 400');
    expect(t).toContain('triangles: avg 512k  max 1.23M');
    expect(t).toContain('memory: 321 geometries  45 textures  js heap 123.4 MB');
    expect(t).toContain('resolution: 1920x1080 px  pixel ratio 0.60..1.50 reached (allowed 0.60..1.50, dynamic resolution on)');
    expect(t).toContain('post: render > bloom > fxaa > output');
    expect(t).toContain('--- preset: phone (ABORTED early) ---');
    expect(t).toContain('js heap n/a');
    expect(t).toContain('post: off');
    expect(t.match(/--- preset:/g)?.length).toBe(2);
  });
  it('flags software renderers only', () => {
    expect(isSoftwareRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)))')).toBe(true);
    expect(isSoftwareRenderer('llvmpipe (LLVM 15, 256 bits)')).toBe(true);
    expect(isSoftwareRenderer('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)')).toBe(false);
    expect(formatBenchReport({ ...report, env: { ...report.env, gpu: 'Apple M2', timeToFirstFrameMs: null } })).not.toContain('SOFTWARE');
  });
});

describe('parseBenchRequest', () => {
  it('maps ?bench= values to preset lists', () => {
    expect(parseBenchRequest(null, 'laptop')).toBeNull();
    expect(parseBenchRequest('0', 'laptop')).toBeNull();
    expect(parseBenchRequest('1', 'laptop')).toEqual(['laptop']);
    expect(parseBenchRequest('', 'phone')).toEqual(['phone']);
    expect(parseBenchRequest('all', 'laptop')).toEqual(['phone', 'laptop', 'desktop']);
    expect(parseBenchRequest('Desktop', 'laptop')).toEqual(['desktop']);
  });
});
