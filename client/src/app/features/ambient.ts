// ambient feature — ambient life (client/src/ambient) in every exterior zone: NPC students on the real path
// network, squirrels and birds at the lidar trees, visual bus traffic between the real stops, sprinklers,
// drifting leaves, steam over the tunnel hatches and the game-day crowd in the Rose Bowl stands.
//   * one AmbientLife per loaded zone, in that zone's exterior scene, rebuilt when the graphics preset changes
//     (pool sizes are per preset; 'phone' is the module's minimal budget: 6 students, 1 bus, no particles);
//   * fed with the REAL Los Angeles time (server-synchronised clock), weekday / weekend, the live weather the
//     sky shows and ground heights from ctx.world().groundAt (the lit exterior's terrain + steps);
//   * updated only while that exterior scene is active;
//   * the bus traffic is visual only and reads nothing but the stop positions of the zone data
//     (client/src/bus is not touched or consulted);
//   * game day: while the Game Day quest is active the Rose Bowl stands fill with crowd dots and pennants.
// Service 'ambient' { stats(), reactTo(emoteId, pos), sprinklers(), buses(), life() } — reactTo is the hook
// for the social stage (wave / 8-clap: nearby students wave back).
// Test hooks: window.__game.ambient { stats(), sample(), setClockForTest(hour, weekend?), setGameDayForTest(on),
// setVisibleForTest(on), reactTo() }. setClockForTest only moves the POPULATION schedule; the sky stays real.
// Not wired (optional in the brief): seated NPCs in classrooms / dining halls — the interiors expose no seat
// descriptors through ctx; AmbientLife.populateRoom() is ready for whoever adds them.
import { isEnterable } from '../../data/campus.ts';
import type { XZ, ZoneId } from '../../../../shared/types.ts';
import type { QualityPreset } from '../../../../shared/protocol-ext.ts';
import { AmbientLife, ambientStateAt, type AmbientFrame, type AmbientState, type AmbientWeather, type GameDay } from '../../ambient/index.ts';
import { busAlong, busPhase, routePose, type BusPose } from '../../ambient/busTraffic.ts';
import { sprinklerSpots } from '../../ambient/spots.ts';
import { sprinklersOn } from '../../ambient/state.ts';
import { ROWS, ROW0_H, ROW_RISE, SEAT_END, type StadiumFrame } from '../../rosebowl/model.ts';
import { stadiumCheer, StadiumCheerBoard } from '../../rosebowl/eightClap.ts';
import type { RoseBowlHandle } from '../../rosebowl/index.ts';
import { clapCloseness } from '../../social/eightClap.ts';
import { LIDAR_TERRAIN_ZONES } from '../../world/zoneTerrain.ts';
import type { AppContext, ZoneWorld } from '../context.ts';
import { poisService } from './pois.ts';
import { questsService } from './quests.ts';
import { skyService } from './sky.ts';
import { tunnelsService } from './tunnels.ts';
import { socialService } from './social.ts';
import type { AudioService } from './audio.ts';
import { loadJson } from '../../data/json.ts';

/** yaw: three.js heading (forward = (-sin yaw, -cos yaw) in x/z). */
export interface AmbientBus { x: number; y: number; z: number; yaw: number; atStop: boolean }
export interface AmbientService {
  /** Live counters of the zone's ambient life (null while the zone has none). */
  stats(zone?: ZoneId): Record<string, unknown> | null;
  /** The local player played an emote at `pos` (default: where they stand): students within ~10 m wave back. Returns how many. */
  reactTo(emoteId: string, pos?: { x: number; z: number }): number;
  /** Knock down ambient students within `radius` of a speeding bike/scooter. Returns how many fell. */
  knockdown(x: number, z: number, vx: number, vz: number, radius?: number): number;
  /** Lawn sprinklers of the player's zone and whether they are running now (early morning, dry weather, not on 'phone'). */
  sprinklers(): { on: boolean; spots: readonly XZ[] };
  /** The ambient buses of the player's zone this frame (objects are reused). */
  buses(): readonly AmbientBus[];
  life(zone?: ZoneId): AmbientLife | undefined;
}
export const ambientService = (ctx: AppContext): AmbientService | undefined => ctx.services.get('ambient') as AmbientService | undefined;

let gameDayTest: boolean | null = null;
// ?students=<n> / ?crowd=<n> override the preset's walker pool and stadium crowd (promo filming wants a busier world
// than a frame budget allows). Read when a zone's life is built: tests import this module outside a browser.
function budgetOverride(): { students?: number; crowd?: number } {
  const q = new URLSearchParams(globalThis.location?.search ?? '');
  const read = (key: string, max: number): number => Math.min(max, Math.max(0, Math.round(Number(q.get(key) ?? 0)))) || 0;
  const students = read('students', 400), crowd = read('crowd', 20000);
  return { ...(students ? { students } : {}), ...(crowd ? { crowd } : {}) };
}
/** True while a stadium event runs (the Game Day quest): crowd in the stands, crowd bed in the audio. */
export function stadiumEventActive(ctx: AppContext): boolean {
  if (gameDayTest !== null) return gameDayTest;
  const solo = questsService(ctx)?.manager.getState().solo;
  return !!solo && solo.questId === 'game-day' && solo.status === 'active';
}

/** Students never use more than this many trees for squirrels / birds (the lidar file lists ~12k). */
const TREE_CAP = 4000;
const CLEAR: AmbientWeather = { condition: 'clear', precipMmH: 0, tempC: 18, windSpeedMs: 2, windDirDeg: 260 };
const NO_SPOTS: readonly XZ[] = [];

/** Seat bowl of the Rose Bowl model as four arcs (the tunnel mouths on the axes stay empty). */
export function roseBowlStands(f: StadiumFrame, baseY: number, surfaceAt?: (x: number, z: number) => number | undefined): GameDay {
  const yaw = Math.atan2(f.wz, f.wx), gap = 0.075;
  const depth = SEAT_END * ((f.A - f.a0) + (f.B - f.b0)) / 2;
  const stands = [0, 1, 2, 3].map((k) => ({
    cx: f.cx, cz: f.cz, rx: f.b0 + 1, rz: f.a0 + 1, depth: depth - 2, rise: ROWS * ROW_RISE, y0: baseY + ROW0_H, yaw,
    a0: k * Math.PI / 2 + gap, a1: (k + 1) * Math.PI / 2 - gap,
  }));
  // The installed stadium (a landmark model since the GLB swap) has its own row heights: the crowd sits on those.
  return { stands, fill: 0.85, ...(surfaceAt ? { heightAt: surfaceAt } : {}) };
}

interface Entry {
  life: AmbientLife;
  world: ZoneWorld;
  spots: readonly XZ[];
  poses: BusPose[];
  buses: AmbientBus[];
  gameDay: boolean;
  cheerBoard?: StadiumCheerBoard;
}

export async function register(ctx: AppContext): Promise<void> {
  const { game } = ctx;
  const s = game.state;
  const entries = new Map<ZoneId, Entry>();
  const building = new Set<ZoneId>();
  const treesOf = new Map<ZoneId, XZ[] | null>();
  let visible = true;

  /** Trees for squirrels / birds: the lidar trees the exterior draws (zones that have them), else the zone's own list. */
  const loadTrees = async (world: ZoneWorld): Promise<XZ[] | undefined> => {
    const id = world.zone.id;
    if (!LIDAR_TERRAIN_ZONES.has(id)) return undefined;
    if (treesOf.has(id)) return treesOf.get(id) ?? undefined;
    let out: XZ[] | null = null;
    try {
      const file = await loadJson<{ trees?: number[][] }>(`world/${id}.trees.json`);
      if (file) {
        const b = world.zone.bounds, inside = (file.trees ?? []).filter((t) => t[0] > b.minX && t[0] < b.maxX && t[1] > b.minZ && t[1] < b.maxZ);
        const stride = Math.max(1, Math.ceil(inside.length / TREE_CAP));
        out = [];
        for (let i = 0; i < inside.length; i += stride) out.push([inside[i][0], inside[i][1]]);
      }
    } catch { /* keep the zone's own trees */ }
    treesOf.set(id, out);
    return out ?? undefined;
  };

  const build = async (world: ZoneWorld): Promise<void> => {
    const id = world.zone.id;
    if (building.has(id)) return;
    building.add(id);
    try {
      const trees = await loadTrees(world);
      const quality: QualityPreset = ctx.quality;
      // terrain plus low walkable surfaces (steps, landings); never the top of a bridge or the stands
      const groundAt = (x: number, z: number): number => world.groundAt(x, z, 'street');
      const vents = id === 'ucla' ? tunnelsService(ctx)?.listNodes().filter((n) => n.accessKind === 'hatch').map((n): XZ => [n.x, n.z]) : undefined;
      const life = new AmbientLife({
        zone: world.zone, pois: poisService(ctx)?.file.pois.filter((p) => p.zone === id), quality, groundAt,
        hasDoor: isEnterable, // walkers only head for buildings that have a door (the enterable rule)
        steamVents: vents, ...(trees?.length ? { trees } : {}),
        budget: budgetOverride(),
      });
      const previous = entries.get(id);
      previous?.cheerBoard?.dispose();
      previous?.life.dispose();
      const poses: BusPose[] = [], buses: AmbientBus[] = [];
      for (let i = 0; i < (life.busRoute ? life.budget.buses : 0); i++) { poses.push({ x: 0, z: 0, yaw: 0, atStop: -1, moving: 0, s: 0 }); buses.push({ x: 0, y: 0, z: 0, yaw: 0, atStop: false }); }
      const spots = life.budget.emitterParticles > 0 ? sprinklerSpots(world.zone.areas, (x, z) => life.walk.buildings.inside(x, z)) : NO_SPOTS;
      life.group.visible = visible;
      game.exterior(id)?.scene.add(life.group);
      entries.set(id, { life, world, spots, poses, buses, gameDay: false });
    } finally { building.delete(id); }
  };
  ctx.onZone((world) => { void build(world).catch((err) => console.error(`[ambient] zone ${world.zone.id} failed`, err)); });
  game.bus.on('quality:changed', ({ settings, previous }) => {
    if (settings.preset === previous.preset) return;
    for (const e of [...entries.values()]) void build(e.world).catch((err) => console.error(`[ambient] zone ${e.world.zone.id} failed`, err));
  });

  // ---- per frame: only the zone whose exterior scene is active ------------------------------------------
  let clockTest: { hour: number; weekend: boolean } | null = null;
  let state: AmbientState = ambientStateAt(game.net.serverNow(), CLEAR, ctx.quality);
  let acc = 1, nowMs = game.net.serverNow();
  const frame: AmbientFrame = { px: 0, py: 0, pz: 0, playerSpeed: 0, viewYaw: 0, camera: game.camera, viewportHeight: 800, state, nowMs };
  const current = (): Entry | undefined => {
    const e = entries.get(s.zone);
    return e && game.scenes.current === game.exterior(s.zone) ? e : undefined;
  };
  const refreshState = (e: Entry | undefined): void => {
    const sky = skyService(ctx), w = sky?.weather() ?? ctx.weather.get(s.zone);
    state = ambientStateAt(nowMs, w ? { condition: w.condition, precipMmH: w.precipMmH, tempC: w.tempC, windSpeedMs: w.windSpeedMs, windDirDeg: w.windDirDeg } : CLEAR, ctx.quality);
    if (clockTest) { state.hourLA = clockTest.hour; state.isWeekend = clockTest.weekend; }
    frame.state = state;
    if (!e) return;
    // game day in the stands (Rose Bowl: from the stadium model the base module installed)
    const want = stadiumEventActive(ctx);
    if (want !== e.gameDay) {
      const st = e.world.zone.id === 'rosebowl' ? (ctx.services.get('rosebowl') as { stadium?: { model: { f: StadiumFrame }; baseY: number; surfaceAt?: (x: number, z: number) => number | undefined } | null } | undefined)?.stadium : null;
      if (want && st) e.life.setGameDay(roseBowlStands(st.model.f, st.baseY, st.surfaceAt));
      else e.life.setGameDay(null);
      e.gameDay = want;
    }
  };
  game.addSystem((dt) => {
    const e = current();
    nowMs = game.net.serverNow();
    acc += dt;
    if (acc >= 1) { acc = 0; refreshState(e); }
    if (!e) return;
    frame.px = s.pos[0]; frame.py = s.pos[1]; frame.pz = s.pos[2];
    frame.playerSpeed = game.player.speed; frame.viewYaw = game.player.camYaw;
    frame.viewportHeight = game.renderer.domElement.height;
    frame.nowMs = nowMs;
    if (e.world.zone.id === 'rosebowl') {
      const st = (ctx.services.get('rosebowl') as RoseBowlHandle | undefined)?.stadium;
      const social = socialService(ctx)?.system;
      const cheer = st && social ? stadiumCheer(st.model, social) : null;
      if (cheer && st && !e.cheerBoard) {
        e.cheerBoard = new StadiumCheerBoard(st);
        e.life.group.add(e.cheerBoard.screen);
      }
      const crowdAnswers = e.cheerBoard?.update(cheer);
      if (cheer && st && crowdAnswers) {
        const { x, z } = cheer.spot;
        const audio = ctx.services.get('audio') as AudioService | undefined;
        audio?.playAt('sport.crowdOoh', x, (st.surfaceAt(x, z) ?? st.baseY) + 1.6, z);
      }
      if (e.gameDay) e.life.setCrowdClap(cheer?.spot.x ?? 0, cheer?.spot.z ?? 0, cheer ? clapCloseness(cheer.elapsed) : 0);
    }
    e.life.update(dt, frame);
  });

  // ---- service -----------------------------------------------------------------------------------------
  const sprinklerInfo = { on: false, spots: NO_SPOTS };
  const NO_BUSES: AmbientBus[] = [];
  const stats = (zone: ZoneId = s.zone): Record<string, unknown> | null => {
    const e = entries.get(zone);
    if (!e) return null;
    return {
      zone, quality: ctx.quality, active: current() === e, visible: e.life.group.visible,
      hourLA: Math.round(state.hourLA * 1000) / 1000, isWeekend: !!state.isWeekend, monthLA: state.monthLA ?? null, clockOverride: clockTest !== null,
      weather: state.weather.condition, budget: { ...e.life.budget }, ...e.life.counters,
      walkNodes: e.life.walk.graph.nodeCount, busStopsServed: e.life.servedStops().length, sprinklerSpots: e.spots.length, gameDay: e.gameDay,
    };
  };
  const service: AmbientService = {
    stats,
    reactTo(_emoteId, pos) {
      const e = current();
      return e ? e.life.students.wave(pos?.x ?? s.pos[0], pos?.z ?? s.pos[2]) : 0;
    },
    knockdown(x, z, vx, vz, radius = 1.2) {
      const e = current();
      return e ? e.life.students.knockdown(x, z, vx, vz, radius) : 0;
    },
    sprinklers() {
      const e = current();
      sprinklerInfo.on = !!e && e.spots.length > 0 && sprinklersOn(state);
      sprinklerInfo.spots = e ? e.spots : NO_SPOTS;
      return sprinklerInfo;
    },
    buses() {
      const e = current(), route = e?.life.busRoute;
      if (!e || !route) return NO_BUSES;
      for (let k = 0; k < e.poses.length; k++) {
        const p = e.poses[k], b = e.buses[k];
        busAlong(route, busPhase(route, k, e.poses.length, nowMs / 1000), p);
        routePose(route, p.s, 2.2, p);
        b.x = p.x; b.z = p.z; b.y = e.world.terrainAt(p.x, p.z); b.yaw = p.yaw; b.atStop = p.atStop >= 0;
      }
      return e.buses;
    },
    life: (zone = s.zone) => entries.get(zone)?.life,
  };
  ctx.services.set('ambient', service);

  ctx.testApi.ambient = {
    stats,
    /**
     * Active students of the player's zone: position, the ground height they are drawn at, distance to the nearest
     * mapped path and whether the spot is inside a building footprint (sweeps assert pathDist small, inside false).
     */
    sample: () => {
      const e = entries.get(s.zone);
      if (!e) return [];
      const sim = e.life.students, out: Array<{ x: number; z: number; y: number; terrain: number; pathDist: number; inside: boolean }> = [];
      const paths = e.world.zone.paths;
      for (let i = 0; i < sim.capacity; i++) {
        if (sim.state[i] === 0) continue;
        const x = sim.x[i], z = sim.z[i];
        let best = Infinity;
        for (const pl of paths) for (let k = 1; k < pl.points.length; k++) {
          const a = pl.points[k - 1], b = pl.points[k], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0;
          const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
          if (d < best) best = d;
        }
        const r = (v: number): number => Math.round(v * 100) / 100;
        out.push({ x: r(x), z: r(z), y: r(e.world.groundAt(x, z, 'street')), terrain: r(e.world.terrainAt(x, z)), pathDist: r(best), inside: e.life.walk.buildings.inside(x, z) });
      }
      return out;
    },
    /** Ambient buses of the player's zone right now. */
    buses: () => service.buses().map((b) => ({ ...b })),
    /** TEST ONLY: pin the hour of the POPULATION schedule (9.92 = 9:55 am; null = real LA time). The sky is not affected. */
    setClockForTest: (hour: number | null, weekend = false) => {
      clockTest = hour === null || !Number.isFinite(hour) ? null : { hour: ((hour % 24) + 24) % 24, weekend };
      acc = 1;
      return clockTest;
    },
    /** TEST ONLY: force the stadium game day on / off (null = follow the Game Day quest). */
    setGameDayForTest: (on: boolean | null) => { gameDayTest = on; acc = 1; },
    /** TEST ONLY: hide / show all ambient life (to measure what it adds to a frame). */
    setVisibleForTest: (on: boolean) => { visible = !!on; for (const e of entries.values()) e.life.group.visible = visible; },
    reactTo: (emoteId = 'wave', pos?: { x: number; z: number }) => service.reactTo(emoteId, pos),
  };
}
