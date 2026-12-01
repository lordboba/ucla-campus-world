// Test helpers: load the real zone + terrain from client/public/world and build the traversal world.
import type { TerrainFile, Zone } from '../../../shared/types.ts';
import { Heightfield } from '../../../shared/terrain.ts';
import { buildAnchorIndex } from '../../src/traversal/world.ts';
import type { TraversalWorldIndex } from '../../src/traversal/world.ts';
import type { Anchor, Prism, TraversalWorld } from '../../src/traversal/types.ts';

// Node built-ins are loaded dynamically: the client tsconfig has no node types (vitest runs these tests in node).
interface NodeFs { readFileSync(path: string, enc?: string): unknown; }
const nodeFs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as NodeFs;
const nodeUrl = (await import(/* @vite-ignore */ ['node', 'url'].join(':'))) as { fileURLToPath(u: URL): string };
const readText = (path: string): string => nodeFs.readFileSync(path, 'utf8') as string;
const readBytes = (path: string): Uint8Array => nodeFs.readFileSync(path) as Uint8Array;
const dir = nodeUrl.fileURLToPath(new URL('../../public/world/', import.meta.url));

export interface RealWorld { zone: Zone; world: TraversalWorldIndex; terrain: Heightfield | null; }
let cached: RealWorld | null = null;

export function loadRealWorld(): RealWorld {
  if (cached) return cached;
  const zone = JSON.parse(readText(dir + 'ucla.json')) as Zone;
  let terrain: Heightfield | null = null;
  let file: TerrainFile | null = null;
  try {
    file = JSON.parse(readText(dir + 'terrain-ucla.json')) as TerrainFile;
    const bin = readBytes(dir + 'terrain-ucla.bin');
    terrain = new Heightfield(file.meta, new Uint16Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
  } catch { terrain = null; file = null; }
  const hf = terrain, bg = file?.buildingGround;
  const world = buildAnchorIndex(zone, {
    groundAt: hf ? (x, z) => hf.heightAt(x, z) : undefined,
    buildingGround: bg ? (id) => bg[id] : undefined,
  });
  cached = { zone, world, terrain };
  return cached;
}

/** Flat world with explicit anchors / prisms for physics tests. */
export function simpleWorld(anchors: Array<[number, number, number]> = [], prisms: Array<{ ring: [number, number][]; bottom: number; top: number }> = [], half = 500): TraversalWorld {
  const as: Anchor[] = anchors.map(([x, y, z]) => ({ x, y, z, kind: 'landmark' as const, prism: -1 }));
  const ps: Prism[] = prisms.map((p) => {
    const xs = p.ring.map((q) => q[0]), zs = p.ring.map((q) => q[1]);
    return { ring: p.ring, bottom: p.bottom, top: p.top, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), ref: -1 };
  });
  return {
    bounds: { minX: -half, maxX: half, minZ: -half, maxZ: half },
    groundAt: () => 0,
    prisms: ps,
    queryPrisms(minX, minZ, maxX, maxZ, out) {
      let n = 0;
      for (let i = 0; i < ps.length; i++) { const p = ps[i]; if (p.minX <= maxX && p.maxX >= minX && p.minZ <= maxZ && p.maxZ >= minZ) out[n++] = i; }
      return n;
    },
    anchors: as,
    queryAnchors(x, z, r, out) {
      let n = 0;
      for (let i = 0; i < as.length; i++) { const a = as[i]; if (Math.abs(a.x - x) <= r && Math.abs(a.z - z) <= r) out[n++] = i; }
      return n;
    },
  };
}

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
