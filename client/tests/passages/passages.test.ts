// Passages on the client: applying world/passages.json (forms -> rendering + collision, synthetic deck, restored street)
// and the portal / light geometry.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Building, PassageFile, Zone } from '../../../shared/types.ts';
import { addPassage } from '../../src/app/features/passages.ts';
import { applyPassages } from '../../src/passages/apply.ts';
import { BUILDING_FORMS, formsOf } from '../../src/passages/forms.ts';
import { GeomBuilder } from '../../src/pois/geom.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { addTerrainBuildingSolids } from '../../src/world/solids.ts';
import { Terrain } from '../../src/world/terrain.ts';

const WORLD = new URL('../../public/world/', import.meta.url);
const read = <T>(n: string): T => JSON.parse(readFileSync(new URL(n, WORLD).pathname, 'utf8')) as T;
const sq = (x: number, z: number, w: number, h = w): [number, number][] => [[x, z], [x + w, z], [x + w, z + h], [x, z + h]];

describe('forms', () => {
  it('a building with a form collides as its pieces: the opening is free at ground level, solid above the clearance', () => {
    const b: Building = { id: 'way/t1', kind: 'university', footprint: sq(0, 0, 20), height: 12, levels: 3, centroid: [10, 10], entrances: [] };
    BUILDING_FORMS.set('way/t1', [
      { ring: sq(0, 0, 8.5, 20) }, { ring: sq(11.5, 0, 8.5, 20) }, { ring: sq(8.5, 0, 3, 20), minHeight: 4 },
    ]);
    expect(formsOf(b)).toHaveLength(3);
    const g = new CollisionGrid(8);
    addTerrainBuildingSolids(g, { buildings: [b] }, Terrain.flat());
    expect(g.resolveCircle({ x: 10, z: 10 }, 0.35, 0)).toBe(false);   // walking through the opening
    expect(g.resolveCircle({ x: 4, z: 10 }, 0.35, 0)).toBe(true);     // the wing beside it is solid
    expect(g.resolveCircle({ x: 10, z: 10 }, 0.35, 5)).toBe(true);    // above the clearance: the mass over the opening
    BUILDING_FORMS.delete('way/t1');
    expect(formsOf(b)).toEqual([b]);
  });
});

describe('published passages applied to ucla', () => {
  const file = read<PassageFile>('passages.json');
  const zone = read<Zone>('ucla.json');
  it('applies forms, the underpass deck and the street under it; idempotent', () => {
    const r1 = applyPassages(zone, file);
    expect(r1.forms).toBeGreaterThan(20);
    expect(r1.buildings).toBe(1);
    expect(zone.roads.some((r) => r.id === 'way/24783494')).toBe(true);
    expect(applyPassages(zone, file)).toEqual({ forms: r1.forms, buildings: 0, ways: 0 });
    // the street under the deck is open at walking height, the deck solid above the clearance
    const deck = zone.buildings.find((b) => b.id === 'synthetic/strathmore-place-deck')!;
    const g = new CollisionGrid(16);
    addTerrainBuildingSolids(g, { buildings: [deck] }, Terrain.flat());
    expect(g.resolveCircle({ x: -266, z: 245.5 }, 0.35, 0)).toBe(false);
    expect(g.resolveCircle({ x: -266, z: 245.5 }, 0.35, 5)).toBe(true);
  });
  it('portal frames at mouths and lights inside for a building passage; none for a landmark-modelled building', () => {
    const byId = new Map(zone.buildings.map((b) => [b.id, b]));
    const p = file.passages.find((x) => x.kind === 'passage' && !x.modelled && x.mouths.length > 0)!;   // any passage through a generic extrusion
    const s = new GeomBuilder(), l = new GeomBuilder();
    addPassage(s, l, p, byId, () => 0, () => 0);
    expect(s.triangles).toBeGreaterThan(0);
    expect(l.triangles).toBeGreaterThan(0);
    const royce = file.passages.find((x) => x.id === 'way/231693971')!;      // Royce colonnade: the landmark model draws it
    expect(royce.modelled).toContain('way/422876632');
    const s2 = new GeomBuilder(), l2 = new GeomBuilder();
    addPassage(s2, l2, royce, byId, () => 0, () => 0);
    expect(s2.triangles + l2.triangles).toBe(0);
  });
});

describe('underpass deck yields to a landmark model of its structure', () => {
  it('no synthetic deck when Parking 8 is modelled; the street is still restored', () => {
    const file = read<PassageFile>('passages.json');
    const zone = read<Zone>('ucla.json');
    const r = applyPassages(zone, file, new Set(['way/422876617']));
    expect(r.buildings).toBe(0);
    expect(zone.buildings.some((b) => b.id === 'synthetic/strathmore-place-deck')).toBe(false);
    expect(zone.roads.some((x) => x.id === 'way/24783494')).toBe(true);
  });
});
