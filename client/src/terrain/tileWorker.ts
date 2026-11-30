// Worker entry: builds terrain tiles off the main thread. Started by TerrainTileBuilder (tileBuilder.ts) with
//   new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' })
// Protocol: { id, heights, params } -> { id, data } | { id, error }. All typed arrays are transferred.
import { buildTerrainTile } from './tile.ts';
import type { TileGeometryData, TileParams } from './tile.ts';

interface Job { id: number; heights: Float32Array; params: TileParams; }
interface WorkerScope {
  onmessage: ((ev: { data: Job }) => void) | null;
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (ev) => {
  const { id, heights, params } = ev.data;
  try {
    const data: TileGeometryData = buildTerrainTile(heights, params);
    const transfer = [data.positions.buffer, data.normals.buffer, data.uvs.buffer, data.indices.buffer] as ArrayBuffer[];
    if (data.colors) transfer.push(data.colors.buffer as ArrayBuffer);
    scope.postMessage({ id, data }, transfer);
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) }, []);
  }
};
