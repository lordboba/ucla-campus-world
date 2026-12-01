// Royce Hall signature interior: validates against the game's real classroom join (Campus.roomsOf),
// checks the signature spaces of the reference dossier (data/interiors/refs/royce.json) and the walkable
// routes from both real entrances (south loggia porch; rear Royce Drive door at the basement level).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ClassroomFile, Zone } from '../../shared/types.ts';
import { Campus } from '../src/data/campus.ts';
import { compileSignature } from '../src/interior/signature/author.ts';
import royce, { APPROXIMATE } from '../src/interior/signature/buildings/royce.ts';
import { toInteriorPlan } from '../src/interior/signature/compat.ts';
import { boundsOf } from '../src/interior/signature/geom.ts';
import { buildWorld } from '../src/interior/signature/nav.ts';
import { SIGNATURE_MANIFEST } from '../src/interior/signature/registry.ts';
import { validateSignature } from '../src/interior/signature/validate.ts';

const read = <T>(rel: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')) as T;
const zone = read<Zone>('../public/world/ucla.json');
const campus = new Campus(zone, read<ClassroomFile>('../public/world/classrooms.json'));
const building = zone.buildings.find((b) => b.id === 'way/422876632')!;
const rooms = campus.roomsOf(building.id);
const L = compileSignature(royce, { classrooms: rooms });
const W = buildWorld(L);
const report = validateSignature(L, { classrooms: rooms, world: W });
const space = (id: string) => L.spaces.find((s) => s.id === id)!;

/** Free nav node at the spawn point of entrance i. */
const spawnNode = (i: number): number => {
  const e = L.entrances[i];
  return W.nav.freeNodeNear(e.at[0] + e.inward[0] * 1.6, e.at[1] + e.inward[1] * 1.6, e.y, 0.5);
};

describe('Royce Hall signature interior', () => {
  it('is registered for way/422876632 and validates with no errors or warnings', () => {
    expect(SIGNATURE_MANIFEST.find((e) => e.key === 'royce')?.buildingId).toBe(royce.buildingId);
    expect(building.code).toBe('ROYCE');
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.stats.floors).toEqual([0, 1, 2, 3]);
    expect(report.stats.reachableNodes).toBeGreaterThan(report.stats.freeNodes * 0.95);
  });

  it('gives every registrar classroom exactly one door on its registrar floor', () => {
    const royceRooms = rooms.filter((c) => c.buildingCode === 'ROYCE').map((c) => c.room);
    expect(royceRooms).toHaveLength(21);
    for (const r of ['148', '150', '152', '154', '156', '160', '162', '164', '166', '190', '236', '246B', '268B', '276B', '280A', '306', '332', '332C', '334C', '342', '362']) expect(royceRooms).toContain(r);
    expect(L.doors).toHaveLength(rooms.length);
    for (const c of rooms) {
      const d = L.doors.filter((x) => x.classroom.id === c.id);
      expect(d, c.id).toHaveLength(1);
      expect(d[0].floor, c.id).toBe(Math.round(c.floor));
    }
    // Royce 362 (DTS: 133 seats) opens from the third-floor passage next to the walkable timber-roofed hall
    expect(L.doors.find((d) => d.classroom.room === '362')?.space).toBe('pass3');
  });

  it('compiles deterministically', () => {
    const again = compileSignature(royce, { classrooms: [...rooms].reverse() });
    expect(JSON.stringify({ ...again, custom: 0 })).toBe(JSON.stringify({ ...L, custom: 0 }));
  });

  it('has the dossier signature spaces with their real character', () => {
    // arcaded loggias either side of the entrance porch: barrel vaults, open arches, paired columns
    for (const id of ['loggia_w', 'loggia_e', 'porch']) expect(space(id).ceiling.kind).toBe('barrel');
    for (const id of ['loggia_w', 'loggia_e']) {
      expect(L.openings.filter((o) => o.spaces[0] === id && o.kind === 'arch' && o.sill > 0.55).length).toBeGreaterThanOrEqual(7);
      expect(L.parts.some((p) => p.space === id && p.spec.type === 'columns')).toBe(true);
      expect(L.parts.filter((p) => p.space === id && p.spec.type === 'chandelier').length).toBe(7);
    }
    // the house: raked hardwood floor from the stage (y -3.1) to the rear (y 0), U balcony, proscenium, clerestories
    const house = space('house');
    expect(house.tiers?.kind).toBe('linear');
    expect(house.y).toBeCloseTo(-3.1);
    const hb = boundsOf(house.pts);
    expect(hb.maxX - hb.minX).toBeCloseTo(30); expect(hb.maxZ - hb.minZ).toBeCloseTo(36);
    expect(L.parts.some((p) => p.space === 'house' && p.spec.type === 'proscenium')).toBe(true);
    expect(L.openings.filter((o) => o.spaces[0] === 'house' && o.kind === 'window')).toHaveLength(16);
    expect(space('balcony').tiers).toBeTruthy();
    expect(['balcony', 'balc_w', 'balc_e'].every((id) => space(id).floor === 2)).toBe(true);
    // stage up a short stair from the house; organ console on stage
    expect(L.stairs.filter((s) => s.from === 'house' && s.to === 'stage')).toHaveLength(2);
    // Royce 362: timber-roofed lecture room with raked seating under the roof
    expect(space('r362').floor).toBe(3);
    expect(space('r362').tiers).toBeTruthy();
    // 3-6 readable plaques, every fact and plaque cites an https source
    expect(L.plaques.length).toBeGreaterThanOrEqual(3);
    expect(L.plaques.length).toBeLessThanOrEqual(6);
    for (const p of L.plaques) expect(p.fact.source).toMatch(/^https:\/\//);
    for (const s of L.spaces) for (const f of s.facts) expect(f.source, `${s.id}: ${f.title}`).toMatch(/^https:\/\//);
  });

  it('marks the spaces without plans or photos as approximate', () => {
    for (const id of Object.keys(APPROXIMATE)) {
      const s = space(id);
      expect(s, id).toBeTruthy();
      expect(s.name, id).toMatch(/approx\./);
      expect(s.facts.some((f) => f.title === 'Approximate space'), id).toBe(true);
    }
  });

  it('is walkable from both real entrances to every storey', () => {
    // entrance 0: the south porch (Dickson Court); the rear door (Royce Drive) serves Building.entrances[0]
    const plan = toInteriorPlan(L, building);
    const rear = L.entrances.findIndex((e) => e.space === 'rear_hall');
    expect(L.entrances[0].space).toBe('porch');
    expect(plan.entranceMap?.[0]).toBe(rear);
    expect(plan.entryFloor).toBe(1);
    const targets: [string, number, number, number][] = [
      ['house stage-front aisle', 0, -8, -3.1], ['stage', 0, -16, -2.0], ['rear balcony top row', 0, 25.5, 9.5],
      ['east side gallery', 13.2, 0, 5], ['Royce 362', 6.5, 32, 10], ['upper portico', 0, 38, 5], ['basement rear hall', 18, -27, -4.5],
    ];
    for (const i of [0, rear]) {
      const d = W.nav.bfs([spawnNode(i)]);
      for (const [label, x, z, y] of targets) {
        const k = W.nav.freeNodeNear(x, z, y, 0.8);
        expect(k, label).toBeGreaterThanOrEqual(0);
        expect(d[k], `${label} from entrance ${i}`).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
