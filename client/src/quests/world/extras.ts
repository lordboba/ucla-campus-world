// More world-side quest pieces used by the integration (app/features/quests.ts): the move-in cart, the 3D
// field-goal ball with its flight path and target posts marker, the cosmetic trail ribbon / hat / title tag for
// avatars, and the pure "run it on foot" adapter for the time trials. Same rules as props.ts: one object per
// builder, a couple of draw calls, update() without allocations, dispose() frees what was created.
import * as THREE from 'three';
import { roofHeightAt } from '../../../../shared/quests.ts';
import type { BuildingSummary, QuestObjective, QuestPlan, TrialCheckpoint } from '../../../../shared/quests.ts';
import type { XZ } from '../../../../shared/types.ts';
import type { QuestProp } from './props.ts';

const lambert = (color: THREE.ColorRepresentation): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ color });

/** Releases every geometry / material / texture below `root` (materials shared inside the object are freed once). */
function disposeObject(root: THREE.Object3D): void {
  const seen = new Set<unknown>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !seen.has(m.geometry)) { seen.add(m.geometry); m.geometry.dispose(); }
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      const map = (mat as THREE.SpriteMaterial).map;
      if (map) map.dispose();
      mat.dispose();
    }
  });
}

// ---------------------------------------------------------------- move-in cart
export const QUEST_CART_INTERACT = { kind: 'questCart', radius: 2.6, prompt: 'Take the moving cart (2 boxes per trip)' } as const;

/** A flat-bed hand cart, about 1.2 m long, standing at the origin. 4 small meshes sharing two materials. */
export function createCartProp(): QuestProp {
  const g = new THREE.Group();
  g.name = 'quest-cart';
  const bed = lambert('#2f6fb0'), steel = lambert('#8a9099');
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): void => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); };
  add(new THREE.BoxGeometry(0.75, 0.08, 1.2), bed, 0, 0.28, 0);
  add(new THREE.BoxGeometry(0.7, 0.9, 0.05), steel, 0, 0.75, 0.6);
  add(new THREE.BoxGeometry(0.62, 0.16, 0.16), steel, 0, 0.12, -0.42);
  add(new THREE.BoxGeometry(0.62, 0.16, 0.16), steel, 0, 0.12, 0.42);
  return { object: g, update: () => { /* static */ }, dispose: () => disposeObject(g) };
}

// ---------------------------------------------------------------- field goal in 3D
export interface KickStage extends QuestProp {
  /**
   * Fly the ball along `path` (kicker frame: +z downfield, +x right, +y up; [x, y, z, ...] from sampleTrajectory)
   * over `seconds`. `good` tints the trace when the ball lands.
   */
  fly(path: Float32Array, seconds: number, good: boolean): void;
  /** Ball back on the tee, trace cleared. */
  reset(): void;
  /** True while a kick is in the air. */
  readonly flying: boolean;
}

/**
 * The ball on its tee plus the trace of the last kick. The GROUP is the kicker frame: place it at the kick spot
 * and rotate it so local +z points at the goal (group.rotation.y = atan2(dirX, dirZ)).
 * 3 draw calls (ball, tee, line).
 */
export function createKickStage(): KickStage {
  const g = new THREE.Group();
  g.name = 'quest-kick';
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), lambert('#8a4b2a'));
  ball.scale.set(0.72, 0.72, 1.25);
  ball.position.set(0, 0.2, 0);
  const tee = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.06, 8), lambert('#ffd100'));
  tee.position.y = 0.03;
  const MAX = 64;
  const pos = new Float32Array(MAX * 3);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  lineGeo.setDrawRange(0, 0);
  const lineMat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, fog: false });
  const line = new THREE.Line(lineGeo, lineMat);
  line.frustumCulled = false;
  g.add(ball, tee, line);
  let path: Float32Array | null = null, n = 0, dur = 1, startAt = -1, lastT = 0, wasGood = false;
  const reset = (): void => { path = null; startAt = -1; ball.position.set(0, 0.2, 0); ball.rotation.set(0, 0, 0); lineGeo.setDrawRange(0, 0); lineMat.color.set('#ffffff'); };
  return {
    object: g,
    get flying() { return path !== null && startAt >= 0 && lastT - startAt < dur; },
    fly(p, seconds, good) {
      n = Math.min(MAX, Math.floor(p.length / 3));
      if (n < 2) return;
      // resample evenly into the fixed line buffer
      const src = Math.floor(p.length / 3);
      for (let i = 0; i < n; i++) {
        const k = Math.min(src - 1, Math.round((i / (n - 1)) * (src - 1)));
        pos[i * 3] = p[k * 3]!; pos[i * 3 + 1] = Math.max(0.12, p[k * 3 + 1]!); pos[i * 3 + 2] = p[k * 3 + 2]!;
      }
      (lineGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      path = pos; dur = Math.max(0.3, Number.isFinite(seconds) ? seconds : 1); startAt = lastT; wasGood = good;
      lineMat.color.set('#ffffff');
      lineGeo.setDrawRange(0, 1);
    },
    reset,
    update(t) {
      lastT = t;
      if (!path || startAt < 0) return;
      const u = Math.min(1, (t - startAt) / dur);
      const f = u * (n - 1), i = Math.min(n - 2, Math.floor(f)), k = f - i;
      ball.position.set(
        path[i * 3]! + (path[i * 3 + 3]! - path[i * 3]!) * k,
        path[i * 3 + 1]! + (path[i * 3 + 4]! - path[i * 3 + 1]!) * k,
        path[i * 3 + 2]! + (path[i * 3 + 5]! - path[i * 3 + 2]!) * k,
      );
      ball.rotation.x = -t * 14; // end over end
      lineGeo.setDrawRange(0, Math.max(2, i + 2));
      if (u >= 1) lineMat.color.set(wasGood ? '#6fdc8c' : '#ff8a70');
    },
    dispose: () => disposeObject(g),
  };
}

// ---------------------------------------------------------------- cosmetics on avatars
/** A fading ribbon behind a moving avatar (reward slot 'trail'). World-space object: add it to the avatar's SCENE. */
export interface TrailRibbon extends QuestProp {
  /** Call every frame with the avatar's feet position; `visible` false lets the ribbon fade out in place. */
  track(x: number, y: number, z: number, dt: number, visible?: boolean): void;
  setColor(color: THREE.ColorRepresentation): void;
  clear(): void;
}
const TRAIL_POINTS = 22, TRAIL_STEP = 0.35, TRAIL_WIDTH = 0.34;

export function createTrailRibbon(color: THREE.ColorRepresentation = '#ffd100'): TrailRibbon {
  const g = new THREE.Group();
  g.name = 'quest-trail';
  const pts = new Float32Array(TRAIL_POINTS * 3);
  let count = 0, age = 0;
  const pos = new Float32Array(TRAIL_POINTS * 2 * 3), col = new Float32Array(TRAIL_POINTS * 2 * 4);
  const idx: number[] = [];
  for (let i = 0; i < TRAIL_POINTS - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  geo.setIndex(idx);
  geo.setDrawRange(0, 0);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  g.add(mesh);
  const c = new THREE.Color(color);
  const rebuild = (): void => {
    for (let i = 0; i < count; i++) {
      const x = pts[i * 3]!, y = pts[i * 3 + 1]!, z = pts[i * 3 + 2]!;
      // ribbon across the direction of travel (neighbouring points), flat on the ground
      const j = Math.min(count - 1, i + 1), h = Math.max(0, i - 1);
      let dx = pts[j * 3]! - pts[h * 3]!, dz = pts[j * 3 + 2]! - pts[h * 3 + 2]!;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      const w = TRAIL_WIDTH * (1 - (i / TRAIL_POINTS) * 0.6);
      pos[i * 6] = x - dz * w; pos[i * 6 + 1] = y + 0.06; pos[i * 6 + 2] = z + dx * w;
      pos[i * 6 + 3] = x + dz * w; pos[i * 6 + 4] = y + 0.06; pos[i * 6 + 5] = z - dx * w;
      const a = Math.max(0, 0.85 * (1 - i / Math.max(1, count - 1)) * Math.max(0, 1 - age / 1.6));
      for (const o of [i * 8, i * 8 + 4]) { col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; col[o + 3] = a; }
    }
    (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    geo.setDrawRange(0, Math.max(0, count - 1) * 6);
  };
  return {
    object: g,
    track(x, y, z, dt, visible = true) {
      if (!Number.isFinite(x + y + z)) return;
      const moved = count === 0 ? Infinity : Math.hypot(x - pts[0]!, y - pts[1]!, z - pts[2]!);
      if (visible && moved > 30) count = 0; // teleport / scene change: no streak across the map
      if (visible && (count === 0 || moved >= TRAIL_STEP)) {
        pts.copyWithin(3, 0, (TRAIL_POINTS - 1) * 3);
        pts[0] = x; pts[1] = y; pts[2] = z;
        count = Math.min(TRAIL_POINTS, count + 1);
        age = 0;
      } else age += Number.isFinite(dt) ? dt : 0;
      if (age > 1.7 && count > 0) { count = 0; geo.setDrawRange(0, 0); return; }
      if (count > 1) rebuild();
    },
    setColor(next) { c.set(next); },
    clear() { count = 0; geo.setDrawRange(0, 0); },
    update: () => { /* driven by track() */ },
    dispose: () => { geo.dispose(); mat.dispose(); },
  };
}

/**
 * A simple hat for reward slot 'accessory' (parent it to the avatar group; it sits on the head at y ~ 1.95).
 * One of four plain shapes picked by the reward id - deliberately basic: the art pass belongs to the asset loop.
 */
export function createAccessory(rewardId: string, color?: string): QuestProp {
  const g = new THREE.Group();
  g.name = `quest-accessory:${rewardId}`;
  let h = 0;
  for (let i = 0; i < rewardId.length; i++) h = (h * 31 + rewardId.charCodeAt(i)) >>> 0;
  const palette = ['#c9a36b', '#f4f1e8', '#2774ae', '#ffd100', '#d9534f', '#6b8e6b'];
  const mat = lambert(color ?? palette[h % palette.length]!);
  let mesh: THREE.Mesh;
  if (rewardId === 'acc-cardboard-box' || rewardId === 'acc-desk-fort') mesh = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.3, 0.44), mat);
  else if (rewardId === 'acc-scantron-crown') mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.16, 8, 1, true), mat);
  else if (rewardId === 'acc-foam-paw') mesh = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.5, 0.12), mat);
  else mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.13, 10), mat); // caps, visors, beanies
  (mat as THREE.MeshLambertMaterial).side = THREE.DoubleSide;
  mesh.position.y = 1.95 + (rewardId === 'acc-foam-paw' ? 0.2 : 0);
  g.add(mesh);
  return { object: g, update: () => { /* static */ }, dispose: () => disposeObject(g) };
}

// ---------------------------------------------------------------- time trial with the traversal feature (pure)
/**
 * Straight-line course speeds (m/s) the swing medals are budgeted against, from bot measurements on the
 * integrated campus (simulated seconds; client/scripts/traversal-sweep.ts and window.__game.traversal.flyTrial):
 * free cross-campus swinging averages 12 - 13 m/s of straight-line progress; a runner who never swings manages
 * about 9 m/s where a straight run exists at all (the on-foot bot finishes 17 of 42 routes); the (clumsy) course
 * bot, which stops under every hoop, flies whole courses at 4 - 11 m/s (finishing 11 of 15 runs: one gold, one
 * silver, the rest bronze or slower). Gold therefore needs
 * chained swings at ~85 - 90 % of the free-swing pace, silver is about a flawless sprint, bronze a relaxed run —
 * a course can always be finished without swinging, because the hoops reach down to the ground.
 */
// Fun review r1 retune: with gold at 11 m/s a plain sprint (10.5 m/s) all but took gold, and hoops that reached the
// ground rewarded running low. Gold now sits above the free-swing bot average (so it needs chained swings — a player
// reaches the 38 m/s cap within 2 - 3 swings), silver is a flawless sprint, bronze a jog.
export const SWING_MEDAL_SPEEDS = { gold: 13.5, silver: 10, bronze: 5.5 } as const;
/** Height of a hoop's centre above the ground and its radius (m): swung through in the air, reachable from the ground. */
// Hoops are centred a metre higher than before (9 m, radius 9) so the swing line passes through the middle, but they
// still reach the ground: with the lowest point 1 m up (tried in fun-fix r1: y 10, r 9) the course bot of
// e2e/traversal.cjs finished 0 of 5 courses, so a course must stay finishable where there is nothing to swing from.
// Running low is discouraged by the medal times instead (gold is out of reach on foot).
export const SWING_RING = { y: 9, radius: 9 } as const;

/**
 * The Swing Time Trials WITH the traversal feature: the generator's rings sit 6 m above the tallest roof under
 * them (up to 45 m up, on roofs one has to climb first), which reads as a climbing course rather than a swing
 * course. Here every ring becomes a hoop over OPEN ground next to its landmark (same relocation as the foot
 * course), centred SWING_RING.y up, so the line between two rings is a street or a lawn to swing along; medal
 * times come from the course length and SWING_MEDAL_SPEEDS. Pure: returns a new plan.
 */
export function swingTrialPlan(plan: QuestPlan, zone: Parameters<typeof footTrialPlan>[1]): QuestPlan {
  const foot = footTrialPlan(plan, zone);
  const objectives = foot.objectives.map((o, i): QuestObjective => {
    const src = plan.objectives[i];
    if (o.kind !== 'time-trial' || !src || src.kind !== 'time-trial' || o.checkpoints.length === 0) return o;
    const cps: TrialCheckpoint[] = o.checkpoints.map((c) => ({ ...c, y: SWING_RING.y, radius: SWING_RING.radius }));
    let length = 0;
    for (let k = 1; k < cps.length; k++) length += Math.hypot(cps[k]!.pos[0] - cps[k - 1]!.pos[0], cps[k]!.pos[1] - cps[k - 1]!.pos[1]);
    const S = SWING_MEDAL_SPEEDS;
    return {
      ...o, checkpoints: cps, distance: Math.round(length), label: src.label,
      medals: { goldMs: Math.round((length / S.gold + 2) * 1000), silverMs: Math.round((length / S.silver + 3) * 1000), bronzeMs: Math.round((length / S.bronze + 5) * 1000) },
    };
  });
  return { ...plan, summary: plan.summary.replace(/The clock starts at the first ring\.?/, 'Swing through the hoops: the clock starts at the first one.'), objectives };
}

// ---------------------------------------------------------------- time trial on foot (pure)
/** Avatar speeds the foot medals are budgeted against (player/controller.ts: walk 5, run 10.5 m/s). */
export const FOOT_MEDAL_SPEEDS = { gold: 8.2, silver: 6, bronze: 3.8 } as const;

/**
 * The Swing Time Trials without the traversal feature: every ring comes down to the ground (y = 0, checked in
 * 2D) and rings that sit over a building are moved to open ground next to it, so the course can be RUN. Medal
 * times are re-derived from the new course length and the avatar's running speed.
 * Pure: returns a new plan, the input is not modified. Plans without a time-trial objective are returned as is.
 */
export function footTrialPlan(plan: QuestPlan, zone: { buildings: BuildingSummary[]; bounds?: { minX: number; maxX: number; minZ: number; maxZ: number } }): QuestPlan {
  const clear = (p: XZ): boolean => roofHeightAt(zone, p, 3) === 0
    && (!zone.bounds || (p[0] > zone.bounds.minX + 3 && p[0] < zone.bounds.maxX - 3 && p[1] > zone.bounds.minZ + 3 && p[1] < zone.bounds.maxZ - 3));
  const open = (p: XZ, toward: XZ): XZ => {
    if (clear(p)) return p;
    // spiral outwards, preferring the side that faces the next / previous ring
    const base = Math.atan2(toward[0] - p[0], toward[1] - p[1]);
    for (let r = 8; r <= 160; r += 8) {
      for (let k = 0; k < 12; k++) {
        const a = base + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 6);
        const q: XZ = [Math.round((p[0] + Math.sin(a) * r) * 10) / 10, Math.round((p[1] + Math.cos(a) * r) * 10) / 10];
        if (clear(q)) return q;
      }
    }
    return p;
  };
  const objectives = plan.objectives.map((o): QuestObjective => {
    if (o.kind !== 'time-trial' || o.checkpoints.length === 0) return o;
    const src = o.checkpoints;
    const cps: TrialCheckpoint[] = src.map((c, i) => {
      const toward = (src[i + 1] ?? src[i - 1] ?? c).pos;
      const cp: TrialCheckpoint = { pos: open(c.pos, toward), y: 0, radius: Math.max(7, c.radius) };
      if (c.label !== undefined) cp.label = c.label.replace(/\babove\b/, 'at');
      return cp;
    });
    let length = 0;
    for (let i = 1; i < cps.length; i++) length += Math.hypot(cps[i]!.pos[0] - cps[i - 1]!.pos[0], cps[i]!.pos[1] - cps[i - 1]!.pos[1]);
    // corners around buildings: the straight line is optimistic by roughly a quarter
    const path = length * 1.25;
    const S = FOOT_MEDAL_SPEEDS;
    return {
      ...o, checkpoints: cps, distance: Math.round(length),
      label: o.label.replace(/^Time trial/, 'Time trial on foot'),
      medals: { goldMs: Math.round((path / S.gold + 2) * 1000), silverMs: Math.round((path / S.silver + 3) * 1000), bronzeMs: Math.round((path / S.bronze + 5) * 1000) },
    };
  });
  return { ...plan, summary: plan.summary.replace(/The clock starts at the first ring\.?/, 'Run it: the clock starts at the first ring.'), objectives };
}
