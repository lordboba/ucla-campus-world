// AMBIENT LIFE - NPC students, squirrels, birds, bus traffic and small weather/time effects, so the
// campus does not feel empty when playing alone. Self-contained: nothing here imports the game core.
//
// PUBLIC API (everything else in this directory is an implementation detail, exported for tests):
//
//   const ambient = new AmbientLife({
//     zone,                       // Zone (world/<zone>.json): paths, roads, buildings, areas, trees, busStops
//     pois,                       // Poi[] of that zone (benches / cafes become idle spots) - optional
//     quality,                    // 'phone' | 'laptop' | 'desktop' (pool sizes: see BUDGETS in state.ts)
//     groundAt: (x, z) => y,      // Heightfield.heightAt of the zone (shared/terrain.ts)
//     steamVents,                 // XZ[] - tunnel hatches at grade (tunnels.json nodes with accessKind 'hatch'), optional
//     trees,                      // XZ[] - optional override (default zone.trees)
//   });
//   scene.add(ambient.group);     // the EXTERIOR scene of that zone
//   ambient.update(dt, frame);    // once per frame while that exterior scene is active
//   ambient.dispose();
//
// INTEGRATION (after the core is finished; nothing in core needs editing):
//   1. Per zone, after 'zone:loaded': construct with game.zoneData(zone), the PoiFile.pois filtered to the zone and
//      the zone Heightfield; add `ambient.group` to that zone's ExteriorScene.scene. On 'quality:changed' dispose and
//      rebuild with the new preset (construction costs ~0.25 s for zone 'ucla': do it once at load, not per frame).
//   2. game.addSystem((dt) => { if (exterior scene of that zone is active) ambient.update(dt, frame) }) with
//        frame = { px, py, pz: player position, playerSpeed: |velocity| in m/s, viewYaw: game.player.camYaw,
//                  camera: game.camera, viewportHeight: renderer.domElement.clientHeight,
//                  state: ambientStateAt(game.net.serverNow(), weatherOfZone, quality),   // REAL LA time + weather
//                  nowMs: game.net.serverNow() }                                           // shared clock => same buses for everyone
//      (ambientStateAt allocates one small object: call it about once a second and keep the result.)
//   3. Wave emote: when the local player waves, call `ambient.playerWaved()`; nearby NPCs wave back (returns the count).
//   4. Bus UI: `ambient.nextArrival(stop.id)` -> { seconds, bus, dwellLeft } | null (null = stop not on the ambient
//      loop: keep the base BusSchedule). While seconds === 0 a bus is visibly AT the stop (`ambient.busAtStop(id)`),
//      so the base bus feature can gate boarding on it or call its own schedule's hurry() when seconds is large.
//   5. Interiors: `const crowd = ambient.populateRoom(seats, count)` -> add `crowd.object` to the interior scene,
//      `crowd.dispose()` in exit(). seats = { x, y (floor), z, yaw }[] from the room layout.
//   6. Stadium quests: `ambient.setGameDay({ stands: [...] })` when a stadium quest starts, `setGameDay(null)` after.
//
//   7. Lifetime: one AmbientLife per zone. Do not call update() while an interior scene is active (nothing breaks if you
//      do; it is just wasted work). dispose() frees every geometry/material and detaches `group`; it is idempotent.
//
// ROBUSTNESS (covered by tests/ambient/adversarial.test.ts): update() ignores a frame whose player position is not
// finite, treats a NaN / negative dt as 0 and clamps dt to 0.1 s; a non-finite nowMs keeps the previous bus clock.
// nextArrival()/busAtStop() default to the last frame's nowMs (the wall clock before the first update). The bus dwells at
// the road point nearest the stop: 4-13 m from the served stops of zone 'ucla', up to ~30 m for across-the-street twins.
//
// BUDGET: students 2 draw calls, squirrels 1, birds 1, buses 1 (+1 headlight pools at night), particles <= 3, game day 2.
// Measured in the harness (Bruin Walk, class-change rush): phone 5 calls / ~2.6k triangles, laptop 6 / ~12k,
// desktop 6 / ~15k (9 with night + game day). update() allocates nothing and costs O(active entities): ~0.03 ms median,
// < 1 ms p99 on a desktop CPU; trip planning is capped (<= 5 A* queries of <= 900 settled nodes per new trip).
// 'phone' runs 6 students, 2 squirrels, 5 birds, 1 bus and no particles; pass budget: { students: 0 } to switch NPCs off.

import * as THREE from 'three';
import type { Poi, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { BirdSim } from './birds.ts';
import { buildBusRoute, nextArrival, type Arrival, type BusRoute, type BusRouteOptions } from './busTraffic.ts';
import { BusView } from './busView.ts';
import { BirdsView, SquirrelsView } from './crittersView.ts';
import { DriftView, EmitterView, GameDayView } from './effectsView.ts';
import { sprinklerSpots, type GameDay } from './spots.ts';
import { SquirrelSim } from './squirrels.ts';
import {
  BUDGETS, driftPlan, nightAmount, sprinklersOn, steamStrength, studentSchedule, windVector,
  type AmbientBudget, type AmbientState, type DriftPlan, type StudentSchedule,
} from './state.ts';
import { StudentSim } from './students.ts';
import { buildRoomCrowd, StudentsView, type RoomCrowd, type SeatDescriptor } from './studentsView.ts';
import { buildWalkGraph, type WalkGraph } from './walkGraph.ts';

export { ambientStateAt, laClock, BUDGETS, studentSchedule, classRush, type AmbientState, type AmbientWeather, type AmbientBudget } from './state.ts';
export type { SeatDescriptor, RoomCrowd } from './studentsView.ts';
export type { GameDay, StandSection } from './spots.ts';
export type { Arrival } from './busTraffic.ts';

export interface AmbientOptions {
  zone: Pick<Zone, 'paths' | 'roads' | 'buildings' | 'areas' | 'trees' | 'busStops'> & { softBounds?: Zone['softBounds']; bounds?: Zone['bounds'] };
  /** Buildings whose door is a walking destination (default: every named / coded building). */
  hasDoor?: (b: Zone['buildings'][number]) => boolean;
  pois?: readonly Poi[];
  quality: QualityPreset;
  groundAt: (x: number, z: number) => number;
  steamVents?: readonly XZ[];
  trees?: readonly XZ[];
  seed?: number;
  /** Override pool sizes (e.g. students: 0 to switch NPCs off on phones). */
  budget?: Partial<AmbientBudget>;
  bus?: BusRouteOptions;
}

export interface AmbientFrame {
  px: number; py: number; pz: number;
  /** Player speed in m/s (squirrels and birds react to a fast approach). */
  playerSpeed: number;
  /** Camera yaw (0 looks north): NPCs spawn/retire outside the view cone. */
  viewYaw?: number;
  camera: THREE.PerspectiveCamera;
  /** Canvas height in CSS pixels x pixel ratio (for point sizes). Default 800. */
  viewportHeight?: number;
  state: AmbientState;
  /** Shared clock (epoch ms, ideally the server clock) for the bus timetable. */
  nowMs: number;
}

export interface AmbientCounters {
  students: number; studentTarget: number; rush: number; squirrels: number; flocks: number; buses: number;
  sprinklers: number; steamVents: number; drift: number; crowd: number; drawCalls: number;
}

export class AmbientLife {
  /** Add to the exterior scene of the zone. */
  readonly group = new THREE.Group();
  readonly counters: AmbientCounters = { students: 0, studentTarget: 0, rush: 0, squirrels: 0, flocks: 0, buses: 0, sprinklers: 0, steamVents: 0, drift: 0, crowd: 0, drawCalls: 0 };
  readonly budget: AmbientBudget;
  /** Exposed for the harness and tests. */
  readonly walk: WalkGraph;
  readonly students: StudentSim;
  readonly squirrels: SquirrelSim;
  readonly birds: BirdSim;
  readonly busRoute: BusRoute | null;

  private readonly groundAt: (x: number, z: number) => number;
  private readonly time = { value: 0 };
  private readonly studentsView: StudentsView;
  private readonly squirrelsView: SquirrelsView;
  private readonly birdsView: BirdsView;
  private readonly busView: BusView | null;
  private readonly drift: DriftView | null;
  private readonly sprinklers: EmitterView | null;
  private readonly steam: EmitterView | null;
  private readonly gameDay: GameDayView;
  private readonly sched: StudentSchedule = { target: 0, rush: 0, speedMul: 1, umbrella: 0, linger: 0 };
  private readonly driftPlan: DriftPlan = { kind: 'leaves', density: 0, colorA: 0, colorB: 0 };
  private readonly wind = { x: 0, z: 0 };
  private readonly studentFrame = { px: 0, pz: 0, viewYaw: 0 as number | undefined };
  private readonly arrival: Arrival = { seconds: 0, bus: 0, dwellLeft: 0 };
  private readonly roomTime = this.time;
  private lastNowMs = 0; private px = 0; private pz = 0;
  private disposed = false;

  constructor(o: AmbientOptions) {
    const seed = o.seed ?? 2024;
    this.budget = { ...BUDGETS[o.quality], ...o.budget };
    this.groundAt = o.groundAt;
    this.walk = buildWalkGraph(o.zone, o.pois ?? [], { hasDoor: o.hasDoor });
    const blocked = (x: number, z: number): boolean => this.walk.buildings.inside(x, z);
    const trees = o.trees ?? o.zone.trees;
    this.students = new StudentSim(this.walk, this.budget.students, seed);
    this.squirrels = new SquirrelSim(trees, this.budget.squirrels, seed + 1, blocked);
    this.birds = new BirdSim(trees, this.budget.flocks, this.budget.birdsPerFlock, o.groundAt, seed + 2);
    const sb = o.zone.softBounds, b = o.zone.bounds;
    const bounds = b ? { minX: sb?.minX ?? b.minX, maxX: sb?.maxX ?? b.maxX, minZ: sb?.minZ ?? b.minZ, maxZ: sb?.maxZ ?? b.maxZ } : undefined;
    this.busRoute = this.budget.buses > 0 ? buildBusRoute(o.zone.roads, o.zone.busStops, { bounds, ...o.bus }) : null;

    this.studentsView = new StudentsView(this.budget.students, this.time, o.quality === 'phone' ? 0 : 1);
    this.squirrelsView = new SquirrelsView(this.budget.squirrels);
    this.birdsView = new BirdsView(this.budget.flocks * this.budget.birdsPerFlock, this.time);
    this.busView = this.busRoute ? new BusView(this.budget.buses) : null;
    this.drift = this.budget.petals > 0 ? new DriftView(this.budget.petals, this.time) : null;
    const per = this.budget.emitterParticles;
    this.sprinklers = per > 0 ? new EmitterView('sprinkler', per, sprinklerSpots(o.zone.areas, blocked), this.time) : null;
    this.steam = per > 0 && o.steamVents?.length ? new EmitterView('steam', Math.ceil(per / 2), o.steamVents, this.time) : null;
    this.gameDay = new GameDayView(this.budget.crowd, this.time);

    this.group.name = 'ambient-life';
    this.group.add(this.studentsView.group, this.squirrelsView.mesh, this.birdsView.mesh, this.gameDay.group);
    if (this.busView) this.group.add(this.busView.group);
    if (this.drift) this.group.add(this.drift.points);
    if (this.sprinklers) this.group.add(this.sprinklers.points);
    if (this.steam) this.group.add(this.steam.points);
  }

  /** Advance and render-sync everything. Allocation-free. */
  update(dt: number, f: AmbientFrame): void {
    if (this.disposed) return;
    // garbage in (NaN step after a tab switch, NaN position while the player is still loading) is ignored
    if (!Number.isFinite(f.px) || !Number.isFinite(f.py) || !Number.isFinite(f.pz)) return;
    const step = dt > 0 ? Math.min(dt, 0.1) : 0, s = f.state, g = this.groundAt;
    this.time.value = (this.time.value + step) % 3600;
    if (Number.isFinite(f.nowMs)) this.lastNowMs = f.nowMs;
    this.px = f.px; this.pz = f.pz;
    const night = nightAmount(s.hourLA);
    windVector(s.weather, this.wind);
    const scale = ((f.viewportHeight ?? 800) * 0.5) / Math.tan((f.camera.fov * Math.PI) / 360);

    studentSchedule(s, this.budget.students, this.sched);
    this.studentFrame.px = f.px; this.studentFrame.pz = f.pz; this.studentFrame.viewYaw = f.viewYaw;
    this.students.update(step, this.studentFrame, this.sched);
    this.studentsView.sync(this.students, g, 0.32 * (1 - 0.7 * night));

    this.squirrels.update(step, f.px, f.pz, f.playerSpeed);
    this.squirrelsView.sync(this.squirrels, g);
    this.birds.update(step, f.px, f.py, f.pz, f.playerSpeed);
    this.birdsView.sync(this.birds);

    if (this.busView && this.busRoute) this.busView.sync(this.busRoute, this.lastNowMs / 1000, step, night, g);

    const cam = f.camera.position;
    if (this.drift) {
      driftPlan(s, this.driftPlan);
      this.drift.update(step, cam, this.wind.x, this.wind.z, this.driftPlan.density, this.driftPlan.colorA, this.driftPlan.colorB, scale);
    }
    this.sprinklers?.update(step, f.px, f.pz, sprinklersOn(s) ? 1 : 0, this.wind.x, this.wind.z, scale, g);
    this.steam?.update(step, f.px, f.pz, steamStrength(s), this.wind.x, this.wind.z, scale, g, 160);
    this.gameDay.setScale(scale);

    const c = this.counters;
    c.students = this.students.active; c.studentTarget = this.sched.target; c.rush = this.sched.rush;
    c.squirrels = this.squirrels.active; c.buses = this.busView ? this.busView.count : 0;
    let fl = 0; for (let i = 0; i < this.birds.flocks.length; i++) if (this.birds.flocks[i].on) fl++;
    c.flocks = fl;
    c.sprinklers = this.sprinklers && this.sprinklers.points.visible ? this.sprinklers.activeEmitters : 0;
    c.steamVents = this.steam && this.steam.points.visible ? this.steam.activeEmitters : 0;
    c.drift = this.drift && this.drift.points.visible ? Math.round(this.drift.count * this.driftPlan.density) : 0;
    c.crowd = this.gameDay.crowd;
    c.drawCalls = (c.students > 0 ? 2 : 0) + (c.squirrels > 0 ? 1 : 0) + (fl > 0 ? 1 : 0) + (this.busView ? (night > 0.05 ? 2 : 1) : 0)
      + (c.drift > 0 ? 1 : 0) + (c.sprinklers > 0 ? 1 : 0) + (c.steamVents > 0 ? 1 : 0) + (this.gameDay.group.visible ? 2 : 0);
  }

  /** The local player waved: NPCs within ~10 m wave back. Returns how many did. */
  playerWaved(): number { return this.students.wave(this.px, this.pz); }

  /**
   * Seconds until an ambient bus opens its doors at the stop (0 = one is there now), or null when the
   * stop is not on the ambient loop. The returned object is reused between calls.
   */
  nextArrival(stopId: string, nowMs = this.lastNowMs || Date.now()): Arrival | null {
    return this.busRoute ? nextArrival(this.busRoute, stopId, this.budget.buses, nowMs / 1000, this.arrival) : null;
  }
  /** True while a bus is dwelling at the stop (doors open). */
  busAtStop(stopId: string, nowMs = this.lastNowMs || Date.now()): boolean { const a = this.nextArrival(stopId, nowMs); return !!a && a.seconds === 0; }
  /** Ids of the stops the ambient loop serves (including across-the-street twins). */
  servedStops(): string[] { return this.busRoute ? [...this.busRoute.alias.keys()] : []; }

  /** Seated NPCs for a classroom / dining hall (static, one draw call). Add `.object` to the interior scene. */
  populateRoom(seats: readonly SeatDescriptor[], count: number, seed = 1): RoomCrowd { return buildRoomCrowd(seats, count, this.roomTime, seed); }

  /** Game-day crowd + pennants in stadium stands (null clears). Call from the stadium quest hooks. */
  setGameDay(day: GameDay | null): void { this.gameDay.set(day); }
  setCrowdClap(x: number, z: number, strength: number): void { this.gameDay.setClap(x, z, strength); }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    this.studentsView.dispose(); this.squirrelsView.dispose(); this.birdsView.dispose(); this.busView?.dispose();
    this.drift?.dispose(); this.sprinklers?.dispose(); this.steam?.dispose(); this.gameDay.dispose();
  }
}
