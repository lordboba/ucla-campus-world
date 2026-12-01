// In-game benchmark — the PURE part: the fixed camera path, the per-run sample recorder, the statistics and
// the plain-text report the player copies into a chat. No DOM, no WebGL (unit tested in tests/perf/benchmark.test.ts).
// The wiring (menu button, ?bench=1, results card, window.__game.benchmark) is app/features/benchmark.ts.

import { percentileSorted } from './frameStats.ts';

// ---------------------------------------------------------------------------------------------
// Camera path
// ---------------------------------------------------------------------------------------------

export interface PathPoint { x: number; z: number; label?: string }
export interface PathSample { x: number; z: number; /** Heading (yaw convention of the game: 0 = north = -z, PI/2 = west). */ yaw: number; /** Index of the leg the sample is on. */ leg: number }

/**
 * The fixed tour in zone 'ucla' (local metres, x east / z south): Bruin Plaza spawn -> Bruin Walk -> Royce quad
 * -> Janss Steps -> the Hill (the dorms) -> back. ~1.6 km; flown at constant speed, so the same path is covered
 * whatever the frame rate.
 */
export const BENCH_PATH: readonly PathPoint[] = [
  { x: -94, z: 0, label: 'Bruin Plaza' },
  { x: -20, z: 22, label: 'Bruin Walk' },
  { x: 62, z: 14 },
  { x: 118, z: -50 },
  { x: 165, z: -135, label: 'Royce quad' },
  { x: 100, z: -132, label: 'Janss Steps (top)' },
  { x: 30, z: -132, label: 'Janss Steps (bottom)' },
  { x: -180, z: -110 },
  { x: -420, z: -95 },
  { x: -590, z: -110, label: 'The Hill' },
  { x: -520, z: 20 },
  { x: -300, z: 30 },
  { x: -94, z: 0, label: 'Bruin Plaza' },
];
export const BENCH_SECONDS = 40;

export class BenchPath {
  readonly length: number;
  private readonly cum: number[] = [0];
  constructor(readonly points: readonly PathPoint[] = BENCH_PATH) {
    if (points.length < 2) throw new Error('a benchmark path needs at least two points');
    let len = 0;
    for (let i = 1; i < points.length; i++) { len += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z); this.cum.push(len); }
    this.length = len;
  }

  /** Position + heading at progress u in [0, 1] (clamped). The heading is blended over the last / first 12 m of a leg so corners do not snap. */
  at(u: number, out: PathSample = { x: 0, z: 0, yaw: 0, leg: 0 }): PathSample {
    const d = Math.min(1, Math.max(0, Number.isFinite(u) ? u : 0)) * this.length;
    const pts = this.points, cum = this.cum;
    let i = 1;
    while (i < pts.length - 1 && cum[i] < d) i++;
    const a = pts[i - 1], b = pts[i], segLen = cum[i] - cum[i - 1];
    const t = segLen > 0 ? (d - cum[i - 1]) / segLen : 0;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.leg = i - 1;
    let yaw = legYaw(a, b);
    const BLEND = 12, toEnd = cum[i] - d, fromStart = d - cum[i - 1];
    if (i < pts.length - 1 && toEnd < BLEND) yaw = mixAngle(yaw, legYaw(b, pts[i + 1]), 0.5 * (1 - toEnd / BLEND));
    else if (i > 1 && fromStart < BLEND) yaw = mixAngle(yaw, legYaw(pts[i - 2], a), 0.5 * (1 - fromStart / BLEND));
    out.yaw = yaw;
    return out;
  }
}

function legYaw(a: PathPoint, b: PathPoint): number { return Math.atan2(-(b.x - a.x), -(b.z - a.z)); }
function mixAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

// ---------------------------------------------------------------------------------------------
// Recorder + statistics
// ---------------------------------------------------------------------------------------------

export interface BenchStats {
  frames: number;
  seconds: number;
  avgFps: number;
  /** 1000 / mean of the slowest 1 % of frames (at least one frame). */
  low1Fps: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  worstMs: number;
  drawCallsAvg: number;
  drawCallsMax: number;
  trianglesAvg: number;
  trianglesMax: number;
  pixelRatioMin: number;
  pixelRatioMax: number;
}

/** Statistics of a list of frame durations (ms). Pure. */
export function frameTimeStats(frameMs: ArrayLike<number>): Pick<BenchStats, 'frames' | 'seconds' | 'avgFps' | 'low1Fps' | 'avgMs' | 'p50Ms' | 'p95Ms' | 'p99Ms' | 'worstMs'> {
  const vals: number[] = [];
  for (let i = 0; i < frameMs.length; i++) { const v = frameMs[i]; if (Number.isFinite(v) && v > 0) vals.push(v); }
  const n = vals.length;
  if (n === 0) return { frames: 0, seconds: 0, avgFps: 0, low1Fps: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, worstMs: 0 };
  vals.sort((a, b) => a - b);
  let sum = 0;
  for (const v of vals) sum += v;
  const k = Math.max(1, Math.ceil(n / 100));
  let slow = 0;
  for (let i = n - k; i < n; i++) slow += vals[i];
  const avgMs = sum / n;
  return {
    frames: n, seconds: sum / 1000, avgFps: 1000 / avgMs, low1Fps: 1000 / (slow / k), avgMs,
    p50Ms: percentileSorted(vals, n, 50), p95Ms: percentileSorted(vals, n, 95), p99Ms: percentileSorted(vals, n, 99), worstMs: vals[n - 1],
  };
}

/** Collects one benchmark run frame by frame (growable typed arrays: no per-frame garbage). */
export class BenchRecorder {
  private ms = new Float32Array(4096);
  private n = 0;
  private calls = 0; private callsMax = 0;
  private tris = 0; private trisMax = 0;
  private counted = 0;
  private prMin = Infinity; private prMax = -Infinity;

  /** One frame: its duration, the renderer counters of that frame and the pixel ratio it was drawn at. */
  push(frameMs: number, drawCalls: number, triangles: number, pixelRatio: number): void {
    if (Number.isFinite(frameMs) && frameMs > 0) {
      if (this.n === this.ms.length) { const g = new Float32Array(this.n * 2); g.set(this.ms); this.ms = g; }
      this.ms[this.n++] = frameMs;
    }
    if (drawCalls > 0) {
      this.counted++;
      this.calls += drawCalls; if (drawCalls > this.callsMax) this.callsMax = drawCalls;
      this.tris += triangles; if (triangles > this.trisMax) this.trisMax = triangles;
    }
    if (Number.isFinite(pixelRatio) && pixelRatio > 0) {
      if (pixelRatio < this.prMin) this.prMin = pixelRatio;
      if (pixelRatio > this.prMax) this.prMax = pixelRatio;
    }
  }

  get frames(): number { return this.n; }

  stats(): BenchStats {
    const c = Math.max(1, this.counted);
    return {
      ...frameTimeStats(this.ms.subarray(0, this.n)),
      drawCallsAvg: Math.round(this.calls / c), drawCallsMax: this.callsMax,
      trianglesAvg: Math.round(this.tris / c), trianglesMax: this.trisMax,
      pixelRatioMin: Number.isFinite(this.prMin) ? this.prMin : 0, pixelRatioMax: Number.isFinite(this.prMax) ? this.prMax : 0,
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------

export interface BenchRun extends BenchStats {
  preset: string;
  /** True when individual settings differ from the preset's defaults (URL overrides such as ?res=0.5). */
  custom: boolean;
  /** Pixel-ratio range the preset allows on this display, and whether dynamic resolution may move in it. */
  pixelRatioRange: [number, number];
  dynamicResolution: boolean;
  /** Drawing buffer at the end of the run (px). */
  resolution: [number, number];
  geometries: number;
  textures: number;
  /** Used JS heap (MB) at the end of the run; null where the browser does not expose it. */
  heapMB: number | null;
  postPasses: string[];
  /** True when the run was stopped early (Esc). */
  aborted: boolean;
}

export interface BenchEnvironment {
  /** Unmasked WebGL renderer string. */
  gpu: string;
  userAgent: string;
  devicePixelRatio: number;
  /** CSS size of the canvas. */
  viewport: [number, number];
  /** ms from navigation start to the first rendered frame (null when unknown). */
  timeToFirstFrameMs: number | null;
  /** Requested duration of one run. */
  seconds: number;
  zone: string;
  /** ISO timestamp of the run. */
  date: string;
  version?: string;
}

export interface BenchReport { env: BenchEnvironment; runs: BenchRun[] }

const f1 = (n: number): string => (Number.isFinite(n) ? n.toFixed(1) : '-');
const f2 = (n: number): string => (Number.isFinite(n) ? n.toFixed(2) : '-');
const big = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(0)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)));

/** True for software rasterisers (SwiftShader / llvmpipe ...): their numbers say nothing about a real GPU. */
export function isSoftwareRenderer(gpu: string): boolean { return /swiftshader|llvmpipe|software|softpipe|microsoft basic render/i.test(gpu); }

/** The plain-text block behind "Copy report" (pure; one fixed layout so pasted reports can be compared). */
export function formatBenchReport(r: BenchReport): string {
  const e = r.env;
  const lines: string[] = [
    '=== UCLA Campus World benchmark ===',
    `date: ${e.date}${e.version ? `  build: ${e.version}` : ''}`,
    `gpu: ${e.gpu || 'unknown'}${isSoftwareRenderer(e.gpu) ? '  (SOFTWARE renderer — not representative of a real GPU)' : ''}`,
    `viewport: ${e.viewport[0]}x${e.viewport[1]} css px  devicePixelRatio: ${f2(e.devicePixelRatio)}`,
    `time to first frame: ${e.timeToFirstFrameMs === null ? 'n/a' : `${(e.timeToFirstFrameMs / 1000).toFixed(2)} s`}`,
    `path: ${e.zone} fixed tour, ${f1(e.seconds)} s per preset, sky pinned to clear noon`,
    `user agent: ${e.userAgent}`,
  ];
  for (const run of r.runs) {
    lines.push(
      '',
      `--- preset: ${run.preset}${run.custom ? ' (custom overrides)' : ''}${run.aborted ? ' (ABORTED early)' : ''} ---`,
      `fps: avg ${f1(run.avgFps)}  1% low ${f1(run.low1Fps)}  (${run.frames} frames in ${f1(run.seconds)} s)`,
      `frame ms: avg ${f1(run.avgMs)}  p50 ${f1(run.p50Ms)}  p95 ${f1(run.p95Ms)}  p99 ${f1(run.p99Ms)}  worst ${f1(run.worstMs)}`,
      `draw calls: avg ${run.drawCallsAvg}  max ${run.drawCallsMax}`,
      `triangles: avg ${big(run.trianglesAvg)}  max ${big(run.trianglesMax)}`,
      `memory: ${run.geometries} geometries  ${run.textures} textures  js heap ${run.heapMB === null ? 'n/a' : `${f1(run.heapMB)} MB`}`,
      `resolution: ${run.resolution[0]}x${run.resolution[1]} px  pixel ratio ${f2(run.pixelRatioMin)}..${f2(run.pixelRatioMax)} reached`
        + ` (allowed ${f2(run.pixelRatioRange[0])}..${f2(run.pixelRatioRange[1])}, dynamic resolution ${run.dynamicResolution ? 'on' : 'off'})`,
      `post: ${run.postPasses.length ? run.postPasses.join(' > ') : 'off'}`,
    );
  }
  lines.push('=== end ===');
  return lines.join('\n');
}

/** Which presets a `?bench=` value / a `benchmark({ preset })` argument asks for; null = not a benchmark request. */
export function parseBenchRequest(value: string | null | undefined, current: string): string[] | null {
  if (value === null || value === undefined) return null;
  const v = value.trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'off') return null;
  if (v === 'all') return ['phone', 'laptop', 'desktop'];
  if (v === 'phone' || v === 'laptop' || v === 'desktop') return [v];
  return [current];
}
