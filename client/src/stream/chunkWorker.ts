// Web Worker entry of the stream module: serves chunk geometry builds to the perf WorkerPool.
// Loaded with `new Worker(new URL('./chunkWorker.ts', import.meta.url), { type: 'module' })` (geometrySource.ts).
import { serveWorker } from '../perf/workerPool.ts';
import { streamJobHandlers } from './jobs.ts';

serveWorker(streamJobHandlers);
