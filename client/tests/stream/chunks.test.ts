import { describe, expect, it } from 'vitest';
import type { Building } from '../../../shared/types.ts';
import { CHUNK_SIZE, assignBuildings, chunkCoord, chunkKey, chunkKeyAt, chunkNeighbours, distanceToChunk, parseChunkKey } from '../../src/stream/chunks.ts';
import { uclaZone } from './_data.ts';

const box = (id: string, x: number, z: number, s = 5): Building => ({
  id, kind: 'yes', footprint: [[x - s, z - s], [x - s, z + s], [x + s, z + s], [x + s, z - s]], height: 6, levels: 2, centroid: [x, z], entrances: [],
});

describe('chunk grid', () => {
  it('uses 128 m chunks and floors negative coordinates', () => {
    expect(CHUNK_SIZE).toBe(128);
    expect(chunkCoord(0, 0)).toEqual({ cx: 0, cz: 0 });
    expect(chunkCoord(127.99, -0.01)).toEqual({ cx: 0, cz: -1 });
    expect(chunkCoord(-128, 128)).toEqual({ cx: -1, cz: 1 });
    expect(chunkKeyAt(-129, 300)).toBe('-2,2');
    expect(parseChunkKey(chunkKey(-7, 12))).toEqual({ cx: -7, cz: 12 });
  });

  it('lists the 8 distinct neighbours of a chunk', () => {
    const n = chunkNeighbours(3, -2);
    expect(n).toHaveLength(8);
    expect(new Set(n.map((c) => chunkKey(c.cx, c.cz))).size).toBe(8);
    for (const c of n) {
      expect(Math.max(Math.abs(c.cx - 3), Math.abs(c.cz + 2))).toBe(1);
    }
    // neighbourhood is symmetric
    for (const c of n) expect(chunkNeighbours(c.cx, c.cz).some((d) => d.cx === 3 && d.cz === -2)).toBe(true);
  });

  it('puts a building in the chunk of its centroid even when the footprint overhangs', () => {
    const chunks = assignBuildings([box('a', 126, 10, 10), box('b', 130, 10, 10)]);
    expect(chunks.get('0,0')?.buildings).toEqual([0]);
    expect(chunks.get('1,0')?.buildings).toEqual([1]);
    // the content box includes the overhang
    expect(chunks.get('0,0')?.maxX).toBe(136);
    expect(chunks.get('1,0')?.minX).toBe(120);
  });

  it('skips excluded ids and survives broken centroids', () => {
    const broken = { ...box('c', 300, 300), centroid: [NaN, 0] as [number, number] };
    const none = { ...box('d', 0, 0), centroid: [NaN, NaN] as [number, number], footprint: [] };
    const chunks = assignBuildings([box('a', 1, 1), box('b', 2, 2), broken, none], new Set(['b']));
    const all = [...chunks.values()].flatMap((c) => c.buildings);
    expect(all.sort()).toEqual([0, 2]);
    expect(chunks.get(chunkKeyAt(300, 300))?.buildings).toEqual([2]);
  });

  it('distanceToChunk is 0 inside the content box and Euclidean outside', () => {
    const info = { minX: 0, maxX: 100, minZ: 0, maxZ: 50 };
    expect(distanceToChunk(info, 50, 25)).toBe(0);
    expect(distanceToChunk(info, -30, 25)).toBe(30);
    expect(distanceToChunk(info, 103, 54)).toBe(5);
  });
});

describe('chunk assignment on the real ucla zone', () => {
  const zone = uclaZone();
  const chunks = assignBuildings(zone.buildings);

  it('assigns each of the 1454 buildings to exactly one chunk, the one containing its centroid', () => {
    expect(zone.buildings.length).toBe(1454);
    const seen = new Map<number, string>();
    for (const c of chunks.values()) {
      for (const i of c.buildings) {
        expect(seen.has(i)).toBe(false);
        seen.set(i, c.key);
        const b = zone.buildings[i];
        expect(Math.floor(b.centroid[0] / CHUNK_SIZE)).toBe(c.cx);
        expect(Math.floor(b.centroid[1] / CHUNK_SIZE)).toBe(c.cz);
      }
      expect(c.buildings).toEqual([...c.buildings].sort((a, b) => a - b));
      expect(c.key).toBe(chunkKey(c.cx, c.cz));
    }
    expect(seen.size).toBe(1454);
  });

  it('is deterministic and independent of the building order', () => {
    const again = assignBuildings(zone.buildings);
    expect([...again.keys()]).toEqual([...chunks.keys()]);
    const reversed = assignBuildings([...zone.buildings].reverse());
    expect(reversed.size).toBe(chunks.size);
    for (const [key, c] of chunks) {
      const ids = c.buildings.map((i) => zone.buildings[i].id).sort();
      const other = (reversed.get(key)?.buildings ?? []).map((i) => zone.buildings[zone.buildings.length - 1 - i].id).sort();
      expect(other).toEqual(ids);
    }
  });

  it('excluding landmark buildings removes exactly those', () => {
    const royce = zone.buildings.find((b) => b.name === 'Royce Hall') as Building;
    const without = assignBuildings(zone.buildings, new Set([royce.id]));
    const count = (m: typeof chunks): number => [...m.values()].reduce((s, c) => s + c.buildings.length, 0);
    expect(count(without)).toBe(1453);
    for (const c of without.values()) for (const i of c.buildings) expect(zone.buildings[i].id).not.toBe(royce.id);
  });

  it('every content box covers its buildings and lies near its chunk square', () => {
    for (const c of chunks.values()) {
      expect(c.minX).toBeLessThanOrEqual(c.maxX);
      for (const i of c.buildings) for (const p of zone.buildings[i].footprint) {
        expect(p[0]).toBeGreaterThanOrEqual(c.minX); expect(p[0]).toBeLessThanOrEqual(c.maxX);
        expect(p[1]).toBeGreaterThanOrEqual(c.minZ); expect(p[1]).toBeLessThanOrEqual(c.maxZ);
      }
      // footprints overhang by less than 3 chunk sizes even for the largest building
      expect(c.minX).toBeGreaterThan((c.cx - 3) * CHUNK_SIZE);
      expect(c.maxX).toBeLessThan((c.cx + 4) * CHUNK_SIZE);
    }
  });
});
