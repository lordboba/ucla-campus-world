// Asynchronous front end for buildTerrainTile: a module Worker when the platform has one, otherwise (node, old
// browsers, CSP without worker-src, worker script failing to load) a time-sliced main-thread queue. Either way
// build() returns a promise for the same typed arrays, so callers never care which path ran.
import { buildTerrainTile } from './tile.ts';
import type { TileGeometryData, TileParams } from './tile.ts';

export interface TileBuilderOptions {
  /** false = never start a Worker (default true: use one when available). */
  worker?: boolean;
  /** Main-thread fallback: milliseconds of tile building per time slice (default 4). */
  sliceMs?: number;
}

interface Pending {
  id: number;
  heights: Float32Array;
  params: TileParams;
  resolve(data: TileGeometryData): void;
  reject(err: Error): void;
}

interface WorkerReply { id: number; data?: TileGeometryData; error?: string; }

export class TerrainTileBuilder {
  /** 'worker' while a Worker is in use, 'main' after falling back (or when workers are disabled/unavailable). */
  mode: 'worker' | 'main' = 'main';
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly inFlight = new Map<number, Pending>();   // sent to the worker, awaiting a reply
  private readonly queue: Pending[] = [];                   // main-thread queue
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly sliceMs: number;
  private disposed = false;

  constructor(opts: TileBuilderOptions = {}) {
    this.sliceMs = opts.sliceMs ?? 4;
    if (opts.worker !== false && typeof Worker !== 'undefined') {
      try {
        const w = new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (ev: MessageEvent<WorkerReply>) => this.onReply(ev.data);
        w.onerror = (ev) => { ev.preventDefault?.(); this.fallBack(); };
        w.onmessageerror = () => this.fallBack();
        this.worker = w;
        this.mode = 'worker';
      } catch {
        this.worker = null;
      }
    }
  }

  /** Jobs requested but not finished yet. */
  get pending(): number { return this.inFlight.size + this.queue.length; }

  /**
   * Build a tile. `heights` (see buildTerrainTile) is TRANSFERRED to the worker: do not reuse the array afterwards.
   * The promise rejects only when the builder is disposed first or the parameters are invalid.
   */
  build(heights: Float32Array, params: TileParams): Promise<TileGeometryData> {
    return new Promise<TileGeometryData>((resolve, reject) => {
      if (this.disposed) { reject(new Error('terrain tile builder disposed')); return; }
      const job: Pending = { id: this.nextId++, heights, params, resolve, reject };
      if (this.worker) {
        this.inFlight.set(job.id, job);
        try {
          // keep a copy only if the transfer fails; normally the worker takes ownership
          this.worker.postMessage({ id: job.id, heights, params }, [heights.buffer as ArrayBuffer]);
        } catch {
          this.fallBack();
        }
      } else {
        this.queue.push(job);
        this.schedule();
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
    const err = new Error('terrain tile builder disposed');
    for (const job of this.inFlight.values()) job.reject(err);
    for (const job of this.queue) job.reject(err);
    this.inFlight.clear();
    this.queue.length = 0;
  }

  private onReply(reply: WorkerReply): void {
    const job = this.inFlight.get(reply.id);
    if (!job) return;
    this.inFlight.delete(reply.id);
    if (reply.data) job.resolve(reply.data); else job.reject(new Error(reply.error ?? 'terrain worker failed'));
  }

  /** The worker is unusable: finish everything it still owes us on the main thread. */
  private fallBack(): void {
    if (this.worker) { try { this.worker.terminate(); } catch { /* already gone */ } }
    this.worker = null;
    this.mode = 'main';
    if (this.disposed) return;
    for (const job of this.inFlight.values()) {
      // heights transferred to a dead worker are detached (length 0): such a job cannot be rebuilt here
      if (job.heights.length === 0) job.reject(new Error('terrain worker lost the job'));
      else this.queue.push(job);
    }
    this.inFlight.clear();
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== null || this.queue.length === 0) return;
    this.timer = setTimeout(() => { this.timer = null; this.pump(); }, 0);
  }

  private pump(): void {
    const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
    const end = now() + this.sliceMs;
    do {
      const job = this.queue.shift();
      if (!job) break;
      try { job.resolve(buildTerrainTile(job.heights, job.params)); }
      catch (err) { job.reject(err instanceof Error ? err : new Error(String(err))); }
    } while (now() < end);
    this.schedule();
  }
}
