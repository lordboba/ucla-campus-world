// Court doors with no way out (pure; the live-world flood of world/walkFlood.ts): courtyards/apply.ts appends a door
// from a building into each of its courts. A court the player can only reach through that door (OSM's inner ring of
// a building with no passage cut through it, or a court shut in by neighbours) is a dead end: walking up to its
// "Enter" prompt is impossible from outside, and leaving the building there strands the player. Such a door is
// sealed (app/features/courtyards.ts): no prompt, and leaving the building never uses it. A court with another way
// out (a passage, an open side, a model that leaves it open) keeps its door.
import type { Building, Courtyard, XZ } from '../../../shared/types.ts';
import { pointInRing } from '../core/math.ts';
import { exitSpot } from '../interior/doorKeys.ts';
import type { GroundProbe } from '../player/climbRule.ts';
import type { Collider } from '../world/collision.ts';
import { leaveSpotSteps } from '../world/doorSill.ts';
import { entranceFrame } from '../world/entrances.ts';
import { ENTRANCE_REACH, ENTRANCE_STANDOFF } from '../world/entranceRules.ts';
import { WalkGrid, type WalkWorld } from '../world/walkFlood.ts';

export interface CourtShape {
  /** The court's outline. */
  ring: ReadonlyArray<XZ>;
  /** Outer outlines of the buildings around it (Building.footprint). */
  footprints: ReadonlyArray<ReadonlyArray<XZ>>;
}

export interface CourtDoorAccess {
  /** A player outside can walk up to the door's prompt. */
  enter: boolean;
  /** A player put at the leave spot can walk away from the court. */
  leave: boolean;
}

/** How far around the court and its buildings the flood looks (m). */
const MARGIN = 4;

/**
 * Can the court door be used both ways? "Outside" is any cell neither in the court nor in one of its buildings'
 * outlines. `prompt`: the door's interaction point and radius (exteriorScene.ts addEntrances); `leave`: where
 * leaving the building by this door puts the player (interior/index.ts exitBuilding: world/doorSill.ts leaveSpot,
 * else interior/doorKeys.ts exitSpot). A resumable search: yields after every flood cell, so a caller that checks
 * the clock between steps (CourtDoorCheck) keeps to a frame budget of a few ms.
 */
export function* courtDoorAccess(world: WalkWorld, court: CourtShape, prompt: { x: number; z: number; r: number }, leave: XZ): Generator<void, CourtDoorAccess> {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const ring of [court.ring, ...court.footprints]) for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const g = WalkGrid.around(world, Math.floor(minX - MARGIN), Math.floor(minZ - MARGIN), maxX + MARGIN, maxZ + MARGIN);
  const outside = (k: number): boolean => {
    const x = g.x(k), z = g.z(k);
    return !pointInRing(x, z, court.ring) && !court.footprints.some((f) => pointInRing(x, z, f));
  };
  const near = (x: number, z: number, r: number): number[] => {
    const out: number[] = [];
    for (let dz = -Math.ceil(r); dz <= Math.ceil(r); dz++) for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
      const k = g.cellAt(Math.round(x) + dx, Math.round(z) + dz);
      if (k >= 0 && (g.x(k) - x) ** 2 + (g.z(k) - z) ** 2 <= r * r) out.push(k);
    }
    return out;
  };
  // from where can somebody walk up to the prompt? (backwards from the cells in its reach, until a cell outside)
  const enter = (yield* g.flood(near(prompt.x, prompt.z, prompt.r), false, outside, 1)).hit >= 0;
  // where can somebody put at the leave spot go? (the cells within a step of it, until a cell outside)
  const leaving = (yield* g.flood(near(leave[0], leave[1], 1.2), true, outside, 1)).hit >= 0;
  return { enter, leave: leaving };
}

/** A court door as the game has it: Building.entrances[index] of a building the court lies in or against. */
export interface CourtDoor { court: Pick<Courtyard, 'id' | 'ring' | 'buildingIds'>; building: Building; index: number; access: CourtDoorAccess | null }

/** The court doors of a zone (courtyards/apply.ts appended them to Building.entrances; matched by position). */
export function courtDoorsOf(courts: ReadonlyArray<Pick<Courtyard, 'id' | 'ring' | 'buildingIds' | 'doors'>>, buildings: ReadonlyArray<Building>): CourtDoor[] {
  const byId = new Map(buildings.map((b) => [b.id, b]));
  const out: CourtDoor[] = [];
  for (const c of courts) for (const d of c.doors) {
    const b = byId.get(d.buildingId);
    const index = b ? b.entrances.findIndex((e) => Math.hypot(e[0] - d.pos[0], e[1] - d.pos[1]) < 0.5) : -1;
    if (b && index >= 0) out.push({ court: c, building: b, index, access: null });
  }
  return out;
}

/**
 * courtDoorAccess() for one court door in the live world: the prompt where exteriorScene.ts puts it, the leave spot
 * where interior/index.ts exitBuilding puts the player (world/doorSill.ts leaveSpot over `probe`, else exitSpot on
 * the `top` ground). Resumable like courtDoorAccess: nothing runs before the first next(), the leave spot search
 * (world/doorSill.ts leaveSpotSteps) yields after every grid cell, then the flood after every cell.
 */
export function* checkCourtDoor(world: WalkWorld, door: CourtDoor, buildings: ReadonlyArray<Building>, probe: GroundProbe, top: (x: number, z: number) => number, collider: Collider): Generator<void, CourtDoorAccess> {
  const b = door.building, f = entranceFrame(b, b.entrances[door.index]);
  const out = (yield* leaveSpotSteps(b, door.index, probe, collider)) ?? exitSpot(b, door.index, collider, top);
  const footprints = door.court.buildingIds.map((id) => buildings.find((x) => x.id === id)?.footprint).filter((r): r is XZ[] => !!r);
  return yield* courtDoorAccess(world, { ring: door.court.ring, footprints }, { x: f.x + f.nx * ENTRANCE_STANDOFF, z: f.z + f.nz * ENTRANCE_STANDOFF, r: ENTRANCE_REACH - 0.3 }, [out.x, out.z]);
}

/**
 * The court door check of a zone spread over frames: runs `check` for each door in turn and stores its answer in
 * CourtDoor.access. step(budget) stops at the first generator step that ends past the budget (one step is a leave
 * spot grid cell or a flood cell, well under a millisecond), so the answers are the same whatever the budget.
 */
export class CourtDoorCheck {
  /** Doors finished so far. */
  i = 0;
  /** Time spent in step() so far (ms). */
  ms = 0;
  /** Number of step() calls so far. */
  steps = 0;
  private it: Generator<void, CourtDoorAccess> | null = null;

  constructor(readonly doors: ReadonlyArray<CourtDoor>, private readonly check: (door: CourtDoor) => Generator<void, CourtDoorAccess>, private readonly now: () => number = () => performance.now()) {}

  get done(): boolean { return this.i >= this.doors.length; }

  /** Works for up to `budget` ms (always at least one generator step). True when every door is checked. */
  step(budget: number): boolean {
    const t0 = this.now();
    let t = t0;
    this.steps++;
    while (!this.done) {
      const d = this.doors[this.i];
      this.it ??= this.check(d);
      const r = this.it.next();
      if (r.done) { d.access = r.value; this.it = null; this.i++; }
      t = this.now();
      if (t - t0 >= budget) break;
    }
    this.ms += t - t0;
    return this.done;
  }
}

/**
 * Which checked court doors to seal ("<Building.id>:<index>"): those that cannot be used both ways, except a
 * building's last door (with every other door of it dead too, the court door stays).
 */
export function sealedCourtDoors(doors: ReadonlyArray<CourtDoor>): Set<string> {
  const dead = (d: CourtDoor): boolean => !!d.access && !(d.access.enter && d.access.leave);
  const out = new Set<string>();
  for (const d of doors) {
    const b = d.building;
    const last = b.entrances.every((_, i) => i === d.index || doors.some((o) => o.building === b && o.index === i && dead(o)));
    if (dead(d) && !last) out.add(`${b.id}:${d.index}`);
  }
  return out;
}
