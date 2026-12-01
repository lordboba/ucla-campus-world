import { describe, expect, it } from 'vitest';
import type { Classroom } from '../../shared/types.ts';
import { exitForEntrance, findDoor, floorOf } from '../src/interior/plan.ts';
import { compileSignature, defineSignature, SIG_MAX_CLIMB, type AuthorEnv, type SignatureDef } from '../src/interior/signature/author.ts';
import demo, { DEMO_CLASSROOMS } from '../src/interior/signature/buildings/_demo.ts';
import { floorAnchors, toInteriorPlan } from '../src/interior/signature/compat.ts';
import { boundsOf, inPoly, insetPoly, lshape, ngon, octagon, rect, signedArea, strip } from '../src/interior/signature/geom.ts';
import { buildWorld, spaceHeightAt, stairHeightAt } from '../src/interior/signature/nav.ts';
import { addSignatureEntrances, DEMO_BUILDING_ID, DEMO_KEY, moduleKeys, registryOptionsFromUrl, SIGNATURE_MANIFEST, SignatureRegistry } from '../src/interior/signature/registry.ts';
import { validateSignature } from '../src/interior/signature/validate.ts';
import { PLAYER_RADIUS } from '../src/player/playerConst.ts';

const env: AuthorEnv = { classrooms: DEMO_CLASSROOMS };
const room = (n: string, floor: number): Classroom => ({ id: `T-${n}`, buildingCode: 'T', buildingName: 'Test', room: n, floor, features: [], photos: [], generalAssignment: false });

/** A minimal two-room building, used to break things on purpose. */
function mini(extra: (b: Parameters<SignatureDef['build']>[0]) => void = () => {}, rooms: Classroom[] = []): ReturnType<typeof compileSignature> {
  const def = defineSignature({
    key: 'mini', buildingId: 'way/mini', title: 'Mini',
    build(b) {
      b.space('hall', { name: 'Hall', shape: rect(0, 0, 10, 8), floor: 1, y: 0, height: 4 });
      b.entrance('hall', [5, 8], 'n');
      b.space('side', { name: 'Side room', shape: rect(10, 0, 16, 8), floor: 1, y: 0, height: 4 });
      b.door('hall', 'side', [10, 4], { width: 1.8 });
      b.light('hall', [5, 4], 3);
      extra(b);
    },
  });
  return compileSignature(def, { classrooms: rooms });
}

describe('signature geometry helpers', () => {
  it('builds counter-clockwise outlines with axis-aligned octagon flats', () => {
    const o = octagon(0, 0, 20), b = boundsOf(o.pts);
    expect(signedArea(o.pts)).toBeGreaterThan(0);
    expect(b.minX).toBeCloseTo(-10); expect(b.maxX).toBeCloseTo(10); expect(b.minZ).toBeCloseTo(-10); expect(b.maxZ).toBeCloseTo(10);
    expect(o.pts).toHaveLength(8);
    // rect edges: 0 = north (min z), 1 = east, 2 = south, 3 = west
    const r = rect(0, 0, 4, 2).pts;
    expect(r[0]).toEqual([0, 0]); expect(r[1]).toEqual([4, 0]); expect(r[2]).toEqual([4, 2]);
    expect(signedArea(ngon(0, 0, 6, 10).pts)).toBeGreaterThan(0);
    const l = lshape(0, 0, 10, 10, 'ne', 4, 4);
    expect(signedArea(l.pts)).toBeCloseTo(100 - 16);
    expect(inPoly(8, 2, l.pts)).toBe(false); expect(inPoly(2, 8, l.pts)).toBe(true);
    expect(signedArea(insetPoly(rect(0, 0, 10, 10).pts, 1))).toBeCloseTo(64);
    const s = strip([0, 0], 'n', 5, 2);
    expect(boundsOf(s.pts)).toEqual({ minX: -1, maxX: 1, minZ: -5, maxZ: 0 });
  });
});

describe('demo signature interior', () => {
  const L = compileSignature(demo, env);
  const W = buildWorld(L);

  it('validates cleanly and is deterministic', () => {
    const r = validateSignature(L, { world: W });
    expect(r.errors).toEqual([]);
    expect(r.stats.floors).toEqual([1, 2]);
    expect(r.stats.classroomDoors).toBe(DEMO_CLASSROOMS.length);
    expect(r.stats.reachableNodes).toBeGreaterThan(r.stats.freeNodes * 0.95);
    const again = compileSignature(demo, { classrooms: [...DEMO_CLASSROOMS].reverse() });
    expect(JSON.stringify({ ...again, custom: 0 })).toBe(JSON.stringify({ ...L, custom: 0 }));
  });

  it('exercises the kit: octagon + dome, stair, tiers, seating, wing, two floors', () => {
    const rot = L.spaces.find((s) => s.id === 'rotunda')!;
    expect(rot.ceiling.kind).toBe('dome');
    expect(rot.pts).toHaveLength(8);
    expect(L.stairs.map((st) => st.kind).sort()).toEqual(['ramp', 'stair']);
    expect(L.spaces.find((s) => s.id === 'chapel')!.pts).toHaveLength(16);
    expect(L.spaces.find((s) => s.id === 'lecture')!.tiers).toBeTruthy();
    expect(L.parts.some((p) => p.spec.type === 'seating')).toBe(true);
    expect(L.parts.some((p) => p.spec.type === 'columns')).toBe(true);
    expect(new Set(L.doors.map((d) => d.space)).size).toBe(1);
  });

  it('adapts to an InteriorPlan for the InteriorSystem API', () => {
    const plan = toInteriorPlan(L, { entrances: [[0, 0], [1, 1]] });
    expect(plan.procedural).toBe(false);
    expect(plan.signature).toBe('_demo');
    expect(plan.floors.map((f) => f.floor)).toEqual([1, 2]);
    expect(plan.entryFloor).toBe(1);
    expect(floorOf(plan, 1)!.classroomCount).toBe(5);
    expect(floorOf(plan, 2)!.label).toBe('Gallery level');
    for (const c of DEMO_CLASSROOMS) {
      const d = findDoor(plan, c.id)!;
      expect(d.label).toBe(c.room);
      expect(d.out).toBeTruthy();
      // the standing point is walkable
      expect(W.nav.freeNodeNear(d.out!.x, d.out!.z, d.out!.y, 0.6)).toBeGreaterThanOrEqual(0);
    }
    expect(plan.entranceMap).toEqual([0, 0]);
    expect(exitForEntrance(plan, 1).spawn).toBeTruthy();
    const anchors = floorAnchors(L);
    expect(anchors.map((a) => a.floor)).toEqual([1, 2]);
    expect(anchors[1].y).toBeCloseTo(4.5);
  });

  it('derives ground heights: stairs, tiers, a gallery over a hall', () => {
    const st = L.stairs.find((x) => x.kind === 'stair')!;
    expect(stairHeightAt(st, 0.01)).toBeCloseTo(st.baseY + (st.topY - st.baseY) / st.steps);
    expect(stairHeightAt(st, st.length - 0.01)).toBeCloseTo(st.topY);
    for (let i = 1; i < st.steps; i++) expect(stairHeightAt(st, (i + 0.5) * (st.length / st.steps)) - stairHeightAt(st, (i - 0.5) * (st.length / st.steps))).toBeLessThanOrEqual(SIG_MAX_CLIMB);
    // under the gallery at ground level the floor stays 0; standing on the gallery it is 4.5
    expect(W.surfaces.ground(0, -24, 0)!.h).toBe(0);
    expect(W.surfaces.ground(0, -24, 4.5)!.h).toBeCloseTo(4.5);
    expect(W.surfaces.ground(0, -24, 4.5)!.surface.id).toBe('gallery');
    // half way up the flight
    const mid = st.length / 2, mx = st.start[0] + st.dir[0] * mid, mz = st.start[1] + st.dir[1] * mid, h = stairHeightAt(st, mid);
    expect(W.surfaces.ground(mx, mz, h - 0.1)!.h).toBeCloseTo(h);
    const lec = L.spaces.find((s) => s.id === 'lecture')!;
    expect(spaceHeightAt(lec, 12, 0)).toBe(0);
    expect(spaceHeightAt(lec, 13.6, 0)).toBeCloseTo(0.36);
    expect(spaceHeightAt(lec, 25, 0)).toBeCloseTo(8 * 0.36);
  });

  it('collides with walls, lets players through doorways and up the stair, never under it', () => {
    const col = W.collider;
    const free = (x: number, z: number, y: number): boolean => !col.resolveCircle({ x, z }, PLAYER_RADIUS, y);
    expect(free(0, 0, 0)).toBe(true);                // rotunda centre
    expect(free(-10, 0, 0)).toBe(true);              // doorway into the classroom wing
    expect(free(-10, 3, 0)).toBe(false);             // the rotunda wall beside it
    const st = L.stairs.find((x) => x.kind === 'stair')!, u = st.length * 0.6, h = stairHeightAt(st, u);
    expect(free(st.start[0] + st.dir[0] * u, st.start[1] + st.dir[1] * u, h)).toBe(true);   // on the flight
    expect(free(st.start[0] + st.dir[0] * u, st.start[1] + st.dir[1] * u, 0)).toBe(false);  // inside the flight from below
    expect(free(st.start[0] + 1.25, st.start[1] + st.dir[1] * u, h)).toBe(false);           // through the balustrade
    // the gallery slab does not stop people walking underneath it
    expect(free(0, -24, 0)).toBe(true);
  });

  it('guides along the floor plan with a distance field', () => {
    const nav = W.nav;
    const e = L.entrances[0];
    const from = nav.freeNodeNear(e.at[0] + e.inward[0] * 1.6, e.at[1] + e.inward[1] * 1.6, e.y, 0.5);
    const lift = L.lifts[0];
    const target = nav.freeNodeNear(lift.at[0], lift.at[1], lift.y, 0.8);
    const dist = nav.bfs([target], true);
    expect(dist[from]).toBeGreaterThan(0);
    let cur = from;
    for (let i = 0; i < 400 && dist[cur] > 0; i++) { const next = nav.descend(dist, cur, 5); expect(dist[next]).toBeLessThan(dist[cur]); cur = next; }
    expect(dist[cur]).toBe(0);
    expect(nav.pos(cur).y).toBeCloseTo(4.5); // walked up the stair to the reading room
  });
});

describe('signature validator', () => {
  it('passes the minimal building', () => {
    expect(validateSignature(mini()).errors).toEqual([]);
  });

  it('requires exactly one door per classroom, on its registrar floor', () => {
    const rooms = [room('101', 1), room('102', 1)];
    let r = validateSignature(mini((b) => b.classroomDoor('side', rooms[0], [13, 0]), rooms));
    expect(r.errors).toContain('classroom T-102 has 0 doors (needs exactly 1)');
    r = validateSignature(mini((b) => { b.classroomDoor('side', rooms[0], [13, 0]); b.classroomDoor('side', rooms[0], [13, 8]); b.classroomDoor('side', rooms[1], [16, 4]); }, rooms));
    expect(r.errors).toContain('classroom T-101 has 2 doors (needs exactly 1)');
    r = validateSignature(mini((b) => { b.classroomDoor('side', rooms[0], [13, 0]); b.classroomDoor('side', room('201', 2), [16, 4]); }, [rooms[0], room('201', 2)]));
    expect(r.errors.some((e) => e.includes('T-201: door on floor 1'))).toBe(true);
  });

  it('lays out a classroom wing with a door for every room', () => {
    const rooms = Array.from({ length: 21 }, (_, i) => room(String(101 + i), 1));
    const L = mini((b) => b.classroomWing({ from: 'side', floor: 1, start: [16, 4], dir: 'e' }), rooms);
    const r = validateSignature(L);
    expect(r.errors).toEqual([]);
    expect(L.doors).toHaveLength(21);
    const wing = L.spaces.find((s) => s.id.startsWith('wing'))!;
    expect(boundsOf(wing.pts).maxX - 16).toBeGreaterThan(11 * 4.2);
  });

  it('finds unreachable spaces, blocked doorways, stair gaps and bad spawns', () => {
    let r = validateSignature(mini((b) => b.space('closet', { name: 'Closet', shape: rect(0, -6, 4, 0), floor: 1, y: 0, height: 3 })));
    expect(r.errors.some((e) => e.startsWith('space closet (Closet): not reachable'))).toBe(true);
    r = validateSignature(mini((b) => b.box('side', [10.8, 4], { w: 1, d: 1.6, h: 1 })));
    expect(r.errors.some((e) => e.includes('blocks the doorway'))).toBe(true);
    r = validateSignature(mini((b) => {
      b.space('loft', { name: 'Loft', shape: rect(0, -8, 10, -2), floor: 2, y: 3.4, height: 3 });
      b.stair({ from: 'hall', to: 'loft', start: [5, 7], dir: 'n', width: 1.6 }); // 20 treads × 0.3 = 6 m: ends at z = 1, 3 m short of the loft
    }));
    expect(r.errors.some((e) => e.includes('m outside loft'))).toBe(true);
    expect(r.errors.some((e) => e.startsWith('space loft (Loft): not reachable'))).toBe(true);
    r = validateSignature(mini((b) => b.box('hall', [5, 6.4], { w: 3, d: 1.5, h: 1 })));
    expect(r.errors.some((e) => e.includes('spawn point'))).toBe(true);
    r = validateSignature(mini((b) => b.space('attic', { name: 'Attic', shape: rect(0, 0, 4, 4), floor: 3, y: 8, height: 3 })));
    expect(r.errors.some((e) => e.startsWith('floors are not contiguous'))).toBe(true);
  });

  it('walks up a ramp through a doorway into a raised room (the sill under the flight does not block)', () => {
    const L = mini((b) => {
      b.space('dais', { name: 'Dais', shape: rect(16, 2, 22, 6), floor: 1, y: 0.5, height: 3.5 });
      b.ramp({ from: 'side', to: 'dais', start: [10.6, 4], dir: 'e', width: 1.5, run: 5.4 });
      b.door('side', 'dais', [16, 4], { width: 1.6 });
    });
    const r = validateSignature(L);
    expect(r.errors).toEqual([]);
    const solids = buildWorld(L).collider;
    expect(solids.resolveCircle({ x: 15.6, z: 4 }, PLAYER_RADIUS, 0.47)).toBe(false);
  });

  it('lets an arcade stand in a wide doorway as long as a bay is passable', () => {
    // piers at z = 3.17 and 4.83 overlap both jambs of the 1.8 m door (z 3.1-4.9); about 1 m stays clear between them
    const L = mini((b) => b.arcade('side', [10.4, 1.5], [10.4, 6.5], 3));
    expect(validateSignature(L).errors.filter((e) => e.includes('blocks the doorway'))).toEqual([]);
    const blocked = validateSignature(mini((b) => b.box('side', [10.8, 4], { w: 1, d: 1.2, h: 1 })));
    expect(blocked.errors.some((e) => e.includes('box') && e.includes('blocks the doorway'))).toBe(true);
  });

  it('warns when a flight runs under a floor with less than standing headroom', () => {
    const L = mini((b) => {
      b.space('loft', { name: 'Loft', shape: rect(0, -8, 10, -2), floor: 2, y: 3.4, height: 3 });
      b.stair({ from: 'hall', to: 'loft', start: [5, 4], dir: 'n', width: 1.6, steps: 20 });
      b.space('shelf', { name: 'Shelf', shape: rect(4, 1, 6, 3), floor: 2, y: 2.6, height: 2 });
    });
    expect(validateSignature(L).warnings.some((w) => w.includes('shelf') && w.includes('headroom'))).toBe(true);
  });

  it('reports author mistakes (doors off the walls, steep stairs)', () => {
    const r = validateSignature(mini((b) => { b.door('hall', 'side', [5, 4]); }));
    expect(r.errors.some((e) => e.includes('from the nearest edge of space "hall"'))).toBe(true);
    const r2 = validateSignature(mini((b) => { b.space('up', { name: 'Up', shape: rect(0, -4, 4, 0), floor: 2, y: 4, height: 3 }); b.stair({ from: 'hall', to: 'up', start: [2, 3], dir: 'n', width: 1.4, steps: 4 }); }));
    expect(r2.errors.some((e) => e.includes('riser'))).toBe(true);
  });
});

describe('signature registry', () => {
  it('lists the planned signature buildings and finds building files with import.meta.glob', () => {
    expect(SIGNATURE_MANIFEST.map((e) => e.key)).toEqual(expect.arrayContaining(['powell', 'royce', 'kerckhoff']));
    expect(SIGNATURE_MANIFEST.find((e) => e.key === 'powell')!.buildingId).toBe('way/422876626');
    expect(SIGNATURE_MANIFEST.find((e) => e.key === 'royce')!.buildingId).toBe('way/422876632');
    expect(SIGNATURE_MANIFEST.find((e) => e.key === 'kerckhoff')!.buildingId).toBe('way/422876581');
    expect(moduleKeys()).toContain(DEMO_KEY);
    for (const k of moduleKeys().filter((k) => !k.startsWith('_'))) expect(SIGNATURE_MANIFEST.some((e) => e.key === k)).toBe(true);
  });

  it('adds the real street doors missing from the map data (Royce porch), once, and not with ?sig=0', () => {
    const zone = () => ({ buildings: [{ id: 'way/422876632', entrances: [[187, -237.8]] as [number, number][] }] });
    const z = zone();
    expect(addSignatureEntrances(z, {})).toBe(1);
    expect(addSignatureEntrances(z, {})).toBe(0);
    expect(z.buildings[0].entrances).toEqual([[187, -237.8], [167.6, -164.1]]);
    const off = zone();
    expect(addSignatureEntrances(off, { disabled: true })).toBe(0);
    expect(off.buildings[0].entrances).toHaveLength(1);
  });

  it('registers the demo only under the test flag, and nothing with ?sig=0', async () => {
    expect(new SignatureRegistry().has(DEMO_BUILDING_ID)).toBe(false);
    const reg = new SignatureRegistry(registryOptionsFromUrl('?sigdemo'));
    expect(reg.has(DEMO_BUILDING_ID)).toBe(true);
    const def = await reg.load(DEMO_BUILDING_ID);
    expect(def?.key).toBe(DEMO_KEY);
    expect(reg.loaded(DEMO_BUILDING_ID)).toBe(def);
    expect(new SignatureRegistry(registryOptionsFromUrl('?sigdemo&sig=0')).list()).toEqual([]);
    // a manifest entry without a file is "planned": not registered
    for (const e of SIGNATURE_MANIFEST) expect(new SignatureRegistry().has(e.buildingId)).toBe(moduleKeys().includes(e.key));
  });

  it('every registered building validates against its data', async () => {
    for (const e of SIGNATURE_MANIFEST.filter((x) => moduleKeys().includes(x.key))) {
      const def = (await new SignatureRegistry().load(e.buildingId))!;
      expect(def.buildingId).toBe(e.buildingId);
      expect(def.key).toBe(e.key);
    }
  });
});
