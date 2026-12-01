// The courtyard abstraction: applying world/courtyards.json to a zone (cuts -> holes, court doors appended), its
// effect on rendering + collision (the court is open ground inside the building), and the ground treatment builder.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Building, Courtyard, CourtyardFile, Zone } from '../../../shared/types.ts';
import { applyCourtyards, COURTYARD_BUILDINGS } from '../../src/courtyards/apply.ts';
import { addCourtyard, cellSurface, inRing } from '../../src/courtyards/ground.ts';
import { GeomBuilder } from '../../src/pois/geom.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { entranceFrame } from '../../src/world/entrances.ts';

const WORLD = new URL('../../public/world/', import.meta.url);
const read = <T>(n: string): T => JSON.parse(readFileSync(new URL(n, WORLD).pathname, 'utf8')) as T;

const square = (x0: number, z0: number, s: number): [number, number][] => [[x0, z0], [x0 + s, z0], [x0 + s, z0 + s], [x0, z0 + s]];
const bldg = (): Building => ({ id: 'way/1', name: 'Hall', kind: 'university', footprint: square(0, 0, 40), height: 12, levels: 3, centroid: [20, 20], entrances: [[20, 0]] });
const court = (over: Partial<Courtyard> = {}): Courtyard => ({
  id: 'c', zone: 'ucla', kind: 'cut', buildingIds: ['way/1'], ring: square(10, 10, 20), area: 400, ground: 'paving', groundDefaulted: true,
  features: [], plants: [], passages: [], openPaths: [], doors: [{ buildingId: 'way/1', pos: [20, 10] }], source: 'test', approximate: true, ...over,
});

describe('applyCourtyards', () => {
  it('cuts the court into the building and appends the court door (existing entrance indices unchanged)', () => {
    const zone = { id: 'ucla' as const, buildings: [bldg()] };
    const rep = applyCourtyards(zone, { courtyards: [court()] });
    const b = zone.buildings[0];
    expect(rep).toEqual({ cut: 1, doors: 1, missing: [] });
    expect(b.holes).toHaveLength(1);
    expect(b.entrances).toEqual([[20, 0], [20, 10]]);
    expect(COURTYARD_BUILDINGS.has('way/1')).toBe(true);
    // idempotent
    expect(applyCourtyards(zone, { courtyards: [court()] })).toEqual({ cut: 0, doors: 0, missing: [] });
    // the court door faces INTO the court (outward normal of a hole edge)
    const f = entranceFrame(b, b.entrances[1]);
    expect(f.nz).toBeGreaterThan(0.9);
  });
  it('the court is open: collision lets a player stand in it (buildings.ts draws holes as inner walls + holed roof)', () => {
    const zone = { id: 'ucla' as const, buildings: [bldg()] };
    applyCourtyards(zone, { courtyards: [court()] });
    const b = zone.buildings[0], g = new CollisionGrid(16);
    g.add(b.footprint, b.holes, -60, 12, 0);
    expect(g.resolveCircle({ x: 20, z: 20 }, 0.35, 0)).toBe(false);   // in the court
    expect(g.polyAt(5, 5)).toBe(0);                                  // the wing is still solid
  });
  it('enclosed courts do not touch buildings; unknown ids are reported', () => {
    const zone = { id: 'ucla' as const, buildings: [bldg()] };
    const rep = applyCourtyards(zone, { courtyards: [court({ kind: 'enclosed', doors: [] }), court({ id: 'x', buildingIds: ['way/9'], doors: [] })] });
    expect(zone.buildings[0].holes).toBeUndefined();
    expect(rep.missing).toEqual(['way/9']);
  });
});

describe('ground treatment', () => {
  it('drapes slabs over the court on the terrain; OSM features decide lawn / paving per cell', () => {
    const lawn = court({ features: [{ osmId: 'way/5', kind: 'lawn', ring: square(10, 10, 10) }], ground: 'paving', groundDefaulted: false });
    expect(cellSurface(lawn, 12, 12)).toEqual({ s: 'lawn', osm: true });
    expect(cellSurface(lawn, 25, 25)).toEqual({ s: 'paving', osm: true });
    const b = new GeomBuilder();
    const r = addCourtyard(b, lawn, (x) => x * 0.1);
    expect(r.cells).toBe(400);
    for (let i = 1; i < b.pos.length; i += 3) expect(b.pos[i]).toBeGreaterThan(0.9);   // y >= ground at x = 10 (+ lift)
  });
  it('in photo zones nothing guessed is drawn: no defaulted ground, no lawn', () => {
    const b = new GeomBuilder();
    expect(addCourtyard(b, court(), () => 0, { defaultGround: false }).triangles).toBe(0);
    const lawn = court({ ground: 'lawn', groundDefaulted: false });
    expect(addCourtyard(new GeomBuilder(), lawn, () => 0, { lawn: false }).triangles).toBe(0);
  });
  it('fountains / planters / plant trees become geometry and trunk solids', () => {
    const c = court({ features: [{ osmId: 'node/1', kind: 'fountain', pos: [20, 20] }], plants: [{ pos: [15, 15], species: 'Washingtonia robusta', common: 'Mexican Fan Palm', tree: true, note: '' }] });
    const r = addCourtyard(new GeomBuilder(), c, () => 0, { plants: true });
    expect(r.trunks.map((t) => [t.x, t.z])).toEqual([[20, 20], [15, 15]]);
  });
});

describe('published world/courtyards.json', () => {
  const file = read<CourtyardFile>('courtyards.json');
  const zone = read<Zone>('ucla.json');
  const byId = new Map(zone.buildings.map((b) => [b.id, b]));
  it('every court sits on known buildings; cut courts lie inside their outline and are marked approximate unless OSM-sourced', () => {
    for (const c of file.courtyards.filter((x) => x.zone === 'ucla')) {
      for (const id of c.buildingIds) expect(byId.has(id), `${c.id} ${id}`).toBe(true);
      if (c.kind === 'cut') {
        const b = byId.get(c.buildingIds[0])!;
        for (const p of c.ring) expect(inRing(p[0], p[1], b.footprint) || b.footprint.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.5), c.id).toBe(true);
        expect(c.approximate || /OSM/.test(c.source)).toBe(true);
      }
    }
  });
  it('the audited courts are present with their access', () => {
    const get = (id: string) => file.courtyards.find((c) => c.id === id)!;
    expect(get('bunche-palm-court')).toMatchObject({ kind: 'cut', approximate: true });
    expect(get('bunche-palm-court').doors).toHaveLength(1);
    expect(get('anderson-central-court').openPaths.length).toBeGreaterThan(0);
    expect(get('relation/6287582#hole0').passages.map((p) => p.osmId)).toContain('way/1065595804');   // Boelter's passage
    expect(get('wooden-light-court').doors).toHaveLength(1);
  });
});
