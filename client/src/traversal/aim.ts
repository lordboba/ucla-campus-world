// Aim-assist: choose the grapple anchor for a fire request. Pure and allocation-free.
// The player rarely aims precisely (third-person orbit camera, touch): the pick favours anchors that are
// ahead of where the player wants to go and well above them, at a comfortable swing distance, with a clear line.
import { segmentBlocked } from './geom.ts';
import { TRAVERSAL as T } from './types.ts';
import type { TraversalInput, TraversalState, TraversalWorld } from './types.ts';

const cand: number[] = [];
const scores: number[] = [];

/** Horizontal heading the player intends to travel (unit vector written to out[0], out[1]). */
export function intentDir(s: TraversalState, input: TraversalInput, out: Float64Array | number[]): void {
  const sin = Math.sin(input.camYaw), cos = Math.cos(input.camYaw);
  // camera forward on the ground plane
  let dx = -sin * 0.5, dz = -cos * 0.5;
  const mx = input.moveX, my = input.moveY, mag = Math.hypot(mx, my);
  if (mag > 0.2) {
    dx += (-sin * my + cos * mx) / mag;
    dz += (-cos * my - sin * mx) / mag;
  }
  const hs = Math.hypot(s.vx, s.vz);
  if (hs > 4) {
    const w = 0.5 * Math.min(1, hs / 15);
    dx += (s.vx / hs) * w; dz += (s.vz / hs) * w;
  }
  const l = Math.hypot(dx, dz);
  if (l > 1e-6) { out[0] = dx / l; out[1] = dz / l; } else { out[0] = -sin; out[1] = -cos; }
}

const dir = new Float64Array(2);

/**
 * Best anchor for the current state and input, or -1 when nothing suitable is in range.
 * Scoring (higher is better): heading agreement, elevation near the preferred angle (the camera pitch shifts it),
 * distance near 26 m, anchor kind (landmark > roof corner > roof edge > tree) and, when a precise aim ray is
 * given, closeness to that ray. Candidates are then tested for a clear line of sight in score order.
 *
 * `arc` (optional; step.ts pickSwingAnchor passes its swing predictor) scores the ARC an anchor would give:
 * the best few candidates are each simulated and the result (a clear arc along the travel direction is
 * rewarded, an arc into the facade / the ground / back the way we came is punished) is added to the score.
 */
export function pickAnchor(s: TraversalState, input: TraversalInput, world: TraversalWorld, arc?: (anchorId: number) => number): number {
  intentDir(s, input, dir);
  const hx = dir[0], hz = dir[1];
  // lead the query a little so fast players grab anchors ahead of them
  const lead = 0.2;
  const px = s.x + s.vx * lead, py = s.y + T.HAND, pz = s.z + s.vz * lead;
  const prefEl = Math.min(1.35, Math.max(0.4, 0.95 - 0.6 * (input.camPitch || 0)));
  const hasAim = input.aimX !== 0 || input.aimY !== 0 || input.aimZ !== 0;
  const n = world.queryAnchors(s.x, s.z, T.RANGE, cand);
  const anchors = world.anchors;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const a = anchors[cand[i]];
    // range is measured from the real position; preference from the led position
    const rx = a.x - s.x, ry = a.y - (s.y + T.HAND), rz = a.z - s.z;
    const rd = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (rd > T.RANGE || rd < T.MIN_ANCHOR_DIST || ry < T.MIN_ANCHOR_RISE) continue;
    const dx = a.x - px, dy = a.y - py, dz = a.z - pz;
    const hd = Math.hypot(dx, dz);
    const cosA = hd > 0.5 ? (dx * hx + dz * hz) / hd : 0.6;
    const el = Math.atan2(dy, hd);
    const de = (el - prefEl) / 0.6;
    let score = 1.7 * cosA + Math.max(-1, 1 - de * de) + (1 - Math.abs(rd - 26) / 26);
    // sideways: last resort only; behind: never (steeply overhead is always fine)
    if (cosA < 0.05 && hd > 3 && hd > 0.6 * dy) {
      if (cosA < -0.3) continue;
      score -= 2.5;
    }
    score += a.kind === 'landmark' ? 0.5 : a.kind === 'corner' ? 0.25 : a.kind === 'edge' ? 0.1 : -0.25;
    if (hasAim) {
      const c = (rx * input.aimX + ry * input.aimY + rz * input.aimZ) / rd;
      if (c > 0.94) score += 3 * (c - 0.94) / 0.06; // within ~20 degrees of the crosshair
    }
    cand[count] = cand[i]; scores[count] = score; count++;
  }
  // Walk the candidates in score order; among those with a clear line prefer anchors the swing can actually
  // pass under. Stops as soon as no remaining candidate can beat the best one found.
  const sy = s.y + T.HAND;
  let best = -1, bestScore = -Infinity, arcTries = 0;
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    // (with an arc score a lower-rated candidate can still win by up to ARC_SPAN)
    let k = -1, top = arc ? bestScore - ARC_SPAN : bestScore;
    for (let i = 0; i < count; i++) if (scores[i] > top) { top = scores[i]; k = i; }
    if (k < 0) break;
    const id = cand[k], a = anchors[id];
    scores[k] = -Infinity;
    if (!lineClear(world, s.x, sy, s.z, a.x, a.y, a.z)) continue;
    let sc = top - (swingBlocked(world, s.x, sy, s.z, a.x, a.y, a.z) ? BLOCKED_PENALTY : 0);
    if (arc) {
      if (arcTries >= MAX_ARC_TRIES) break; // the rest scored lower before the arc test and is not worth simulating
      arcTries++;
      sc += arc(id);
    }
    if (sc > bestScore) { bestScore = sc; best = id; }
  }
  return best;
}

const MAX_TRIES = 32;
/** Candidates simulated per pick, and the largest swing between the best and the worst arc score. */
const MAX_ARC_TRIES = 7;
const ARC_SPAN = 6;
const BLOCKED_PENALTY = 1.0;

/**
 * True when a swing on this anchor would run into a wall: the chord from the player through the point under
 * the anchor to the mirrored point on the far side is obstructed (typical for a roof edge facing the player).
 */
export function swingBlocked(world: TraversalWorld, x: number, y: number, z: number, ax: number, ay: number, az: number): boolean {
  let hx = ax - x, hz = az - z;
  const hd = Math.hypot(hx, hz);
  if (hd < 1) return false;
  hx /= hd; hz /= hd;
  const rd = Math.sqrt(hd * hd + (ay - y) * (ay - y));
  const cy = Math.min(ay - 1.5, Math.max(y + 1, ay - 0.75 * rd));
  const m = hd < 14 ? hd : 14;
  return segmentBlocked(world, x, cy, z, ax + hx * m, cy, az + hz * m);
}

/** Line of sight from the hand to an anchor, stopping short of the anchor (it sits on a roof edge). */
export function lineClear(world: TraversalWorld, x: number, y: number, z: number, ax: number, ay: number, az: number): boolean {
  const dx = ax - x, dy = ay - y, dz = az - z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d < 1.2) return true;
  const k = (d - 0.8) / d;
  return !segmentBlocked(world, x, y, z, x + dx * k, y + dy * k, z + dz * k);
}
