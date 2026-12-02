// ONE queue for the world's large downloads (ground tiles, landmark models, trees, paving and ground-cover textures),
// nearest to the player first.
//
// Without it every download started at once and they shared the connection: on a 20 Mbit line the ground and
// buildings at the spawn point arrived after ~30 s, together with Westwood's. Now a download that belongs to a place
// waits for a slot (MAX_DOWNLOADS at a time), and whenever a slot frees up the waiting download closest to the
// player goes next, measured when it starts (so walking somewhere reorders what is still waiting). Downloads of
// another zone than the player's wait behind every download of the player's zone. Rules: world/downloadQueue.ts.
//
// The queue runs in a Web Worker (world/downloadWorker.ts), so the connection keeps working while the page is busy
// building the campus; where there is no Worker (tests) it runs here on the page. The focus is the player's outdoor
// position (Game.tick; Game.setZone sets the spawn before the zone is built). Small files the game needs whatever
// the place (JSON, the bundle) do not go through here.

import type { ZoneId } from '../../../shared/types.ts';
import { DownloadQueue, type DownloadFocus, type DownloadWhere } from './downloadQueue.ts';

export { MAX_DOWNLOADS, OTHER_ZONE, downloadPriority, pickNext, type DownloadSpot, type DownloadWhere } from './downloadQueue.ts';

/** Counts for tests and the profiler (files handed to the game). */
export const downloadStats = { requested: 0, finished: 0, failed: 0, bytes: 0, worker: false };

interface Pending { resolve: (buf: ArrayBuffer, type: string) => void; reject: (err: Error) => void }
const pending = new Map<number, Pending>();
let nextId = 1;
let focus: DownloadFocus | null = null;
/** Focus as last sent to the worker (it is told again only after a few metres, not every frame). */
let sent: DownloadFocus | null = null;
const FOCUS_STEP = 5;

let worker: Worker | null | undefined;
function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  if (typeof Worker === 'undefined' || typeof document === 'undefined') return null;
  try {
    const w = new Worker(new URL('./downloadWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent) => {
      const m = e.data as { id: number; ok: true; buf: ArrayBuffer; type: string } | { id: number; ok: false; error: string };
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.buf, m.type); else p.reject(new Error(m.error));
    };
    // a worker that cannot start (a blocked script, an old browser): everything still waiting goes through the page
    w.onerror = (e) => {
      console.warn('[downloads] worker failed; downloading on the page', e.message);
      worker = null;
      for (const [id, p] of pending) { pending.delete(id); p.reject(new Error('worker failed')); }
    };
    if (focus) w.postMessage({ t: 'focus', focus });
    worker = w;
    downloadStats.worker = true;
  } catch { worker = null; }
  return worker;
}

/**
 * Jobs queued in one task go to the worker as ONE message, so it compares them all before starting any (one message
 * each would start the first few in the order they were queued: the far corner's tiles first).
 */
let batch: { id: number; url: string; where: DownloadWhere; bias: number }[] = [];
function post(w: Worker, job: { id: number; url: string; where: DownloadWhere; bias: number }): void {
  if (!batch.length) queueMicrotask(() => { const jobs = batch; batch = []; w.postMessage({ t: 'add', jobs }); });
  batch.push(job);
}

/** The page's own queue: without a worker. */
const local = new DownloadQueue<{ where: DownloadWhere; bias: number; url: string; done: Pending }>(async (job) => {
  try {
    const res = await fetch(job.url);
    if (!res.ok) throw new Error(`${job.url}: HTTP ${res.status}`);
    job.done.resolve(await res.arrayBuffer(), res.headers.get('content-type') ?? '');
  } catch (err) { job.done.reject(err as Error); }
});

/** Where the player is (outdoors). Cheap: called every frame. */
export function setDownloadFocus(zone: ZoneId, x: number, z: number): void {
  if (focus && focus.zone === zone && focus.x === x && focus.z === z) return;
  focus = { zone, x, z };
  local.focus = focus;
  if (worker && (!sent || sent.zone !== zone || Math.hypot(sent.x - x, sent.z - z) >= FOCUS_STEP)) {
    sent = focus;
    worker.postMessage({ t: 'focus', focus });
  }
}
export function downloadFocus(): Readonly<DownloadFocus> | null { return focus; }

/**
 * Download a file used at `where` once it is the nearest waiting one (ties: the first queued), and hand it to `read`
 * as a Response with the whole body. Rejects like fetch / read do. `bias` (metres) is added to its distance: a big
 * file that can wait a little (tree models) lets the ground at the same distance go first.
 */
export function queuedDownload<T>(url: string, where: DownloadWhere, read: (res: Response) => Promise<T>, bias = 0): Promise<T> {
  downloadStats.requested++;
  const abs = typeof document !== 'undefined' ? new URL(url, document.baseURI).href : url;
  const body = new Promise<{ buf: ArrayBuffer; type: string }>((resolve, reject) => {
    const done: Pending = { resolve: (buf, type) => resolve({ buf, type }), reject };
    const w = getWorker();
    if (w) {
      const id = nextId++;
      // (a worker that fails later re-queues its jobs on the page)
      pending.set(id, { resolve: done.resolve, reject: (err) => (worker === null ? local.add({ where, bias, url: abs, done }) : reject(err)) });
      post(w, { id, url: abs, where, bias });
    } else local.add({ where, bias, url: abs, done });
  });
  return body.then(({ buf, type }) => {
    downloadStats.finished++;
    downloadStats.bytes += buf.byteLength;
    return read(new Response(buf, { headers: type ? { 'content-type': type } : {} }));
  }, (err: Error) => { downloadStats.failed++; throw err; });
}

/** Tests: forget the focus and anything still waiting on the page. */
export function resetDownloads(): void { local.clear(); focus = null; local.focus = null; sent = null; }
