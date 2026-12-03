import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../shared/types.ts';
import { buildGlendon, findGlendonBuilding, GLENDON_CORNER_HEIGHT, GLENDON_OSM_ID } from '../src/landmarks/glendon.ts';

const uclaZone = JSON.parse(
  readFileSync(fileURLToPath(new URL('../public/world/ucla.json', import.meta.url)), 'utf8'),
) as Zone;

describe('The Glendon procedural landmark', () => {
  it('finds relation/6317800 in ucla.json and builds valid high + low LOD geometry', () => {
    const b = findGlendonBuilding(uclaZone.buildings);
    expect(b).toBeDefined();
    expect(b!.id).toBe(GLENDON_OSM_ID);

    const model = buildGlendon({ quality: 'desktop', buildings: [b!], pois: [] });
    try {
      expect(model.id).toBe('the-glendon');
      expect(model.replaces).toEqual([GLENDON_OSM_ID]);
      expect(model.height).toBe(GLENDON_CORNER_HEIGHT);
      expect(model.solids.length).toBe(1);
      expect(model.solids[0]!.holes?.length).toBe(2);
      expect(model.stats.high.triangles).toBeGreaterThan(model.stats.low.triangles);
      expect(model.stats.low.triangles).toBeGreaterThan(0);
      expect(model.grapplePoints.length).toBeGreaterThan(0);

      // Night emissive transition does not throw and clamps cleanly
      model.emissiveLevel = 1;
      expect(model.emissiveLevel).toBe(1);
      model.update(0.016, 1.5);
    } finally {
      model.dispose();
    }
  });
});
