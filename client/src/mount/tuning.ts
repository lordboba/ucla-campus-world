// Mini Bruin Bear mount: every tuning number in one place (pure data, unit tested through physics.ts / gait.ts).
// Speeds are m/s on the ground plane. For comparison the on-foot walker (player/controller.ts) walks at 5 m/s and
// sprints at 10.5 m/s (unlimited, no stamina); the bear is unlimited too.
export const BEAR = {
  /** Collision circle of the bear's body (the on-foot player is 0.4 m). */
  RADIUS: 0.5,
  /** Stick fully forward, no Shift: a loping run, already faster than an on-foot sprint. */
  LOPE: 13,
  /** Shift held: full gallop. */
  GALLOP: 18,
  /** F: short charge with a roar. */
  DASH: 26,
  DASH_TIME: 0.55,
  DASH_COOLDOWN: 3.2,
  /** Acceleration at standstill (m/s²); falls off linearly to ACCEL_TOP_FRAC of it at the top speed (weight). */
  ACCEL: 14,
  ACCEL_TOP_FRAC: 0.35,
  /** Acceleration while dashing. */
  DASH_ACCEL: 70,
  /** Deceleration with the stick released (a heavy animal coasts). */
  COAST: 9,
  /** Deceleration of a hard brake (stick pointing back against the motion). */
  BRAKE: 24,
  /** A hard brake above this speed is a skid (dust, scrape, body pitches back). */
  SKID_MIN: 7,
  /** Heading error (rad) beyond which the bear brakes instead of carving the turn (only above SKID_MIN). */
  REVERSE_ANGLE: 2.1,
  /** Turn rate (rad/s) = TURN_BASE / (1 + TURN_FALLOFF * speed): pivots on the spot, carves wide at speed. */
  TURN_BASE: 5.2,
  TURN_FALLOFF: 0.13,
  /** Jump / pounce. */
  JUMP_SPEED: 7.8,
  JUMP_BOOST: 1.5,
  GRAVITY: 22,
  /** Jump still allowed this long after running off an edge. */
  COYOTE: 0.12,
  /** Air control as a share of the ground turn rate / acceleration. */
  AIR_TURN: 0.6,
  AIR_ACCEL: 0.4,
  /** Drop larger than this (and steeper than ~50°) starts a fall instead of following the ground (controller: 0.6). */
  DROP_SNAP: 0.6,
  /** Collision sub-step (m) so a gallop cannot tunnel through thin walls (controller: 0.3). */
  MAX_STEP: 0.3,
  /** Landing faster than this (downwards, m/s) is a heavy landing (dust + thud). */
  HARD_LAND: 6,
  /** Max lean into turns (rad) and how much lean per (rad/s * m/s). */
  LEAN_MAX: 0.32,
  LEAN_K: 0.03,
} as const;

/** Upper bound of the bear's horizontal speed (dash + jump boost): the server's mounted speed cap sits above it. */
export const BEAR_MAX_SPEED = BEAR.DASH + BEAR.JUMP_BOOST;

/** Mount / dismount animation lengths (s): both well under the 0.6 s budget. */
export const MOUNT_TIME = 0.45;
export const DISMOUNT_TIME = 0.35;

/** Body dimensions of the model (m): pony-sized. The rider's hips sit at SADDLE_Y above the bear's feet. */
export const BODY = {
  SHOULDER_H: 1.12,
  LENGTH: 1.75,
  SADDLE_Y: 1.38,
  /** Saddle position along the body (m, + = towards the tail). */
  SADDLE_Z: 0.08,
} as const;

/** Campus bicycle tuning (m/s): gentle cruise on W, spam Shift to pump pedals up to TOP_SPEED. */
export const BIKE = {
  RADIUS: 0.44,
  /** Steady cruise speed when holding W without tapping Shift. */
  CRUISE: 5.5,
  /** Top pedaling speed reached by rapidly tapping Shift. */
  TOP_SPEED: 15.5,
  /** Speed impulse added per Shift tap (m/s). */
  PEDAL_TAP_BOOST: 2.35,
  /** Minimum interval between pedal taps counted (s) to keep cadence natural. */
  PEDAL_TAP_COOLDOWN: 0.08,
  /** How fast pedal cadence energy decays when you stop tapping Shift (m/s^2). */
  PEDAL_DECAY: 3.4,
  ACCEL: 11,
  COAST: 5.2,
  BRAKE: 22,
  TURN_BASE: 4.8,
  TURN_FALLOFF: 0.14,
  JUMP_SPEED: 6.2,
  GRAVITY: 22,
  COYOTE: 0.1,
  DROP_SNAP: 0.6,
  MAX_STEP: 0.3,
  LEAN_MAX: 0.36,
  LEAN_K: 0.036,
} as const;

/** Campus e-scooter tuning (m/s): single scooter with switchable modes Eco (10), Sport (15), Sport+ (18), Racing Hyper (25). */
export const SCOOTER = {
  RADIUS: 0.4,
  SPEED_ECO: 10,
  SPEED_SPORT: 15,
  SPEED_SPORT_PLUS: 18,
  SPEED_HYPER: 25,
  /** Gradual acceleration curves (m/s^2) so building to top speed takes several seconds. */
  ACCEL_ECO: 4.2,
  ACCEL_SPORT: 4.8,
  ACCEL_SPORT_PLUS: 5.4,
  ACCEL_HYPER: 4.2,
  /** 6-speed manual V8 scooter gear top speeds (m/s): 1-5 pull hard up to 26.5 m/s; 6th is a tall low-torque overdrive up to 31.5 m/s. */
  V8_GEARS: [7.5, 12.5, 17.5, 22.5, 26.5, 31.5] as readonly number[],
  COAST: 6.5,
  BRAKE: 30,
  TURN_BASE: 6.0,
  TURN_FALLOFF: 0.085,
  JUMP_SPEED: 5.4,
  GRAVITY: 22,
  COYOTE: 0.1,
  DROP_SNAP: 0.6,
  MAX_STEP: 0.3,
  LEAN_MAX: 0.34,
  LEAN_K: 0.032,
} as const;
