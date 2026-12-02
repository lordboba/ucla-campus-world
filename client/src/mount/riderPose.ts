// Rider pose: the base avatar (player/avatar.ts) astride the bear — legs spread round its barrel, knees bent, hands
// forward on the scruff, leaning into speed. Built on the social module's Pose channels and applied with its rig
// helper (social/rig.ts applyPose: no avatar.ts changes). Pure data except for the three.js rig it is applied to.
import { createPose, setNeutral, type Pose } from '../social/pose.ts';
import { applyPose, type AvatarRig } from '../social/rig.ts';

export interface RiderCue {
  /** 0..1 share of top speed. */
  speed: number;
  /** In the air (pounce): knees grip, arms lift a little. */
  air: boolean;
  /** Dashing: deep forward crouch, one fist up. */
  dash: boolean;
  /** Skidding: lean back. */
  skid: boolean;
  /** Body lean into the turn (rad, + = right side down) — the rider counter-leans a little less than the bear. */
  lean: number;
  /** Gallop bob 0..1 (sin of the gait), seconds for idle sway. */
  bob: number; time: number;
}

/** Fill `out` with the riding pose for a cue. */
export function riderPose(out: Pose, c: RiderCue): Pose {
  setNeutral(out);
  const v = Math.min(1, Math.max(0, c.speed));
  // legs round the barrel: thighs forward-down and spread, shins back along the flanks
  out.legLX = 0.75; out.legRX = 0.75;
  out.legLZ = -0.42; out.legRZ = 0.42;
  out.kneeL = -1.05; out.kneeR = -1.05;
  if (c.air) { out.kneeL -= 0.35; out.kneeR -= 0.35; out.legLZ -= 0.06; out.legRZ += 0.06; }
  // torso: lean forward with speed, back when skidding, bobbing with the gait
  out.bodyRX = -(0.12 + 0.38 * v) + (c.skid ? 0.35 : 0) - (c.dash ? 0.2 : 0) + c.bob * 0.05 * v;
  out.bodyRZ = -c.lean * 0.5;
  out.headRX = 0.1 + 0.3 * v - (c.skid ? 0.2 : 0); // keep looking ahead while leaning
  // hands forward on the scruff
  out.armLX = 0.95 + 0.25 * v; out.armRX = 0.95 + 0.25 * v;
  out.armLZ = -0.12; out.armRZ = 0.12;
  out.elbowL = 0.55; out.elbowR = 0.55;
  if (c.dash) { out.armRX = 2.9; out.elbowR = 0.3; out.armRZ = 0.25; } // fist up: charge!
  else if (c.air) { out.armLX += 0.35; out.armRX += 0.35; }
  if (!c.dash && v < 0.05) out.headRY = Math.sin(c.time * 0.5) * 0.35; // idle: look around
  return out;
}

/**
 * Where the rider's feet origin goes relative to the bear's feet (m): the avatar's hips are 0.88 m above its origin,
 * so the origin sits that much below the saddle; the spread legs hang down the flanks.
 */
export const RIDER_HIP = 0.88;

const NEUTRAL = createPose();
/**
 * Hand the avatar back after a ride. applyPose writes some channels absolutely (legs spread, body roll, head turn)
 * and the base animation never touches them, so without this an instant dismount (swing line, door, bus, activity)
 * left the avatar straddling an invisible bear. Weight 0 zeroes those channels and leaves the rest to the animation.
 */
export function releaseRiderPose(rig: AvatarRig): void { applyPose(rig, NEUTRAL, 0); }
