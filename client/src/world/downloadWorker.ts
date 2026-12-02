// Web Worker of world/downloads.ts: runs the download queue (world/downloadQueue.ts) off the page's main thread.
//
// On the main thread the next download could only start once the page was free, and at startup it is busy for
// seconds at a time (building the campus, compiling shaders, decoding models): the connection sat idle in between.
// Here a finished download starts the next one at once; the page picks the files up when it gets to them.
//
// Messages in:  { t: 'add', jobs: [{ id, url (absolute), where, bias }] }   { t: 'focus', focus }
// Messages out: { id, ok: true, buf (transferred), type }  { id, ok: false, error }

import { DownloadQueue, type DownloadFocus, type DownloadWhere } from './downloadQueue.ts';

interface Job { id: number; url: string; where: DownloadWhere; bias?: number }
type Out = { id: number; ok: true; buf: ArrayBuffer; type: string } | { id: number; ok: false; error: string };
const port = self as unknown as { postMessage(m: Out, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent) => void) | null };

const queue = new DownloadQueue<Job>(async (job) => {
  try {
    const res = await fetch(job.url);
    if (!res.ok) throw new Error(`${job.url}: HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    port.postMessage({ id: job.id, ok: true, buf, type: res.headers.get('content-type') ?? '' }, [buf]);
  } catch (err) {
    port.postMessage({ id: job.id, ok: false, error: String(err) });
  }
});

port.onmessage = (e: MessageEvent) => {
  const m = e.data as { t: 'add'; jobs: Job[] } | { t: 'focus'; focus: DownloadFocus };
  if (m.t === 'add') for (const job of m.jobs) queue.add(job);   // (one batch: compared before any starts)
  else if (m.t === 'focus') queue.focus = m.focus;
};
