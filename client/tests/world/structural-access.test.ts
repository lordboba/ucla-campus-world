// Walk-in landmark models (Landmark.structural: the parking structures, Drake Stadium) on the real data: after
// world/structuralAccess.ts has finished their collision exactly as the exterior scene does, nobody can stand in a
// place inside their footprint from which the outside cannot be reached on foot (collision + the climb rule).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../../shared/types.ts';
import { PLAYER_RADIUS } from '../../src/player/playerConst.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { loadZoneLandmarks, landmarksFor } from '../../src/world/landmarks.ts';
import { addTerrainBuildingSolids } from '../../src/world/solids.ts';
import { applyStructuralAccess, structuralAccess } from '../../src/world/structuralAccess.ts';
import { Terrain, type TerrainMeta } from '../../src/world/terrain.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

const WORLD = new URL('../../public/world/', import.meta.url);
const text = (name: string): string => new TextDecoder().decode(readFileSync(new URL(name, WORLD) as unknown as string));
const zone = JSON.parse(text('ucla.json')) as Zone;
const meta = JSON.parse(text('ucla.terrain.json')) as TerrainMeta;
const bytes = readFileSync(new URL(meta.file, WORLD) as unknown as string);
const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const heights = new Float32Array(raw.length);
for (let k = 0; k < raw.length; k++) heights[k] = raw[k] * meta.scale;
const terrain = new Terrain(meta, heights);

/** The collider as world/exteriorScene.ts builds it (prisms, landmark solids), before applyStructuralAccess. */
function build(): { grid: CollisionGrid; lms: ReturnType<typeof landmarksFor> } {
  const lms = landmarksFor('ucla', zone.buildings.map((b) => b.id));
  const grid = new CollisionGrid(16);
  addTerrainBuildingSolids(grid, zone, terrain, new Set(lms.filter((l) => l.structural).map((l) => l.buildingId)));
  for (const lm of lms) {
    const b = zone.buildings.find((x) => x.id === lm.buildingId)!, g = terrain.baseOf(b.id, b.centroid);
    for (const [x0, x1, z0, z1, top] of lm.solids) grid.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, g - 60, g + top, 0);
  }
  return { grid, lms };
}

describe('walk-in landmarks: no place to be trapped in', () => {
  const { grid, lms } = build();
  const decisions = applyStructuralAccess(grid, zone, terrain, lms);
  const name = (id: string): string => zone.buildings.find((b) => b.id === id)?.name ?? id;
  const probeOf = (id: string): ((x: number, z: number) => number) => {
    const lm = lms.find((l) => l.buildingId === id)!, b = zone.buildings.find((x) => x.id === id)!, base = terrain.baseOf(b.id, b.centroid);
    return (x, z) => { const t = terrain.heightAt(x, z), s = lm.groundAt(x, z); return s !== null && s + base > t ? s + base : t; };
  };

  it('every walkable cell inside a structural footprint reaches the outside on foot', () => {
    expect(decisions.length).toBeGreaterThanOrEqual(8);
    for (const d of decisions) {
      const lm = lms.find((l) => l.buildingId === d.buildingId)!, b = zone.buildings.find((x) => x.id === d.buildingId)!;
      // a second, independent look on another grid (0.4 m) at the finished collider
      const after = structuralAccess(b.footprint, grid, probeOf(d.buildingId), (x, z) => lm.groundAt(x, z) !== null, 0.4);
      console.log(`[structural access] ${name(d.buildingId)}: ${d.open ? 'open' : 'footprint prism restored'}; before: ${d.trapped}/${d.cells} cells trapped, ${d.seals.length} seals; after: ${after.trapped}/${after.cells} trapped`);
      expect(after.trapped, `${name(d.buildingId)}: cells that cannot walk out`).toBe(0);
      if (d.open) {
        // closing the pockets took at most a rim (seals reach 0.26 m past the walls round a pocket) off what could be walked before: 0.25 m2 cells before, 0.16 m2 after
        expect(after.rampCellsWalked * 0.16, name(d.buildingId)).toBeGreaterThan(d.rampCellsWalked * 0.25 * 0.95);
      } else expect(after.cells * 0.16, `${name(d.buildingId)}: standing room inside a restored prism (m2)`).toBeLessThan(5);
    }
  }, 120_000);

  it('the models without a ramp to grade keep their prism; the others stay open', () => {
    const closed = decisions.filter((d) => !d.open).map((d) => name(d.buildingId)).sort();
    expect(closed).toEqual(['Parking 3', 'Parking RC']);
    expect(decisions.filter((d) => d.open).map((d) => name(d.buildingId))).toEqual(expect.arrayContaining(['Drake Stadium', 'Parking 1', 'Parking 2', 'Parking 8', 'Parking 9']));
    expect(decisions.find((d) => name(d.buildingId) === 'Drake Stadium')!.seals).toEqual([]);
  });

  it('the pockets and decks found by the playtest cannot be stood in any more', () => {
    const spots: [string, number, number][] = [
      ['Parking 1', -324, 699], ['Parking 1', -300, 701], ['Parking 9', 23, 339], ['Parking 9', 30, 341], ['Parking 2', 378, 323],
      ['Parking 8', -229.4, 268.8], ['Parking 3', 409, -752],
    ];
    for (const [n, x, z] of spots) {
      const id = zone.buildings.find((b) => b.name === n)!.id;
      expect(grid.resolveCircle({ x, z }, PLAYER_RADIUS, probeOf(id)(x, z)), `${n} (${x}, ${z})`).toBe(true);
    }
  });
});
