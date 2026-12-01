// stepTraversal(): the pure, deterministic traversal simulation (on-foot, grapple swing, wall-run, climb, roll).
// No three.js / DOM, no randomness, no hidden state: the same (state, input, world, dt) always gives the same result.
// Module-level scratch buffers are only used inside a call.
import { canClimb } from '../player/climbRule.ts';
import { intentDir, lineClear, pickAnchor } from './aim.ts';
import { insidePrismXZ, nearest, nearestEdge, prismContaining, segmentBlocked, supportAt } from './geom.ts';
import { TRAVERSAL as T, copyState, createInput, createState } from './types.ts';
import type { TraversalInput, TraversalState, TraversalWorld } from './types.ts';

const scratch: number[] = [];
// results of collide()
let hitWall = false, hitNx = 0, hitNz = 0, hitTop = 0, landed = false;
// per-step values shared by the sub-step functions
let wantX = 0, wantZ = 0, wishX = 0, wishZ = 0, wishMag = 0, topSpeed = 0;
let ropeTarget = 0;
let stepWallContact = false;
let payingOut = false;

/** Counters for tests / the dev harness (not part of the simulation state). */
export const traversalDebug = {
  reverts: 0, nanResets: 0, unsticks: 0,
  /** MEASUREMENT ONLY: anchor choice (no arc prediction, no zip) and wall response (no deflection) as before the game-feel pass, for before / after sweeps. */
  legacyAim: false,
};

/** Result of the last pickSwingAnchor(): the chosen anchor, its arc score and whether its predicted swing runs into something. */
export const lastPick = { id: -1, arc: 0, blocked: false };

const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a <= 0) a += Math.PI * 2;
  return a - Math.PI;
}
const fin = (v: number): number => (v === v && v !== Infinity && v !== -Infinity ? v : 0);

/** Advance the simulation by dt seconds; returns a new state object (the input state is not modified). */
export function stepTraversal(state: TraversalState, input: TraversalInput, world: TraversalWorld, dt: number): TraversalState {
  return stepTraversalInto(createState(), state, input, world, dt);
}

/** Allocation-free variant: writes the next state into out (which may be the same object as state). */
export function stepTraversalInto(out: TraversalState, state: TraversalState, input: TraversalInput, world: TraversalWorld, dt: number): TraversalState {
  if (out !== state) copyState(out, state);
  step(out, input, world, dt);
  return out;
}

// ------------------------------------------------------------------ rope helpers

/** Attach the line to anchor `id` of the world (used by the step on a grapple press; exported for tests / tools). */
export function attachTo(s: TraversalState, world: TraversalWorld, id: number): void {
  const a = world.anchors[id];
  if (!a || !(isFinite(a.x) && isFinite(a.y) && isFinite(a.z))) return; // unknown / broken anchor: ignore
  const dx = s.x - a.x, dy = s.y + T.HAND - a.y, dz = s.z - a.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  s.attached = true; s.anchorId = id; s.zip = false;
  s.ax = a.x; s.ay = a.y; s.az = a.z;
  s.ropeLen = Math.min(T.MAX_LEN, Math.max(T.MIN_LEN, d));
  s.taut = false; s.attachAge = 0; s.blockedT = 0; s.stallT = 0;
  s.wall = 0; s.rollT = 0; s.climbed = 0;
  s.attachSeq++;
  if (s.grounded) {
    s.grounded = false; s.airT = 0;
    if (s.vy < T.ATTACH_HOP) s.vy = T.ATTACH_HOP;
  }
  s.launched = true;
}

function release(s: TraversalState, hop: boolean): void {
  s.attached = false; s.anchorId = -1; s.zip = false; s.taut = false; s.blockedT = 0; s.stallT = 0;
  s.grappleCooldown = T.GRAPPLE_COOLDOWN;
  s.releaseSeq++;
  s.lastBoost = 1;
  if (s.grounded) return;
  s.launched = true;
  const sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
  if (sp > T.BOOST_MIN_SPEED && s.vy > 0) {
    // well-timed release: rising at a good launch angle
    const el = Math.asin(Math.min(1, s.vy / sp));
    // the boost rewards a real swing: it fades in with the time spent on the line, so tapping the button
    // while rising cannot be used to multiply speed
    const held = (s.attachAge - T.BOOST_MIN_HOLD) / T.BOOST_FULL_HOLD;
    const q = (1 - Math.abs(el - T.BOOST_ANGLE) / T.BOOST_WINDOW) * (held < 0 ? 0 : held > 1 ? 1 : held);
    if (q > 0) {
      const b = 1 + T.BOOST_GAIN * q;
      s.vx *= b; s.vy = s.vy * b + T.BOOST_LIFT * q; s.vz *= b;
      s.lastBoost = b;
    }
  }
  if (hop) s.vy += T.RELEASE_HOP;
}

const ARC_SAMPLES = [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75];

/** Longest rope that keeps the arc ahead clear of the ground and low roofs (automatic shortening). */
function clearLength(s: TraversalState, world: TraversalWorld): number {
  const L = s.ropeLen;
  let dx = s.vx, dz = s.vz, l = Math.hypot(dx, dz);
  if (l < 2) { dx = s.ax - s.x; dz = s.az - s.z; l = Math.hypot(dx, dz); }
  if (l < 1e-3) { dx = 1; dz = 0; l = 1; }
  dx /= l; dz /= l;
  const s0 = (s.x - s.ax) * dx + (s.z - s.az) * dz;
  let best = L;
  for (let i = 0; i < ARC_SAMPLES.length; i++) {
    const so = ARC_SAMPLES[i] * L;
    if (so < s0 - 1) continue; // already behind us
    const sup = supportAt(world, s.ax + dx * so, s.az + dz * so, s.ay - 3);
    const c = s.ay - T.HAND - sup - T.CLEARANCE;
    if (c <= 0) continue; // a wall, not something to swing over
    const lim = Math.sqrt(c * c + so * so);
    if (lim < best) best = lim;
  }
  return best < T.MIN_LEN ? T.MIN_LEN : best;
}

// ------------------------------------------------------------------ collision

/**
 * Resolve the player (circle of RADIUS, feet at s.y, HEIGHT tall) against prisms and terrain.
 * Sets hitWall / hitNx / hitNz / hitTop when pushed out of a wall and `landed` when standing on something.
 * prevY is the feet height at the start of the sub-step (to tell ceilings from walls).
 */
function collide(s: TraversalState, world: TraversalWorld, prevY: number): void {
  hitWall = false; landed = false; hitTop = -Infinity;
  const r = T.RADIUS, H = T.HEIGHT, prisms = world.prisms;
  // hard zone edge first, so the solids below have the last word on the final position
  const b = world.bounds;
  if (s.x < b.minX + 0.5) { s.x = b.minX + 0.5; if (s.vx < 0) s.vx = 0; }
  else if (s.x > b.maxX - 0.5) { s.x = b.maxX - 0.5; if (s.vx > 0) s.vx = 0; }
  if (s.z < b.minZ + 0.5) { s.z = b.minZ + 0.5; if (s.vz < 0) s.vz = 0; }
  else if (s.z > b.maxZ - 0.5) { s.z = b.maxZ - 0.5; if (s.vz > 0) s.vz = 0; }
  for (let iter = 0; iter < 4; iter++) {
    let changed = false;
    const n = world.queryPrisms(s.x - r, s.z - r, s.x + r, s.z + r, scratch);
    for (let i = 0; i < n; i++) {
      const p = prisms[scratch[i]];
      if (s.y >= p.top - 1e-4 || s.y + H <= p.bottom) continue;
      const inside = insidePrismXZ(p, s.x, s.z);
      if (s.y >= p.top - T.STEP_UP) {
        // roof lip: step / land on it once the centre is over the roof, never pushed sideways
        if (inside) { s.y = p.top; landed = true; }
        continue;
      }
      if (inside && prevY + H <= p.bottom + 0.4) {
        // came from below: bump the head
        s.y = p.bottom - H;
        if (s.vy > 0) s.vy = 0;
        changed = true;
        continue;
      }
      nearestEdge(p, s.x, s.z);
      if (!inside && nearest.d2 >= r * r) continue;
      const d = Math.sqrt(nearest.d2);
      let nx: number, nz: number;
      if (d > 1e-6) {
        const sg = inside ? 1 : -1;
        nx = ((nearest.x - s.x) / d) * sg; nz = ((nearest.z - s.z) / d) * sg;
      } else {
        const el = Math.hypot(nearest.ex, nearest.ez) || 1;
        nx = nearest.ez / el; nz = -nearest.ex / el;
        if (insidePrismXZ(p, nearest.x + nx * 0.01, nearest.z + nz * 0.01)) { nx = -nx; nz = -nz; }
      }
      s.x = nearest.x + nx * (r + 1e-3); s.z = nearest.z + nz * (r + 1e-3);
      const vn = s.vx * nx + s.vz * nz;
      if (vn < 0) { s.vx -= vn * nx; s.vz -= vn * nz; }
      hitWall = true; hitNx = nx; hitNz = nz;
      if (p.top > hitTop) hitTop = p.top;
      changed = true;
    }
    if (!changed) break;
  }
  // surfaces (stairs, decks, landmark roofs) answer only within reach of where the feet were / are
  const g = world.groundAt(s.x, s.z, prevY > s.y ? prevY : s.y);
  if (s.y <= g) { s.y = g; landed = true; }
  if (hitWall) stepWallContact = true;
}

/**
 * Last line of defence against tunnelling: if the sub-step ended inside a solid, or the body centre crossed a
 * wall, go back to where the sub-step started and stop.
 */
function guard(s: TraversalState, world: TraversalWorld, px: number, py: number, pz: number): void {
  const mid = T.HEIGHT * 0.5, b = world.bounds;
  if (s.x < b.minX || s.x > b.maxX || s.z < b.minZ || s.z > b.maxZ ||
      prismContaining(world, s.x, s.y, s.z, T.HEIGHT, 1e-3) >= 0 ||
      segmentBlocked(world, px, py + mid, pz, s.x, s.y + mid, s.z)) {
    s.x = px; s.y = py; s.z = pz;
    s.vx = 0; s.vz = 0; if (s.vy > 0) s.vy = 0;
    if (s.wall !== 0) { s.wall = 0; s.wallCooldown = T.WALL_COOLDOWN; }
    traversalDebug.reverts++;
  }
}

/**
 * A state handed in from outside (spawn point, teleport, zone data change) may sit inside a solid, where the
 * guard above would otherwise pin it forever. Move it out: sideways when it is just inside a wall, else onto the roof.
 */
function unstick(s: TraversalState, world: TraversalWorld): void {
  let pi = prismContaining(world, s.x, s.y, s.z, T.HEIGHT, 1e-3);
  if (pi < 0) return;
  traversalDebug.unsticks++;
  const b = world.bounds;
  let p = world.prisms[pi];
  nearestEdge(p, s.x, s.z);
  const d = Math.sqrt(nearest.d2);
  if (d < 2 && d > 1e-6) {
    const k = (d + T.RADIUS + 0.01) / d;
    const cx = s.x + (nearest.x - s.x) * k, cz = s.z + (nearest.z - s.z) * k;
    const g = world.groundAt(cx, cz, s.y), cy = s.y > g ? s.y : g;
    if (cx > b.minX + 0.5 && cx < b.maxX - 0.5 && cz > b.minZ + 0.5 && cz < b.maxZ - 0.5 && prismContaining(world, cx, cy, cz, T.HEIGHT, 1e-3) < 0) {
      s.x = cx; s.y = cy; s.z = cz;
      return;
    }
  }
  // onto the roof (and onto whatever is stacked on it)
  for (let i = 0; i < 8 && pi >= 0; i++) {
    p = world.prisms[pi];
    s.y = p.top;
    pi = prismContaining(world, s.x, s.y, s.z, T.HEIGHT, 1e-3);
  }
  s.vx = 0; s.vy = 0; s.vz = 0;
  s.grounded = true; s.wall = 0; s.rollT = 0; s.launched = false; s.airT = 0;
  if (s.attached) { s.attached = false; s.anchorId = -1; s.taut = false; s.releaseSeq++; }
}

function land(s: TraversalState, impact: number): void {
  s.grounded = true; s.wall = 0; s.airT = 0; s.vy = 0; s.climbed = 0;
  s.landSeq++; s.landImpact = impact > 0 ? impact : 0;
  const hs = Math.hypot(s.vx, s.vz);
  if (s.launched && (impact > T.ROLL_IMPACT || hs > T.RUN_SPEED + 1.5)) {
    // soft landing roll: no damage, keep most of the horizontal speed
    s.rollT = T.ROLL_TIME;
    s.vx *= T.ROLL_KEEP; s.vz *= T.ROLL_KEEP;
  }
  s.launched = false;
}

let probeWorld: TraversalWorld;
const groundProbe = (x: number, z: number, fromY?: number): number => probeWorld.groundAt(x, z, fromY);

function leaveGround(s: TraversalState): void {
  s.grounded = false; s.airT = 0; s.coyoteT = 0;
  s.launched = Math.hypot(s.vx, s.vz) > T.RUN_SPEED + 1;
}

// ------------------------------------------------------------------ sub-steps

function limitMove(s: TraversalState, px: number, py: number, pz: number): void {
  const dx = s.x - px, dy = s.y - py, dz = s.z - pz;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 > 0.38 * 0.38) {
    const k = 0.38 / Math.sqrt(d2);
    s.x = px + dx * k; s.y = py + dy * k; s.z = pz + dz * k;
  }
}

function groundStep(s: TraversalState, world: TraversalWorld, h: number): void {
  const px = s.x, py = s.y, pz = s.z;
  if (s.rollT > 0) {
    s.rollT -= h;
    const f = Math.exp(-T.ROLL_FRICTION * h);
    s.vx = s.vx * f + wishX * 4 * h; s.vz = s.vz * f + wishZ * 4 * h;
  } else {
    // short ramp-up, crisp stop; out of a sprint the stop / turn carries a little momentum
    const hs = Math.hypot(s.vx, s.vz), fast = hs > T.WALK_SPEED + 0.5;
    const rate = wishMag < 0.05 ? (fast ? T.GROUND_STOP_RUN : T.GROUND_STOP) : fast ? T.GROUND_ACCEL_RUN : T.GROUND_ACCEL;
    const k = damp(rate, h);
    s.vx += (wantX - s.vx) * k; s.vz += (wantZ - s.vz) * k;
    // constant part: the last bit of the approach does not tail off (reaches top speed / stands still for real)
    const dvx = wantX - s.vx, dvz = wantZ - s.vz, dl = Math.hypot(dvx, dvz), lin = T.GROUND_LINEAR * h;
    if (dl <= lin) { s.vx = wantX; s.vz = wantZ; } else { s.vx += (dvx / dl) * lin; s.vz += (dvz / dl) * lin; }
  }
  s.vy = 0;
  s.x += s.vx * h; s.z += s.vz * h;
  limitMove(s, px, py, pz);
  // steep ground (retaining walls, cut banks, the face of a stand): the walker's climb rule — slide along the
  // foot of it on whichever axis is still walkable instead of walking up or sticking
  probeWorld = world;
  if (!canClimb(groundProbe, px, pz, s.x, s.z, py)) {
    const nx = s.x, nz = s.z;
    s.z = pz;
    if (Math.abs(nx - px) < 1e-6 || !canClimb(groundProbe, px, pz, s.x, s.z, py)) {
      s.x = px; s.z = nz;
      if (Math.abs(nz - pz) < 1e-6 || !canClimb(groundProbe, px, pz, s.x, s.z, py)) { s.z = pz; s.vz = 0; }
      s.vx = 0;
    } else s.vz = 0;
  }
  collide(s, world, py);
  const sup = supportAt(world, s.x, s.z, s.y + T.STEP_UP);
  if (sup < s.y - T.DROP_SNAP) { leaveGround(s); s.coyoteT = T.COYOTE_TIME; }
  else s.y = sup;
  guard(s, world, px, py, pz);
  if (s.attached) {
    // on the ground the line simply follows the player
    const dx = s.x - s.ax, dy = s.y + T.HAND - s.ay, dz = s.z - s.az;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    s.ropeLen = d < T.MIN_LEN ? T.MIN_LEN : d;
    s.taut = false;
    if (d > T.MAX_LEN) release(s, false);
  }
}

function startWallMove(s: TraversalState, pvx: number, pvy: number, pvz: number): void {
  if (s.wallCooldown > 0 || s.grounded) return;
  const nx = hitNx, nz = hitNz;
  const rise = hitTop - s.y;
  if (rise <= T.STEP_UP) return;
  const hs = Math.hypot(pvx, pvz);
  const into = -(pvx * nx + pvz * nz);
  const tx = -nz, tz = nx;
  const along = pvx * tx + pvz * tz;
  const pushing = wishX * nx + wishZ * nz < -0.3;
  const headOn = into > 0.5 * hs || hs < 4;
  const zip = s.attached && s.ay >= hitTop - 1.5;
  // a plain jump only climbs what it can top out on; coming in from a swing the player scrambles up any wall
  // (the free-climb budget is only refilled by touching the ground or attaching a line)
  const canFree = s.climbed < T.CLIMB_MAX - 1 && (rise <= T.CLIMB_MAX - s.climbed + 0.3 || (s.launched && pushing));
  if ((pushing || s.attached) && headOn && (zip || (!s.attached && canFree))) {
    s.wall = 2; s.wnx = nx; s.wnz = nz; s.wallTop = hitTop; s.wallT = 0;
    // hauled up by the line: part of the impact speed carries up the wall
    const sp = Math.sqrt(pvx * pvx + pvz * pvz + pvy * pvy) * 0.7;
    s.wallSpeed = zip ? (sp < T.ZIP_CLIMB_SPEED ? T.ZIP_CLIMB_SPEED : sp > T.ZIP_CLIMB_MAX ? T.ZIP_CLIMB_MAX : sp) : T.CLIMB_SPEED;
    s.launched = true;
    return;
  }
  if (!s.attached && Math.abs(along) >= T.WALLRUN_MIN_SPEED && rise > 1.2 && wishMag > 0.05) {
    s.wall = 1; s.wnx = nx; s.wnz = nz; s.wallTop = hitTop; s.wallT = 0;
    const a = Math.abs(along) > T.WALLRUN_MAX_SPEED ? T.WALLRUN_MAX_SPEED : Math.abs(along);
    s.wallSpeed = along < 0 ? -a : a;
    s.vy = Math.max(s.vy * 0.4, T.WALLRUN_LIFT);
    s.launched = true;
  }
}

function airStep(s: TraversalState, world: TraversalWorld, h: number): void {
  const px = s.x, py = s.y, pz = s.z;
  const g = s.attached ? T.SWING_GRAVITY : T.GRAVITY;
  s.airT += h;
  // ---- control ----
  if (!s.launched && !s.attached) {
    const k = damp(T.AIR_RATE, h); // identical to the plain controller for ordinary jumps
    s.vx += (wantX - s.vx) * k; s.vz += (wantZ - s.vz) * k;
  } else {
    if (wishMag > 0.05) {
      if (s.attached && s.taut) {
        // pumping: push along the swing (the part of the wish direction tangent to the rope)
        let rx = s.x - s.ax, ry = s.y + T.HAND - s.ay, rz = s.z - s.az;
        const rl = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
        rx /= rl; ry /= rl; rz /= rl;
        const wr = wishX * rx + wishZ * rz;
        const a = T.PUMP_ACCEL * h;
        s.vx += (wishX - wr * rx) * a; s.vy += -wr * ry * a; s.vz += (wishZ - wr * rz) * a;
      } else {
        const hs0 = Math.hypot(s.vx, s.vz);
        s.vx += wishX * T.AIR_ACCEL * h; s.vz += wishZ * T.AIR_ACCEL * h;
        const hs1 = Math.hypot(s.vx, s.vz), lim = hs0 > topSpeed ? hs0 : topSpeed;
        if (hs1 > lim) { const k = lim / hs1; s.vx *= k; s.vz *= k; }
      }
    }
    const f = Math.exp(-T.AIR_DRAG * h);
    s.vx *= f; s.vy *= f; s.vz *= f;
  }
  const e0 = 0.5 * (s.vx * s.vx + s.vy * s.vy + s.vz * s.vz) + g * s.y;
  // ---- integrate (exact for constant gravity) ----
  s.x += s.vx * h; s.y += s.vy * h - 0.5 * g * h * h; s.z += s.vz * h;
  s.vy -= g * h;
  limitMove(s, px, py, pz);
  // ---- rope ----
  let reeling = false;
  if (s.attached) {
    let reelRate = 0;
    if (s.ropeLen > ropeTarget) {
      const nl = Math.max(ropeTarget, s.ropeLen - T.REEL_SPEED * h);
      reelRate = (s.ropeLen - nl) / h;
      s.ropeLen = nl;
      reeling = s.ropeLen > ropeTarget + 0.5;
    }
    let rx = s.x - s.ax, ry = s.y + T.HAND - s.ay, rz = s.z - s.az;
    const d = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (d > s.ropeLen && d > 1e-6) {
      rx /= d; ry /= d; rz /= d;
      const pull = d - s.ropeLen;
      s.x -= rx * pull; s.y -= ry * pull; s.z -= rz * pull;
      const vr = s.vx * rx + s.vy * ry + s.vz * rz;
      if (vr > -reelRate) {
        const dv = vr + reelRate;
        s.vx -= dv * rx; s.vy -= dv * ry; s.vz -= dv * rz;
        if (!s.taut && vr > 0) {
          // the line snaps taut: redirect part of the lost outward speed along the arc instead of discarding it
          const vt2 = s.vx * s.vx + s.vy * s.vy + s.vz * s.vz - reelRate * reelRate;
          if (vt2 > 1) {
            const k = Math.min(1.5, Math.sqrt((vt2 + 0.6 * vr * vr) / vt2));
            s.vx = (s.vx + reelRate * rx) * k - reelRate * rx;
            s.vy = (s.vy + reelRate * ry) * k - reelRate * ry;
            s.vz = (s.vz + reelRate * rz) * k - reelRate * rz;
          }
        }
      }
      if (s.taut && reelRate === 0) {
        // energy-conserving correction: the constraint must not create or destroy energy
        const want2 = 2 * (e0 - g * s.y), cur2 = s.vx * s.vx + s.vy * s.vy + s.vz * s.vz;
        if (want2 > 0 && cur2 > 1e-9) {
          let k = Math.sqrt(want2 / cur2);
          k = k < 0.9 ? 0.9 : k > 1.1 ? 1.1 : k;
          s.vx *= k; s.vy *= k; s.vz *= k;
        }
      }
      s.taut = true;
      limitMove(s, px, py, pz);
    } else {
      // slack is taken up, so the next swing starts immediately
      s.taut = false;
      if (d < s.ropeLen && !payingOut) s.ropeLen = d < T.MIN_LEN ? T.MIN_LEN : d;
    }
  }
  // ---- collide ----
  const pvx = s.vx, pvy = s.vy, pvz = s.vz;
  collide(s, world, py);
  if (landed) {
    if (s.attached && reeling) {
      // being pulled along by the line: skim instead of landing
      if (s.vy < 0) s.vy = 0;
    } else if (pvy <= 0.5) {
      land(s, -pvy);
    } else if (s.vy < 0) s.vy = 0;
  } else if (hitWall) {
    const lost = -(pvx * hitNx + pvz * hitNz);
    if (lost > T.IMPACT_SPEED && s.impactCool <= 0) { s.impactSeq++; s.impactSpeed = lost; s.impactCool = 0.25; }
    startWallMove(s, pvx, pvy, pvz);
    if (s.wall === 0 && lost > 0 && !traversalDebug.legacyAim) {
      // smooth deflection: a glancing hit slides along the wall and keeps most of its speed instead of losing
      // the whole normal part (a head-on hit still stops: that is a wall)
      const hs0 = Math.hypot(pvx, pvz);
      if (lost < 0.8 * hs0) {
        const tx = -hitNz, tz = hitNx, along = pvx * tx + pvz * tz;
        const keep = Math.sqrt(along * along + T.DEFLECT_KEEP * lost * lost) * (along < 0 ? -1 : 1);
        s.vx = tx * keep; s.vz = tz * keep;
      }
    }
  }
  const rv = traversalDebug.reverts;
  guard(s, world, px, py, pz);
  if (traversalDebug.reverts !== rv && s.impactCool <= 0) {
    const lost = Math.sqrt(pvx * pvx + pvy * pvy + pvz * pvz);
    if (lost > T.IMPACT_SPEED) { s.impactSeq++; s.impactSpeed = lost; s.impactCool = 0.25; }
  }
}

function startZip(s: TraversalState): void {
  s.zip = true;
  const ux = s.x - s.ax, uz = s.z - s.az, ul = Math.hypot(ux, uz);
  const k = ul > 0.5 ? T.ZIP_OUT / ul : 0;
  s.zipX = s.ax + ux * k; s.zipZ = s.az + uz * k;
  // the line yanks: whatever speed there is now points at the target (no drifting on into the facade first)
  const dx = s.zipX - s.x, dy = s.ay + T.ZIP_OVER - s.y, dz = s.zipZ - s.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d > 1e-3) {
    const sp = Math.max(Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz) * 0.9, T.ZIP_SPEED_MIN * 0.6) / d;
    s.vx = dx * sp; s.vy = dy * sp; s.vz = dz * sp;
  }
}

/** ZIP: reeled straight to a point just above the anchor, then let go with the speed (see TRAVERSAL.ZIP_*). */
function zipStep(s: TraversalState, world: TraversalWorld, h: number): void {
  const px = s.x, py = s.y, pz = s.z;
  s.airT += h;
  let dx = s.zipX - s.x, dy = s.ay + T.ZIP_OVER - s.y, dz = s.zipZ - s.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
  if (d < T.ZIP_ARRIVE || (s.attachAge > 0.3 && s.vx * dx + s.vy * dy + s.vz * dz < 0)) {
    // there (or past it): the line lets go and the player sails over the edge
    if (s.vy < 3) s.vy = 3;
    release(s, false);
    return;
  }
  dx /= d; dy /= d; dz /= d;
  let want = sp + T.ZIP_ACCEL * h;
  want = want < T.ZIP_SPEED_MIN ? Math.min(T.ZIP_SPEED_MIN, sp + 3 * T.ZIP_ACCEL * h) : want > T.ZIP_SPEED_MAX ? Math.max(T.ZIP_SPEED_MAX, sp) : want;
  const k = damp(T.ZIP_STEER, h);
  s.vx += (dx * want - s.vx) * k; s.vy += (dy * want - s.vy) * k; s.vz += (dz * want - s.vz) * k;
  s.x += s.vx * h; s.y += s.vy * h; s.z += s.vz * h;
  limitMove(s, px, py, pz);
  const rx = s.x - s.ax, ry = s.y + T.HAND - s.ay, rz = s.z - s.az, rl = Math.sqrt(rx * rx + ry * ry + rz * rz);
  s.ropeLen = rl < T.MIN_LEN ? T.MIN_LEN : rl; s.taut = true;
  const pvx = s.vx, pvy = s.vy, pvz = s.vz;
  collide(s, world, py);
  if (landed) { if (s.vy < 0) s.vy = 0; }                     // skimming the ground on the way: keep going
  else if (hitWall) {
    const lost = -(pvx * hitNx + pvz * hitNz);
    if (lost > T.IMPACT_SPEED && s.impactCool <= 0) { s.impactSeq++; s.impactSpeed = lost; s.impactCool = 0.25; }
    startWallMove(s, pvx, pvy, pvz);                             // something in the way after all: the haul-up takes over
  }
  guard(s, world, px, py, pz);
}

function wallRunStep(s: TraversalState, world: TraversalWorld, h: number): void {
  const px = s.x, py = s.y, pz = s.z;
  s.airT += h; s.wallT += h;
  s.wallSpeed *= Math.exp(-0.12 * h);
  const tx = -s.wnz, tz = s.wnx;
  s.vx = tx * s.wallSpeed - s.wnx * 1.2; s.vz = tz * s.wallSpeed - s.wnz * 1.2;
  s.vy -= T.WALLRUN_GRAVITY * h;
  s.x += s.vx * h; s.y += s.vy * h; s.z += s.vz * h;
  limitMove(s, px, py, pz);
  const pvy = s.vy;
  collide(s, world, py);
  if (landed && pvy <= 0.5) { s.vx = tx * s.wallSpeed; s.vz = tz * s.wallSpeed; land(s, -pvy); guard(s, world, px, py, pz); return; }
  const moved = ((s.x - px) * tx + (s.z - pz) * tz) / (s.wallSpeed * h);
  if (moved < 0.4) {
    // an inside corner or obstacle stopped the run: drop off the wall
    s.wall = 0; s.wallCooldown = T.WALL_COOLDOWN;
    s.vx = s.wnx * 2; s.vz = s.wnz * 2;
  } else if (hitWall && hitNx * s.wnx + hitNz * s.wnz > 0.5) {
    s.wnx = hitNx; s.wnz = hitNz; s.wallTop = hitTop; // follow gentle bends
    if (s.wallTop - s.y < 1.0) {
      // the roof edge is within reach: vault onto it
      s.wall = 0; s.wallCooldown = 0.3;
      s.vx = tx * s.wallSpeed * 0.6 - s.wnx * 3; s.vz = tz * s.wallSpeed * 0.6 - s.wnz * 3;
      if (s.vy < 4.8) s.vy = 4.8;
    } else if (s.wallT >= T.WALLRUN_TIME || Math.abs(s.wallSpeed) < 3) {
      s.wall = 0; s.wallCooldown = T.WALL_COOLDOWN;
      s.vx = tx * s.wallSpeed + s.wnx * 1.5; s.vz = tz * s.wallSpeed + s.wnz * 1.5;
    }
  } else {
    // ran past the end of the wall (or into a corner): carry on through the air
    s.wall = 0; s.wallCooldown = 0.25;
    s.vx = tx * s.wallSpeed; s.vz = tz * s.wallSpeed;
  }
  guard(s, world, px, py, pz);
}

function climbStep(s: TraversalState, world: TraversalWorld, h: number): void {
  const px = s.x, py = s.y, pz = s.z;
  s.airT += h; s.wallT += h;
  // the line hauls the climber up much faster than hands and feet do
  if (!s.attached) s.wallSpeed = T.CLIMB_SPEED;
  else if (s.wallSpeed > T.ZIP_CLIMB_SPEED) s.wallSpeed = Math.max(T.ZIP_CLIMB_SPEED, s.wallSpeed - 10 * h);
  else s.wallSpeed = T.ZIP_CLIMB_SPEED;
  const up = s.wallSpeed;
  s.vx = -s.wnx * 1.5; s.vz = -s.wnz * 1.5; s.vy = up;
  s.climbed += up * h;
  s.x += s.vx * h; s.y += s.vy * h; s.z += s.vz * h;
  limitMove(s, px, py, pz);
  collide(s, world, py);
  if (landed) {
    s.vx = -s.wnx * 2; s.vz = -s.wnz * 2;
    land(s, 0);
  } else if (!hitWall) {
    s.wall = 0; s.wallCooldown = 0.3;
    if (s.attached) {
      // hauled over the lip: the line lets go and flings the player onto (or across) the roof
      const f = 0.5 * up + 3;
      release(s, false);
      s.vx = -s.wnx * f; s.vz = -s.wnz * f; s.vy = 0.3 * up + 2.5;
    } else {
      // over the lip: hop onto the roof
      s.vx = -s.wnx * 3.5; s.vz = -s.wnz * 3.5; s.vy = 2.5;
    }
  } else if (wishX * s.wnx + wishZ * s.wnz > 0.5 && !s.attached) {
    // steering away lets go
    s.wall = 0; s.wallCooldown = T.WALL_COOLDOWN;
    s.vx = s.wnx * 2; s.vz = s.wnz * 2; s.vy = 0;
  } else if (!s.attached && s.climbed >= T.CLIMB_MAX) {
    s.wall = 0; s.wallCooldown = T.WALL_COOLDOWN;
    s.vx = s.wnx * 1.5; s.vz = s.wnz * 1.5; s.vy = 0;
  } else if (s.attached && s.y + T.HAND > s.ay + 0.6 && s.wallTop > s.ay + 0.5) {
    // the wall is taller than the anchor: nothing more to gain from this line
    release(s, false);
    s.wall = 0; s.wallCooldown = T.WALL_COOLDOWN;
    s.vx = s.wnx * 1.5; s.vz = s.wnz * 1.5; s.vy = 0;
  }
  if (s.attached) {
    const dx = s.x - s.ax, dy = s.y + T.HAND - s.ay, dz = s.z - s.az;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    s.ropeLen = d < T.MIN_LEN ? T.MIN_LEN : d;
    s.taut = false;
  }
  guard(s, world, px, py, pz);
}

// ------------------------------------------------------------------ step

function step(s: TraversalState, input: TraversalInput, world: TraversalWorld, dtIn: number): void {
  let dt = dtIn;
  if (!(dt > 0)) dt = 0;
  if (dt > T.MAX_DT) dt = T.MAX_DT;
  if (dt === 0) return; // nothing happens, and a button press seen now is still a press on the next real step
  const jumpHeld = !!input.jump, grappleHeld = !!input.grapple;
  const jumpPressed = jumpHeld && !s.prevJump, grapplePressed = grappleHeld && !s.prevGrapple;
  s.prevJump = jumpHeld; s.prevGrapple = grappleHeld;
  const bx = s.x, by = s.y, bz = s.z;
  unstick(s, world);
  s.time += dt;
  if (s.grappleCooldown > 0) s.grappleCooldown -= dt;
  if (s.wallCooldown > 0) s.wallCooldown -= dt;
  if (s.impactCool > 0) s.impactCool -= dt;
  if (s.coyoteT > 0) s.coyoteT -= dt;
  if (s.jumpBufT > 0) s.jumpBufT -= dt;
  if (s.attached) s.attachAge += dt;

  // ---- wish velocity (camera relative, as the plain controller) ----
  let mx = fin(input.moveX), my = fin(input.moveY);
  const mag0 = Math.hypot(mx, my);
  if (mag0 > 1) { mx /= mag0; my /= mag0; }
  wishMag = mag0 > 1 ? 1 : mag0;
  const camYaw = fin(input.camYaw);
  const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
  // sprinting is unlimited: running whenever the run input is held with a move direction
  const running = !!input.run && wishMag > 0.05;
  topSpeed = running ? T.RUN_SPEED : T.WALK_SPEED;
  wishX = -sin * my + cos * mx; wishZ = -cos * my - sin * mx;
  wantX = wishX * topSpeed; wantZ = wishZ * topSpeed;

  // ---- grapple button ----
  if (grapplePressed) { s.armed = true; s.armT = 0; }
  else if (!grappleHeld) s.armed = false;
  else if (s.armed) s.armT += dt;
  // (a zip runs to its end once started — a tap is enough; jump cancels it)
  if (s.attached && !grappleHeld && !s.zip) release(s, false);
  else if (s.armed && !s.attached && s.grappleCooldown <= 0) {
    const id = traversalDebug.legacyAim ? pickAnchor(s, input, world) : pickSwingAnchor(s, input, world);
    if (id >= 0) {
      attachTo(s, world, id); s.armed = false;
      // no clear arc on this anchor (its swing ends in the facade): zip to the roof edge instead
      if (!traversalDebug.legacyAim && lastPick.blocked) startZip(s);
    }
    else s.grappleCooldown = T.RETRY_INTERVAL; // nothing in reach yet: look again shortly while the button is held
  }

  // ---- jump button ----
  // (a press up to JUMP_BUFFER before touching down is performed on landing; up to COYOTE_TIME after walking
  // off a ledge it still counts; letting go early shortens the jump)
  if (jumpPressed || (s.jumpBufT > 0 && s.grounded)) {
    if (s.wall === 1) {
      const tx = -s.wnz, tz = s.wnx;
      s.vx = tx * s.wallSpeed + s.wnx * T.WALL_JUMP_OUT; s.vz = tz * s.wallSpeed + s.wnz * T.WALL_JUMP_OUT;
      s.vy = T.WALL_JUMP_UP; s.wall = 0; s.wallCooldown = 0.25; s.launched = true; s.jumpSeq++; s.jumpKind = 1;
    } else if (s.wall === 2) {
      s.vx = s.wnx * T.WALL_JUMP_OUT; s.vz = s.wnz * T.WALL_JUMP_OUT;
      s.vy = T.WALL_JUMP_UP; s.wall = 0; s.wallCooldown = T.WALL_COOLDOWN; s.launched = true; s.jumpSeq++; s.jumpKind = 1;
    } else if (s.grounded || (s.coyoteT > 0 && !s.attached)) {
      s.vy = T.JUMP_SPEED; leaveGround(s); s.rollT = 0; s.climbed = 0; s.jumpSeq++; s.jumpKind = 0;
      s.jumpBufT = 0; s.jumpCut = true;
    } else if (s.attached) {
      release(s, true);
    } else if (jumpPressed) s.jumpBufT = T.JUMP_BUFFER;
  }
  if (s.jumpCut) {
    if (s.grounded || s.attached || s.wall !== 0 || s.vy <= T.JUMP_CUT_MIN) s.jumpCut = false;
    else if (!jumpHeld) { s.vy *= T.JUMP_CUT; s.jumpCut = false; }
  }

  // ---- rope length target (automatic shortening + manual reel + stuck assist) ----
  if (s.attached) {
    const reel = fin(input.reel);
    payingOut = reel > 0;
    if (reel !== 0 && !s.grounded) {
      s.ropeLen = Math.min(T.RANGE + 4, Math.max(T.MIN_LEN, s.ropeLen + (reel > 0 ? T.REEL_OUT_SPEED : -T.MANUAL_REEL_SPEED) * Math.min(1, Math.abs(reel)) * dt));
    }
    ropeTarget = s.stallT > 0.3 ? T.MIN_LEN : Math.min(s.ropeLen, clearLength(s, world));
  }

  // ---- sub-steps ----
  const speed = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
  let n = Math.max(1, Math.ceil(dt / T.MAX_SUBSTEP - 1e-9), Math.ceil(((speed < T.MAX_SPEED ? speed : T.MAX_SPEED) + 12) * dt / T.MAX_MOVE));
  if (n > 24) n = 24;
  const h = dt / n;
  stepWallContact = false;
  for (let i = 0; i < n; i++) {
    if (s.grounded) groundStep(s, world, h);
    else if (s.wall === 1) wallRunStep(s, world, h);
    else if (s.wall === 2) climbStep(s, world, h);
    else if (s.attached && s.zip) zipStep(s, world, h);
    else airStep(s, world, h);
    // zone edge: soft push back (the hard stop is part of collide())
    const b = world.bounds, M = T.BOUNDS_MARGIN;
    if (s.x < b.minX + M) s.vx += T.BOUNDS_PUSH * ((b.minX + M - s.x) / M) * h;
    else if (s.x > b.maxX - M) s.vx -= T.BOUNDS_PUSH * ((s.x - (b.maxX - M)) / M) * h;
    if (s.z < b.minZ + M) s.vz += T.BOUNDS_PUSH * ((b.minZ + M - s.z) / M) * h;
    else if (s.z > b.maxZ - M) s.vz -= T.BOUNDS_PUSH * ((s.z - (b.maxZ - M)) / M) * h;
    // speed cap
    const sp2 = s.vx * s.vx + s.vy * s.vy + s.vz * s.vz;
    if (sp2 > T.MAX_SPEED * T.MAX_SPEED) { const k = T.MAX_SPEED / Math.sqrt(sp2); s.vx *= k; s.vy *= k; s.vz *= k; }
  }

  // ---- line state ----
  if (s.attached) {
    const sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
    if (!s.grounded && stepWallContact && sp < 4) s.stallT += dt;
    else if (s.stallT > 0) s.stallT = Math.max(0, s.stallT - dt * 2);
    if (lineClear(world, s.x, s.y + T.HAND, s.z, s.ax, s.ay, s.az)) s.blockedT = Math.max(0, s.blockedT - dt);
    else s.blockedT += dt;
    const dx = s.x - s.ax, dy = s.y + T.HAND - s.ay, dz = s.z - s.az;
    if (s.blockedT > T.BLOCK_TIME || dx * dx + dy * dy + dz * dz > (T.MAX_LEN + 2) * (T.MAX_LEN + 2)) release(s, false);
  }

  // ---- facing ----
  const hs = Math.hypot(s.vx, s.vz);
  if (s.wall === 2) s.yaw += wrapAngle(Math.atan2(s.wnx, s.wnz) - s.yaw) * damp(14, dt);
  else if (s.grounded && s.rollT <= 0) {
    if (wishMag > 0.05) s.yaw += wrapAngle(Math.atan2(-wantX, -wantZ) - s.yaw) * damp(12, dt);
  } else if (hs > 2) s.yaw += wrapAngle(Math.atan2(-s.vx, -s.vz) - s.yaw) * damp(10, dt);
  else if (wishMag > 0.05) s.yaw += wrapAngle(Math.atan2(-wantX, -wantZ) - s.yaw) * damp(12, dt);
  s.yaw = wrapAngle(s.yaw);

  // ---- never NaN ----
  if (!(isFinite(s.x) && isFinite(s.y) && isFinite(s.z) && isFinite(s.vx) && isFinite(s.vy) && isFinite(s.vz) && isFinite(s.yaw) && isFinite(s.ropeLen))) {
    s.x = fin(bx); s.y = fin(by); s.z = fin(bz); s.vx = 0; s.vy = 0; s.vz = 0;
    s.yaw = fin(s.yaw); s.ropeLen = T.MIN_LEN;
    s.attached = false; s.anchorId = -1; s.taut = false; s.wall = 0;
    traversalDebug.nanResets++;
  }
}

// ------------------------------------------------------------------ anchor choice: predicted swing arc

const arcSim = createState(), arcIn = createInput();
const arcDir = new Float64Array(2);
let arcS: TraversalState, arcI: TraversalInput, arcW: TraversalWorld;
const ARC_DT = 1 / 20, ARC_STEPS = 30;
const arcIds = new Int32Array(16), arcScores = new Float64Array(16), arcBlocked: boolean[] = new Array<boolean>(16).fill(false);
let arcN = 0;

/**
 * Score of the swing an anchor would give (added to the aim-assist score by pickAnchor): the swing is simulated
 * with the real step function for up to 1.5 s, holding the current input. A clear arc that carries the player
 * along the intended heading and ends in a rising release scores up to about +3.5; an arc that runs into a
 * wall (the facade under a roof-edge anchor, typically), drags over the ground, lets the line snap or swings
 * back scores down to about -3.5. Pure: works on a scratch copy of the state.
 */
function arcScore(id: number): number {
  const sim = copyState(arcSim, arcS), inp = arcIn, world = arcW;
  inp.moveX = arcI.moveX; inp.moveY = arcI.moveY; inp.camYaw = arcI.camYaw; inp.camPitch = arcI.camPitch; inp.run = arcI.run;
  inp.jump = false; inp.grapple = true; inp.reel = 0;
  sim.prevGrapple = true; sim.prevJump = false; sim.armed = false; sim.jumpBufT = 0; sim.coyoteT = 0;
  const r0 = traversalDebug.reverts, n0 = traversalDebug.nanResets, u0 = traversalDebug.unsticks;
  attachTo(sim, world, id);
  intentDir(arcS, arcI, arcDir);
  const hx = arcDir[0], hz = arcDir[1], x0 = sim.x, z0 = sim.z, impact0 = sim.impactSeq;
  let score = 0, done = false, blocked = false;
  for (let i = 0; i < ARC_STEPS; i++) {
    step(sim, inp, world, ARC_DT);
    if (sim.impactSeq !== impact0 || sim.wall !== 0 || traversalDebug.reverts !== r0) { score -= 2.4 - 0.8 * (i / ARC_STEPS); done = true; blocked = true; break; } // into a wall: this anchor is a zip, not a swing
    if (!sim.attached) { score -= 1.5; done = true; break; }              // the line was cut by a solid / overstretched
    if (sim.grounded && i > 4) { score -= 1.2; done = true; break; }       // dragged over the ground
    const fwd = sim.vx * hx + sim.vz * hz;
    if (sim.vy > 0 && fwd > 3 && (sim.x - sim.ax) * hx + (sim.z - sim.az) * hz > 0) {
      const sp = Math.sqrt(sim.vx * sim.vx + sim.vy * sim.vy + sim.vz * sim.vz);
      if (sim.vy > 0.43 * sp) {
        // rising in front of the anchor at a launch angle: this is where the player lets go
        score += 0.6 + Math.min(0.8, Math.max(0, (sp - 12) * 0.04));
        const t = 0.6, mid = T.HEIGHT * 0.5;
        if (segmentBlocked(world, sim.x, sim.y + mid, sim.z, sim.x + sim.vx * t, sim.y + mid + sim.vy * t - 0.5 * T.GRAVITY * t * t, sim.z + sim.vz * t)) score -= 1.2;
        done = true; break;
      }
    }
    if (i > 8 && fwd < -2) { score -= 1.5; done = true; break; }           // swings back the way we came
  }
  if (!done) score -= 0.8; // still dangling after 1.5 s
  const progress = (sim.x - x0) * hx + (sim.z - z0) * hz;
  score += progress < -16 ? -1 : progress > 36 ? 2.2 : progress * 0.06;
  traversalDebug.reverts = r0; traversalDebug.nanResets = n0; traversalDebug.unsticks = u0;
  if (arcN < arcIds.length) { arcIds[arcN] = id; arcScores[arcN] = score; arcBlocked[arcN] = blocked; arcN++; }
  return score;
}

/**
 * The anchor the swing button takes: the aim-assist candidates (aim.ts pickAnchor) re-ranked by the arc each
 * would give (arcScore above). Use this for a reticle preview as well; -1 when nothing suitable is in reach.
 */
export function pickSwingAnchor(s: TraversalState, input: TraversalInput, world: TraversalWorld): number {
  const ps = arcS, pi = arcI, pw = arcW; // (re-entrant: the predictor steps the simulation)
  arcS = s; arcI = input; arcW = world; arcN = 0;
  const id = pickAnchor(s, input, world, arcScore);
  arcS = ps; arcI = pi; arcW = pw;
  lastPick.id = id; lastPick.arc = 0; lastPick.blocked = false;
  for (let i = 0; i < arcN; i++) if (arcIds[i] === id) { lastPick.arc = arcScores[i]; lastPick.blocked = arcBlocked[i]; }
  return id;
}
