// Avatar pose = a flat set of joint channels (radians / metres) matching the base avatar's rig
// (player/avatar.ts): body group, head, two-segment arms and legs. Pure data; rig.ts applies it to three.js objects.
//
// Conventions (model faces -z):
//   arm*/leg* X  > 0 swings the limb forward;  arm*Z: right arm outwards is +, left arm outwards is - ;
//   elbow* > 0 bends the forearm forward/up;   knee* < 0 bends the shin back;
//   bodyRX < 0 leans forward;  headRX < 0 looks down;  bodyY/bodyZ in metres (bodyZ > 0 = backwards).

export interface Pose {
  bodyY: number; bodyZ: number; bodyRX: number; bodyRY: number; bodyRZ: number;
  headRX: number; headRY: number; headRZ: number;
  armLX: number; armLY: number; armLZ: number; elbowL: number;
  armRX: number; armRY: number; armRZ: number; elbowR: number;
  legLX: number; legLZ: number; kneeL: number;
  legRX: number; legRZ: number; kneeR: number;
}

export const POSE_KEYS = ['bodyY', 'bodyZ', 'bodyRX', 'bodyRY', 'bodyRZ', 'headRX', 'headRY', 'headRZ',
  'armLX', 'armLY', 'armLZ', 'elbowL', 'armRX', 'armRY', 'armRZ', 'elbowR', 'legLX', 'legLZ', 'kneeL', 'legRX', 'legRZ', 'kneeR'] as const satisfies readonly (keyof Pose)[];

/** Relaxed standing pose (what the base avatar shows when idle). */
export function setNeutral(p: Pose): Pose {
  p.bodyY = 0; p.bodyZ = 0; p.bodyRX = 0; p.bodyRY = 0; p.bodyRZ = 0;
  p.headRX = 0; p.headRY = 0; p.headRZ = 0;
  p.armLX = 0; p.armLY = 0; p.armLZ = -0.06; p.elbowL = 0.08;
  p.armRX = 0; p.armRY = 0; p.armRZ = 0.06; p.elbowR = 0.08;
  p.legLX = 0; p.legLZ = 0; p.kneeL = 0; p.legRX = 0; p.legRZ = 0; p.kneeR = 0;
  return p;
}

export function createPose(): Pose { return setNeutral({} as Pose); }

export function copyPose(src: Pose, out: Pose): Pose { for (const k of POSE_KEYS) out[k] = src[k]; return out; }

/** out = a + (b - a) * w, channel by channel (out may alias a or b). */
export function lerpPose(a: Pose, b: Pose, w: number, out: Pose): Pose {
  for (const k of POSE_KEYS) out[k] = a[k] + (b[k] - a[k]) * w;
  return out;
}

export function poseIsFinite(p: Pose): boolean { for (const k of POSE_KEYS) if (!Number.isFinite(p[k])) return false; return true; }

export const HIP_HEIGHT = 0.88;
const THIGH = 0.44;

/** Bend both knees by `k` radians keeping the feet under the hips (lowers the body accordingly). */
export function squat(p: Pose, k: number): void {
  p.legLX += k; p.legRX += k; p.kneeL -= 2 * k; p.kneeR -= 2 * k;
  p.bodyY -= 2 * THIGH * (1 - Math.cos(k));
}

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (v: number): number => { const x = clamp01(v); return x * x * (3 - 2 * x); };
/** 0 -> 1 over [a, b] (smoothstep). */
export const ramp = (t: number, a: number, b: number): number => smooth((t - a) / (b - a));
/** 1 inside [a, b], with smooth edges of width e. */
export const windowed = (t: number, a: number, b: number, e: number): number => ramp(t, a, a + e) * (1 - ramp(t, b - e, b));
