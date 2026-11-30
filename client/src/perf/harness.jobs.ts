// Geometry jobs of the perf harness (run in a Web Worker through WorkerPool, or on the main thread as fallback).
// Pure: typed arrays in, typed arrays out.

import type { JobHandlers } from './workerPool.ts';

export interface BoxChunkRequest { cx: number; cz: number; size: number; count: number; seed: number; }
export interface BoxChunkResult { positions: Float32Array; normals: Float32Array; colors: Float32Array; indices: Uint32Array; boxes: number; }

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// unit cube faces: normal + 4 corners (CCW seen from outside)
const FACES: readonly { n: [number, number, number]; c: [number, number, number][] }[] = [
  { n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
  { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
];

const PALETTE: readonly [number, number, number][] = [[0.72, 0.42, 0.3], [0.78, 0.7, 0.58], [0.62, 0.36, 0.26], [0.7, 0.68, 0.66], [0.82, 0.76, 0.62]];

/** One chunk of merged boxes ("buildings") on a jittered grid; 5 faces per box (no bottom). */
export function buildBoxChunk(req: BoxChunkRequest): BoxChunkResult {
  const rand = mulberry(req.seed);
  const n = req.count;
  const positions = new Float32Array(n * 5 * 4 * 3);
  const normals = new Float32Array(n * 5 * 4 * 3);
  const colors = new Float32Array(n * 5 * 4 * 3);
  const indices = new Uint32Array(n * 5 * 6);
  const side = Math.ceil(Math.sqrt(n));
  const cell = req.size / side;
  let v = 0, ii = 0;
  for (let b = 0; b < n; b++) {
    const gx = b % side, gz = Math.floor(b / side);
    const w = cell * (0.45 + rand() * 0.4), d = cell * (0.45 + rand() * 0.4);
    const h = 4 + rand() * rand() * 20;
    const x0 = req.cx + gx * cell + (cell - w) * rand(), z0 = req.cz + gz * cell + (cell - d) * rand();
    const col = PALETTE[Math.floor(rand() * PALETTE.length)];
    const shade = 0.85 + rand() * 0.3;
    for (const f of FACES) {
      const base = v / 3;
      for (const c of f.c) {
        positions[v] = x0 + c[0] * w; positions[v + 1] = c[1] * h; positions[v + 2] = z0 + c[2] * d;
        normals[v] = f.n[0]; normals[v + 1] = f.n[1]; normals[v + 2] = f.n[2];
        const roof = f.n[1] === 1 ? 0.6 : 1;
        colors[v] = col[0] * shade * roof; colors[v + 1] = col[1] * shade * roof; colors[v + 2] = col[2] * shade * roof;
        v += 3;
      }
      indices[ii++] = base; indices[ii++] = base + 1; indices[ii++] = base + 2;
      indices[ii++] = base; indices[ii++] = base + 2; indices[ii++] = base + 3;
    }
  }
  return { positions, normals, colors, indices, boxes: n };
}

export const harnessHandlers: JobHandlers = { boxChunk: buildBoxChunk };
