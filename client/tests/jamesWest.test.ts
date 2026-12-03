import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../shared/types.ts';
import { buildJamesWest, findJamesWestBuilding, JAMES_WEST_HEIGHT, JAMES_WEST_OSM_ID } from '../src/landmarks/jamesWest.ts';
import { PROCEDURAL_SUPERSEDES } from '../src/landmarks/supersede.ts';

const uclaZone = JSON.parse(
  readFileSync(fileURLToPath(new URL('../public/world/ucla.json', import.meta.url)), 'utf8'),
) as Zone;

describe('James West Alumni Center procedural landmark', () => {
  it('supersedes the generated lidar slab and builds valid high + low LOD geometry', () => {
    expect(PROCEDURAL_SUPERSEDES[JAMES_WEST_OSM_ID]).toBe('james-west-alumni-center');
    const b = findJamesWestBuilding(uclaZone.buildings);
    expect(b).toBeDefined();
    expect(b!.id).toBe(JAMES_WEST_OSM_ID);

    const model = buildJamesWest({ quality: 'desktop', buildings: [b!], pois: [], groundAt: () => -0.4 });
    try {
      expect(model.id).toBe('james-west-alumni-center');
      expect(model.replaces).toEqual([JAMES_WEST_OSM_ID]);
      expect(model.height).toBe(JAMES_WEST_HEIGHT);
      expect(model.solids.length).toBe(1);
      expect(model.stats.high.triangles).toBeGreaterThan(model.stats.low.triangles);
      expect(model.stats.low.triangles).toBeGreaterThan(0);
      expect(model.grapplePoints.length).toBeGreaterThan(0);

      model.emissiveLevel = 1;
      expect(model.emissiveLevel).toBe(1);
      model.update(0.016, 1.5);
    } finally {
      model.dispose();
    }
  });
});
