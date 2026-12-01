// Kerckhoff Hall signature interior: validates against the game's real classroom join (none are hosted
// here), checks the signature spaces of the reference dossier (data/interiors/refs/kerckhoff.json), the
// entrances (tower porch + east door) and the walkable route porch -> foyer -> Grand Salon / stair ->
// third-floor Study Lounge -> tower room.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ClassroomFile, Zone } from '../../shared/types.ts';
import { Campus } from '../src/data/campus.ts';
import { compileSignature } from '../src/interior/signature/author.ts';
import kerckhoff, { APPROXIMATE } from '../src/interior/signature/buildings/kerckhoff.ts';
import { toInteriorPlan } from '../src/interior/signature/compat.ts';
import { boundsOf, inPoly, signedArea } from '../src/interior/signature/geom.ts';
import { buildWorld } from '../src/interior/signature/nav.ts';
import { SIGNATURE_MANIFEST } from '../src/interior/signature/registry.ts';
import { validateSignature } from '../src/interior/signature/validate.ts';

const read = <T>(rel: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')) as T;
const zone = read<Zone>('../public/world/ucla.json');
const campus = new Campus(zone, read<ClassroomFile>('../public/world/classrooms.json'));
const building = zone.buildings.find((b) => b.id === 'way/422876581')!;
const rooms = campus.roomsOf(building.id);
const L = compileSignature(kerckhoff, { classrooms: rooms });
const W = buildWorld(L);
const report = validateSignature(L, { classrooms: rooms, world: W });
const space = (id: string) => L.spaces.find((s) => s.id === id)!;

describe('Kerckhoff Hall signature interior', () => {
  it('is registered for way/422876581 and validates with no errors or warnings', () => {
    expect(SIGNATURE_MANIFEST.find((e) => e.key === 'kerckhoff')?.buildingId).toBe(kerckhoff.buildingId);
    expect(building.name).toBe('Kerckhoff Hall');
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.stats.reachableNodes).toBeGreaterThan(report.stats.freeNodes * 0.9);
  });

  it('hosts no registrar classrooms and places no classroom doors', () => {
    expect(rooms).toHaveLength(0);
    expect(L.doors).toHaveLength(0);
  });

  it('has four storeys joined by walkable stairs', () => {
    expect(report.stats.floors).toEqual([1, 2, 3, 4]);
    for (const f of [1, 2, 3]) expect(L.stairs.some((st) => space(st.from).floor === f && space(st.to).floor === f + 1), `floor ${f}`).toBe(true);
    const plan = toInteriorPlan(L, building);
    expect(plan.procedural).toBe(false);
    expect(plan.entryFloor).toBe(1);
  });

  it('fits the real footprint (world frame) and keeps the north/south orientation', () => {
    const fp = building.footprint as unknown as [number, number][];
    const fb = boundsOf(fp);
    for (const s of L.spaces) {
      const b = boundsOf(s.pts);
      expect(b.minX, s.id).toBeGreaterThanOrEqual(fb.minX - 0.5);
      expect(b.maxX, s.id).toBeLessThanOrEqual(fb.maxX + 0.5);
      expect(b.minZ, s.id).toBeGreaterThanOrEqual(fb.minZ - 0.5);
      expect(b.maxZ, s.id).toBeLessThanOrEqual(fb.maxZ + 0.5);
    }
    // the Grand Salon lies along the north front (lawn side), the patio sits in the east notch, outside the footprint
    expect(boundsOf(space('salon').pts).minZ).toBeLessThan(40);
    const pc = [56, 62] as const;
    expect(inPoly(pc[0], pc[1], fp)).toBe(false);
    expect(inPoly(...[(boundsOf(space('salon').pts).minX + boundsOf(space('salon').pts).maxX) / 2, 44] as [number, number], fp)).toBe(true);
  });

  it('maps both game entrances: tower porch (north) and the east door', () => {
    expect(L.entrances[0]).toMatchObject({ space: 'porch', entrances: [0] });
    expect(L.entrances[0].inward[1]).toBeGreaterThan(0.99); // walking south off the lawn
    expect(L.entrances[1]).toMatchObject({ space: 'corridor1', entrances: [1] });
    const [ex, ez] = building.entrances[0];
    expect(Math.hypot(L.entrances[0].at[0] - ex, L.entrances[0].at[1] - ez)).toBeLessThan(2);
    const [fx, fz] = building.entrances[1];
    expect(Math.hypot(L.entrances[1].at[0] - fx, L.entrances[1].at[1] - fz)).toBeLessThan(1);
    const plan = toInteriorPlan(L, building);
    expect(plan.entranceMap).toEqual([0, 1]);
  });

  it('models the signature moments of the dossier', () => {
    // porch: three pointed arches (the entrance + two railed side arches)
    const porchArches = L.openings.filter((o) => o.spaces[0] === 'porch' && o.top === 'pointed' && o.spaces.length === 1);
    expect(porchArches).toHaveLength(2);
    // Grand Salon: double height, herringbone parquet, ~2 m oak wainscot, leaded windows with drapes, a raised stage
    const salon = space('salon');
    expect(salon.height).toBeGreaterThanOrEqual(7);
    expect(salon.floorMat).toMatchObject({ kind: 'parquet' });
    expect(salon.wainscot?.height).toBeCloseTo(2.0);
    expect(L.openings.filter((o) => o.kind === 'window' && o.spaces[0] === 'salon').length).toBeGreaterThanOrEqual(5);
    expect(space('stage').y).toBeCloseTo(0.5);
    expect(L.parts.filter((p) => p.space === 'salon' && p.spec.type === 'custom').length).toBeGreaterThan(8);
    // Coffee House: square piers, counter, café tables, brass rail; opens onto the patio through a pointed doorway
    expect(L.parts.some((p) => p.space === 'coffee' && p.spec.type === 'columns' && p.spec.opts.order === 'square')).toBe(true);
    expect(L.parts.some((p) => p.space === 'coffee' && p.spec.type === 'counter')).toBe(true);
    expect(L.openings.some((o) => o.spaces.includes('coffee') && o.spaces.includes('patio') && o.top === 'pointed')).toBe(true);
    // patio: open-air, brick walls
    expect(space('patio').ceiling.kind).toBe('none');
    expect(space('patio').wallMat).toMatchObject({ kind: 'brick' });
    // Study Lounge on floor 3 with a projecting bay window (the five-seal window)
    const lounge = space('lounge');
    expect(lounge.floor).toBe(3);
    expect(boundsOf(lounge.pts).minZ).toBeLessThan(37);
    // BBRC ~1,500 sq ft (139 m2) with the mural placeholder
    expect(signedArea(space('bbrc').pts)).toBeGreaterThan(125);
    expect(signedArea(space('bbrc').pts)).toBeLessThan(155);
    expect(L.parts.some((p) => p.space === 'bbrc' && p.spec.type === 'artwork')).toBe(true);
    for (const s of L.spaces) expect(signedArea(s.pts)).toBeGreaterThan(0);
  });

  it('carries 3-6 sourced plaques and flags approximate spaces', () => {
    expect(L.plaques.length).toBeGreaterThanOrEqual(3);
    expect(L.plaques.length).toBeLessThanOrEqual(6);
    for (const p of L.plaques) expect(p.fact.source).toMatch(/^https:\/\//);
    for (const s of L.sources) expect(s.url).toMatch(/^https:\/\//);
    for (const id of APPROXIMATE) {
      const s = space(id);
      expect(s, id).toBeTruthy();
      expect(s.facts.some((f) => f.title === 'Approximate layout'), id).toBe(true);
    }
    for (const id of ['salon', 'porch']) expect(APPROXIMATE).not.toContain(id);
  });

  it('stays within the light budget', () => {
    expect(L.lights.length).toBeLessThanOrEqual(40);
  });
});
