// Where chunk geometry comes from: a Web Worker pool (perf/workerPool.ts) or the main thread.
//   createGeometrySource()   picks workers when the browser has them, else the main-thread source
//   WorkerGeometrySource     perf WorkerPool + chunkWorker.ts; the pool itself falls back to running the same
//                            handler on the main thread (one job per macrotask) if the worker cannot load / dies
//   MainThreadGeometrySource synchronous; the ChunkManager runs these builds INSIDE its frame budget
import { WorkerPool, isCancelled, webWorkerEndpoint, workersAvailable } from '../perf/workerPool.ts';
import { buildChunkGeometry, type ChunkGeometry } from './geometry.ts';
import { BUILD_JOB, streamJobHandlers, type ChunkBuildRequest } from './jobs.ts';

export interface GeometryJob {
  promise: Promise<ChunkGeometry>;
  cancel(): void;
  /** Lower score = sooner (same scale as lod.ts loadPriority). */
  setPriority(score: number): void;
}

export interface GeometrySource {
  /** Asynchronous build (off the main thread when possible). Cancelled jobs reject; test with `isCancelledJob`. */
  build(req: ChunkBuildRequest, score: number): GeometryJob;
  /** Present on synchronous sources only: the ChunkManager then schedules builds inside its own time budget. */
  buildSync?(req: ChunkBuildRequest): ChunkGeometry;
  mode(): 'workers' | 'main-thread';
  dispose(): void;
}

export function isCancelledJob(err: unknown): boolean { return isCancelled(err); }

export class WorkerGeometrySource implements GeometrySource {
  readonly pool: WorkerPool;
  private readonly ownsPool: boolean;

  /** Pass an existing pool (e.g. the game-wide one) only if its worker script also serves `streamJobHandlers`. */
  constructor(opts: { pool?: WorkerPool; size?: number } = {}) {
    this.ownsPool = !opts.pool;
    this.pool = opts.pool ?? new WorkerPool({
      size: opts.size,
      createEndpoint: workersAvailable()
        ? () => webWorkerEndpoint(new Worker(new URL('./chunkWorker.ts', import.meta.url), { type: 'module' }))
        : null,
      handlers: streamJobHandlers,
    });
  }

  build(req: ChunkBuildRequest, score: number): GeometryJob {
    const job = this.pool.run<ChunkGeometry>(BUILD_JOB, req, { priority: -score });
    return { promise: job.promise, cancel: () => job.cancel(), setPriority: (s) => job.setPriority(-s) };
  }
  mode(): 'workers' | 'main-thread' { return this.pool.stats.mode; }
  dispose(): void { if (this.ownsPool) this.pool.dispose(); }
}

export class MainThreadGeometrySource implements GeometrySource {
  buildSync(req: ChunkBuildRequest): ChunkGeometry {
    return buildChunkGeometry(req.buildings, req.ground, req.lod, req.params);
  }
  build(req: ChunkBuildRequest): GeometryJob {
    let cancelled = false;
    const promise = new Promise<ChunkGeometry>((resolve, reject) => {
      setTimeout(() => {
        if (cancelled) { reject(Object.assign(new Error('job cancelled'), { cancelled: true })); return; }
        try { resolve(this.buildSync(req)); } catch (err) { reject(err); }
      }, 0);
    });
    promise.catch(() => { /* a cancellation nobody awaits is not an unhandled rejection */ });
    return { promise, cancel: () => { cancelled = true; }, setPriority: () => { /* runs immediately */ } };
  }
  mode(): 'main-thread' { return 'main-thread'; }
  dispose(): void { /* nothing to free */ }
}

/** Workers when available (`workers !== false`), otherwise the budgeted main-thread source. */
export function createGeometrySource(opts: { workers?: boolean; size?: number } = {}): GeometrySource {
  if (opts.workers !== false && workersAvailable()) return new WorkerGeometrySource({ size: opts.size });
  return new MainThreadGeometrySource();
}
