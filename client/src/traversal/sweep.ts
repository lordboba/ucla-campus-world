// Route sweep: the scripted traveller (bot.ts) crosses a list of routes in a TraversalWorld and the run is
// measured — mean progress speed, mid-air wall impacts per minute, stuck events, airborne share, chained-swing
// lengths. Pure and deterministic (no three.js / DOM): the same code runs inside the real game
// (window.__game.traversal.sweep(), on the integrated world) and in node (client/scripts/traversal-sweep.ts).
// Bot-measured numbers are a tuning aid, not a statement about how a human plays.
import { createSwingBot } from './bot.ts';
import { stepTraversalInto, traversalDebug } from './step.ts';
import { createInput, createState } from './types.ts';
import type { TraversalWorld } from './types.ts';

export interface SweepRoute { id: string; name: string; from: [number, number]; to: [number, number]; }

/** Cross-campus routes of zone 'ucla' (zone coordinates; both ends are open ground >= 7 m from any wall, next to the named places). */
export const UCLA_ROUTES: SweepRoute[] = [
  { id: 'bruin-walk', name: 'Bruin Walk: Bruin Bear -> Dickson Plaza', from: [-91, 16], to: [229, -132] },
  { id: 'dickson', name: 'Dickson Court: Royce quad -> Murphy Hall', from: [165, -140], to: [470, -120] },
  { id: 'westwood-plaza', name: 'Westwood Plaza: Ackerman -> Reagan Medical Center', from: [-60, 120], to: [-150, 444] },
  { id: 'hill', name: 'The Hill: De Neve -> Hedrick Hall', from: [-560, 166], to: [-760, -312] },
  { id: 'hill-climb', name: 'Up the Hill: Bruin Bear -> Rieber Hall', from: [-91, 16], to: [-690, -40] },
  { id: 'north', name: 'North campus: Bunche Hall -> Broad Art Center', from: [330, -320], to: [270, -600] },
  { id: 'fox', name: 'To the Fox theater: Ackerman -> Fox Westwood Village (its door)', from: [-17, 123], to: [-286, 902] },
  { id: 'south', name: 'South campus: Boelter Hall -> Geffen Hall', from: [47, 290], to: [181, 690] },
  { id: 'janss', name: 'Down Janss Steps: Royce quad -> Wooden Center', from: [140, -135], to: [-129, -9] },
  { id: 'drake', name: 'Drake Stadium -> Sunset Canyon Rec', from: [-457, -10], to: [-715, -380] },
  { id: 'east-west', name: 'Across campus: Murphy Hall -> De Neve', from: [480, -30], to: [-560, 166] },
  { id: 'north-south', name: 'Across campus: Broad Art Center -> Geffen Hall', from: [270, -600], to: [181, 690] },
  { id: 'pauley', name: 'Pauley Pavilion -> Powell Library', from: [-270, 129], to: [168, -20] },
  { id: 'sculpture', name: 'Sculpture Garden -> Inverted Fountain', from: [300, -480], to: [297, 102] },
];

export interface RouteResult {
  id: string; name: string;
  arrived: boolean;
  /** Straight-line distance (m), simulated seconds, and distance covered towards the target per second. */
  dist: number; time: number; progressSpeed: number;
  swings: number;
  /** Mid-air wall hits that cost > 3 m/s (TraversalState.impactSeq) and the guard's dead stops. */
  impacts: number; reverts: number;
  /** 6 s windows with < 3 m of progress. */
  stuck: number;
  airShare: number; maxSpeed: number;
  /** Lengths of the swing chains (lines attached between two touch-downs), longest first. */
  combos: number[];
  boosts: number;
  nanResets: number; unsticks: number;
}

export interface SweepResult {
  routes: RouteResult[];
  completed: number;
  /** Mean of the per-route progress speeds (m/s), arrived routes only. */
  meanProgressSpeed: number;
  impactsPerMin: number; revertsPerMin: number; stuckEvents: number;
  airShare: number;
  meanCombo: number; maxCombo: number;
  totalTime: number;
}

export interface SweepOptions {
  swing?: boolean; dt?: number; maxTime?: (dist: number) => number;
  /** Bot generation (bot.ts SwingBotOptions.lookAhead); false = the first-generation bot of the BEFORE numbers. */
  lookAhead?: boolean;
  /** Runs per route, each from a start point a few metres apart (the bot's path is chaotic: more runs = steadier numbers). Default 1. */
  variants?: number;
}
const VARIANT_OFFSETS: ReadonlyArray<readonly [number, number]> = [[0, 0], [4, 3], [-3, 5], [5, -4], [-5, -3]];

export function runRoute(world: TraversalWorld, route: SweepRoute, opts: SweepOptions = {}): RouteResult {
  const dt = opts.dt ?? 1 / 60;
  const dist = Math.hypot(route.to[0] - route.from[0], route.to[1] - route.from[1]);
  const maxTime = opts.maxTime ? opts.maxTime(dist) : dist / 2.5 + 60;
  const s = createState(route.from[0], world.groundAt(route.from[0], route.from[1]), route.from[1]);
  const bot = createSwingBot({ targetX: route.to[0], targetZ: route.to[1], swing: opts.swing, lookAhead: opts.lookAhead });
  const input = createInput();
  const dbg0 = { ...traversalDebug };
  let air = 0, maxSpeed = 0, stuck = 0, winT = 0, winD = dist, chain = 0, boosts = 0;
  let lastAttach = s.attachSeq, lastRelease = s.releaseSeq;
  const combos: number[] = [];
  // the first step may move a start point out of a solid: do not count that as part of the run
  stepTraversalInto(s, s, input, world, dt);
  const impact0 = s.impactSeq, unstick0 = traversalDebug.unsticks;
  while (s.time < maxTime) {
    bot.update(s, world, input);
    if (bot.arrived) break;
    stepTraversalInto(s, s, input, world, dt);
    const sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
    if (sp > maxSpeed) maxSpeed = sp;
    if (!s.grounded) air += dt;
    if (s.attachSeq !== lastAttach) { chain += s.attachSeq - lastAttach; lastAttach = s.attachSeq; }
    if (s.releaseSeq !== lastRelease) { lastRelease = s.releaseSeq; if (s.lastBoost > 1.001) boosts++; }
    if (s.grounded && chain > 0) { combos.push(chain); chain = 0; }
    if (s.time - winT >= 6) {
      const d = Math.hypot(route.to[0] - s.x, route.to[1] - s.z);
      if (winD - d < 3) stuck++;
      winT = s.time; winD = d;
    }
  }
  if (chain > 0) combos.push(chain);
  combos.sort((a, b) => b - a);
  const left = Math.hypot(route.to[0] - s.x, route.to[1] - s.z), time = s.time;
  return {
    id: route.id, name: route.name, arrived: bot.arrived, dist, time,
    progressSpeed: time > 0 ? (dist - left) / time : 0,
    swings: bot.swings, impacts: s.impactSeq - impact0, reverts: traversalDebug.reverts - dbg0.reverts, stuck,
    airShare: time > 0 ? air / time : 0, maxSpeed, combos, boosts,
    nanResets: traversalDebug.nanResets - dbg0.nanResets, unsticks: traversalDebug.unsticks - unstick0,
  };
}

export function runSweep(world: TraversalWorld, routes: readonly SweepRoute[] = UCLA_ROUTES, opts: SweepOptions = {}): SweepResult {
  const res: RouteResult[] = [];
  const n = Math.max(1, Math.min(VARIANT_OFFSETS.length, opts.variants ?? 1));
  for (const r of routes) for (let v = 0; v < n; v++) {
    const o = VARIANT_OFFSETS[v];
    res.push(runRoute(world, v === 0 ? r : { ...r, id: `${r.id}#${v}`, from: [r.from[0] + o[0], r.from[1] + o[1]] }, opts));
  }
  const done = res.filter((r) => r.arrived);
  let time = 0, impacts = 0, reverts = 0, stuck = 0, air = 0, comboSum = 0, comboN = 0, maxCombo = 0;
  for (const r of res) {
    time += r.time; impacts += r.impacts; reverts += r.reverts; stuck += r.stuck; air += r.airShare * r.time;
    for (const c of r.combos) { comboSum += c; comboN++; if (c > maxCombo) maxCombo = c; }
  }
  return {
    routes: res, completed: done.length,
    meanProgressSpeed: done.length ? done.reduce((a, r) => a + r.progressSpeed, 0) / done.length : 0,
    impactsPerMin: time > 0 ? (impacts * 60) / time : 0, revertsPerMin: time > 0 ? (reverts * 60) / time : 0, stuckEvents: stuck,
    airShare: time > 0 ? air / time : 0, meanCombo: comboN ? comboSum / comboN : 0, maxCombo, totalTime: time,
  };
}

/** Fixed-width text table of a sweep (console / reports). */
export function formatSweep(r: SweepResult): string {
  const lines = ['route                 done  dist   time  m/s   swings impacts reverts stuck  air%  vmax  combos(top3) boosts'];
  for (const q of r.routes) {
    lines.push(`${q.id.padEnd(20)} ${q.arrived ? ' yes' : '  NO'} ${q.dist.toFixed(0).padStart(5)} ${q.time.toFixed(1).padStart(6)} ${q.progressSpeed.toFixed(1).padStart(5)} ${String(q.swings).padStart(6)} ${String(q.impacts).padStart(7)} ${String(q.reverts).padStart(7)} ${String(q.stuck).padStart(5)} ${(q.airShare * 100).toFixed(0).padStart(5)} ${q.maxSpeed.toFixed(1).padStart(5)}  ${q.combos.slice(0, 3).join(',').padEnd(12)} ${q.boosts}`);
  }
  lines.push(`TOTAL completed ${r.completed}/${r.routes.length} | mean progress ${r.meanProgressSpeed.toFixed(2)} m/s | impacts/min ${r.impactsPerMin.toFixed(2)} | reverts/min ${r.revertsPerMin.toFixed(2)} | stuck ${r.stuckEvents} | air ${(r.airShare * 100).toFixed(0)}% | combo mean ${r.meanCombo.toFixed(2)} max ${r.maxCombo} | sim time ${r.totalTime.toFixed(0)} s`);
  return lines.join('\n');
}

// ---------------------------------------------------------------- on-foot feel numbers

export interface FootMetrics {
  /** Seconds from standing to 90 % of walk / sprint speed. */
  timeToWalk: number; timeToRun: number;
  /** Distance (m) and time (s) to come to rest after letting go of the stick at full walk / sprint speed. */
  stopDistWalk: number; stopTimeWalk: number; stopDistRun: number; stopTimeRun: number;
  /** Apex height (m) of a tapped and of a held jump, and the held jump's air time (s). */
  jumpApexTap: number; jumpApexHold: number; jumpAirTime: number;
  /** Seconds to reverse from a full sprint to 90 % sprint the other way. */
  turnaroundRun: number;
}

/** Scripted on-foot traces in the pure simulation, starting at (x, z) heading `yaw` (pick open, level ground). */
export function measureFoot(world: TraversalWorld, x: number, z: number, yaw = 0): FootMetrics {
  const dt = 1 / 120;
  const fresh = (): { s: ReturnType<typeof createState>; i: ReturnType<typeof createInput> } => {
    const s = createState(x, world.groundAt(x, z), z, yaw), i = createInput();
    i.camYaw = yaw;
    return { s, i };
  };
  const speed = (s: { vx: number; vz: number }): number => Math.hypot(s.vx, s.vz);
  const accel = (run: boolean): { t: number; top: number } => {
    const { s, i } = fresh();
    i.moveY = 1; i.run = run;
    const want = 0.9 * (run ? 10.5 : 5);
    let t = -1;
    for (let k = 0; k < 480; k++) { stepTraversalInto(s, s, i, world, dt); if (t < 0 && speed(s) >= want) t = s.time; }
    return { t, top: speed(s) };
  };
  const stop = (run: boolean): { d: number; t: number } => {
    const { s, i } = fresh();
    i.moveY = 1; i.run = run;
    for (let k = 0; k < 360; k++) stepTraversalInto(s, s, i, world, dt);
    const x0 = s.x, z0 = s.z, t0 = s.time;
    i.moveY = 0; i.run = false;
    for (let k = 0; k < 600 && speed(s) > 0.15; k++) stepTraversalInto(s, s, i, world, dt);
    return { d: Math.hypot(s.x - x0, s.z - z0), t: s.time - t0 };
  };
  const jump = (holdTicks: number): { apex: number; air: number } => {
    const { s, i } = fresh();
    for (let k = 0; k < 10; k++) stepTraversalInto(s, s, i, world, dt);
    const y0 = s.y, t0 = s.time;
    let apex = 0, air = 0;
    for (let k = 0; k < 360; k++) {
      i.jump = k < holdTicks;
      stepTraversalInto(s, s, i, world, dt);
      if (s.y - y0 > apex) apex = s.y - y0;
      if (k > 2 && s.grounded) { air = s.time - t0; break; }
    }
    return { apex, air };
  };
  const turn = (): number => {
    const { s, i } = fresh();
    i.moveY = 1; i.run = true;
    for (let k = 0; k < 360; k++) stepTraversalInto(s, s, i, world, dt);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), t0 = s.time;
    i.moveY = -1;
    for (let k = 0; k < 600; k++) { stepTraversalInto(s, s, i, world, dt); if (-(s.vx * fx + s.vz * fz) >= 0.9 * 10.5) return s.time - t0; }
    return -1;
  };
  const aw = accel(false), ar = accel(true), sw = stop(false), sr = stop(true), jt = jump(6), jh = jump(360);
  return {
    timeToWalk: aw.t, timeToRun: ar.t, stopDistWalk: sw.d, stopTimeWalk: sw.t, stopDistRun: sr.d, stopTimeRun: sr.t,
    jumpApexTap: jt.apex, jumpApexHold: jh.apex, jumpAirTime: jh.air, turnaroundRun: turn(),
  };
}
