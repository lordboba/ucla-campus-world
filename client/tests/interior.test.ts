import { describe, expect, it } from 'vitest';
import type { Building, Classroom } from '../../shared/types.ts';
import { classroomLayout, effectiveCapacity, genericLayout, layoutGroundAt, layoutKindFor, MAX_TIER_RISE } from '../src/classroom/layout.ts';
import { CORE_LEN, ENTRY_FLOOR, FLOOR_H, MAX_GENERIC_LEVELS, exitForEntrance, findDoor, floorOf, generateInterior, validatePlan, type GenericKind } from '../src/interior/plan.ts';
import { stairSpots } from '../src/interior/floorBuild.ts';

const building = (over: Partial<Building> = {}): Building => ({
  id: 'way/1', name: 'Test Hall', kind: 'university', footprint: [[0, 0], [60, 0], [60, 30], [0, 30]], height: 20, levels: 4,
  centroid: [30, 15], entrances: [[30, 0]], ...over,
});
const room = (n: string, floor: number, over: Partial<Classroom> = {}): Classroom => ({
  id: `TEST-${n}`, buildingCode: 'TEST', buildingName: 'Test Hall', room: n, floor, features: [], photos: [], generalAssignment: false, ...over,
});

describe('interior generator', () => {
  const rooms = [room('1200', 1), room('1100', 1), room('3400', 3, { capacity: 174, type: 'Classroom' }), room('A51', 0, { capacity: 290, type: 'Auditorium' }),
    room('B10', -1), room('7120', 7), room('3420', 3), room('3410A', 3), room('3410', 3)];

  it('gives every classroom exactly one door on its own floor', () => {
    const plan = generateInterior(building(), rooms);
    expect(validatePlan(plan, rooms)).toEqual([]);
    for (const c of rooms) {
      const d = findDoor(plan, c.id)!;
      expect(d.floor).toBe(c.floor);
      expect(d.label).toBe(c.room);
      expect(d.classroomId).toBe(c.id);
    }
    expect(findDoor(plan, 'TEST-3400')!.sub).toBe('174 seats · Classroom');
  });

  it('covers basement floors and floors above the OSM level count, contiguously', () => {
    const plan = generateInterior(building({ levels: 4 }), rooms);
    expect(plan.floors.map((f) => f.floor)).toEqual([-1, 0, 1, 2, 3, 4, 5, 6, 7]);
    expect(plan.floors.map((f) => f.y)).toEqual(plan.floors.map((f) => (f.floor - ENTRY_FLOOR) * FLOOR_H));
    expect(plan.floors.filter((f) => f.hasLobby).map((f) => f.floor)).toEqual([ENTRY_FLOOR]);
    expect(floorOf(plan, 3)!.classroomCount).toBe(4);
    expect(floorOf(plan, 0)!.label).toBe('Lower level A');
    expect(floorOf(plan, 99)).toBeUndefined();
  });

  it('is deterministic and independent of the classroom order', () => {
    const a = generateInterior(building(), rooms);
    const b = generateInterior(building(), [...rooms].reverse());
    const c = generateInterior(JSON.parse(JSON.stringify(building())), JSON.parse(JSON.stringify(rooms)));
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(JSON.stringify(c)).toBe(JSON.stringify(a));
    expect(JSON.stringify(generateInterior(building({ id: 'way/2' }), rooms))).not.toBe(JSON.stringify(a));
  });

  it('orders doors naturally and never shares a slot', () => {
    const plan = generateInterior(building(), rooms);
    const f3 = floorOf(plan, 3)!.doors.filter((d) => d.kind === 'classroom').map((d) => d.label);
    expect(f3).toEqual(['3400', '3410', '3410A', '3420']);
    for (const f of plan.floors) {
      expect(new Set(f.doors.map((d) => `${d.side}:${d.index}`)).size).toBe(f.doors.length);
      for (const d of f.doors) { expect(d.x).toBeGreaterThan(CORE_LEN); expect(d.x).toBeLessThan(f.x1); expect(Math.abs(d.z)).toBeCloseTo(plan.corridorWidth / 2); }
    }
  });

  it('grows the corridor for crowded floors', () => {
    const many = Array.from({ length: 21 }, (_, i) => room(String(1100 + i), 1));
    const plan = generateInterior(building(), many);
    expect(validatePlan(plan, many)).toEqual([]);
    expect(floorOf(plan, 1)!.doors.filter((d) => d.kind === 'classroom')).toHaveLength(21);
    expect(floorOf(plan, 1)!.x1).toBeGreaterThan(floorOf(plan, 2)!.x1);
  });

  it('builds a lobby and generic rooms for buildings without classrooms', () => {
    const house = generateInterior(building({ id: 'way/9', name: undefined, kind: 'house', levels: 2, footprint: [[0, 0], [9, 0], [9, 7], [0, 7]] }));
    expect(validatePlan(house, [])).toEqual([]);
    expect(house.floors.map((f) => f.floor)).toEqual([1, 2]);
    expect(house.classroomCount).toBe(0);
    expect(house.floors.every((f) => f.doors.length >= 2 && f.doors.every((d) => d.kind === 'generic' && d.generic))).toBe(true);
    const tower = generateInterior(building({ levels: 30 }));
    expect(tower.floors).toHaveLength(MAX_GENERIC_LEVELS);
    const odd = generateInterior(building({ levels: Number.NaN, footprint: [], entrances: [] }));
    expect(validatePlan(odd, [])).toEqual([]);
  });

  it('maps entrances to lobby exits', () => {
    const plan = generateInterior(building({ entrances: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]] }));
    expect(plan.exits).toHaveLength(3);
    expect(exitForEntrance(plan, 0).index).toBe(0);
    expect(exitForEntrance(plan, 4).index).toBe(1);
    for (const e of plan.exits) expect(Math.abs(e.z)).toBeLessThan(plan.lobby.width / 2 - 1);
    expect(generateInterior(building({ entrances: [] })).exits).toHaveLength(1);
  });

  it('reports broken plans', () => {
    const plan = generateInterior(building(), rooms);
    expect(validatePlan(plan, [...rooms, room('9999', 2)])).toContain('classroom TEST-9999 has 0 doors');
    floorOf(plan, 3)!.doors[0].floor = 2;
    expect(validatePlan(plan, rooms).length).toBeGreaterThan(0);
  });
});

describe('classroom layouts', () => {
  it('lays out exactly the published capacity', () => {
    for (const cap of [1, 5, 12, 20, 21, 30, 34, 35, 40, 48, 72, 99, 100, 174, 290, 442]) {
      for (const type of [undefined, 'Classroom', 'Seminar Room', 'Auditorium']) {
        const l = classroomLayout({ id: `X-${cap}`, capacity: cap, type });
        expect(l.seats.length, `${cap} ${type}`).toBe(cap);
        expect(l.capacityKnown).toBe(true);
        for (const s of l.seats) {
          expect(Math.abs(s.x)).toBeLessThan(l.width / 2 - 0.3);
          expect(s.z).toBeGreaterThan(1.5); expect(s.z).toBeLessThan(l.depth - 0.5);
        }
        expect(l.spawn.z).toBeLessThan(l.depth); expect(l.spawn.z).toBeGreaterThan(l.depth - 2.5);
      }
    }
  });

  it('picks the layout from capacity and type', () => {
    expect(layoutKindFor(290, 'Auditorium')).toBe('auditorium');
    expect(layoutKindFor(174, 'Classroom')).toBe('auditorium');
    expect(layoutKindFor(60, 'Auditorium')).toBe('auditorium');
    expect(layoutKindFor(45, 'Classroom')).toBe('desks');
    expect(layoutKindFor(30, 'Seminar Room')).toBe('seminar');
    expect(layoutKindFor(60, 'Seminar Room')).toBe('desks');
    expect(layoutKindFor(16, undefined)).toBe('seminar');
  });

  it('scales the room with capacity and tiers large halls', () => {
    const small = classroomLayout({ id: 'a', capacity: 40, type: 'Classroom' }), big = classroomLayout({ id: 'b', capacity: 442, type: 'Auditorium' });
    expect(big.width * big.depth).toBeGreaterThan(small.width * small.depth * 3);
    expect(small.tiers).toBeNull();
    expect(small.desks).toHaveLength(40);
    const t = big.tiers!;
    expect(t.rows * t.rise).toBeLessThanOrEqual(MAX_TIER_RISE + 1e-9);
    expect(layoutGroundAt(big, 0, 1)).toBe(0);
    expect(layoutGroundAt(big, 0, big.depth - 0.1)).toBeCloseTo(t.rows * t.rise);
    expect(layoutGroundAt(big, 0, t.z0 + 2.5 * t.rowDepth)).toBeCloseTo(2 * t.rise);
    expect(big.seats[big.seats.length - 1].y).toBeGreaterThan(big.seats[0].y);
    expect(big.height).toBeGreaterThan(t.rows * t.rise + 3);
  });

  it('derives a stable capacity when none is published', () => {
    const a = effectiveCapacity({ id: 'FRANZ-2258B' }), b = effectiveCapacity({ id: 'FRANZ-2258B' });
    expect(a).toEqual(b);
    expect(a.known).toBe(false);
    expect(a.capacity).toBeGreaterThanOrEqual(16); expect(a.capacity).toBeLessThanOrEqual(48);
    const l = classroomLayout({ id: 'FRANZ-2258B' });
    expect(l.capacityKnown).toBe(false);
    expect(l.seats.length).toBe(a.capacity);
    expect(JSON.stringify(classroomLayout({ id: 'FRANZ-2258B' }))).toBe(JSON.stringify(l));
  });

  it('keeps the spawn point and the aisle to the front clear of furniture', () => {
    for (const cap of [8, 14, 30, 60, 174, 442]) {
      const l = classroomLayout({ id: `Y-${cap}`, capacity: cap });
      const blocked = (x: number, z: number): boolean => l.solids.some((s) => x > s.minX - 0.4 && x < s.maxX + 0.4 && z > s.minZ - 0.4 && z < s.maxZ + 0.4);
      expect(blocked(l.spawn.x, l.spawn.z), `spawn ${cap}`).toBe(false);
      // a side aisle runs along the left wall from back to front
      for (let z = 1; z < l.depth - 0.5; z += 0.5) expect(blocked(-l.width / 2 + 0.55, z), `aisle ${cap} z=${z}`).toBe(false);
    }
  });

  it('builds every generic room kind', () => {
    for (const kind of ['office', 'lounge', 'meeting', 'study', 'unit', 'shop', 'storage'] as GenericKind[]) {
      const l = genericLayout(`way/1#1:0`, kind);
      expect(l.kind).toBe(kind);
      expect(l.width).toBeGreaterThan(5); expect(l.depth).toBeGreaterThan(5);
      expect(l.boxes.length + l.seats.length).toBeGreaterThan(0);
      expect(JSON.stringify(genericLayout(`way/1#1:0`, kind))).toBe(JSON.stringify(l));
      expect(l.solids.some((s) => l.spawn.x > s.minX - 0.4 && l.spawn.x < s.maxX + 0.4 && l.spawn.z > s.minZ - 0.4 && l.spawn.z < s.maxZ + 0.4)).toBe(false);
    }
  });
});

describe('review fixes: door keys, exits, signs', () => {
  it('generic door keys resolve to their building even when the Building.id contains "#"', async () => {
    const { genericDoorBuilding } = await import('../src/interior/doorKeys.ts');
    const b = building({ id: 'relation/12978307#1' });
    const plan = generateInterior(b, []);
    const generic = plan.floors.flatMap((f) => f.doors).filter((d) => d.kind === 'generic');
    expect(generic.length).toBeGreaterThan(0);
    for (const d of generic) expect(genericDoorBuilding(d.key)).toBe('relation/12978307#1');
    expect(genericDoorBuilding('way/5#2:3')).toBe('way/5');
    expect(genericDoorBuilding('BOELTER-3400')).toBeUndefined();
  });

  it('exitSpot steps away from a door whose doorstep is inside a solid, or uses another door', async () => {
    const { exitSpot } = await import('../src/interior/doorKeys.ts');
    const { CollisionGrid } = await import('../src/world/collision.ts');
    const b = building({ entrances: [[30, 0], [30, 30]] });
    const grid = new CollisionGrid(16);
    grid.add(b.footprint, undefined, 0, 20, 0);
    const free = exitSpot(b, 0, grid);
    expect(free.z).toBeCloseTo(-1.8); expect(free.nz).toBeCloseTo(-1);
    // a neighbour 3 m deep right in front of door 0: the player comes out beyond it
    grid.add([[20, -3], [40, -3], [40, 0], [20, 0]], undefined, 0, 10, 1);
    const beyond = exitSpot(b, 0, grid);
    expect(beyond.z).toBeLessThan(-3.4);
    expect(grid.resolveCircle({ x: beyond.x, z: beyond.z }, 0.4, 0)).toBe(false);
    // a neighbour too deep to step over: the other door is used
    grid.add([[20, -30], [40, -30], [40, -3], [20, -3]], undefined, 0, 10, 2);
    const other = exitSpot(b, 0, grid);
    expect(other.z).toBeCloseTo(31.8);
    expect(exitSpot(b, 0, null).z).toBeCloseTo(-1.8);
  });

  it('a two-faced sign plane has a front quad per side with un-mirrored UVs', async () => {
    const { twoFacedPlane } = await import('../src/interior/signs.ts');
    const g = twoFacedPlane(2, 1);
    const pos = g.getAttribute('position'), uv = g.getAttribute('uv'), nrm = g.getAttribute('normal'), idx = g.getIndex()!;
    expect(idx.count).toBe(12);
    // for each triangle: the geometric normal must agree with the declared one (so FrontSide culling shows each quad from its own side)
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b2, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      const cross = (pos.getX(b2) - pos.getX(a)) * (pos.getY(c) - pos.getY(a)) - (pos.getY(b2) - pos.getY(a)) * (pos.getX(c) - pos.getX(a));
      expect(Math.sign(cross)).toBe(nrm.getZ(a));
    }
    // seen from the front (+z) u grows with +x; seen from behind (-z) the viewer's right is -x, and u grows with -x
    for (let i = 0; i < 8; i++) expect(uv.getX(i)).toBe((i < 4 ? pos.getX(i) > 0 : pos.getX(i) < 0) ? 1 : 0);
  });

  it('disposeTree releases instanced meshes (classroom chairs) as well as geometries, materials and textures', async () => {
    const THREE = await import('three');
    const { disposeTree } = await import('../src/interior/signs.ts');
    const root = new THREE.Group();
    const tex = new THREE.Texture();
    const plain = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex }));
    const chairs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), 3);
    root.add(plain, new THREE.Group().add(chairs));
    const disposed: string[] = [];
    const watch = (name: string, o: { addEventListener(type: 'dispose', fn: () => void): void }): void => o.addEventListener('dispose', () => disposed.push(name));
    watch('tex', tex); watch('plain.geometry', plain.geometry); watch('plain.material', plain.material);
    watch('chairs', chairs); watch('chairs.geometry', chairs.geometry); watch('chairs.material', chairs.material as InstanceType<typeof THREE.Material>);
    disposeTree(root);
    expect(disposed.sort()).toEqual(['chairs', 'chairs.geometry', 'chairs.material', 'plain.geometry', 'plain.material', 'tex']);
  });
});

// regression (fun review r1): generic stair prompts overlapped ("Stairs up" shown 1 m from "Stairs down") and did not reach the corridor
describe('generic interior stair prompts', () => {
  it('two flights: one prompt each, never both; a single flight takes the whole stair mouth', () => {
    const [up, down, r] = stairSpots(true, true);
    expect(down - up).toBeGreaterThanOrEqual(2 * r);            // the circles do not overlap
    const [u1, d1, r1] = stairSpots(true, false);
    expect(u1).toBe(d1);
    expect(r1).toBeGreaterThan(r);
  });
});
