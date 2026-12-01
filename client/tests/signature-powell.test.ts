// Powell Library signature interior: validates against the game's real classroom join (Campus.roomsOf,
// which includes stand-in rooms hosted here), checks the signature spaces from the reference dossier
// (data/interiors/refs/powell.json) and the walkable route entrance -> grand stair -> Rotunda -> reading room.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ClassroomFile, Zone } from '../../shared/types.ts';
import { Campus } from '../src/data/campus.ts';
import { compileSignature } from '../src/interior/signature/author.ts';
import powell, { APPROXIMATE } from '../src/interior/signature/buildings/powell.ts';
import { toInteriorPlan } from '../src/interior/signature/compat.ts';
import { boundsOf, signedArea } from '../src/interior/signature/geom.ts';
import { buildWorld } from '../src/interior/signature/nav.ts';
import { SIGNATURE_MANIFEST } from '../src/interior/signature/registry.ts';
import { validateSignature } from '../src/interior/signature/validate.ts';

const read = <T>(rel: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')) as T;
const zone = read<Zone>('../public/world/ucla.json');
const campus = new Campus(zone, read<ClassroomFile>('../public/world/classrooms.json'));
const building = zone.buildings.find((b) => b.id === 'way/422876626')!;
const rooms = campus.roomsOf(building.id);
const L = compileSignature(powell, { classrooms: rooms });
const W = buildWorld(L);
const report = validateSignature(L, { classrooms: rooms, world: W });
const space = (id: string) => L.spaces.find((s) => s.id === id)!;

describe('Powell Library signature interior', () => {
  it('is registered for way/422876626 and validates with no errors', () => {
    expect(SIGNATURE_MANIFEST.find((e) => e.key === 'powell')?.buildingId).toBe(powell.buildingId);
    expect(building.code).toBe('POWELL');
    expect(report.errors).toEqual([]);
    expect(report.stats.reachableNodes).toBeGreaterThan(report.stats.freeNodes * 0.95);
  });

  it('gives every registrar classroom (and stand-ins hosted here) exactly one door on its floor', () => {
    const powellRooms = rooms.filter((c) => c.buildingCode === 'POWELL').map((c) => c.room).sort();
    expect(powellRooms).toEqual(['186', '228', '238', '270', '285', '307', '320', '320B', '320C', '330']);
    expect(L.doors).toHaveLength(rooms.length);
    for (const c of rooms) {
      const d = L.doors.filter((x) => x.classroom.id === c.id);
      expect(d).toHaveLength(1);
      expect(d[0].floor).toBe(Math.round(c.floor));
    }
    // the Instructional Media Lab (270) opens off the circulation hall, across from the desk
    expect(L.doors.find((d) => d.classroom.room === '270' && d.classroom.buildingCode === 'POWELL')?.space).toBe('circ');
  });

  it('has the storeys of the dossier and walkable stairs between all of them', () => {
    expect(report.stats.floors.filter((f) => f >= 0)).toEqual([0, 1, 2, 3]);
    const plan = toInteriorPlan(L, building);
    expect(plan.procedural).toBe(false);
    expect(plan.entryFloor).toBe(1);
    // every storey is joined to the one above by at least one flight
    for (const f of report.stats.floors.slice(0, -1)) {
      expect(L.stairs.some((st) => space(st.from).floor === f && space(st.to).floor === f + 1)).toBe(true);
    }
    // the grand staircase: two flights from the stair hall up to the vestibule between reading room and Rotunda
    const grand = L.stairs.filter((st) => st.from === 'stairhall' && st.to === 'landing');
    expect(grand).toHaveLength(2);
    for (const st of grand) expect(st.topY - st.baseY).toBeCloseTo(6);
  });

  it('models the signature spaces with the right shapes and relations', () => {
    const rot = space('rotunda');
    expect(rot.pts).toHaveLength(8); // octagon
    expect(rot.ceiling.kind).toBe('dome');
    expect(rot.floor).toBe(2);
    const cr = space('crossing'), rw = space('reading_w'), re = space('reading_e');
    // reading room: ~63 m long, ~15 m deep, on the north side (z small), in front of the Rotunda
    const bw = boundsOf(rw.pts), be = boundsOf(re.pts);
    expect(be.maxX - bw.minX).toBeGreaterThan(60);
    expect(boundsOf(cr.pts).maxZ).toBeLessThanOrEqual(boundsOf(rot.pts).minZ);
    expect(cr.floorMat).toMatchObject({ kind: 'checker' });
    // triple arcades: three openings each between vestibule and crossing, and vestibule and Rotunda
    expect(L.openings.filter((o) => o.spaces.includes('landing') && o.spaces.includes('crossing'))).toHaveLength(3);
    expect(L.openings.filter((o) => o.spaces.includes('landing') && o.spaces.includes('rotunda'))).toHaveLength(3);
    // triple window on the north wall of the crossing, six tall arched windows per wing
    expect(L.openings.filter((o) => o.kind === 'window' && o.spaces[0] === 'crossing')).toHaveLength(3);
    expect(L.openings.filter((o) => o.kind === 'window' && o.spaces[0] === 'reading_w' && o.at[1] === 0)).toHaveLength(6);
    // clerestory: two windows on each of the Rotunda's eight faces
    expect(L.openings.filter((o) => o.kind === 'window' && o.spaces[0] === 'rotunda')).toHaveLength(16);
    // custom signature ceilings are attached
    for (const id of ['crossing', 'reading_w', 'reading_e', 'rotunda']) expect(L.parts.some((p) => p.space === id && p.spec.type === 'custom')).toBe(true);
    for (const s of L.spaces) expect(signedArea(s.pts)).toBeGreaterThan(0);
  });

  it('maps the four game entrances: main north portal, east door, rear court', () => {
    expect(L.entrances[0]).toMatchObject({ space: 'entry', entrances: [0] });
    expect(L.entrances[0].inward[1]).toBeGreaterThan(0.99); // entering southwards from Dickson Plaza
    const plan = toInteriorPlan(L, building);
    expect(plan.entranceMap).toHaveLength(building.entrances.length);
    expect(new Set(plan.entranceMap).size).toBe(3);
  });

  it('carries 3-6 sourced plaques and flags approximate spaces', () => {
    expect(L.plaques.length).toBeGreaterThanOrEqual(3);
    expect(L.plaques.length).toBeLessThanOrEqual(6);
    for (const p of L.plaques) expect(p.fact.source).toMatch(/^https:\/\//);
    for (const s of L.sources) expect(s.url).toMatch(/^https:\/\//);
    for (const id of APPROXIMATE) {
      const s = space(id);
      expect(s, id).toBeTruthy();
      if (s.hud) expect(s.facts.some((f) => f.title === 'Approximate layout'), id).toBe(true);
    }
    // the high-confidence spaces are not flagged
    for (const id of ['rotunda', 'crossing', 'reading_w', 'reading_e', 'landing']) expect(APPROXIMATE).not.toContain(id);
    expect(report.warnings).toEqual([]);
  });

  it('stays within the light budget', () => {
    expect(L.lights.length).toBeLessThanOrEqual(40);
  });
});
