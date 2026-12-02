// traversal feature — grapple-and-swing movement and game feel in the real game (client/src/traversal).
//   * WORLD: one TraversalWorld per exterior zone, derived from the EXACT solids the scene collides with
//     (ExteriorScene.collider: seated building prisms, landmark solids, POI walls, tree trunks — buildings a
//     landmark model replaced are switched off there and so here), walkable ground = ZoneWorld.groundAt
//     (terrain + stairs / decks / stands / landmark roofs, asked with the player's real feet height), anchors =
//     roof corners / edges of those solids + ZoneWorld.grapplePoints + the tops of the trees the greenery layer
//     draws (world/<zone>.trees.json with the preset's density). Rebuilt when any of that changes.
//     The zone's soft boundary is the traversal boundary, so a swing cannot carry anybody off the map.
//   * MOVEMENT: outdoors the PlayerController hands its movement half to the TraversalDriver through
//     PlayerController.mover (camera angles, teleports, canMove / blockInput, forcedAnim stay in the controller;
//     indoor scenes keep the built-in walker). Hold Q / right mouse / the touch SWING button to swing.
//   * FEEL: camera follow lag, speed FOV kick, look-ahead, boom pull-back (PlayerController.camFx), landing squash +
//     dust puffs, wind streaks, anchor reticle, combo chip, line colour pulse; "Reduce motion" in Menu › Settings.
//     Bus events for audio / fx (core/events.ts): player:step | jump | land | roll, traversal:fire | attach |
//     release | combo | wind, and traversal:checkpoint for the Swing Time Trial rings (quests service).
//   * NETWORK: LocalState.anim carries the traversal anims and LocalState.g the grapple anchor; remote players'
//     lines are drawn from PlayerState.g (their avatars pose from PlayerState.anim).
// Service: ctx.services 'traversal' (traversalService(ctx)). Test hooks: window.__game.traversal.
import type { ZoneId } from '../../../../shared/types.ts';
import type { MoveIntent, MoverResult, PlayerController, PlayerMover } from '../../player/controller.ts';
import {
  GrappleLineRenderer, TRAVERSAL as T, TraversalDriver, buildAnchorIndexFromSolids, createInput, createPoseHint, createState, createSwingBot,
  lastPick, pickSwingAnchor, poseHint, speedFx, suggestCamDist, suggestFov, suggestLookAhead, supportAt, traversalAnim, traversalDebug,
  type SolidInput, type SwingBot, type TraversalInput, type TraversalWorldIndex,
} from '../../traversal/index.ts';
import { FeelTracker, type FeelEmit } from '../../traversal/feel.ts';
import { TraversalFx } from '../../traversal/fx.ts';
import { TraversalHud } from '../../traversal/hud.ts';
import { UCLA_ROUTES, formatSweep, measureFoot, runSweep, type SweepOptions, type SweepRoute } from '../../traversal/sweep.ts';
import { ExteriorScene } from '../../world/exteriorScene.ts';
import { worldQuality } from '../../world/worldQuality.ts';
import * as THREE from 'three';
import type { AppContext } from '../context.ts';
import { LIDAR_TERRAIN_ZONES } from '../../world/zoneTerrain.ts';
import type { QuestsService } from './quests.ts';
import { loadJson } from '../../data/json.ts';

export interface TraversalSnapshot {
  active: boolean; zone: ZoneId;
  x: number; y: number; z: number; vx: number; vy: number; vz: number; speed: number;
  grounded: boolean; attached: boolean; anchor: [number, number, number] | null; ropeLen: number;
  wall: number; anim: string; height: number; combo: number; bestCombo: number; lastBoost: number;
}

/** What other features get from ctx.services.get('traversal'). */
export interface TraversalService {
  /** Snapshot of the local player's traversal state (active = the swing simulation is moving the player). */
  state(): TraversalSnapshot;
  /** Chained swings without touching ground (0 = none) and the longest chain so far. */
  combo(): { count: number; best: number };
  /** Current speed (m/s) and the 0..1 wind / speed-line intensity. */
  speed(): { mps: number; fx: number };
  /** Cosmetic line colour of the local player (hex string) or null for the default. */
  setLineColor(hex: string | null): void;
  /** The traversal world of a zone (anchors, prisms), once built. */
  world(zone?: ZoneId): TraversalWorldIndex | undefined;
  reducedMotion(): boolean;
  setReducedMotion(on: boolean): void;
}
export const traversalService = (ctx: AppContext): TraversalService | undefined => ctx.services.get('traversal') as TraversalService | undefined;

const MOTION_KEY = 'ucw.reducedMotion';
const DEFAULT_LINE = 0xf4f1e6, PULSE_LINE = 0xffd100;
/** Tree-top anchors: this share of the lidar tree height (the crown, not the very tip), within sane limits. */
const TREE_TOP = 0.86, TREE_MIN = 5.5, TREE_MAX = 30;
/** The hard traversal edge lies this far beyond the zone's soft boundary (the softBounds feature pushes back before it). */
const SOFT_EDGE = 12;

interface TreeFile { trees: number[][] }
interface ZoneEntry { world: TraversalWorldIndex; sig: string; checkedAt: number; }

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const player = game.player;
  const worlds = new Map<ZoneId, ZoneEntry>();
  const treeFiles = new Map<ZoneId, TreeFile | null | 'loading'>();

  // ------------------------------------------------------------------ world
  const loadTrees = (zone: ZoneId): void => {
    if (treeFiles.has(zone)) return;
    // only zones of the lit exterior's pipeline publish a tree file; probing the others is a 404 in the console (fails the e2e)
    if (!LIDAR_TERRAIN_ZONES.has(zone)) { treeFiles.set(zone, null); return; }
    treeFiles.set(zone, 'loading');
    loadJson<TreeFile>(`world/${zone}.trees.json`).then((file) => { treeFiles.set(zone, file); }, () => { treeFiles.set(zone, null); });
  };

  const signature = (zone: ZoneId): string | null => {
    const scene = game.exterior(zone), w = ctx.worlds.get(zone);
    if (!scene || !w) return null;
    let off = 0;
    const polys = scene.collider.polys;
    for (let i = 0; i < polys.length; i++) if (polys[i].top <= -1e8) off++;
    const tf = treeFiles.get(zone);
    // (the landmark points by height as well as by count: they are re-seated when a drawn model takes over a procedural one)
    let gy = 0;
    for (const g of w.grapplePoints) gy += g[1];
    return `${polys.length}:${off}:${w.grapplePoints.length}@${Math.round(gy * 10)}:${w.surfaces.length}:${tf === 'loading' || tf === undefined ? 'l' : tf ? 't' : 'n'}:${worldQuality(game.perf.settings).treeDensity}`;
  };

  const build = (zone: ZoneId, sig: string): TraversalWorldIndex | null => {
    const scene = game.exterior(zone), w = ctx.worlds.get(zone);
    if (!scene || !w) return null;
    const solids: SolidInput[] = [];
    for (const p of scene.collider.polys) {
      if (p.top <= -1e8 || !(p.top > p.bottom)) continue; // switched off: a landmark model's solids stand in for it
      // tree trunks (greenery: hexagons a metre or two across): solid, but nothing to hang a line from
      const trunk = p.ref === -1 && p.rings[0].length === 6 && p.maxX - p.minX < 6 && p.maxZ - p.minZ < 6;
      solids.push({ ring: p.rings[0], holes: p.rings.length > 1 ? p.rings.slice(1) : undefined, bottom: p.bottom, top: p.top, ref: p.ref, anchors: !trunk });
    }
    const treeTops: [number, number, number][] = [];
    const tf = treeFiles.get(zone);
    if (tf && tf !== 'loading') {
      const density = worldQuality(game.perf.settings).treeDensity;
      tf.trees.forEach((t, i) => {
        // the same stable per-tree choice as world/greenery.ts, so anchors sit on trees that are drawn
        if (density < 1 && (Math.imul(i + 1, 0x9e3779b1) >>> 0) / 4294967296 >= density) return;
        const h = t[2];
        if (!(h >= TREE_MIN)) return;
        treeTops.push([t[0], w.terrainAt(t[0], t[1]) + Math.min(h, TREE_MAX) * TREE_TOP, t[1]]);
      });
    } else if (tf === null) {
      // zones without a lidar tree file keep the placeholder trees (world/props.ts: zone.trees)
      for (const t of w.zone.trees) if (scene.collider.polyAt(t[0], t[1]) < 0) treeTops.push([t[0], w.terrainAt(t[0], t[1]) + 6.5, t[1]]);
    }
    const b = scene.bounds, sb = w.zone.softBounds;
    const bounds = {
      minX: Math.max(b.minX, (sb?.minX ?? -Infinity) - SOFT_EDGE), maxX: Math.min(b.maxX, (sb?.maxX ?? Infinity) + SOFT_EDGE),
      minZ: Math.max(b.minZ, (sb?.minZ ?? -Infinity) - SOFT_EDGE), maxZ: Math.min(b.maxZ, (sb?.maxZ ?? Infinity) + SOFT_EDGE),
    };
    const world = buildAnchorIndexFromSolids(bounds, solids, {
      groundAt: (x, z, fromY) => w.groundAt(x, z, fromY === undefined ? Infinity : fromY),
      landmarkPoints: w.grapplePoints, treeTops,
    });
    worlds.set(zone, { world, sig, checkedAt: performance.now() });
    crowns.set(zone, buildCrowns(zone));
    return world;
  };

  // ---- tree crowns as soft camera blockers (the collider only has the trunks): spheres in a coarse grid
  const CROWN_CELL = 24;
  const crownKey = (cx: number, cz: number): number => (cx + 4096) * 8192 + (cz + 4096);
  const buildCrowns = (zone: ZoneId): Map<number, number[]> => {
    const grid = new Map<number, number[]>();
    const tf = treeFiles.get(zone), w = ctx.worlds.get(zone);
    if (!tf || tf === 'loading' || !w) return grid;
    const density = worldQuality(game.perf.settings).treeDensity;
    tf.trees.forEach((t, i) => {
      if (density < 1 && (Math.imul(i + 1, 0x9e3779b1) >>> 0) / 4294967296 >= density) return;
      const h = Math.min(t[2], TREE_MAX + 10);
      if (!(h >= 4)) return;
      const r = Math.max(1.8, Math.min(t[3] * 0.85, h * 0.42)), cy = w.terrainAt(t[0], t[1]) + h - r * 1.05;
      for (let cx = Math.floor((t[0] - r) / CROWN_CELL); cx <= Math.floor((t[0] + r) / CROWN_CELL); cx++) {
        for (let cz = Math.floor((t[1] - r) / CROWN_CELL); cz <= Math.floor((t[1] + r) / CROWN_CELL); cz++) {
          const k = crownKey(cx, cz), list = grid.get(k);
          if (list) list.push(t[0], cy, t[1], r); else grid.set(k, [t[0], cy, t[1], r]);
        }
      }
    });
    return grid;
  };
  const crowns = new Map<ZoneId, Map<number, number[]>>();
  /** Boom length that keeps the camera out of tree crowns the player is not in (never shorter than 3 m for a crown). */
  const crownFree = (tx: number, ty: number, tz: number, dx: number, dy: number, dz: number, len: number): number => {
    const grid = crowns.get(game.state.zone);
    if (!grid || grid.size === 0) return len;
    let best = len;
    const ex = tx + dx * len, ez = tz + dz * len;
    const x0 = Math.floor(Math.min(tx, ex) / CROWN_CELL), x1 = Math.floor(Math.max(tx, ex) / CROWN_CELL);
    const z0 = Math.floor(Math.min(tz, ez) / CROWN_CELL), z1 = Math.floor(Math.max(tz, ez) / CROWN_CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      const list = grid.get(crownKey(cx, cz));
      if (!list) continue;
      for (let i = 0; i < list.length; i += 4) {
        const ox = tx - list[i], oy = ty - list[i + 1], oz = tz - list[i + 2], r = list[i + 3];
        const c = ox * ox + oy * oy + oz * oz - r * r;
        if (c <= 0) continue;                       // the player is inside this crown: nothing to gain
        const b = ox * dx + oy * dy + oz * dz, disc = b * b - c;
        if (b >= 0 || disc <= 0) continue;           // pointing away / missing it
        const enter = -b - Math.sqrt(disc);
        if (enter < best) best = enter;
      }
    }
    return best < len ? Math.max(Math.min(3, len), best - 0.4) : len;
  };

  /** The current zone's world, (re)built when its inputs changed. Null while the zone has no exterior yet. */
  const ensureWorld = (zone: ZoneId = game.state.zone): TraversalWorldIndex | null => {
    loadTrees(zone);
    // the inputs are compared twice a second (the signature walks the collision grid), not every frame
    const have = worlds.get(zone), now = performance.now();
    if (have && now - have.checkedAt < 500) return have.world;
    const sig = signature(zone);
    if (sig === null) return null;
    if (have && have.sig === sig) { have.checkedAt = now; return have.world; }
    return build(zone, sig);
  };

  // ------------------------------------------------------------------ simulation
  const first = ensureWorld();
  // 30 ticks per frame: the main loop passes up to 0.5 s (2 fps keeps real-time speed instead of slow motion)
  const driver = new TraversalDriver(first ?? buildAnchorIndexFromSolids({ minX: -1, maxX: 1, minZ: -1, maxZ: 1 }, []), 1 / 60, 30);
  let driverZone: ZoneId | null = first ? game.state.zone : null;
  const input = createInput();
  const pose = createPoseHint();
  const feel = new FeelTracker();
  const emit: FeelEmit = (type, payload) => { game.bus.emit(type, payload as never); onFeel(type, payload as Record<string, unknown>); };
  const stats = { attaches: 0, releases: 0, boosts: 0, landings: 0, rolls: 0, jumps: 0, steps: 0, checkpoints: 0, rebuilds: 0, picks: 0 };
  let lastX = NaN, lastY = NaN, lastZ = NaN, lastYaw = NaN;
  let bot: SwingBot | null = null;
  let scripted: { input: Partial<TraversalInput>; until: number } | null = null;
  let simTime = 0, frozen = false;
  let reduced = false;
  try { const v = localStorage.getItem(MOTION_KEY); reduced = v === null ? matchMedia('(prefers-reduced-motion: reduce)').matches : v === '1'; } catch { /* no storage */ }

  const isExterior = (): boolean => game.scenes.current instanceof ExteriorScene && !game.state.interior;
  const syncWorld = (): boolean => {
    const zone = game.state.zone, w = ensureWorld(zone);
    if (!w) return false;
    if (driver.world !== w) { driver.world = w; stats.rebuilds++; }
    if (driverZone !== zone) {
      driverZone = zone;
      const p = player.position;
      driver.teleport(p.x, p.y, p.z, player.yaw);
      feel.reset(driver.state);
    }
    return true;
  };

  // bots / scripted traces are evaluated per simulation tick, so they behave the same at any frame rate
  driver.inputHook = (s, inp) => {
    if (bot) {
      bot.update(s, driver.world, inp);
      if (bot.arrived) { inp.moveX = 0; inp.moveY = 0; inp.grapple = false; inp.jump = false; }
    } else if (scripted) {
      if (s.time >= scripted.until) scripted = null;
      else Object.assign(inp, scripted.input);
    }
  };

  const fxCam = { fov: 0, dist: 1, lx: 0, ly: 0, lz: 0 };
  const look: [number, number, number] = [0, 0, 0];
  const mover: PlayerMover = {
    ready: () => isExterior() && syncWorld(),
    teleport(x, y, z, yaw) {
      driver.teleport(x, y, z, yaw);
      feel.reset(driver.state);
      lastX = x; lastY = y; lastZ = z; lastYaw = yaw;
    },
    update(dt: number, ctl: PlayerController, intent: MoveIntent, out: MoverResult): void {
      const s = driver.state, p = ctl.position;
      // somebody else moved the player a little (soft zone edge, a push): carry it into the simulation
      if (lastX === lastX) {
        const dx = p.x - lastX, dy = p.y - lastY, dz = p.z - lastZ;
        if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 1e-4) {
          if (dx * dx + dy * dy + dz * dz > 25) { driver.teleport(p.x, p.y, p.z, ctl.yaw); feel.reset(s); }
          else driver.shift(dx, dy, dz);
        }
        if (ctl.yaw !== lastYaw) driver.setYaw(ctl.yaw);
      } else { driver.teleport(p.x, p.y, p.z, ctl.yaw); feel.reset(s); }

      input.moveX = intent.moveX; input.moveY = intent.moveY; input.run = intent.run;
      input.jump = intent.jump; input.grapple = intent.grapple;
      input.camYaw = intent.camYaw; input.camPitch = intent.camPitch;
      // precise aim through the crosshair while the mouse is captured; touch / drag-look use heading + movement only
      if (game.input.locked) {
        const cp = Math.cos(intent.camPitch);
        input.aimX = -Math.sin(intent.camYaw) * cp; input.aimY = -Math.sin(intent.camPitch); input.aimZ = -Math.cos(intent.camYaw) * cp;
      } else { input.aimX = 0; input.aimY = 0; input.aimZ = 0; }
      if (!frozen) { driver.update(dt, input); simTime += dt; } // (frozen: test hook for still screenshots)
      if (bot || scripted) ctl.camYaw += wrap(driverInputYaw() - ctl.camYaw) * (1 - Math.exp(-3 * dt)); // the camera follows the autopilot

      const r = driver.render;
      p.set(r.x, r.y, r.z); ctl.yaw = r.yaw;
      lastX = r.x; lastY = r.y; lastZ = r.z; lastYaw = r.yaw;
      const sup = supportAt(driver.world, r.x, r.z, r.y + T.STEP_UP);
      ctl.groundY = s.grounded ? r.y : Math.min(sup, r.y);
      const hs = Math.hypot(s.vx, s.vz), speed = Math.sqrt(hs * hs + s.vy * s.vy);
      out.anim = traversalAnim(s); out.speed = hs; out.height = Math.max(0, r.y - sup);
      out.pose = poseHint(s, pose);
      game.state.g = s.attached ? [s.ax, s.ay, s.az] : null;

      // ---- camera feel
      const fx = ctl.camFx;
      if (reduced) { fx.fovAdd = 0; fx.distScale = 1; fx.lookX = fx.lookY = fx.lookZ = 0; fx.lag = 0; fxCam.fov = 0; fxCam.dist = 1; fxCam.lx = fxCam.ly = fxCam.lz = 0; }
      else {
        const k = (rate: number): number => 1 - Math.exp(-rate * dt);
        fxCam.fov += (suggestFov(0, speed) - fxCam.fov) * k(5);
        fxCam.dist += (suggestCamDist(1, speed, s.attached) - fxCam.dist) * k(3);
        suggestLookAhead(s, look, ctl.camDist);
        if (s.grounded && s.rollT <= 0 && hs > T.WALK_SPEED + 1) { const a = Math.min(1.3, hs * 0.12) / hs; look[0] = s.vx * a; look[2] = s.vz * a; } // sprint: lead a little
        fxCam.lx += (look[0] - fxCam.lx) * k(4); fxCam.ly += (look[1] - fxCam.ly) * k(4); fxCam.lz += (look[2] - fxCam.lz) * k(4);
        fx.fovAdd = fxCam.fov; fx.distScale = fxCam.dist; fx.lookX = fxCam.lx; fx.lookY = fxCam.ly; fx.lookZ = fxCam.lz;
        fx.lag = s.grounded ? 0.05 : 0.085;
      }
      feel.update(s, dt, emit);
      checkRings(r.x, r.y, r.z);
    },
  };
  const wrap = (a: number): number => { a = (a + Math.PI) % (Math.PI * 2); if (a <= 0) a += Math.PI * 2; return a - Math.PI; };
  const driverInputYaw = (): number => driver.lastInput.camYaw;
  player.mover = mover;
  player.cameraOcclusion = crownFree;

  // ------------------------------------------------------------------ presentation
  const lines = new GrappleLineRenderer({ quality: ctx.quality, color: DEFAULT_LINE });
  const fx = new TraversalFx();
  const hud = new TraversalHud(game.ui.root);
  const topStack = [...game.ui.root.querySelectorAll<HTMLElement>('#gp-top, .hud-left')];
  const topBoxes: [number, number, number, number][] = [];
  let topAcc = 1;
  let lineColor: number | null = null;
  const hex = (c: string | null | undefined): number | null => { if (!c) return null; const n = parseInt(c.replace('#', ''), 16); return Number.isFinite(n) ? n : null; };
  const quests = (): QuestsService | undefined => ctx.services.get('quests') as QuestsService | undefined;
  const mixColor = (a: number, b: number, t: number): number => {
    const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255, br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
    return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
  };

  const parent = (): void => {
    const sc = game.scenes.current;
    if (sc instanceof ExteriorScene) { sc.scene.add(lines.group, fx.group); }
    else { lines.group.removeFromParent(); fx.group.removeFromParent(); hud.hide(); game.state.g = null; player.camFx.fovAdd = 0; }
  };
  game.bus.on('scene:changed', parent);
  parent();

  function onFeel(type: string, p: Record<string, unknown>): void {
    switch (type) {
      case 'traversal:attach': stats.attaches++; break;
      case 'traversal:release': stats.releases++; if (p.boost) stats.boosts++; break;
      case 'player:jump': stats.jumps++; break;
      case 'player:step': stats.steps++; break;
      case 'player:roll': stats.rolls++; break;
      case 'player:land': {
        stats.landings++;
        const impact = Number(p.speed) || 0, s = driver.state, hs = Math.hypot(s.vx, s.vz) || 1;
        const k = Math.min(1, impact / 16);
        if (impact > 2.5) fx.puff(Number(p.x), Number(p.y), Number(p.z), k, s.vx / hs * Math.min(1, hs / 12), s.vz / hs * Math.min(1, hs / 12));
        if (!reduced && impact > 3) player.avatar.land(0.25 + 0.75 * k);
        break;
      }
    }
  }

  // ---- Swing Time Trial rings: report a ring the moment the flight path passes through it
  let ringX = NaN, ringY = 0, ringZ = 0;
  function checkRings(x: number, y: number, z: number): void {
    const t = quests()?.trialRings();
    const px = ringX, py = ringY, pz = ringZ;
    ringX = x; ringY = y; ringZ = z;
    if (!t) return;
    const ring = t.rings[t.index];
    if (!ring || !(px === px)) return;
    // closest point of this frame's path (body centre) to the ring centre
    const ax = px, ay = py + 0.9, az = pz, dx = x - px, dy = y - py, dz = z - pz, len2 = dx * dx + dy * dy + dz * dz;
    let u = len2 > 1e-9 ? ((ring.x - ax) * dx + (ring.y - ay) * dy + (ring.z - az) * dz) / len2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const cx = ax + dx * u - ring.x, cy = ay + dy * u - ring.y, cz = az + dz * u - ring.z;
    if (cx * cx + cy * cy + cz * cz <= ring.radius * ring.radius) { stats.checkpoints++; game.bus.emit('traversal:checkpoint', { index: t.index }); }
  }

  // ---- per frame (after the player moved): lines, reticle, combo chip, dust + wind
  const seen = new Set<string>();
  const v3 = new THREE.Vector3();
  let pickAcc = 0, candidate = -1, candidateZip = false;
  // what the last reticle pick was computed from (see the reticle block below)
  const pickState = createState(), pickInput = createInput();
  const stateKeys = (Object.keys(pickState) as Array<keyof typeof pickState>).filter((k) => k !== 'time'); // the simulation clock always runs
  const inputKeys = Object.keys(pickInput) as Array<keyof TraversalInput>;
  let pickWorld: unknown = null, pickAnchors = -1, pickStale = Infinity;
  const samePick = (st: typeof pickState, inp: TraversalInput, world: { anchors: { length: number } }): boolean => {
    if (world !== pickWorld || world.anchors.length !== pickAnchors) return false;
    for (const k of stateKeys) if (st[k] !== pickState[k]) return false;
    for (const k of inputKeys) if (inp[k] !== pickInput[k]) return false;
    return true;
  };
  const rememberPick = (st: typeof pickState, inp: TraversalInput, world: { anchors: { length: number } }): void => {
    Object.assign(pickState, st); Object.assign(pickInput, inp); pickWorld = world; pickAnchors = world.anchors.length;
  };
  game.addSystem((dt) => {
    const sc = game.scenes.current;
    if (!(sc instanceof ExteriorScene)) return;
    const active = player.moverActive && game.state.started;
    const s = driver.state, r = driver.render;
    // local line (cosmetic colour, pulsing gold while a combo grows)
    if (active && s.attached) {
      const base = lineColor ?? DEFAULT_LINE;
      const pulse = feel.combo >= 2 && feel.comboAge < 0.3 ? 1 - feel.comboAge / 0.3 : 0;
      const d = Math.hypot(s.x - s.ax, s.y + T.HAND - s.ay, s.z - s.az);
      lines.setLine('local', pose.handX + (r.x - s.x), pose.handY + (r.y - s.y), pose.handZ + (r.z - s.z), s.ax, s.ay, s.az, s.ropeLen - d, pulse > 0 ? mixColor(base, PULSE_LINE, pulse) : base);
    } else lines.clearLine('local');
    // remote lines from PlayerState.g, in each player's cosmetic colour
    seen.clear(); seen.add('local');
    const q = quests();
    game.remotes.forEach((id, st, group, visible) => {
      if (!visible || !st.g || st.interior) { lines.clearLine(id); return; }
      seen.add(id);
      const p = group.position;
      lines.setLine(id, p.x, p.y + T.HAND + 0.45, p.z, st.g[0], st.g[1], st.g[2], 0, hex(q?.lineColorOf(st.cos)) ?? DEFAULT_LINE);
    });
    lines.retain((k) => seen.has(k));
    lines.update(dt, game.camera);

    // reticle: the anchor the swing button would take right now
    if (active && !s.attached && player.canMove && game.input.enabled) {
      pickAcc += dt;
      if (pickAcc >= 0.1) {
        pickStale += pickAcc; pickAcc = 0; input.grapple = false;
        // The predictor simulates up to 1.5 s of swing per candidate (measured: 9.5 ms per pick = 9% of a core,
        // idle or not). Its answer only depends on the player's state, the input and the world: while NONE of them
        // changed since the last pick (standing still, camera still) the answer is kept and only refreshed once a
        // second (the world may have streamed something in). Any movement / camera motion picks at 10 Hz as before.
        if (pickStale >= 1 || !samePick(s, input, driver.world)) {
          pickStale = 0; rememberPick(s, input, driver.world);
          candidate = pickSwingAnchor(s, input, driver.world); candidateZip = lastPick.blocked;
          stats.picks++;
        }
      }
      const a = candidate >= 0 ? driver.world.anchors[candidate] : undefined;
      if (a) {
        v3.set(a.x, a.y, a.z).project(game.camera);
        const w = game.canvas.clientWidth, h = game.canvas.clientHeight;
        // The reticle marks an anchor the player can SEE and would grab. An anchor above / beside the frame gets no
        // ring: parked at the screen edge it was on screen all the time (the minimal HUD has no such fixture).
        const on = v3.z > -1 && v3.z < 1 && Math.abs(v3.x) <= 0.94 && Math.abs(v3.y) <= 0.9;
        const sx = v3.x < -0.94 ? -0.94 : v3.x > 0.94 ? 0.94 : v3.x, sy = v3.y < -0.9 ? -0.9 : v3.y > 0.9 ? 0.9 : v3.y;
        const rx = (sx * 0.5 + 0.5) * w;
        let ry = (-sy * 0.5 + 0.5) * h;
        // The guide bar / rush banner (#gp-top, top centre) and the location line (.hud-left) are exactly where an
        // anchor overhead puts the reticle: it slides to just below them instead of sitting on their text.
        topAcc += dt;
        if (topAcc >= 0.25) {
          topAcc = 0; topBoxes.length = 0;
          for (const el of topStack) { const r = el.getBoundingClientRect(); if (r.height > 1) topBoxes.push([r.left - 16, r.right + 16, r.top - 16, r.bottom + 16]); }
          topBoxes.sort((a, b) => a[3] - b[3]);
        }
        for (const b of topBoxes) if (rx > b[0] && rx < b[1] && ry > b[2] && ry < b[3]) ry = b[3];
        hud.setReticle(on, rx, ry, candidateZip); // dashed = a zip to the ledge, solid = a swing
      } else hud.setReticle(false);
    } else { hud.setReticle(false); candidate = -1; pickStale = Infinity; } // (the next pick is a fresh one)

    const speed = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
    hud.setCombo(active ? feel.combo : 0, feel.comboAge, dt);
    hud.setSpeed(speed, active && !s.grounded && speed > T.RUN_SPEED + 1.5);
    fx.update(dt, game.camera, active && !reduced ? speedFx(speed) : 0, s.vx, s.vy, s.vz);
  });

  game.bus.on('quality:changed', () => { /* tree density / landmark models may have changed: the signature check rebuilds */ });

  // ---- Menu › Settings: reduced motion
  const setReduced = (on: boolean): void => {
    reduced = on;
    try { localStorage.setItem(MOTION_KEY, on ? '1' : '0'); } catch { /* not persisted */ }
    const box = document.getElementById('set-reduced-motion') as HTMLInputElement | null;
    if (box) box.checked = on;
  };
  const graphics = document.getElementById('set-graphics');
  if (graphics?.parentElement) {
    const label = document.createElement('label');
    label.className = 'gp-set-motion'; label.style.cssText = 'display:flex;gap:8px;align-items:center;margin:8px 0;font-size:13px;';
    const box = document.createElement('input');
    box.type = 'checkbox'; box.id = 'set-reduced-motion'; box.checked = reduced;
    box.addEventListener('change', () => setReduced(box.checked));
    label.append(box, document.createTextNode('Reduce motion'));
    graphics.parentElement.insertBefore(label, graphics);
  }

  // ------------------------------------------------------------------ service
  const snapshot = (): TraversalSnapshot => {
    const s = driver.state, speed = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
    return {
      active: player.moverActive, zone: game.state.zone,
      x: s.x, y: s.y, z: s.z, vx: s.vx, vy: s.vy, vz: s.vz, speed,
      grounded: s.grounded, attached: s.attached, anchor: s.attached ? [s.ax, s.ay, s.az] : null, ropeLen: s.ropeLen,
      wall: s.wall, anim: traversalAnim(s), height: s.y - supportAt(driver.world, s.x, s.z, s.y + T.STEP_UP),
      combo: feel.combo, bestCombo: feel.best, lastBoost: s.lastBoost,
    };
  };
  const service: TraversalService = {
    state: snapshot,
    combo: () => ({ count: feel.combo, best: feel.best }),
    speed: () => { const s = driver.state, v = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz); return { mps: v, fx: speedFx(v) }; },
    setLineColor: (c) => { lineColor = hex(c); },
    world: (zone = game.state.zone) => worlds.get(zone)?.world,
    reducedMotion: () => reduced,
    setReducedMotion: setReduced,
  };
  ctx.services.set('traversal', service);
  lineColor = hex(quests()?.lineColor()); // (the quests feature registers later and then calls setLineColor itself)

  // ------------------------------------------------------------------ test helpers (window.__game.traversal)
  const targetOf = (t: string | [number, number]): [number, number] | null => {
    if (Array.isArray(t)) return [t[0], t[1]];
    const b = game.currentZone()?.buildings.find((x) => x.id === t || x.name === t);
    return b ? [b.entrances[0]?.[0] ?? b.centroid[0], b.entrances[0]?.[1] ?? b.centroid[1]] : null;
  };
  /** Step the LIVE simulation synchronously (no rendering): bots and traces at full speed under software GL. */
  const advance = (seconds: number): void => {
    if (!mover.ready()) return;
    const n = Math.round(seconds * 60);
    for (let i = 0; i < n; i++) { driver.update(1 / 60, input); feel.update(driver.state, 1 / 60, emit); checkRings(driver.state.x, driver.state.y, driver.state.z); }
    const s = driver.state;
    player.position.set(s.x, s.y, s.z); player.yaw = s.yaw;
    lastX = s.x; lastY = s.y; lastZ = s.z; lastYaw = s.yaw;
    game.state.pos[0] = s.x; game.state.pos[1] = s.y; game.state.pos[2] = s.z;
  };
  const debug0 = { ...traversalDebug };
  ctx.testApi.traversal = {
    state: snapshot,
    /** Counters since the page loaded: events, combo, guard reverts / unsticks / NaN resets of the simulation, fx. */
    stats: () => ({
      ...stats, combo: feel.combo, bestCombo: feel.best, impacts: driver.state.impactSeq, simTime,
      reverts: traversalDebug.reverts - debug0.reverts, unsticks: traversalDebug.unsticks - debug0.unsticks, nanResets: traversalDebug.nanResets - debug0.nanResets,
      fx: fx.stats(), reticle: hud.reticle.classList.contains('on'), reduced, remoteLines: Math.max(0, seen.size - 1),
      camFx: { ...player.camFx }, touchSwing: !!document.getElementById('touch-swing'),
    }),
    /** Anchors / prisms of the current zone's traversal world. */
    worldInfo: () => {
      const w = ensureWorld();
      if (!w) return null;
      const kinds: Record<string, number> = {};
      for (const a of w.anchors) kinds[a.kind] = (kinds[a.kind] ?? 0) + 1;
      return { zone: game.state.zone, prisms: w.prisms.length, anchors: w.anchors.length, kinds, bounds: w.bounds, sig: worlds.get(game.state.zone)?.sig, rebuilds: stats.rebuilds };
    },
    /** Scripted input for `seconds` of simulation: { moveX, moveY, run, jump, grapple, camYaw, camPitch }; null clears. */
    setInput: (partial: Partial<TraversalInput> | null, seconds = 1) => { scripted = partial ? { input: partial, until: driver.state.time + seconds } : null; bot = null; },
    /** Let the exported bot drive the player to a Building.id / name / [x, z]; null stops it. */
    autopilot: (target: string | [number, number] | null, opts: { swing?: boolean; arriveRadius?: number } = {}) => {
      scripted = null;
      const t = target === null ? null : targetOf(target);
      bot = t ? createSwingBot({ targetX: t[0], targetZ: t[1], swing: opts.swing, arriveRadius: opts.arriveRadius }) : null;
      return !!bot;
    },
    autopilotState: () => (bot ? { arrived: bot.arrived, swings: bot.swings, target: [bot.targetX, bot.targetZ] } : null),
    /**
     * Autopilot to a target and wait for arrival (or `timeout` simulated seconds). fast = step the live simulation
     * synchronously between frames (default: real frames). Resolves with the run's numbers.
     */
    swingTo: async (target: string | [number, number], opts: { timeout?: number; fast?: boolean; swing?: boolean } = {}) => {
      const t = targetOf(target);
      if (!t || !mover.ready()) return { ok: false, reason: 'no target / not outdoors' };
      scripted = null;
      bot = createSwingBot({ targetX: t[0], targetZ: t[1], swing: opts.swing });
      const s = driver.state, t0 = s.time, a0 = stats.attaches, i0 = s.impactSeq, d0 = Math.hypot(t[0] - s.x, t[1] - s.z);
      const limit = opts.timeout ?? d0 / 2.5 + 60;
      while (bot && !bot.arrived && s.time - t0 < limit) {
        if (opts.fast) advance(1);
        await new Promise((res) => setTimeout(res, opts.fast ? 0 : 100));
      }
      const arrived = !!bot?.arrived;
      bot = null;
      return { ok: arrived, time: s.time - t0, dist: d0, swings: stats.attaches - a0, impacts: s.impactSeq - i0, bestCombo: feel.best, position: [s.x, s.y, s.z] };
    },
    advance,
    /**
     * Fly the running Swing Time Trial with the bot (start it first: __game.quests.start('swing-trials', seed)).
     * The live simulation is stepped synchronously, so the result is in SIMULATED seconds from the first ring
     * to the last — what the medal times are tuned against. Rings in open air are flown through by aiming a
     * little past them; each ring gets `maxPerRing` simulated seconds.
     */
    flyTrial: async (opts: { maxPerRing?: number } = {}) => {
      const q = quests();
      let t = q?.trialRings();
      if (!q || !t || !mover.ready()) return { ok: false, reason: 'no time trial is running / not outdoors' };
      const s = driver.state, total = t.rings.length, maxPer = opts.maxPerRing ?? 60, per: number[] = [];
      let t0 = -1, fails = 0;
      scripted = null;
      for (let guard = 0; guard < total + 2; guard++) {
        t = q.trialRings();
        if (!t || t.index >= total) break;
        const idx = t.index, ring = t.rings[idx], start = s.time;
        let beyond = 0;
        const aim = (): void => {
          // straight at the ring; after an arrival underneath it, a point past it (alternating sides) so the swing passes through
          const dx = ring.x - s.x, dz = ring.z - s.z, d = Math.hypot(dx, dz) || 1, k = beyond === 0 ? 0 : (beyond % 2 ? 1 : -1) * 28;
          bot = createSwingBot({ targetX: ring.x + (dx / d) * k, targetZ: ring.z + (dz / d) * k, arriveRadius: beyond === 0 ? 3 : 6 });
        };
        aim();
        while (q.trialRings()?.index === idx && s.time - start < maxPer) {
          advance(0.2);
          if (bot?.arrived && q.trialRings()?.index === idx) { beyond++; aim(); }
          if (Math.round(s.time * 5) % 25 === 0) await new Promise((res) => setTimeout(res, 0));
        }
        if (q.trialRings()?.index === idx) { fails++; break; }
        if (idx === 0) t0 = s.time;
        per.push(Math.round((s.time - start) * 10) / 10);
      }
      bot = null;
      const done = !q.trialRings();
      return { ok: done && fails === 0, rings: total, perRing: per, simSeconds: t0 >= 0 ? Math.round((s.time - t0) * 10) / 10 : null };
    },
    /**
     * Step the live simulation (autopilot / scripted input) until a moment worth looking at and optionally freeze there:
     * 'swing' (on a taut line, well off the ground, fast), 'zip', 'fall' (free flight high up), 'ground'.
     */
    advanceUntil: (what: 'swing' | 'zip' | 'fall' | 'ground', maxSeconds = 40, freezeThere = true) => {
      const s = driver.state;
      let hit = false;
      for (let t = 0; t < maxSeconds && !hit; t += 0.05) {
        advance(0.05);
        const h = s.y - supportAt(driver.world, s.x, s.z, s.y + T.STEP_UP), sp = Math.hypot(s.vx, s.vy, s.vz);
        hit = what === 'swing' ? s.attached && !s.zip && !s.grounded && s.wall === 0 && s.taut && h > 4 && sp > 12 && s.attachAge > 0.35
          : what === 'zip' ? s.zip && s.attachAge > 0.25
          : what === 'fall' ? !s.attached && !s.grounded && s.wall === 0 && h > 7 && sp > 10
          : s.grounded && !s.attached;
      }
      if (hit && freezeThere) frozen = true;
      return { hit, state: snapshot() };
    },
    /** Hold the simulation still (screenshots of a pose in mid-air); rendering, camera and HUD keep running. */
    freeze: (on: boolean) => { frozen = on; },
    /** Pure-simulation route sweep over the LIVE integrated world of zone 'ucla' (see traversal/sweep.ts). */
    sweep: (opts: SweepOptions & { routes?: SweepRoute[] } = {}) => {
      const w = ensureWorld('ucla');
      if (!w) return null;
      const res = runSweep(w, opts.routes ?? UCLA_ROUTES, opts);
      return { ...res, text: formatSweep(res) };
    },
    /** On-foot feel numbers measured in the pure simulation on the live world at (x, z) heading yaw. */
    measureFoot: (x?: number, z?: number, yaw = 0) => {
      const w = ensureWorld();
      return w ? measureFoot(w, x ?? driver.state.x, z ?? driver.state.z, yaw) : null;
    },
    /** The same on level open ground (a synthetic flat world: the rules do not depend on the place). */
    measureFootFlat: () => measureFoot(buildAnchorIndexFromSolids({ minX: -500, maxX: 500, minZ: -500, maxZ: 500 }, []), 0, 0, 0),
    /**
     * The anchor the swing button would take right now: { x, y, z, kind, zip } or null (what the reticle marks).
     * `over`: judge it with this input instead of the last frame's (e.g. the input a scripted press will use: whether
     * the arc is clear, and so whether it zips, depends on the heading and the movement keys).
     */
    candidate: (over?: Partial<TraversalInput>) => {
      if (!mover.ready()) return null;
      input.grapple = false;
      const inp = over ? { ...input, ...over, grapple: false } : input;
      const id = pickSwingAnchor(driver.state, inp, driver.world), a = id >= 0 ? driver.world.anchors[id] : null;
      return a ? { x: a.x, y: a.y, z: a.z, kind: a.kind, zip: lastPick.blocked } : null;
    },
    /** Simulation debug counters + the MEASUREMENT-ONLY legacyAim switch (before / after sweeps). */
    debug: () => traversalDebug,
    /** The integrated world as plain data (node sweeps: client/scripts/traversal-sweep.ts). */
    dumpWorld: (zone: ZoneId = 'ucla') => {
      const scene = game.exterior(zone), w = ctx.worlds.get(zone), tw = ensureWorld(zone);
      if (!scene || !w || !tw) return null;
      const r1 = (v: number): number => Math.round(v * 100) / 100;
      return {
        zone, bounds: tw.bounds,
        prisms: tw.prisms.map((p) => ({ ring: p.ring.map((q) => [r1(q[0]), r1(q[1])]), holes: p.holes?.map((hh) => hh.map((q) => [r1(q[0]), r1(q[1])])), bottom: r1(p.bottom), top: r1(p.top), ref: p.ref })),
        anchors: tw.anchors.map((a) => [r1(a.x), r1(a.y), r1(a.z), a.kind === 'corner' ? 0 : a.kind === 'edge' ? 1 : a.kind === 'tree' ? 2 : 3, a.prism]),
      };
    },
    setReducedMotion: setReduced,
    /** Line colour the local line is drawn with (cosmetic or default) — hex number. */
    lineColor: () => lineColor ?? DEFAULT_LINE,
    routes: UCLA_ROUTES,
  };
}
