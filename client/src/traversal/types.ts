// Traversal contracts: tuning constants, the simulation state, the input record and the world
// interface the integrator implements. Pure data, no three.js / DOM.
import type { XZ } from '../../../shared/types.ts';

/** Tuning. On-foot numbers are the same as player/controller.ts so plain walking feels identical. */
export const TRAVERSAL = {
  RADIUS: 0.4,
  HEIGHT: 1.8,
  /** Height of the hand / rope attachment above the feet. */
  HAND: 1.2,
  WALK_SPEED: 5,
  RUN_SPEED: 10.5,
  JUMP_SPEED: 6.2,
  GRAVITY: 18,
  /**
   * On-foot response (1/s exponential rates + a constant m/s² part that finishes the approach): a short ramp-up,
   * a crisp stop from a walk, and a little carry when stopping or turning out of a sprint.
   */
  GROUND_ACCEL: 13,
  GROUND_ACCEL_RUN: 9,
  GROUND_STOP: 18,
  GROUND_STOP_RUN: 8,
  GROUND_LINEAR: 6,
  /** Seconds after walking off a ledge during which a jump still counts (coyote time). */
  COYOTE_TIME: 0.12,
  /** A jump pressed this long before touching down is performed on landing (jump buffer). */
  JUMP_BUFFER: 0.12,
  /** Variable jump height: letting go of jump while still rising faster than JUMP_CUT_MIN multiplies vy by JUMP_CUT. */
  JUMP_CUT: 0.45,
  JUMP_CUT_MIN: 1.5,
  AIR_RATE: 3,
  /** Ledges up to this height are stepped onto; also the roof "catch" tolerance. */
  STEP_UP: 0.35,
  /** Walking off a drop larger than this starts a fall. */
  DROP_SNAP: 0.5,
  /** Largest distance moved per collision sub-step (m). */
  MAX_MOVE: 0.3,
  /** Largest sub-step duration (s): rope stays stable from dt 1/30 to 1/120 and beyond. */
  MAX_SUBSTEP: 1 / 120,
  MAX_DT: 0.1,
  /** Hard speed cap (m/s). The server rejects > 60. */
  MAX_SPEED: 38,

  // ---- rope ----
  RANGE: 45,
  MIN_ANCHOR_DIST: 5,
  MIN_ANCHOR_RISE: 3,
  MIN_LEN: 4,
  /** Detach when the taut line is stretched past this (range + slack). */
  MAX_LEN: 54,
  SWING_GRAVITY: 22,
  REEL_SPEED: 10,
  REEL_OUT_SPEED: 7,
  MANUAL_REEL_SPEED: 9,
  PUMP_ACCEL: 6,
  /** Feet clearance the automatic rope shortening aims for under the arc (m). */
  CLEARANCE: 1.3,
  /** Seconds the line may pass through a solid before it snaps off. */
  BLOCK_TIME: 0.35,
  GRAPPLE_COOLDOWN: 0.12,
  /** While the button is held with nothing in reach, the aim-assist retries this often (s). */
  RETRY_INTERVAL: 0.1,
  /**
   * ZIP: when the swing an anchor would give runs into a wall (the facade under a roof-edge anchor, typically),
   * the line does not swing — it reels the player straight to a point ZIP_OVER above the anchor and lets go
   * there, so they clear the roof edge with their speed instead of slamming into the facade and being hauled up.
   */
  ZIP_SPEED_MIN: 17,
  ZIP_SPEED_MAX: 30,
  ZIP_ACCEL: 34,
  ZIP_STEER: 9,
  ZIP_OVER: 0.7,
  /** The zip aims this far outside the roof edge (m), so the body does not scrape up the facade. */
  ZIP_OUT: 0.8,
  ZIP_ARRIVE: 1.3,
  /** Hop given when a line is attached from the ground / when releasing with jump. */
  ATTACH_HOP: 4.5,
  RELEASE_HOP: 3,
  /** Best launch elevation (rad) and tolerance for the well-timed release boost. */
  BOOST_ANGLE: 0.7,
  BOOST_WINDOW: 0.6,
  BOOST_GAIN: 0.12,
  BOOST_LIFT: 1.5,
  BOOST_MIN_SPEED: 8,
  /** The release boost needs a real swing: none before BOOST_MIN_HOLD s on the line, full after a further BOOST_FULL_HOLD s. */
  BOOST_MIN_HOLD: 0.15,
  BOOST_FULL_HOLD: 0.3,

  // ---- air ----
  AIR_ACCEL: 8,
  AIR_DRAG: 0.03,
  /** Glancing mid-air wall hits slide along the wall and keep this share of the energy of the lost normal speed. */
  DEFLECT_KEEP: 0.6,

  // ---- walls ----
  WALLRUN_TIME: 2.0,
  WALLRUN_MIN_SPEED: 5,
  WALLRUN_MAX_SPEED: 16,
  WALLRUN_GRAVITY: 5,
  WALLRUN_LIFT: 2.6,
  WALL_JUMP_UP: 7,
  WALL_JUMP_OUT: 6,
  CLIMB_SPEED: 5,
  /** Climb speed while a line above is hauling the player up the wall. */
  ZIP_CLIMB_SPEED: 12,
  ZIP_CLIMB_MAX: 24,
  CLIMB_MAX: 4.2,
  WALL_COOLDOWN: 0.6,
  WALL_PROBE: 0.3,

  // ---- landing ----
  ROLL_TIME: 0.5,
  ROLL_IMPACT: 10,
  ROLL_KEEP: 0.85,
  ROLL_FRICTION: 0.9,

  // ---- instrumentation ----
  /** A mid-air wall hit that takes more than this much speed (m/s) counts as an impact (state.impactSeq). */
  IMPACT_SPEED: 3,

  // ---- zone edge ----
  BOUNDS_MARGIN: 8,
  BOUNDS_PUSH: 40,
} as const;

/** Wall contact kind: 0 none, 1 wall-run, 2 wall-climb. */
export type WallMode = 0 | 1 | 2;

/** Complete simulation state. Flat numbers/booleans so it can be copied without allocation. */
export interface TraversalState {
  /** Feet position (zone coordinates) and velocity (m/s). */
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** Avatar heading (three.js rotation.y, 0 = north / -z). */
  yaw: number;
  grounded: boolean;
  /** A line is attached to (ax, ay, az) with rest length ropeLen. */
  attached: boolean;
  ax: number; ay: number; az: number;
  ropeLen: number;
  /** Index into world.anchors, -1 when not attached. */
  anchorId: number;
  /** The line is reeling the player straight to the anchor (see TRAVERSAL.ZIP_*) instead of swinging. */
  zip: boolean;
  /** Zip target (x, z): the anchor moved ZIP_OUT away from its wall, towards where the player came from. */
  zipX: number; zipZ: number;
  /** Rope was taut at the end of the previous sub-step. */
  taut: boolean;
  /** Seconds since the line attached (drives the throw animation). */
  attachAge: number;
  /** Accumulated seconds the line has been cutting through a solid. */
  blockedT: number;
  /** Seconds hanging on the line almost without moving (triggers the reel-in assist). */
  stallT: number;
  wall: WallMode;
  /** Outward normal of the wall being run / climbed. */
  wnx: number; wnz: number;
  wallT: number;
  wallSpeed: number;
  wallTop: number;
  climbed: number;
  wallCooldown: number;
  /** > 0 while the landing roll plays. */
  rollT: number;
  /** True after a swing / wall move until the next landing: air control preserves momentum. */
  launched: boolean;
  airT: number;
  grappleCooldown: number;
  prevGrapple: boolean;
  prevJump: boolean;
  /** The swing button was pressed and is still held without a line: keep looking for an anchor. armT = for how long (s). */
  armed: boolean;
  armT: number;
  /** Speed multiplier granted by the last release (1 = none); for HUD / fx. */
  lastBoost: number;
  /** Event counters (increment on attach / release / landing) so renderers and audio can react. */
  attachSeq: number;
  releaseSeq: number;
  landSeq: number;
  /** Coyote time left (s) after walking off a ledge, buffered-jump time left (s), and whether an early release still shortens the jump. */
  coyoteT: number;
  jumpBufT: number;
  jumpCut: boolean;
  /** Jumps taken (ground or wall; jumpKind 0 = ground, 1 = wall) and the vertical speed of the last touch-down (m/s). */
  jumpSeq: number;
  jumpKind: number;
  landImpact: number;
  /** Mid-air wall hits that cost more than IMPACT_SPEED of speed (count), the speed lost in the last one, and its rate limiter. */
  impactSeq: number;
  impactSpeed: number;
  impactCool: number;
  /** Simulation time (s). */
  time: number;
}

/** One tick of player intent. The same record serves keyboard/mouse, touch and bots. */
export interface TraversalInput {
  /** Strafe -1..1 and forward -1..1, camera relative (as player/input.ts). */
  moveX: number;
  moveY: number;
  /** Orbit camera yaw (0 looks north) and pitch (> 0 looks down), as PlayerController. */
  camYaw: number;
  camPitch: number;
  run: boolean;
  /** Held state of the jump button; presses are edge-detected by the simulation. */
  jump: boolean;
  /**
   * Held state of the swing button (touch 'swing' button, right mouse or Q):
   * press = attach to the best anchor (if none is in reach yet, holding keeps looking), hold = stay attached,
   * release = launch. After a release with jump or an automatic detach a fresh press is needed.
   */
  grapple: boolean;
  /** Manual reel: -1 reel in ... +1 pay out (mouse wheel / R,F). Optional, 0 = automatic only. */
  reel: number;
  /**
   * Optional precise aim direction (unit vector, e.g. a ray through the crosshair). All zero = none;
   * the aim-assist then works from camera heading + movement only (touch).
   */
  aimX: number; aimY: number; aimZ: number;
}

export type AnchorKind = 'corner' | 'edge' | 'tree' | 'landmark';

export interface Anchor {
  x: number; y: number; z: number;
  kind: AnchorKind;
  /** Index of the prism the anchor belongs to, or -1. */
  prism: number;
}

/** A solid extruded polygon. Solid = inside ring, outside holes, between bottom and top. */
export interface Prism {
  ring: XZ[];
  holes?: XZ[][];
  bottom: number;
  top: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  /** Caller reference (index into Zone.buildings, or -1). */
  ref: number;
}

export interface TraversalBounds { minX: number; maxX: number; minZ: number; maxZ: number; }

/**
 * Everything the simulation needs from the world. buildAnchorIndex() (world.ts) produces one from a Zone;
 * an integrator may also implement it directly (e.g. for interiors: return no anchors).
 */
export interface TraversalWorld {
  readonly bounds: TraversalBounds;
  /**
   * Walkable ground height (game y) at a zone position: the terrain, or a surface on top of it (stairs, bridge
   * decks, stands). Must be finite everywhere. `fromY` is the feet height of whoever asks: surfaces out of
   * step-up reach above it are overhead and must be ignored (walking UNDER a bridge); without it: the terrain /
   * what a placement from above would stand on.
   */
  groundAt(x: number, z: number, fromY?: number): number;
  readonly prisms: readonly Prism[];
  /** Write the indices of all prisms whose bounding box overlaps the box into out; returns the count. */
  queryPrisms(minX: number, minZ: number, maxX: number, maxZ: number, out: number[]): number;
  readonly anchors: readonly Anchor[];
  /** Write the indices of all anchors within the square of half-size r around (x, z) into out; returns the count. */
  queryAnchors(x: number, z: number, r: number, out: number[]): number;
}

export function createInput(): TraversalInput {
  return { moveX: 0, moveY: 0, camYaw: 0, camPitch: 0.32, run: false, jump: false, grapple: false, reel: 0, aimX: 0, aimY: 0, aimZ: 0 };
}

export function createState(x = 0, y = 0, z = 0, yaw = 0): TraversalState {
  return {
    x, y, z, vx: 0, vy: 0, vz: 0, yaw,
    grounded: true,
    attached: false, ax: 0, ay: 0, az: 0, ropeLen: 0, anchorId: -1, zip: false, zipX: 0, zipZ: 0, taut: false, attachAge: 0, blockedT: 0, stallT: 0,
    wall: 0, wnx: 0, wnz: 0, wallT: 0, wallSpeed: 0, wallTop: 0, climbed: 0, wallCooldown: 0,
    rollT: 0, launched: false, airT: 0, grappleCooldown: 0,
    prevGrapple: false, prevJump: false, armed: false, armT: 0,
    lastBoost: 1, attachSeq: 0, releaseSeq: 0, landSeq: 0,
    coyoteT: 0, jumpBufT: 0, jumpCut: false,
    jumpSeq: 0, jumpKind: 0, landImpact: 0, impactSeq: 0, impactSpeed: 0, impactCool: 0,
    time: 0,
  };
}

/** Copy every field of src into dst (no allocation); returns dst. */
export function copyState(dst: TraversalState, src: TraversalState): TraversalState {
  dst.x = src.x; dst.y = src.y; dst.z = src.z; dst.vx = src.vx; dst.vy = src.vy; dst.vz = src.vz; dst.yaw = src.yaw;
  dst.grounded = src.grounded;
  dst.attached = src.attached; dst.ax = src.ax; dst.ay = src.ay; dst.az = src.az; dst.ropeLen = src.ropeLen;
  dst.anchorId = src.anchorId; dst.zip = src.zip; dst.zipX = src.zipX; dst.zipZ = src.zipZ; dst.taut = src.taut; dst.attachAge = src.attachAge; dst.blockedT = src.blockedT; dst.stallT = src.stallT;
  dst.wall = src.wall; dst.wnx = src.wnx; dst.wnz = src.wnz; dst.wallT = src.wallT; dst.wallSpeed = src.wallSpeed;
  dst.wallTop = src.wallTop; dst.climbed = src.climbed; dst.wallCooldown = src.wallCooldown;
  dst.rollT = src.rollT; dst.launched = src.launched; dst.airT = src.airT; dst.grappleCooldown = src.grappleCooldown;
  dst.prevGrapple = src.prevGrapple; dst.prevJump = src.prevJump; dst.armed = src.armed; dst.armT = src.armT;
  dst.lastBoost = src.lastBoost; dst.attachSeq = src.attachSeq; dst.releaseSeq = src.releaseSeq; dst.landSeq = src.landSeq;
  dst.coyoteT = src.coyoteT; dst.jumpBufT = src.jumpBufT; dst.jumpCut = src.jumpCut;
  dst.jumpSeq = src.jumpSeq; dst.jumpKind = src.jumpKind; dst.landImpact = src.landImpact;
  dst.impactSeq = src.impactSeq; dst.impactSpeed = src.impactSpeed; dst.impactCool = src.impactCool;
  dst.time = src.time;
  return dst;
}
