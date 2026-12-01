// Triangle budget of the stream module per quality preset, on the real ucla zone.
// Whole-game visible budgets: phone 250 k, laptop 700 k, desktop 1.5 M. This module's stated ceiling (buildings +
// trees, everything loaded around the camera, BEFORE frustum culling, i.e. an upper bound of what can be visible):
//   phone <= 40 k, laptop <= 80 k, desktop <= 150 k; phone also stays under 110 building draw calls.
import { describe, expect, it } from 'vitest';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { presetSettings } from '../../src/perf/settings.ts';
import { CHUNK_SIZE, assignBuildings, distanceToChunk, parseChunkKey } from '../../src/stream/chunks.ts';
import { buildChunkGeometry } from '../../src/stream/geometry.ts';
import { selectLod } from '../../src/stream/lod.ts';
import { scatterTrees, treeScatterPreset, treesByChunk } from '../../src/stream/treeScatter.ts';
import { treeModels } from '../../src/stream/treeSpecies.ts';
import { uclaTerrain, uclaZone } from './_data.ts';

const STATED: Record<QualityPreset, number> = { phone: 40_000, laptop: 80_000, desktop: 150_000 };
/** Triangles per impostor: camera-facing side card (2) + two-sided crown card (4). */
const CARD_TRIANGLES = 6;

describe('triangle budget per preset (real ucla zone)', () => {
  it('buildings + trees stay under the stated ceiling for every camera position and preset', () => {
    const zone = uclaZone();
    const ground = uclaTerrain().buildingGround;
    const chunks = [...assignBuildings(zone.buildings).values()].map((c) => {
      const bs = c.buildings.map((i) => zone.buildings[i]);
      return { c, tris: [0, 1, 2].map((lod) => buildChunkGeometry(bs, ground, lod as 0 | 1 | 2).triangleCount) };
    });
    const models = treeModels();
    for (const preset of ['phone', 'laptop', 'desktop'] as const) {
      const q = presetSettings(preset);
      const set = scatterTrees(zone, treeScatterPreset(preset));
      const treeChunks = [...treesByChunk(set)].map(([key, list]) => {
        const { cx, cz } = parseChunkKey(key);
        let mesh = 0;
        for (const i of list) mesh += models[set.species[i]].triangleCount;
        return { minX: cx * CHUNK_SIZE, maxX: (cx + 1) * CHUNK_SIZE, minZ: cz * CHUNK_SIZE, maxZ: (cz + 1) * CHUNK_SIZE, mesh, cards: list.length * CARD_TRIANGLES };
      });
      const band = Math.max(6, q.treeImpostorDistance * 0.15);
      let worst = 0, worstAt = '', worstCalls = 0;
      for (let x = zone.bounds.minX; x <= zone.bounds.maxX; x += 96) for (let z = zone.bounds.minZ; z <= zone.bounds.maxZ; z += 96) {
        let b = 0, t = 0, calls = 0;
        for (const { c, tris } of chunks) {
          const lod = selectLod(distanceToChunk(c, x, z), -1, q.buildingLodDistances);
          if (lod >= 0) { b += tris[lod]; calls++; }
        }
        for (const tc of treeChunks) {
          const d = distanceToChunk(tc, x, z);
          // a chunk in mesh range submits all its meshes; in the dither band it submits both representations
          if (d < q.treeImpostorDistance + band) t += tc.mesh;
          if (d < q.drawDistance && d + CHUNK_SIZE * Math.SQRT2 > q.treeImpostorDistance - band) t += tc.cards;
        }
        worstCalls = Math.max(worstCalls, calls);
        if (b + t > worst) { worst = b + t; worstAt = `${x.toFixed(0)}, ${z.toFixed(0)}`; }
      }
      expect(worst, `${preset} worst at ${worstAt}`).toBeLessThanOrEqual(STATED[preset]);
      expect(worst).toBeGreaterThan(5000); // the test really loaded something
      if (preset === 'phone') expect(worstCalls).toBeLessThan(110);
    }
  });
});
