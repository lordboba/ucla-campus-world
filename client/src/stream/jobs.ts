// Job handlers shared by the worker entry (chunkWorker.ts) and the main-thread fallback. Pure: imports nothing
// that touches the DOM, three.js core or the Worker constructor.
import type { Building, BuildingGround } from '../../../shared/types.ts';
import { buildChunkGeometry, type BuildLod, type ChunkBuildParams, type ChunkGeometry } from './geometry.ts';

export interface ChunkBuildRequest {
  buildings: Building[];
  ground: Record<string, BuildingGround>;
  lod: BuildLod;
  params: ChunkBuildParams;
}

export const BUILD_JOB = 'stream:buildChunk';

/** Typed arrays in the result are transferred (not copied) by perf/workerPool.ts serveWorker. */
export const streamJobHandlers = {
  [BUILD_JOB]: (req: ChunkBuildRequest): ChunkGeometry => buildChunkGeometry(req.buildings, req.ground, req.lod, req.params),
};
