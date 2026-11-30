import { describe, expect, it } from 'vitest';
import {
  JobCancelledError, JobQueue, WorkerPool, collectTransferables, defaultPoolSize, isCancelled, serveWorker, withTransfer,
  type JobHandlers, type JobRequest, type JobResponse, type WorkerEndpoint, type WorkerScopeLike,
} from '../../src/perf/workerPool.ts';

/** Fake worker: records requests; the test decides when (and how) each one is answered. */
class FakeEndpoint implements WorkerEndpoint {
  onMessage: ((m: JobResponse) => void) | null = null;
  onError: ((e: unknown) => void) | null = null;
  posted: { message: JobRequest; transfer: Transferable[] }[] = [];
  terminated = false;
  post(message: JobRequest, transfer: Transferable[]): void { this.posted.push({ message, transfer }); }
  terminate(): void { this.terminated = true; }
  get last(): JobRequest { return this.posted[this.posted.length - 1].message; }
  answer(result: unknown, id = this.last.id): void { this.onMessage!({ id, ok: true, result }); }
  fail(error: string, id = this.last.id): void { this.onMessage!({ id, ok: false, error }); }
  crash(): void { this.onError!(new Error('boom')); }
}

function fakePool(size: number, extra: Partial<ConstructorParameters<typeof WorkerPool>[0]> = {}) {
  const endpoints: FakeEndpoint[] = [];
  const pool = new WorkerPool({ size, createEndpoint: () => { const e = new FakeEndpoint(); endpoints.push(e); return e; }, ...extra });
  return { pool, endpoints };
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const swallow = (p: Promise<unknown>): Promise<unknown> => p.catch((e) => e);

describe('JobQueue', () => {
  it('orders by priority, FIFO among equals', () => {
    const q = new JobQueue<{ id: number; priority: number; seq: number }>();
    const add = (id: number, priority: number): void => q.push({ id, priority, seq: id });
    add(1, 0); add(2, 5); add(3, 0); add(4, 5); add(5, -1); add(6, 10);
    expect(q.length).toBe(6);
    expect(q.peek()!.id).toBe(6);
    const order: number[] = [];
    while (q.length) order.push(q.pop()!.id);
    expect(order).toEqual([6, 2, 4, 1, 3, 5]);
    expect(q.pop()).toBeUndefined();
  });

  it('removes and reprioritises', () => {
    const q = new JobQueue<{ id: number; priority: number; seq: number }>();
    for (let i = 1; i <= 5; i++) q.push({ id: i, priority: 0, seq: i });
    expect(q.remove(3)!.id).toBe(3);
    expect(q.remove(99)).toBeUndefined();
    expect(q.reprioritize(5, 7)).toBe(true);
    expect(q.reprioritize(99, 7)).toBe(false);
    expect(q.reprioritize(1, -3)).toBe(true);
    expect(q.drain().map((e) => e.id)).toEqual([5, 2, 4, 1]);
    expect(q.length).toBe(0);
  });

  it('stays sorted under many random inserts', () => {
    const q = new JobQueue<{ id: number; priority: number; seq: number }>();
    let seed = 12345;
    const rand = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let i = 0; i < 500; i++) q.push({ id: i, priority: Math.floor(rand() * 10), seq: i });
    let prev = q.pop()!;
    while (q.length) {
      const cur = q.pop()!;
      expect(cur.priority < prev.priority || (cur.priority === prev.priority && cur.seq > prev.seq)).toBe(true);
      prev = cur;
    }
  });
});

describe('WorkerPool with injected transport', () => {
  it('spawns workers lazily up to size and dispatches by priority', async () => {
    const { pool, endpoints } = fakePool(2);
    expect(endpoints.length).toBe(0);
    const a = pool.run<string>('build', { n: 'a' });
    const b = pool.run<string>('build', { n: 'b' });
    const c = pool.run<string>('build', { n: 'c' }, { priority: 1 });
    const d = pool.run<string>('build', { n: 'd' }, { priority: 9 });
    const e = pool.run<string>('build', { n: 'e' }, { priority: 1 });
    expect(endpoints.length).toBe(2);
    expect(pool.stats).toMatchObject({ mode: 'workers', workers: 2, running: 2, queued: 3 });
    expect(endpoints[0].last.payload).toEqual({ n: 'a' });
    expect(endpoints[1].last.payload).toEqual({ n: 'b' });
    endpoints[0].answer('A');
    expect(await a.promise).toBe('A');
    expect(endpoints[0].last.payload).toEqual({ n: 'd' }); // highest priority next
    endpoints[1].answer('B');
    expect(endpoints[1].last.payload).toEqual({ n: 'c' }); // FIFO among priority 1
    endpoints[0].answer('D');
    expect(endpoints[0].last.payload).toEqual({ n: 'e' });
    endpoints[1].answer('C'); endpoints[0].answer('E');
    expect(await Promise.all([b.promise, c.promise, d.promise, e.promise])).toEqual(['B', 'C', 'D', 'E']);
    expect(pool.stats).toMatchObject({ running: 0, queued: 0, completed: 5, failed: 0, cancelled: 0 });
    expect(endpoints.length).toBe(2);
  });

  it('passes the transfer list through and reports worker-side errors', async () => {
    const { pool, endpoints } = fakePool(1);
    const buf = new Float32Array(8);
    const j = pool.run('build', { buf }, { transfer: [buf.buffer] });
    expect(endpoints[0].posted[0].transfer).toEqual([buf.buffer]);
    expect(endpoints[0].posted[0].message.type).toBe('build');
    endpoints[0].fail('bad geometry');
    await expect(j.promise).rejects.toThrow('bad geometry');
    expect(pool.stats.failed).toBe(1);
    // the worker is still usable
    const k = pool.run<number>('build', 1);
    endpoints[0].answer(2);
    expect(await k.promise).toBe(2);
  });

  it('cancels queued jobs without ever sending them', async () => {
    const { pool, endpoints } = fakePool(1);
    const a = pool.run('t', 'a');
    const b = pool.run('t', 'b');
    const c = pool.run('t', 'c');
    b.cancel();
    const err = await swallow(b.promise);
    expect(err).toBeInstanceOf(JobCancelledError);
    expect(isCancelled(err)).toBe(true);
    expect(isCancelled(new Error('x'))).toBe(false);
    endpoints[0].answer(1);
    expect(endpoints[0].last.payload).toBe('c');
    endpoints[0].answer(3);
    await a.promise; await c.promise;
    expect(endpoints[0].posted.map((p) => p.message.payload)).toEqual(['a', 'c']);
    expect(pool.stats).toMatchObject({ completed: 2, cancelled: 1 });
    b.cancel(); // idempotent
    expect(pool.stats.cancelled).toBe(1);
  });

  it('cancelling a running job rejects immediately, discards the late result and frees the worker afterwards', async () => {
    const { pool, endpoints } = fakePool(1);
    const a = pool.run('t', 'a');
    const b = pool.run<string>('t', 'b');
    const aId = endpoints[0].last.id;
    a.cancel();
    expect(isCancelled(await swallow(a.promise))).toBe(true);
    expect(endpoints[0].posted.length).toBe(1); // worker still busy with the cancelled job
    endpoints[0].answer('late', aId);
    expect(endpoints[0].last.payload).toBe('b');
    endpoints[0].answer('B');
    expect(await b.promise).toBe('B');
    expect(pool.stats).toMatchObject({ completed: 1, cancelled: 1, running: 0 });
  });

  it('setPriority reorders queued jobs only', async () => {
    const { pool, endpoints } = fakePool(1);
    const a = pool.run('t', 'a');
    const b = pool.run('t', 'b');
    const c = pool.run('t', 'c');
    c.setPriority(5);
    a.setPriority(-100); // already running: no effect
    endpoints[0].answer(0);
    expect(endpoints[0].last.payload).toBe('c');
    endpoints[0].answer(0); endpoints[0].answer(0);
    await Promise.all([a.promise, b.promise, c.promise]);
  });

  it('respawns a crashed worker and retries its job once', async () => {
    const { pool, endpoints } = fakePool(1);
    const warm = pool.run<string>('t', 'warm'); // a worker that has answered proves the script loads
    endpoints[0].answer('ok');
    await warm.promise;
    const a = pool.run<string>('t', 'a');
    endpoints[0].crash();
    expect(endpoints[0].terminated).toBe(true);
    expect(endpoints.length).toBe(2);
    expect(endpoints[1].last.payload).toBe('a');
    endpoints[1].crash(); // second crash of the same job: give up on it
    await expect(a.promise).rejects.toThrow(/boom/);
    expect(pool.stats.respawns).toBe(2);
    const b = pool.run<string>('t', 'b');
    endpoints[endpoints.length - 1].answer('B');
    expect(await b.promise).toBe('B');
  });

  it('switches to the main-thread fallback when workers keep dying', async () => {
    const handlers: JobHandlers = { t: (p: string) => p.toUpperCase() };
    const { pool, endpoints } = fakePool(2, { handlers, maxRespawns: 1 });
    const a = pool.run<string>('t', 'a');
    const b = pool.run<string>('t', 'b');
    endpoints[0].crash();
    endpoints[1].crash();
    expect(pool.stats.mode).toBe('main-thread');
    expect(await Promise.all([a.promise, b.promise])).toEqual(['A', 'B']);
    for (const e of endpoints) expect(e.terminated).toBe(true);
  });

  it('a worker script that never loads does not cost jobs: they end up on the main thread', async () => {
    const handlers: JobHandlers = { t: (p: string) => p.toUpperCase() };
    const { pool, endpoints } = fakePool(1, { handlers }); // default maxRespawns 3
    const a = pool.run<string>('t', 'a');
    const b = pool.run<string>('t', 'b');
    for (let i = 0; i < 4; i++) endpoints[endpoints.length - 1].crash(); // every spawn dies before answering
    expect(pool.stats.mode).toBe('main-thread');
    expect(await Promise.all([a.promise, b.promise])).toEqual(['A', 'B']);
    expect(pool.stats.failed).toBe(0);
  });

  it('without fallback handlers a never-loading worker rejects with the worker error (not "no handler")', async () => {
    const { pool, endpoints } = fakePool(1, { maxRespawns: 1 });
    const a = pool.run<string>('t', 'a');
    endpoints[0].crash();
    endpoints[1].crash();
    await expect(a.promise).rejects.toThrow(/boom/);
  });

  it('does not retry a job whose input buffers were transferred to the dead worker', async () => {
    const { pool, endpoints } = fakePool(1);
    const buf = new Float32Array(8);
    const a = pool.run('t', { buf }, { transfer: [buf.buffer] });
    endpoints[0].crash();
    await expect(a.promise).rejects.toThrow(/transferred buffers were lost/);
    const b = pool.run<string>('t', 'b'); // the pool itself keeps working
    endpoints[endpoints.length - 1].answer('B');
    expect(await b.promise).toBe('B');
  });

  it('treats a non-finite priority as 0 and keeps the queue order sane', async () => {
    const { pool, endpoints } = fakePool(1);
    const order: string[] = [];
    pool.run('t', 'first');
    const jobs = [pool.run('t', 'nan', { priority: NaN }), pool.run('t', 'hi', { priority: 5 }), pool.run('t', 'zero'), pool.run('t', 'inf', { priority: Infinity })];
    jobs[2].setPriority(NaN);
    for (let i = 0; i < 5; i++) { order.push(String(endpoints[0].last.payload)); endpoints[0].answer(1); }
    expect(order).toEqual(['first', 'hi', 'nan', 'zero', 'inf']);
  });

  it('cancelAll and dispose reject everything and terminate workers', async () => {
    const { pool, endpoints } = fakePool(2);
    const jobs = [1, 2, 3, 4].map((n) => pool.run('t', n));
    pool.dispose();
    for (const j of jobs) expect(isCancelled(await swallow(j.promise))).toBe(true);
    expect(endpoints.every((e) => e.terminated)).toBe(true);
    const late = pool.run('t', 5);
    expect(isCancelled(await swallow(late.promise))).toBe(true);
    expect(endpoints.length).toBe(2);
    pool.dispose(); // idempotent
  });

  it('a post() that throws (uncloneable payload) fails only that job', async () => {
    const e = new FakeEndpoint();
    let first = true;
    e.post = (m, t) => { if (first) { first = false; throw new Error('DataCloneError'); } e.posted.push({ message: m, transfer: t }); };
    const pool = new WorkerPool({ size: 1, createEndpoint: () => e });
    const a = pool.run('t', () => 1);
    await expect(a.promise).rejects.toThrow('DataCloneError');
    const b = pool.run<number>('t', 2);
    e.answer(4);
    expect(await b.promise).toBe(4);
  });
});

describe('WorkerPool main-thread fallback', () => {
  const handlers: JobHandlers = {
    square: (n: number) => n * n,
    slow: async (n: number) => { await tick(); return n + 1; },
    boom: () => { throw new Error('nope'); },
    mesh: (n: number) => withTransfer({ positions: new Float32Array(n) }, []),
  };

  it('runs jobs in priority order, one per deferred slice', async () => {
    const slices: (() => void)[] = [];
    const pool = new WorkerPool({ createEndpoint: null, handlers, defer: (fn) => { slices.push(fn); } });
    expect(pool.stats.mode).toBe('main-thread');
    const order: number[] = [];
    const jobs = [pool.run<number>('square', 2), pool.run<number>('square', 3, { priority: 5 }), pool.run<number>('square', 4)];
    jobs.forEach((j) => j.promise.then((v) => order.push(v)));
    expect(slices.length).toBe(1); // nothing ran synchronously
    expect(pool.stats.queued).toBe(3);
    slices.shift()!();
    await Promise.resolve();
    expect(order).toEqual([9]);
    expect(slices.length).toBe(1); // exactly one job per slice
    slices.shift()!(); await Promise.resolve();
    slices.shift()!(); await Promise.resolve();
    expect(order).toEqual([9, 4, 16]);
    expect(slices.length).toBe(0);
  });

  it('falls back when the worker factory throws (Workers unavailable)', async () => {
    const pool = new WorkerPool({ createEndpoint: () => { throw new Error('Worker is not defined'); }, handlers });
    expect(await pool.run<number>('square', 7).promise).toBe(49);
    expect(pool.stats.mode).toBe('main-thread');
  });

  it('supports async handlers, errors, unknown types, cancellation and withTransfer results', async () => {
    const pool = new WorkerPool({ handlers });
    const slow = pool.run<number>('slow', 1);
    const sq = pool.run<number>('square', 5);
    const bad = pool.run('boom', 0);
    const unknown = pool.run('missing', 0);
    const cancelled = pool.run('square', 1);
    cancelled.cancel();
    const mesh = pool.run<{ positions: Float32Array }>('mesh', 6);
    expect(await slow.promise).toBe(2);
    expect(await sq.promise).toBe(25);
    await expect(bad.promise).rejects.toThrow('nope');
    await expect(unknown.promise).rejects.toThrow(/no handler/);
    expect(isCancelled(await swallow(cancelled.promise))).toBe(true);
    expect((await mesh.promise).positions.length).toBe(6);
    expect(pool.stats).toMatchObject({ completed: 3, failed: 2, cancelled: 1, queued: 0, running: 0 });
  });

  it('cancelling a running async job discards its result', async () => {
    const pool = new WorkerPool({ handlers });
    const slow = pool.run<number>('slow', 1);
    await tick(); // now running
    slow.cancel();
    expect(isCancelled(await swallow(slow.promise))).toBe(true);
    expect(await pool.run<number>('square', 3).promise).toBe(9);
  });
});

describe('worker side', () => {
  function fakeScope(): WorkerScopeLike & { sent: { message: JobResponse; transfer: Transferable[] }[] } {
    const scope = { onmessage: null as WorkerScopeLike['onmessage'], sent: [] as { message: JobResponse; transfer: Transferable[] }[], postMessage(message: unknown, transfer: Transferable[]) { scope.sent.push({ message: message as JobResponse, transfer }); } };
    return scope;
  }

  it('answers requests and transfers typed arrays found in the result', async () => {
    const scope = fakeScope();
    serveWorker({
      mesh: (n: number) => ({ positions: new Float32Array(n * 3), index: new Uint32Array(n), meta: { n } }),
      explicit: () => withTransfer({ a: new Uint8Array(4) }, []),
      later: async (n: number) => n * 2,
      boom: () => { throw new Error('kaput'); },
    }, scope);
    scope.onmessage!({ data: { id: 1, type: 'mesh', payload: 4 } });
    expect(scope.sent[0].message).toMatchObject({ id: 1, ok: true });
    expect(scope.sent[0].transfer.length).toBe(2);
    scope.onmessage!({ data: { id: 2, type: 'explicit', payload: null } });
    expect(scope.sent[1].transfer).toEqual([]);
    expect((scope.sent[1].message as { result: { a: Uint8Array } }).result.a.length).toBe(4);
    scope.onmessage!({ data: { id: 3, type: 'later', payload: 21 } });
    await tick();
    expect(scope.sent[2].message).toEqual({ id: 3, ok: true, result: 42 });
    scope.onmessage!({ data: { id: 4, type: 'boom', payload: null } });
    expect(scope.sent[3].message).toEqual({ id: 4, ok: false, error: 'kaput' });
    scope.onmessage!({ data: { id: 5, type: 'nothing', payload: null } });
    expect(scope.sent[4].message).toMatchObject({ id: 5, ok: false });
  });

  it('pool + serveWorker talk the same protocol end to end (in-memory channel)', async () => {
    const scope = fakeScope();
    serveWorker({ add: ({ a, b }: { a: number; b: number }) => a + b }, scope);
    const endpoint: WorkerEndpoint = { onMessage: null, onError: null, terminate() {}, post(message) { scope.onmessage!({ data: message }); const r = scope.sent.pop()!; queueMicrotask(() => endpoint.onMessage!(r.message)); } };
    const pool = new WorkerPool({ size: 1, createEndpoint: () => endpoint });
    expect(await Promise.all([pool.run('add', { a: 1, b: 2 }).promise, pool.run('add', { a: 10, b: 5 }).promise])).toEqual([3, 15]);
  });

  it('collectTransferables finds unique buffers in plain structures only', () => {
    const shared = new ArrayBuffer(16);
    const a = new Float32Array(shared, 0, 2), b = new Uint8Array(shared, 8, 4), c = new Uint16Array(2);
    const found = collectTransferables({ a, b, list: [c, { deep: new Int8Array(1) }], n: 1, s: 'x', nul: null, date: new Date(), raw: new ArrayBuffer(4) });
    expect(found.length).toBe(4);
    expect(found).toContain(shared);
    expect(found).toContain(c.buffer);
    expect(collectTransferables(5)).toEqual([]);
    expect(collectTransferables({ l1: { l2: { l3: { l4: new Uint8Array(1) } } } }).length).toBe(0); // beyond depth 3
    expect(collectTransferables(new Map([[1, new Uint8Array(1)]])).length).toBe(0);
  });

  it('defaultPoolSize leaves cores for the main thread', () => {
    expect(defaultPoolSize(2)).toBe(1);
    expect(defaultPoolSize(4)).toBe(2);
    expect(defaultPoolSize(16)).toBe(4);
    expect(defaultPoolSize(1)).toBe(1);
  });
});
