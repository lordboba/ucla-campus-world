// Outlines a walk-in landmark model replaces (world/replacedOutlines.ts): Drake Stadium's grandstand block.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../../shared/types.ts';
import { PLAYER_RADIUS } from '../../src/player/playerConst.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { loadZoneLandmarks, LANDMARKS, landmarksFor, pointInRing } from '../../src/world/landmarks.ts';
import { MODEL_REPLACED_OUTLINES, dropReplacedOutlines } from '../../src/world/replacedOutlines.ts';
import { addTerrainBuildingSolids } from '../../src/world/solids.ts';
import { Terrain, type TerrainMeta } from '../../src/world/terrain.ts';
import { landmarkSeats } from '../../src/world/venues.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

const WORLD = new URL('../../public/world/', import.meta.url);
const text = (name: string): string => new TextDecoder().decode(readFileSync(new URL(name, WORLD) as unknown as string));
const meta = JSON.parse(text('ucla.terrain.json')) as TerrainMeta;
const terrain = (() => {
  const bytes = readFileSync(new URL(meta.file, WORLD) as unknown as string);
  const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const h = new Float32Array(raw.length);
  for (let k = 0; k < raw.length; k++) h[k] = raw[k] * meta.scale;
  return new Terrain(meta, h);
})();
const DRAKE = 'way/665447306', GRANDSTAND = 'way/232480959';

/** The scene's collider (world/exteriorScene.ts): building prisms without the walk-in models' own, + the models' solids and walls. */
function collider(zone: Zone): CollisionGrid {
  const lms = landmarksFor('ucla', zone.buildings.map((b) => b.id)), grid = new CollisionGrid(16);
  addTerrainBuildingSolids(grid, zone, terrain, new Set(lms.filter((l) => l.structural).map((l) => l.buildingId)));
  for (const lm of lms) {
    const b = zone.buildings.find((x) => x.id === lm.buildingId)!, g = terrain.baseOf(b.id, b.centroid);
    for (const [x0, x1, z0, z1, top] of lm.solids) grid.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, g - 60, g + top, 0);
    for (const w of lm.walls ?? []) grid.add(w.ring, undefined, g + (w.bottom ?? -60), g + w.top, 0);
  }
  return grid;
}

describe('outlines replaced by a walk-in model', () => {
  it('Drake Stadium: the grandstand outline is inside the stadium and gone from the zone; the stand\'s seats can be reached', () => {
    const mapped = JSON.parse(text('ucla.json')) as Zone, zone = JSON.parse(text('ucla.json')) as Zone;
    expect(MODEL_REPLACED_OUTLINES.drake_stadium).toEqual([GRANDSTAND]);
    const drake = mapped.buildings.find((b) => b.id === DRAKE)!, stand = mapped.buildings.find((b) => b.id === GRANDSTAND)!;
    expect(stand.kind).toBe('grandstand');
    expect(stand.name).toBeUndefined();
    expect(stand.footprint.filter((p) => pointInRing(drake.footprint, p[0], p[1])).length / stand.footprint.length).toBeGreaterThan(0.8);
    expect(dropReplacedOutlines(zone)).toEqual([GRANDSTAND]);
    expect(dropReplacedOutlines(zone)).toEqual([]);
    expect(zone.buildings.length).toBe(mapped.buildings.length - 1);
    expect(zone.buildings.some((b) => b.id === DRAKE)).toBe(true);
    // not for a zone without the model, nor when the model is not one that is always shown
    expect(dropReplacedOutlines(JSON.parse(text('ucla.json')) as Zone, LANDMARKS.map((l) => ({ ...l, structural: false })))).toEqual([]);

    // seats of the west stand: under the mapped block every one of them is inside a solid, without it none is
    const base = terrain.baseOf(DRAKE, drake.centroid);
    const west = landmarkSeats(zone, () => base).filter((s) => s.id.startsWith('drake_stadium:') && s.pos[0] < -440).filter((_, i) => i % 23 === 0);
    expect(west.length).toBeGreaterThan(400);
    const before = collider(mapped), after = collider(zone);
    const blocked = (grid: CollisionGrid): number => west.filter((s) => grid.resolveCircle({ x: s.pos[0] + 0.25, z: s.pos[2] }, PLAYER_RADIUS, s.pos[1])).length;
    expect(blocked(before)).toBe(west.length);
    // (a few seats at the ends of rows touch the model's own aisle rails / parapets)
    expect(blocked(after)).toBeLessThan(west.length * 0.05);
  });
});
