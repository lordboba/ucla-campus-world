// Pure presentation helpers derived from the traversal state: animation name, pose hints for the avatar and
// camera suggestions (fov kick, look-ahead, boom length). No three.js.
import type { TraversalAnim } from '../../../shared/protocol-ext.ts';
import { TRAVERSAL as T } from './types.ts';
import type { TraversalState } from './types.ts';

export type TraversalAnimName = 'idle' | 'walk' | 'run' | TraversalAnim;

/** Animation name for the avatar / PlayerState.anim (extended with the traversal names of shared/protocol-ext.ts). */
export function traversalAnim(s: TraversalState): TraversalAnimName {
  if (s.grounded) {
    if (s.rollT > 0) return 'roll';
    const hs = Math.hypot(s.vx, s.vz);
    return hs < 0.4 ? 'idle' : hs > T.WALK_SPEED + 1 ? 'run' : 'walk';
  }
  if (s.wall === 1) return 'wallrun';
  if (s.wall === 2) return 'climb';
  if (s.attached) return 'swing';
  return 'fall';
}

export interface PoseHint {
  anim: TraversalAnimName;
  /** Forward lean of the whole body (rad, + = leaning forward / head first). */
  lean: number;
  /** Sideways bank (rad, + = right side down) for wall-runs and curved swings. */
  bank: number;
  /** Forward somersault angle (rad) during the landing roll, 0 otherwise. */
  spin: number;
  /** 0..1: how far the leading arm reaches up the line. */
  armRaise: number;
  /** 0..1: legs tucked (rising) to extended (falling / kicking through the bottom of a swing). */
  legExtend: number;
  /** World position of the hand holding the line (where GrappleLineRenderer starts the line). */
  handX: number; handY: number; handZ: number;
}

export function createPoseHint(): PoseHint {
  return { anim: 'idle', lean: 0, bank: 0, spin: 0, armRaise: 0, legExtend: 0.5, handX: 0, handY: 0, handZ: 0 };
}

/** Fill `out` with pose hints for the avatar. Original, procedural: body follows the rope, tucks on the way up. */
export function poseHint(s: TraversalState, out: PoseHint): PoseHint {
  const anim = traversalAnim(s);
  out.anim = anim; out.lean = 0; out.bank = 0; out.spin = 0; out.armRaise = 0; out.legExtend = 0.5;
  const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
  const hs = Math.hypot(s.vx, s.vz);
  out.handX = s.x + fx * 0.25; out.handY = s.y + T.HAND; out.handZ = s.z + fz * 0.25;
  if (anim === 'swing') {
    // lean with the rope: hanging behind the anchor leans back, past it leans forward
    const rx = s.ax - s.x, ry = s.ay - (s.y + T.HAND), rz = s.az - s.z;
    const along = rx * fx + rz * fz, side = rx * fz - rz * fx;
    const up = ry > 0.5 ? ry : 0.5;
    out.lean = clamp(Math.atan2(along, up) * 0.8, -1.1, 1.1);
    out.bank = clamp(Math.atan2(side, up) * 0.6, -0.7, 0.7);
    out.armRaise = 1;
    out.legExtend = clamp(0.5 - s.vy / 30, 0, 1);
    out.handX = s.x; out.handY = s.y + T.HAND + 0.45; out.handZ = s.z;
  } else if (anim === 'fall') {
    out.lean = clamp(hs / 40, 0, 0.6) - clamp(s.vy / 40, -0.4, 0.4);
    out.armRaise = clamp(-s.vy / 25, 0, 0.6);
    out.legExtend = clamp(0.5 - s.vy / 20, 0, 1);
  } else if (anim === 'wallrun') {
    // lean away from the wall; sign tells which side the wall is on
    const side = s.wnx * fz - s.wnz * fx;
    out.bank = side > 0 ? 0.45 : -0.45;
    out.lean = 0.25;
  } else if (anim === 'climb') {
    out.armRaise = 0.5 + 0.5 * Math.sin(s.wallT * 14);
    out.lean = -0.1;
  } else if (anim === 'roll') {
    out.spin = (1 - clamp(s.rollT / T.ROLL_TIME, 0, 1)) * Math.PI * 2;
    out.legExtend = 0;
  } else if (anim === 'run') {
    out.lean = 0.12;
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Field of view (degrees) widened with speed: +0 below run speed, up to +16 degrees at top speed. */
export function suggestFov(baseFov: number, speed: number): number {
  return baseFov + 16 * smooth(T.RUN_SPEED, T.MAX_SPEED - 4, speed);
}

/** Orbit boom length: pulls back up to 45 % at speed and a little more while a line is attached. */
export function suggestCamDist(baseDist: number, speed: number, attached: boolean): number {
  return baseDist * (1 + 0.45 * smooth(T.RUN_SPEED, T.MAX_SPEED - 4, speed) + (attached ? 0.12 : 0));
}

/**
 * Offset (metres) to add to the camera look-at target so the view leads the motion: up to 5 m ahead
 * horizontally (never more than 30 % of the current boom length `camDist`, so the player stays in frame when
 * the camera is squeezed in), slightly up when rising and down when dropping. Writes [x, y, z] into out.
 */
export function suggestLookAhead(s: TraversalState, out: [number, number, number] | Float32Array | Float64Array, camDist = 17): typeof out {
  const hs = Math.hypot(s.vx, s.vz);
  const lim = Math.max(0, Math.min(5, camDist * 0.3)), vs = lim / 5;
  if (s.grounded && s.rollT <= 0 || hs < 1e-3) { out[0] = 0; out[1] = 0; out[2] = 0; if (!s.grounded) out[1] = clamp(s.vy * 0.08, -2.5, 1.5) * vs; return out; }
  const k = Math.min(lim, hs * 0.16) / hs;
  out[0] = s.vx * k; out[1] = clamp(s.vy * 0.08, -2.5, 1.5) * vs; out[2] = s.vz * k;
  return out;
}

/** 0..1 intensity for speed lines / wind audio. */
export function speedFx(speed: number): number {
  return smooth(T.RUN_SPEED + 2, T.MAX_SPEED - 2, speed);
}
