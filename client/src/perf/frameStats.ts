// FrameStats: fixed-size ring buffer of frame times with avg / percentiles, plus renderer.info and JS heap
// sampling. Pure apart from the optional `performance.memory` read; the renderer is passed in structurally.

/** Structural subset of THREE.WebGLRenderer['info'] (so tests need no WebGL). */
export interface RendererInfoLike {
  render: { calls: number; triangles: number; frame?: number };
  memory: { geometries: number; textures: number };
}

export interface FrameSummary {
  /** Number of frames the statistics cover (<= capacity). */
  frames: number;
  avgMs: number;
  minMs: number;
  maxMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  /** 1000 / avgMs. */
  fps: number;
}

export interface RendererCounters { drawCalls: number; triangles: number; geometries: number; textures: number; }

const EMPTY: FrameSummary = { frames: 0, avgMs: 0, minMs: 0, maxMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, fps: 0 };

/** Nearest-rank percentile of an ascending-sorted array slice [0, n). */
export function percentileSorted(sorted: ArrayLike<number>, n: number, p: number): number {
  if (n <= 0) return 0;
  const rank = Math.ceil((p / 100) * n);
  return sorted[Math.min(n - 1, Math.max(0, rank - 1))];
}

export class FrameStats {
  readonly capacity: number;
  private readonly buf: Float32Array;
  private readonly scratch: Float32Array;
  private head = 0;
  private count = 0;
  /** Total frames pushed since construction / clear (not capped). */
  total = 0;
  readonly counters: RendererCounters = { drawCalls: 0, triangles: 0, geometries: 0, textures: 0 };

  constructor(capacity = 300) {
    this.capacity = Math.max(1, capacity | 0);
    this.buf = new Float32Array(this.capacity);
    this.scratch = new Float32Array(this.capacity);
  }

  /** Record one frame duration (ms). Allocation-free. Non-finite / non-positive values are ignored; absurd ones are capped at 1e6 ms. */
  push(frameMs: number): void {
    if (!(frameMs > 0) || !Number.isFinite(frameMs)) return;
    this.buf[this.head] = frameMs > 1e6 ? 1e6 : frameMs; // keep the float32 buffer (and so the average) finite
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
    this.total++;
  }

  get size(): number { return this.count; }

  clear(): void { this.head = 0; this.count = 0; this.total = 0; }

  /** Copy of the buffered frame times, oldest first. */
  samples(): number[] {
    const out: number[] = [];
    const start = (this.head - this.count + this.capacity) % this.capacity;
    for (let i = 0; i < this.count; i++) out.push(this.buf[(start + i) % this.capacity]);
    return out;
  }

  /** Statistics over the buffered frames. Sorts a scratch copy: call at overlay rate, not every frame. */
  summary(out: FrameSummary = { ...EMPTY }): FrameSummary {
    const n = this.count;
    if (n === 0) return Object.assign(out, EMPTY);
    let sum = 0;
    for (let i = 0; i < n; i++) { const v = this.buf[i]; this.scratch[i] = v; sum += v; }
    const sorted = this.scratch.subarray(0, n).sort();
    out.frames = n;
    out.avgMs = sum / n;
    out.minMs = sorted[0];
    out.maxMs = sorted[n - 1];
    out.p50Ms = percentileSorted(sorted, n, 50);
    out.p95Ms = percentileSorted(sorted, n, 95);
    out.p99Ms = percentileSorted(sorted, n, 99);
    out.fps = out.avgMs > 0 ? 1000 / out.avgMs : 0;
    return out;
  }

  /**
   * Read renderer.info after the frame's last render call. For totals across all post-processing passes the
   * renderer must run with `info.autoReset = false` and `info.reset()` once per frame (PerfMonitor does that).
   */
  sampleRenderer(info: RendererInfoLike): RendererCounters {
    const c = this.counters;
    c.drawCalls = info.render.calls;
    c.triangles = info.render.triangles;
    c.geometries = info.memory.geometries;
    c.textures = info.memory.textures;
    return c;
  }
}

/** Used JS heap in MB (Chromium only), or null when the browser does not expose it. */
export function readHeapMB(perf: unknown = typeof performance !== 'undefined' ? performance : undefined): number | null {
  const mem = (perf as { memory?: { usedJSHeapSize?: number } } | undefined)?.memory;
  const used = mem?.usedJSHeapSize;
  return typeof used === 'number' && used > 0 ? Math.round((used / 1048576) * 10) / 10 : null;
}

/** What `getPerfReport()` returns (plain JSON so Playwright can read it through page.evaluate). */
export interface PerfReport extends FrameSummary, RendererCounters {
  preset: string;
  pixelRatio: number;
  budgetMs: number;
  /** Total frames since start. */
  totalFrames: number;
  heapMB: number | null;
  /** Post-processing passes currently active, in order, and passes that were disabled after a failure. */
  postPasses: string[];
  postFailed: string[];
  /** Dynamic-resolution diagnostics. */
  drs: { enabled: boolean; load: number; increases: number; decreases: number; suggestDowngrade: boolean };
}

function f1(n: number): string { return n.toFixed(1); }

/** Text shown in the debug overlay (pure; tested). */
export function formatPerfReport(r: PerfReport): string {
  const lines = [
    `${f1(r.fps)} fps  ${f1(r.avgMs)} ms  (budget ${f1(r.budgetMs)})`,
    `p95 ${f1(r.p95Ms)}  p99 ${f1(r.p99Ms)}  max ${f1(r.maxMs)} ms`,
    `preset ${r.preset}  scale ${r.pixelRatio.toFixed(2)}${r.drs.enabled ? '' : ' (fixed)'}`,
    `draws ${r.drawCalls}  tris ${r.triangles >= 1e6 ? (r.triangles / 1e6).toFixed(2) + 'M' : r.triangles >= 1e3 ? f1(r.triangles / 1e3) + 'k' : String(r.triangles)}`,
    `geom ${r.geometries}  tex ${r.textures}${r.heapMB !== null ? `  heap ${f1(r.heapMB)} MB` : ''}`,
    `post ${r.postPasses.length ? r.postPasses.join('>') : 'off'}${r.postFailed.length ? `  failed: ${r.postFailed.join(',')}` : ''}`,
  ];
  if (r.drs.suggestDowngrade) lines.push('! sustained overload at min scale');
  return lines.join('\n');
}
