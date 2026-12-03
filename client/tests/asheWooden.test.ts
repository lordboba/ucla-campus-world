import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../shared/types.ts';
import { ASHE_OSM_ID, ASHE_TOWER_HEIGHT, buildAsheCenter, FALLEN_PINE_NOTE, findAsheBuilding } from '../src/landmarks/asheCenter.ts';
import { buildJohnWooden, findJohnWoodenBuilding, WOODEN_CENTER_HEIGHT, WOODEN_CENTER_OSM_ID } from '../src/landmarks/johnWooden.ts';
import { buildAckermanStairs, findAckermanBuilding } from '../src/landmarks/ackermanStairs.ts';
import { PROCEDURAL_SUPERSEDES } from '../src/landmarks/supersede.ts';

const uclaZone = JSON.parse(
  readFileSync(fileURLToPath(new URL('../public/world/ucla.json', import.meta.url)), 'utf8'),
) as Zone;

describe('Arthur Ashe Center and John Wooden Center landmarks', () => {
  it('Ashe Center supersedes its lidar slab, builds valid LODs, and defines the fallen pine note', () => {
    expect(PROCEDURAL_SUPERSEDES[ASHE_OSM_ID]).toBe('ashe-center');
    expect(FALLEN_PINE_NOTE).toContain('storm');
    const b = findAsheBuilding(uclaZone.buildings);
    expect(b).toBeDefined();

    const model = buildAsheCenter({ quality: 'desktop', buildings: [b!], pois: [], groundAt: () => -0.2 });
    try {
      expect(model.id).toBe('ashe-center');
      expect(model.replaces).toEqual([ASHE_OSM_ID]);
      expect(model.height).toBe(ASHE_TOWER_HEIGHT);
      expect(model.stats.high.triangles).toBeGreaterThan(model.stats.low.triangles);
      model.emissiveLevel = 1;
      model.update(0.016, 1.0);
    } finally {
      model.dispose();
    }
  });

  it('John Wooden Center supersedes its lidar slab and builds valid LODs', () => {
    expect(PROCEDURAL_SUPERSEDES[WOODEN_CENTER_OSM_ID]).toBe('john-wooden-center');
    const b = findJohnWoodenBuilding(uclaZone.buildings);
    expect(b).toBeDefined();

    const model = buildJohnWooden({ quality: 'desktop', buildings: [b!], pois: [], groundAt: () => -0.2 });
    try {
      expect(model.id).toBe('john-wooden-center');
      expect(model.replaces).toEqual([WOODEN_CENTER_OSM_ID]);
      expect(model.height).toBe(WOODEN_CENTER_HEIGHT);
      expect(model.stats.high.triangles).toBeGreaterThan(model.stats.low.triangles);
      model.emissiveLevel = 1;
      model.update(0.016, 1.0);
    } finally {
      model.dispose();
    }
  });

  it('Ackerman UCLA Store stairs overlay builds without replacing ackerman_union.glb', () => {
    const b = findAckermanBuilding(uclaZone.buildings);
    expect(b).toBeDefined();
    const model = buildAckermanStairs({ quality: 'desktop', buildings: [b!], pois: [] });
    try {
      expect(model.id).toBe('ackerman-store-stairs');
      expect(model.replaces).toEqual([]);
      expect(model.solids).toEqual([]);
      expect(model.group.children.length).toBeGreaterThan(0);
    } finally {
      model.dispose();
    }
  });
});
