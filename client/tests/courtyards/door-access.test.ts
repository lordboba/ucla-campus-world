// courtyards/doorAccess.ts: a court door is usable both ways only when the court has a way out (synthetic world).
import { describe, expect, it } from 'vitest';
import type { Building, XZ } from '../../../shared/types.ts';
import { checkCourtDoor, courtDoorAccess, CourtDoorCheck, type CourtDoor, type CourtDoorAccess } from '../../src/courtyards/doorAccess.ts';
import type { Collider } from '../../src/world/collision.ts';
import { drain, type WalkWorld } from '../../src/world/walkFlood.ts';

// a 30 x 30 m building with a 10 x 10 m court in the middle; the court door is on the court's west wall
const footprint: XZ[] = [[0, 0], [30, 0], [30, 30], [0, 30]];
const court: XZ[] = [[10, 10], [20, 10], [20, 20], [10, 20]];
const inBox = (x: number, z: number, x0: number, z0: number, x1: number, z1: number): boolean => x > x0 && x < x1 && z > z0 && z < z1;
function world(passage: boolean): WalkWorld {
  return {
    ground: () => 0,
    blocked: (x, z) => inBox(x, z, 0, 0, 30, 30) && !inBox(x, z, 10, 10, 20, 20) && !(passage && inBox(x, z, 13.5, -1, 16.5, 11)),
  };
}
const shape = { ring: court, footprints: [footprint] }, prompt = { x: 11.5, z: 15, r: 1.8 }, leave: XZ = [11.5, 15];

describe('courtDoorAccess', () => {
  it('a court shut in by its building: the door can be used neither way', () => {
    expect(drain(courtDoorAccess(world(false), shape, prompt, leave))).toEqual({ enter: false, leave: false });
  });
  it('a passage through the building to the court: the door works both ways', () => {
    expect(drain(courtDoorAccess(world(true), shape, prompt, leave))).toEqual({ enter: true, leave: true });
  });
  it('a sunken court one can drop into but not climb out of: leaving there is refused', () => {
    const w: WalkWorld = { ground: (x, z) => (inBox(x, z, 10, 10, 20, 20) ? -3 : 0), blocked: world(true).blocked };
    expect(drain(courtDoorAccess(w, shape, prompt, leave))).toEqual({ enter: true, leave: false });
  });
});

// The court door check spread over frames (app/features/courtyards.ts): the same answers whatever the budget, and
// every generator step small enough that checking the clock between steps keeps to a few ms per frame.
describe('CourtDoorCheck', () => {
  const sunken: WalkWorld = { ground: (x, z) => (inBox(x, z, 10, 10, 20, 20) ? -3 : 0), blocked: world(true).blocked };
  const worlds = [world(false), world(true), sunken, world(true), world(false)];
  const doors = (): CourtDoor[] => worlds.map((_, i) => ({ court: { id: `c${i}`, ring: court, buildingIds: [] }, building: { id: `way/${i}` } as Building, index: 0, access: null }));
  const check = (d: CourtDoor): Generator<void, CourtDoorAccess> => courtDoorAccess(worlds[Number(d.court.id.slice(1))], shape, prompt, leave);
  const unbudgeted = worlds.map((w) => drain(courtDoorAccess(w, shape, prompt, leave)));

  it('one step per call with a zero budget gives the same answers as an unbudgeted run', () => {
    let t = 0;
    const ds = doors(), job = new CourtDoorCheck(ds, check, () => t++);
    while (!job.step(0)) { /* one generator step per call */ }
    expect(job.steps).toBeGreaterThan(100);
    expect(ds.map((d) => d.access)).toEqual(unbudgeted);
  });
  it('a tiny real-time budget and an infinite one agree', () => {
    const a = doors(), b = doors();
    const tiny = new CourtDoorCheck(a, check);
    while (!tiny.step(0.01)) { /* a few cells per call */ }
    new CourtDoorCheck(b, check).step(Infinity);
    expect(a.map((d) => d.access)).toEqual(unbudgeted);
    expect(b.map((d) => d.access)).toEqual(unbudgeted);
  });
  it('a flood step is one cell: a handful of world queries between two yields', () => {
    let queries = 0, most = 0;
    const counted: WalkWorld = { ground: () => 0, blocked: (x, z, y) => { queries++; return world(true).blocked(x, z, y); } };
    const it = courtDoorAccess(counted, shape, prompt, leave);
    for (;;) {
      queries = 0;
      const r = it.next();
      most = Math.max(most, queries);
      if (r.done) break;
    }
    expect(most).toBeLessThanOrEqual(8); // up to 4 neighbours: their cell and the wall between
  });
});

// checkCourtDoor: the leave spot search (world/doorSill.ts leaveSpotSteps, a 65 x 65 grid at 0.5 m) was one
// unsliced step of 20 to 130 ms per door in the live world; it now yields after every grid cell too.
describe('checkCourtDoor', () => {
  it('every step, the leave spot search included, is a bounded handful of ground / collider queries', () => {
    const blocked = world(true).blocked;
    let queries = 0, most = 0, steps = 0;
    const probe = (): number => { queries++; return 0; };
    const collider = { resolveCircle: (p: { x: number; z: number }, _r: number, y: number) => { queries++; return blocked(p.x, p.z, y); } } as unknown as Collider;
    const walk: WalkWorld = { ground: probe, blocked: (x, z, y) => { queries++; return blocked(x, z, y); } };
    const building = { id: 'way/1', footprint, holes: [court], entrances: [[10, 15]], centroid: [15, 15] } as unknown as Building;
    const door: CourtDoor = { court: { id: 'c', ring: court, buildingIds: ['way/1'] }, building, index: 0, access: null };
    const it = checkCourtDoor(walk, door, [building], probe, probe, collider);
    let total = 0;
    for (;;) {
      queries = 0;
      const r = it.next();
      most = Math.max(most, queries); total += queries; steps++;
      if (r.done) { expect(r.value).toEqual({ enter: true, leave: true }); break; }
    }
    expect(total).toBeGreaterThan(4000); // the leave spot search ran inside the generator
    expect(steps).toBeGreaterThan(1000);
    expect(most).toBeLessThanOrEqual(80); // a grid cell's four neighbours, each walked there and back in 0.25 m steps
  });
});
