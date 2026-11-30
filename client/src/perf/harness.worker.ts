// Worker entry of the perf harness: serves the harness geometry jobs to the WorkerPool.
import { harnessHandlers } from './harness.jobs.ts';
import { serveWorker } from './workerPool.ts';

serveWorker(harnessHandlers);
