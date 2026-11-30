// WorkerPool: priority job queue for geometry builds in Web Workers, with cancellation, worker respawn and a
// main-thread fallback. The scheduling core is pure — the worker transport is injected as `WorkerEndpoint`
// (tests use in-memory fakes); `webWorkerEndpoint()` adapts a real Worker and `serveWorker()` is the
// worker-side counterpart.
//
//   // main thread
//   const pool = new WorkerPool({
//     createEndpoint: () => webWorkerEndpoint(new Worker(new URL('./build.worker.ts', import.meta.url), { type: 'module' })),
//     handlers,                       // same handlers, used when Workers are unavailable
//   });
//   const job = pool.run<ChunkMesh>('buildChunk', { cx, cz }, { priority: -distance });
//   job.promise.then(upload, ignoreCancelled);   job.cancel();   job.setPriority(p);
//
//   // build.worker.ts
//   serveWorker(handlers);            // typed arrays in the result are transferred, not copied

export interface JobRequest { id: number; type: string; payload: unknown; }
export type JobResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** One worker as seen by the pool. */
export interface WorkerEndpoint {
  post(message: JobRequest, transfer: Transferable[]): void;
  /** Set by the pool. */
  onMessage: ((message: JobResponse) => void) | null;
  /** Set by the pool; call when the worker crashed / failed to load. */
  onError: ((error: unknown) => void) | null;
  terminate(): void;
}

/** Marks a handler result with an explicit transfer list (otherwise typed arrays are collected automatically). */
export interface TransferResult<R> { __transfer: Transferable[]; result: R; }
export function withTransfer<R>(result: R, transfer: Transferable[]): TransferResult<R> { return { __transfer: transfer, result }; }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type JobHandler = (payload: any) => unknown | Promise<unknown>;
export type JobHandlers = Record<string, JobHandler>;

export class JobCancelledError extends Error {
  readonly cancelled = true;
  constructor(message = 'job cancelled') { super(message); this.name = 'JobCancelledError'; }
}
export function isCancelled(err: unknown): boolean { return !!err && (err as { cancelled?: boolean }).cancelled === true; }

/** Unique ArrayBuffers of typed arrays / buffers found in `value` (objects and arrays, up to `depth` levels). */
export function collectTransferables(value: unknown, depth = 3, out: Transferable[] = []): Transferable[] {
  if (value === null || typeof value !== 'object') return out;
  if (value instanceof ArrayBuffer) { if (!out.includes(value)) out.push(value); return out; }
  if (ArrayBuffer.isView(value)) {
    const b = value.buffer;
    if (b instanceof ArrayBuffer && !out.includes(b)) out.push(b);
    return out;
  }
  if (depth <= 0) return out;
  if (Array.isArray(value)) { for (const v of value) collectTransferables(v, depth - 1, out); return out; }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return out; // only plain objects are walked
  for (const k in value as Record<string, unknown>) collectTransferables((value as Record<string, unknown>)[k], depth - 1, out);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Pure priority queue: higher priority first, FIFO among equals.
// ---------------------------------------------------------------------------------------------

export interface QueueEntry { id: number; priority: number; seq: number; }

export class JobQueue<T extends QueueEntry> {
  private items: T[] = []; // kept sorted: best candidate LAST (pop is O(1))
  get length(): number { return this.items.length; }

  private static before(a: QueueEntry, b: QueueEntry): boolean {
    // true when `a` must run before `b`
    return a.priority !== b.priority ? a.priority > b.priority : a.seq < b.seq;
  }

  push(item: T): void {
    const arr = this.items;
    let lo = 0, hi = arr.length;
    while (lo < hi) { // first index whose element runs before `item` or equal -> insert position
      const mid = (lo + hi) >> 1;
      if (JobQueue.before(arr[mid], item)) hi = mid; else lo = mid + 1;
    }
    arr.splice(lo, 0, item);
  }

  pop(): T | undefined { return this.items.pop(); }
  peek(): T | undefined { return this.items[this.items.length - 1]; }

  remove(id: number): T | undefined {
    const i = this.items.findIndex((it) => it.id === id);
    return i < 0 ? undefined : this.items.splice(i, 1)[0];
  }

  reprioritize(id: number, priority: number): boolean {
    const it = this.remove(id);
    if (!it) return false;
    it.priority = priority;
    this.push(it);
    return true;
  }

  drain(): T[] { const all = this.items.reverse(); this.items = []; return all; }
}

// ---------------------------------------------------------------------------------------------
// Pool
// ---------------------------------------------------------------------------------------------

export interface RunOptions {
  /** Higher runs first. Default 0. Typical: negative distance to the camera. */
  priority?: number;
  /** Buffers to transfer to the worker (they become unusable on the calling side). Default: copy. */
  transfer?: Transferable[];
}

export interface PoolJob<R> {
  readonly id: number;
  readonly promise: Promise<R>;
  /** Queued: never runs. Running: the result is discarded. The promise rejects with JobCancelledError
   *  (test with `isCancelled(err)`; an un-awaited cancellation does not raise "unhandled rejection"). */
  cancel(): void;
  /** Re-order a queued job (no effect once running). */
  setPriority(priority: number): void;
}

export interface WorkerPoolOptions {
  /** Max parallel workers. Default `defaultPoolSize()`. */
  size?: number;
  /** Creates worker i. Omit / null / throwing -> main-thread fallback. */
  createEndpoint?: ((index: number) => WorkerEndpoint) | null;
  /** Handlers for the main-thread fallback (normally the same object the worker script serves). */
  handlers?: JobHandlers;
  /** How the main-thread fallback yields between jobs. Default setTimeout(fn, 0). */
  defer?: (fn: () => void) => void;
  /** Worker crashes tolerated before the pool switches to the main-thread fallback. Default 3. */
  maxRespawns?: number;
}

export interface PoolStats { mode: 'workers' | 'main-thread'; workers: number; queued: number; running: number; completed: number; failed: number; cancelled: number; respawns: number; }

interface Entry extends QueueEntry {
  type: string;
  payload: unknown;
  transfer: Transferable[];
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
  state: 'queued' | 'running' | 'done';
  retried: boolean;
  /** Marks the promise as handled so a cancellation nobody awaits is not an "unhandled rejection". */
  mute: () => void;
}

interface Slot { endpoint: WorkerEndpoint; job: Entry | null; /** id of a cancelled job whose (ignored) answer is still pending. */ zombie: number; dead: boolean; }

/** Workers to use for a machine with `cores` logical cores: leave two for the main thread + browser, max 4. */
export function defaultPoolSize(cores: number | undefined = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined): number {
  return Math.max(1, Math.min(4, (cores ?? 4) - 2));
}

export class WorkerPool {
  readonly size: number;
  private readonly queue = new JobQueue<Entry>();
  private readonly slots: Slot[] = [];
  private createEndpoint: ((index: number) => WorkerEndpoint) | null;
  private readonly handlers: JobHandlers;
  private readonly defer: (fn: () => void) => void;
  private readonly maxRespawns: number;
  private nextId = 1;
  private seq = 0;
  private created = 0;
  private mainBusy = false;
  private mainRunning: Entry | null = null;
  private disposed = false;
  /** Some worker has answered at least once, i.e. the worker script loads and runs. */
  private everAnswered = false;
  private readonly counters = { completed: 0, failed: 0, cancelled: 0, respawns: 0 };

  constructor(opts: WorkerPoolOptions = {}) {
    this.size = Math.max(1, Math.floor(opts.size ?? defaultPoolSize()));
    this.createEndpoint = opts.createEndpoint ?? null;
    this.handlers = opts.handlers ?? {};
    this.defer = opts.defer ?? ((fn) => { setTimeout(fn, 0); });
    this.maxRespawns = opts.maxRespawns ?? 3;
  }

  get stats(): PoolStats {
    let running = this.mainRunning ? 1 : 0;
    for (const s of this.slots) if (s.job) running++;
    return { mode: this.createEndpoint ? 'workers' : 'main-thread', workers: this.slots.length, queued: this.queue.length, running, ...this.counters };
  }

  run<R = unknown>(type: string, payload: unknown, opts: RunOptions = {}): PoolJob<R> {
    const id = this.nextId++;
    let entry!: Entry;
    const promise = new Promise<R>((resolve, reject) => {
      entry = { id, priority: finitePriority(opts.priority), seq: this.seq++, type, payload, transfer: opts.transfer ?? [], resolve: resolve as (v: unknown) => void, reject, state: 'queued', retried: false, mute: noop };
    });
    entry.mute = () => { promise.catch(noop); };
    const job: PoolJob<R> = {
      id, promise,
      cancel: () => this.cancel(entry),
      setPriority: (p) => { if (entry.state === 'queued') this.queue.reprioritize(id, finitePriority(p)); },
    };
    if (this.disposed) { entry.state = 'done'; entry.mute(); entry.reject(new JobCancelledError('pool disposed')); return job; }
    this.queue.push(entry);
    this.pump();
    return job;
  }

  /** Cancel everything queued (running jobs finish and are discarded too). */
  cancelAll(): void {
    for (const e of this.queue.drain()) this.finish(e, false, new JobCancelledError());
    for (const s of this.slots) if (s.job) this.cancel(s.job);
    if (this.mainRunning) this.cancel(this.mainRunning);
  }

  dispose(): void {
    if (this.disposed) return;
    this.cancelAll();
    this.disposed = true;
    for (const s of this.slots) { s.dead = true; try { s.endpoint.terminate(); } catch { /* ignore */ } }
    this.slots.length = 0;
  }

  // ---------------------------------------------------------------------------------------------

  private cancel(e: Entry): void {
    if (e.state === 'done') return;
    if (e.state === 'queued') { this.queue.remove(e.id); this.finish(e, false, new JobCancelledError()); return; }
    // running: a worker cannot be interrupted; reject now, ignore its answer later
    for (const s of this.slots) if (s.job === e) { s.job = null; s.zombie = e.id; }
    this.finish(e, false, new JobCancelledError());
  }

  private finish(e: Entry, ok: boolean, value: unknown): void {
    if (e.state === 'done') return;
    e.state = 'done';
    if (ok) { this.counters.completed++; e.resolve(value); }
    else {
      if (isCancelled(value)) { this.counters.cancelled++; e.mute(); } else this.counters.failed++;
      e.reject(value);
    }
  }

  private pump(): void {
    if (this.disposed) return;
    if (!this.createEndpoint) { this.pumpMain(); return; }
    while (this.queue.length > 0) {
      const slot = this.freeSlot();
      if (!slot) { if (!this.createEndpoint) this.pumpMain(); return; }
      const e = this.queue.pop()!;
      e.state = 'running';
      slot.job = e;
      try {
        slot.endpoint.post({ id: e.id, type: e.type, payload: e.payload }, e.transfer);
      } catch (err) {
        slot.job = null;
        this.finish(e, false, err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  private freeSlot(): Slot | null {
    for (const s of this.slots) if (!s.job && s.zombie === 0 && !s.dead) return s;
    if (this.slots.length >= this.size || !this.createEndpoint) return null;
    let endpoint: WorkerEndpoint;
    try { endpoint = this.createEndpoint(this.created++); }
    catch {
      if (this.slots.length === 0) this.createEndpoint = null; // Workers unavailable -> main thread
      return null;
    }
    const slot: Slot = { endpoint, job: null, zombie: 0, dead: false };
    endpoint.onMessage = (m) => this.onMessage(slot, m);
    endpoint.onError = (err) => this.onWorkerError(slot, err);
    this.slots.push(slot);
    return slot;
  }

  private onMessage(slot: Slot, m: JobResponse): void {
    if (slot.dead) return;
    this.everAnswered = true;
    if (m.id === slot.zombie) { slot.zombie = 0; this.pump(); return; }
    const e = slot.job;
    if (!e || e.id !== m.id) return; // stale
    slot.job = null;
    if (m.ok) this.finish(e, true, m.result); else this.finish(e, false, new Error(m.error));
    this.pump();
  }

  private onWorkerError(slot: Slot, err: unknown): void {
    if (slot.dead) return;
    slot.dead = true;
    try { slot.endpoint.terminate(); } catch { /* ignore */ }
    const i = this.slots.indexOf(slot);
    if (i >= 0) this.slots.splice(i, 1);
    this.counters.respawns++;
    if (this.counters.respawns > this.maxRespawns) {
      // workers keep dying: stop using them
      this.createEndpoint = null;
      for (const s of this.slots) { s.dead = true; try { s.endpoint.terminate(); } catch { /* ignore */ } if (s.job) { this.requeue(s.job, err, true); s.job = null; } }
      this.slots.length = 0;
    }
    const e = slot.job;
    slot.job = null;
    // while no worker has ever answered, the script most likely fails to load / start (404, CSP, syntax
    // error): that is not the job's fault, so it does not use up the job's retry (termination is guaranteed
    // by maxRespawns -> main-thread fallback)
    if (e) this.requeue(e, err, !this.everAnswered || !this.createEndpoint);
    this.pump();
  }

  /** Put a job whose worker died back in the queue (one retry, or `free` = not counted), or fail it. */
  private requeue(e: Entry, err: unknown, free: boolean): void {
    const reason = String((err as { message?: string })?.message ?? err);
    if (e.transfer.length > 0) {
      // its input buffers were transferred to the dead worker and are detached here: a retry would silently
      // run on empty arrays
      this.finish(e, false, new Error(`worker failed and the job's transferred buffers were lost: ${reason}`));
      return;
    }
    if (!this.createEndpoint && !this.handlers[e.type]) { this.finish(e, false, err instanceof Error ? err : new Error(`worker failed: ${reason}`)); return; }
    if (!free && e.retried) { this.finish(e, false, err instanceof Error ? err : new Error(`worker failed: ${reason}`)); return; }
    if (!free) e.retried = true;
    e.state = 'queued';
    this.queue.push(e);
  }

  private pumpMain(): void {
    if (this.mainBusy || this.queue.length === 0) return;
    this.mainBusy = true;
    this.defer(() => {
      this.mainBusy = false;
      if (this.disposed) return;
      const e = this.queue.pop();
      if (!e) return;
      const handler = this.handlers[e.type];
      if (!handler) { this.finish(e, false, new Error(`no handler for job type "${e.type}"`)); this.pumpMain(); return; }
      e.state = 'running';
      this.mainRunning = e;
      const done = (ok: boolean, value: unknown): void => {
        if (this.mainRunning === e) this.mainRunning = null;
        this.finish(e, ok, value); // no-op when the job was cancelled meanwhile
        this.pumpMain();
      };
      try {
        const r = handler(e.payload);
        if (r && typeof (r as Promise<unknown>).then === 'function') {
          this.mainBusy = true; // one job at a time, also while an async handler is pending
          (r as Promise<unknown>).then(
            (v) => { this.mainBusy = false; done(true, unwrap(v)); },
            (err) => { this.mainBusy = false; done(false, err); },
          );
        } else done(true, unwrap(r));
      } catch (err) { done(false, err); }
    });
  }
}

function noop(): void { /* intentionally empty */ }

function finitePriority(p: number | undefined): number { return typeof p === 'number' && Number.isFinite(p) ? p : 0; }

function unwrap(v: unknown): unknown {
  return v && typeof v === 'object' && '__transfer' in (v as object) ? (v as TransferResult<unknown>).result : v;
}

// ---------------------------------------------------------------------------------------------
// Real Worker transport
// ---------------------------------------------------------------------------------------------

export function workersAvailable(): boolean { return typeof Worker !== 'undefined'; }

/** Adapt a real Worker (running `serveWorker`) to the pool. */
export function webWorkerEndpoint(worker: Worker): WorkerEndpoint {
  const ep: WorkerEndpoint = {
    onMessage: null, onError: null,
    post: (message, transfer) => worker.postMessage(message, transfer),
    terminate: () => worker.terminate(),
  };
  worker.onmessage = (ev: MessageEvent) => ep.onMessage?.(ev.data as JobResponse);
  worker.onerror = (ev: ErrorEvent) => { ev.preventDefault?.(); ep.onError?.(new Error(ev.message || 'worker error')); };
  worker.onmessageerror = () => ep.onError?.(new Error('worker message could not be deserialised'));
  return ep;
}

/** Minimal shape of a worker global scope (so this file needs no WebWorker lib types). */
export interface WorkerScopeLike {
  onmessage: ((ev: { data: unknown }) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
}

/** Worker side: answer pool requests with `handlers`. Typed arrays in results are transferred. */
export function serveWorker(handlers: JobHandlers, scope: WorkerScopeLike = self as unknown as WorkerScopeLike): void {
  scope.onmessage = (ev) => {
    const req = ev.data as JobRequest;
    const reply = (res: JobResponse, transfer: Transferable[]): void => scope.postMessage(res, transfer);
    const fail = (err: unknown): void => reply({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) }, []);
    const succeed = (value: unknown): void => {
      const wrapped = value && typeof value === 'object' && '__transfer' in (value as object) ? (value as TransferResult<unknown>) : null;
      const result = wrapped ? wrapped.result : value;
      try { reply({ id: req.id, ok: true, result }, wrapped ? wrapped.__transfer : collectTransferables(result)); }
      catch (err) { fail(err); }
    };
    const handler = handlers[req.type];
    if (!handler) { fail(new Error(`no handler for job type "${req.type}"`)); return; }
    try {
      const r = handler(req.payload);
      if (r && typeof (r as Promise<unknown>).then === 'function') (r as Promise<unknown>).then(succeed, fail);
      else succeed(r);
    } catch (err) { fail(err); }
  };
}
