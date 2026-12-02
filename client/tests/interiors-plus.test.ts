// Integration-stage additions to the interior slice: basements, landmark (special) doors, portals, layout
// variants for rooms without a published capacity, off-campus sites in the Campus index, directory extras.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Building, Classroom, ClassroomFile, DormFile, Zone } from '../../shared/types.ts';
import { dormRoomNumber } from '../../shared/quests/generators.ts';
import { classroomLayout, ROOM_STYLES, unknownRoomVariant } from '../src/classroom/layout.ts';
import { Campus, isEnterable, searchDirectory } from '../src/data/campus.ts';
import { installImportanceFromWorld } from '../scripts/importance-node.ts';
import { footprintHintFromRing, generateDormBuilding } from '../src/dorms/index.ts';
import { portalSpot } from '../src/interior/floorBuild.ts';
import { CORE_LEN, SPECIAL_DOOR_X, findDoor, floorOf, generateInterior, validatePlan, type SpecialRoom } from '../src/interior/plan.ts';

installImportanceFromWorld(); // THE ENTERABLE RULE from the published files, as in the game
const load = <T>(name: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(`../public/world/${name}`, import.meta.url)), 'utf8')) as T;

const building = (over: Partial<Building> = {}): Building => ({
  id: 'way/1', name: 'Test Hall', kind: 'university', footprint: [[0, 0], [60, 0], [60, 30], [0, 30]], height: 20, levels: 4,
  centroid: [30, 15], entrances: [[30, 0]], ...over,
});
const room = (n: string, floor: number, over: Partial<Classroom> = {}): Classroom => ({
  id: `TEST-${n}`, buildingCode: 'TEST', buildingName: 'Test Hall', room: n, floor, features: [], photos: [], generalAssignment: false, ...over,
});

describe('basements (Building.basementLevels)', () => {
  it('adds the floors below the entry floor even without classrooms there', () => {
    const plan = generateInterior(building({ basementLevels: 2 }));
    expect(plan.floors.map((f) => f.floor)).toEqual([-1, 0, 1, 2, 3, 4]);
    expect(plan.floors.map((f) => f.short)).toEqual(['B', 'A', '1', '2', '3', '4']);
    expect(floorOf(plan, -1)!.label).toBe('Lower level B');
    expect(floorOf(plan, -1)!.y).toBe(-8);
    expect(floorOf(plan, 0)!.doors.length).toBeGreaterThan(0);
    expect(validatePlan(plan, [])).toEqual([]);
  });

  it('ignores junk values and keeps buildings without basements unchanged', () => {
    expect(generateInterior(building()).floors[0].floor).toBe(1);
    expect(generateInterior(building({ basementLevels: Number.NaN })).floors[0].floor).toBe(1);
    expect(generateInterior(building({ basementLevels: -3 })).floors[0].floor).toBe(1);
    expect(generateInterior(building({ basementLevels: 99 })).floors[0].floor).toBe(-5);
  });
});

describe('landmark (special) rooms', () => {
  const rooms = [room('3400', 3), room('3424', 3), room('3428', 3), room('1100', 1)];
  const special: SpecialRoom = { key: 'TEST-3420', floor: 3, label: '3420', sub: 'Birthplace of the Internet' };

  it('adds one door in the corridor core and leaves every classroom slot where it was', () => {
    const base = generateInterior(building(), rooms), plan = generateInterior(building(), rooms, [special]);
    expect(validatePlan(plan, rooms)).toEqual([]);
    const d = findDoor(plan, 'TEST-3420')!;
    expect(d).toMatchObject({ kind: 'special', floor: 3, label: '3420', side: -1, index: -1, x: SPECIAL_DOOR_X[-1] });
    expect(d.x).toBeLessThan(CORE_LEN);
    for (const c of rooms) expect(findDoor(plan, c.id)).toEqual(findDoor(base, c.id));
    // next to 3400 (north, slot 0) and across from 3424 (south, slot 0)
    expect(findDoor(plan, 'TEST-3400')!.x - d.x).toBeLessThan(4);
    expect(floorOf(plan, 3)!.classroomCount).toBe(3);
  });

  it('is order independent, puts a second room on the south wall and drops rooms on missing floors', () => {
    const two = [special, { ...special, key: 'TEST-3421', label: '3421' }];
    const a = generateInterior(building(), rooms, two), b = generateInterior(building(), [...rooms].reverse(), [...two].reverse());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(findDoor(a, 'TEST-3421')).toMatchObject({ side: 1, x: SPECIAL_DOOR_X[1] });
    expect(validatePlan(a, rooms)).toEqual([]);
    expect(findDoor(generateInterior(building(), rooms, [{ ...special, floor: 40 }]), 'TEST-3420')).toBeUndefined();
  });

  it('portal doors stand clear of each other at the corridor end', () => {
    expect(portalSpot(30, 0, 1)).toEqual({ x: 29.1, z: 0 });
    const a = portalSpot(30, 0, 2), b = portalSpot(30, 1, 2);
    expect(Math.abs(a.z - b.z)).toBeGreaterThanOrEqual(1.5);
  });
});

describe('rooms without a published capacity', () => {
  const file = load<ClassroomFile>('classrooms.json');
  const unknown = file.classrooms.filter((c) => !c.capacity);

  it('get varied, deterministic arrangements and finishes; published capacities keep their layout', () => {
    expect(unknown.length).toBeGreaterThan(300);
    const kinds = new Map<string, number>(), styles = new Set<number>();
    for (const c of unknown) {
      const l = classroomLayout(c);
      expect(classroomLayout(c)).toEqual(l);
      expect(l.capacityKnown).toBe(false);
      expect(l.seats.length).toBe(l.capacity);
      expect(l.seats.length).toBeGreaterThanOrEqual(16);
      expect(l.style).toBeGreaterThanOrEqual(0); expect(l.style).toBeLessThan(ROOM_STYLES);
      kinds.set(l.kind, (kinds.get(l.kind) ?? 0) + 1); styles.add(l.style);
      // nothing sits in a wall and the door is free
      for (const s of l.seats) { expect(Math.abs(s.x)).toBeLessThan(l.width / 2 - 0.2); expect(s.z).toBeGreaterThan(0.5); expect(s.z).toBeLessThan(l.depth - 0.5); }
      for (const s of l.solids) expect(l.spawn.z - 0.4 > s.maxZ || Math.abs(l.spawn.x) + 0.4 < s.minX || -Math.abs(l.spawn.x) - 0.4 > s.maxX).toBe(true);
    }
    expect([...kinds.keys()].sort()).toEqual(['desks', 'horseshoe', 'pods', 'seminar']);
    for (const n of kinds.values()) expect(n).toBeGreaterThan(15);     // no arrangement is a rarity
    expect(Math.max(...kinds.values())).toBeLessThan(unknown.length * 0.6); // and none dominates
    expect(styles.size).toBe(ROOM_STYLES);
    for (const c of file.classrooms.filter((x) => x.capacity).slice(0, 200)) {
      const l = classroomLayout(c);
      expect(l.seats.length).toBe(Math.min(c.capacity!, 1200));
      expect(l.style).toBe(0);
      expect(['auditorium', 'desks', 'seminar']).toContain(l.kind);
    }
  });

  it('labs keep rows or benches, small rooms sit around a table', () => {
    expect(['desks', 'pods']).toContain(unknownRoomVariant({ id: 'X-1', type: 'Laboratory' }, 30).kind);
    for (let i = 0; i < 20; i++) expect(['seminar', 'horseshoe']).toContain(unknownRoomVariant({ id: `S-${i}` }, 18).kind);
  });
});

describe('Campus: off-campus sites, no stand-in hosts, directory extras', () => {
  const zone = load<Zone>('ucla.json'), file = load<ClassroomFile>('classrooms.json');
  const campus = new Campus(zone, file);

  it('hosts every classroom in its own building — Clark Library at its off-campus site', () => {
    expect(campus.approximate.size).toBe(0);
    expect(campus.unhosted).toEqual([]);
    expect(campus.hostOf.size).toBe(file.classrooms.length);
    for (const c of file.classrooms) if (c.osmBuildingId) expect(campus.hostOf.get(c.id)).toBe(c.osmBuildingId);
    const clark = campus.hostBuilding('CLARK-B10')!;
    expect(clark.name).toBe('William Andrews Clark Memorial Library');
    expect(campus.offCampus.get(clark.id)?.id).toBe('offcampus/CLARK');
    expect(campus.siteOf('CLARK-B10')?.code).toBe('CLARK');
    expect(zone.buildings.some((b) => b.id === clark.id)).toBe(false);
    expect(isEnterable(clark)).toBe(false); // a generic generated interior: no door (only fleshed-out interiors open)
    const plan = generateInterior(clark, campus.roomsOf(clark.id));
    expect(plan.floors.map((f) => f.floor)).toEqual([-1, 0, 1, 2]);
    expect(findDoor(plan, 'CLARK-B10')).toMatchObject({ floor: -1, label: 'B10' });
    // former stand-ins now sit in their real buildings
    expect(campus.hostBuilding('CARNESL-218')!.id).toBe('way/422876661');
    expect(campus.hostBuilding('CNSI-146')!.id).toBe('relation/13007994');
  });

  it('directory: only rooms a player can walk into; their buildings stay findable', () => {
    // THE ENTERABLE RULE opens only fleshed-out interiors: a room in a building without a door would set a waypoint to
    // a door that does not open (the Clark Library, off campus, has no visit either)
    const c = new Campus(zone, file), dir = c.directory();
    const rooms = dir.filter((e) => e.kind === 'classroom');
    expect(rooms.length).toBeGreaterThan(20);
    expect(rooms.length).toBeLessThan(file.classrooms.length);
    for (const e of rooms) expect(isEnterable(c.buildingById.get(e.buildingId!)!), e.id).toBe(true);
    for (const id of ['CLARK-B10', 'BOELTER-3400', 'GEFFENHL-207']) expect(dir.some((e) => e.id === id), id).toBe(false);
    expect(rooms.some((e) => e.id === 'ROYCE-362')).toBe(true);
    // ... while the building of a dropped room is still there to find (an 'Exterior' entry: a plain waypoint to it)
    expect(dir.find((e) => e.kind === 'building' && e.id === 'relation/6287582')).toMatchObject({ badge: 'Exterior' });
    expect(searchDirectory(dir, 'boelter').some((e) => e.id === 'relation/6287582')).toBe(true);
  });
  it('directory: feature entries are added, replace same-id entries and are searchable', () => {
    const c = new Campus(zone, file);
    const before = c.directory().length;
    let ran = 0;
    c.addDirectoryEntries([
      { kind: 'classroom', badge: 'Landmark', id: 'BOELTER-3420', title: 'Boelter 3420: Birthplace of the Internet', sub: '', hay: 'Boelter 3420 BIRTHPLACE internet', buildingId: 'relation/6287582' },
      { kind: 'building', badge: 'Dorm', id: 'way/422876661', title: 'Sproul Hall', sub: 'Classic Residence Hall', hay: 'sproul hall dorm', buildingId: 'way/422876661' },
      { kind: 'building', badge: 'Off campus', id: 'x', title: 'Off-campus: Clark', sub: '', hay: 'clark visit', buildingId: 'way/428582353', action: () => { ran++; } },
    ]);
    const dir = c.directory();
    expect(dir.length).toBe(before + 2);                                   // the dorm entry replaced the generated building entry
    expect(dir.filter((e) => e.id === 'way/422876661' && e.kind === 'building').map((e) => e.badge)).toEqual(['Dorm']);
    expect(searchDirectory(dir, 'birthplace internet').map((e) => e.id)).toEqual(['BOELTER-3420']);
    expect(searchDirectory(dir, '3420', 'classroom')[0].badge).toBe('Landmark');
    searchDirectory(dir, 'clark visit')[0].action!();
    expect(ran).toBe(1);
  });
});

describe('dorm room numbers match the Dorm Move-In quest', () => {
  const zone = load<Zone>('ucla.json'), dorms = load<DormFile>('dorms.json');
  const byId = new Map(zone.buildings.map((b) => [b.id, b]));

  it('every floor of every in-zone dorm has the rooms the quest core can ask for (floor*100 + 1..4)', () => {
    let n = 0;
    for (const d of dorms.dorms.filter((x) => x.inZone)) {
      const b = byId.get(d.primaryOsmBuildingId ?? d.osmBuildingIds[0])!;
      const l = generateDormBuilding(d, { footprintHint: footprintHintFromRing(b.footprint) });
      expect(l.floors.length).toBe(d.floors);
      for (const f of l.floors) {
        const labels = new Set(f.units.map((u) => String(u.number)));
        for (let i = 1; i <= 4; i++) expect(labels.has(dormRoomNumber(f.level, i)), `${d.id} floor ${f.level} room ${dormRoomNumber(f.level, i)}`).toBe(true);
        // the door plate of a unit's entry room carries the number
        for (const u of f.units.slice(0, 4)) expect(f.rooms.some((r) => r.unitId === u.id && r.label === String(u.number))).toBe(true);
        n++;
      }
    }
    expect(n).toBeGreaterThan(200);
  });
});
