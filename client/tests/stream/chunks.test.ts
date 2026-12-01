import { describe, expect, it } from 'vitest';
import type { Building } from '../../../shared/types.ts';
import { CHUNK_SIZE, assignBuildings, chunkCoord, chunkKey, chunkKeyAt, chunkNeighbours, distanceToChunk, parseChunkKey } from '../../src/stream/chunks.ts';
import { uclaZone } from './_data.ts';

const box = (id: string, x: number, z: number, s = 5): Building => ({
  id, kind: 'yes', footprint: [[x - s, z - s], [x - s, z + s], [x + s, z + s], [x + s, z - s]], height: 6, levels: 2, centroid: [x, z], entrances: [],
});

describe('chunk grid', () => {
  it('floors negative coordinates, round-trips keys, measures distance to a content box', () => {
    expect(chunkCoord(0, 0)).toEqual({ cx: 0, cz: 0 });
    expect(chunkCoord(127.99, -0.01)).toEqual({ cx: 0, cz: -1 });
    expect(chunkCoord(-128, 128)).toEqual({ cx: -1, cz: 1 });
    expect(chunkKeyAt(-129, 300)).toBe('-2,2');
    expect(parseChunkKey(chunkKey(-7, 12))).toEqual({ cx: -7, cz: 12 });
    const info = { minX: 0, maxX: 100, minZ: 0, maxZ: 50 };
    expect(distanceToChunk(info, 50, 25)).toBe(0);     // inside
    expect(distanceToChunk(info, -30, 25)).toBe(30);
    expect(distanceToChunk(info, 103, 54)).toBe(5);    // Euclidean to the corner
  });

  it('lists the 8 distinct, symmetric neighbours of a chunk', () => {
    const n = chunkNeighbours(3, -2);
    expect(new Set(n.map((c) => chunkKey(c.cx, c.cz))).size).toBe(8);
    for (const c of n) {
      expect(Math.max(Math.abs(c.cx - 3), Math.abs(c.cz + 2))).toBe(1);
      expect(chunkNeighbours(c.cx, c.cz).some((d) => d.cx === 3 && d.cz === -2)).toBe(true);
    }
  });

  it('assigns by centroid with the overhang in the content box, skips excluded ids and survives broken centroids', () => {
    const chunks = assignBuildings([box('a', 126, 10, 10), box('b', 130, 10, 10)]);
    expect(chunks.get('0,0')?.buildings).toEqual([0]);
    expect(chunks.get('1,0')?.buildings).toEqual([1]);
    expect(chunks.get('0,0')?.maxX).toBe(136);
    expect(chunks.get('1,0')?.minX).toBe(120);

    const broken = { ...box('c', 300, 300), centroid: [NaN, 0] as [number, number] };
    const none = { ...box('d', 0, 0), centroid: [NaN, NaN] as [number, number], footprint: [] };
    const other = assignBuildings([box('a', 1, 1), box('b', 2, 2), broken, none], new Set(['b']));
    expect([...other.values()].flatMap((c) => c.buildings).sort()).toEqual([0, 2]);
    expect(other.get(chunkKeyAt(300, 300))?.buildings).toEqual([2]);
  });
});

describe('chunk assignment on the real ucla zone', () => {
  const zone = uclaZone();
  const chunks = assignBuildings(zone.buildings);

  it('assigns each of the 1454 buildings to exactly one chunk (its centroid\'s), with a content box covering its footprint', () => {
    expect(zone.buildings.length).toBe(1454);
    const seen = new Map<number, string>();
    const bad: string[] = [];
    for (const c of chunks.values()) {
      for (const i of c.buildings) {
        if (seen.has(i)) bad.push(`${i} twice`);
        seen.set(i, c.key);
        const b = zone.buildings[i];
        if (Math.floor(b.centroid[0] / CHUNK_SIZE) !== c.cx || Math.floor(b.centroid[1] / CHUNK_SIZE) !== c.cz) bad.push(`${b.id} wrong chunk`);
        for (const p of b.footprint) if (p[0] < c.minX || p[0] > c.maxX || p[1] < c.minZ || p[1] > c.maxZ) { bad.push(`${b.id} outside box`); break; }
      }
      expect(c.buildings).toEqual([...c.buildings].sort((a, b) => a - b));
      expect(c.key).toBe(chunkKey(c.cx, c.cz));
      // footprints overhang by less than 3 chunk sizes even for the largest building
      expect(c.minX).toBeGreaterThan((c.cx - 3) * CHUNK_SIZE);
      expect(c.maxX).toBeLessThan((c.cx + 4) * CHUNK_SIZE);
    }
    expect(bad).toEqual([]);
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
});
