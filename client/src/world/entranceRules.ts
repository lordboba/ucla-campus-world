// Keep in sync with tools/src/osm-build.ts (the pipeline only emits doors whose doorstep is walkable).
// Constants shared by the exterior scene, the interior exit logic and the
// data checks (scripts/). No three.js here so node scripts can import it.

/** Building kinds that are drawn but never block the player. */
export const NO_COLLIDE = new Set(['roof', 'carport']);
/** The "Enter" interaction point sits this far in front of the door, along the wall normal. */
export const ENTRANCE_STANDOFF = 1.2;
/** Reach (m) of an entrance interaction. */
export const ENTRANCE_REACH = 3.2;
/** Where the player is put when leaving a building (m in front of the door). */
export const EXIT_STANDOFF = 1.8;
