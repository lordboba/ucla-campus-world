// Spawn framing (pure): pick the initial orbit-camera yaw/pitch so that the first thing a new
// player sees is the Bruin Bear statue AND something delightful behind it (Bruin Walk running up
// to Royce's towers, Pauley Pavilion ...), whatever the aspect ratio.

import type { XZ } from '../../../shared/types.ts';

export interface SpawnLandmark {
  name: string;
  x: number; z: number;
  /** Height of the thing in metres (towers want the camera to tilt up a little). */
  height?: number;
  /** How much we want it in the shot (default 1). */
  weight?: number;
}
export interface SpawnShotOptions {
  /** Vertical field of view in degrees (game camera: 60) and viewport aspect (width / height). */
  vFovDeg?: number; aspect?: number;
  /** Orbit distance of the camera behind the player (game default 7). */
  camDist?: number;
  /** Share of the half-FOV that counts as "comfortably in frame" (default 0.8). */
  margin?: number;
}
export interface SpawnShot {
  /** PlayerController.camYaw: 0 looks north (-z), +PI/2 looks west. */
  yaw: number;
  /** PlayerController.camPitch: > 0 looks down from above. */
  pitch: number;
  /** Names of the landmarks inside the frame, primary first. */
  inView: string[];
}

const wrap = (a: number): number => { let d = a % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2; return d; };
/** Camera yaw that looks from (fx, fz) towards (tx, tz). */
export function yawTowards(fx: number, fz: number, tx: number, tz: number): number { return Math.atan2(-(tx - fx), -(tz - fz)); }
export function horizontalFov(vFovDeg: number, aspect: number): number { return 2 * Math.atan(Math.tan((vFovDeg * Math.PI) / 360) * aspect); }

/**
 * landmarks[0] is the primary subject (the Bruin Bear): it is always in frame. Among the others the
 * heaviest one that fits in the same frame is added and the camera looks between the two; when
 * nothing fits (portrait phones) the primary is framed off-centre towards the best other landmark.
 */
export function spawnShot(spawn: XZ, landmarks: readonly SpawnLandmark[], o: SpawnShotOptions = {}): SpawnShot {
  // a canvas that has no size yet reports aspect NaN / 0: never let that reach the camera
  const aspect = o.aspect !== undefined && o.aspect > 0 && o.aspect < Infinity ? o.aspect : 16 / 9;
  const hFov = horizontalFov(o.vFovDeg ?? 60, aspect), half = (hFov / 2) * (o.margin ?? 0.8), camDist = o.camDist ?? 7;
  if (!landmarks.length || !Number.isFinite(spawn[0]) || !Number.isFinite(spawn[1]) || !Number.isFinite(landmarks[0].x) || !Number.isFinite(landmarks[0].z)) return { yaw: 0, pitch: 0.2, inView: [] };
  const sx = spawn[0], sz = spawn[1], prim = landmarks[0];
  let yaw = yawTowards(sx, sz, prim.x, prim.z), pitch = 0.22, best: SpawnLandmark | null = null;
  // two passes: the camera sits behind the player, so bearings are re-measured from the camera
  for (let pass = 0; pass < 3; pass++) {
    const cx = sx + Math.sin(yaw) * camDist * Math.cos(pitch), cz = sz + Math.cos(yaw) * camDist * Math.cos(pitch);
    const b0 = yawTowards(cx, cz, prim.x, prim.z);
    let bestScore = -Infinity; best = null;
    for (let i = 1; i < landmarks.length; i++) {
      const l = landmarks[i], sep = Math.abs(wrap(yawTowards(cx, cz, l.x, l.z) - b0));
      if (sep > half * 2) continue;
      const score = (l.weight ?? 1) - sep * 0.15;
      if (score > bestScore) { bestScore = score; best = l; }
    }
    if (best) {
      yaw = wrap(b0 + wrap(yawTowards(cx, cz, best.x, best.z) - b0) / 2);
      const d = Math.hypot(best.x - sx, best.z - sz);
      pitch = Math.min(0.3, Math.max(0.06, 0.26 - Math.atan2(best.height ?? 0, d) * 0.9));
    } else {
      // nothing else fits: put the primary a third of the way across, leaning towards the heaviest other landmark
      let lean: SpawnLandmark | null = null;
      for (let i = 1; i < landmarks.length; i++) if (!lean || (landmarks[i].weight ?? 1) > (lean.weight ?? 1)) lean = landmarks[i];
      const dir = lean ? Math.sign(wrap(yawTowards(cx, cz, lean.x, lean.z) - b0)) || 1 : 0;
      yaw = wrap(b0 + dir * half * 0.45);
      pitch = 0.22;
    }
  }
  const cx = sx + Math.sin(yaw) * camDist * Math.cos(pitch), cz = sz + Math.cos(yaw) * camDist * Math.cos(pitch);
  const inView = landmarks.filter((l) => Math.abs(wrap(yawTowards(cx, cz, l.x, l.z) - yaw)) <= hFov / 2).map((l) => l.name);
  if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return { yaw: 0, pitch: 0.2, inView: [] };
  return { yaw, pitch, inView };
}
