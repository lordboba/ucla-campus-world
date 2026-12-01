// Covered ground: places where the street-level ground lies UNDER a structure that carries its own surface (the
// Strathmore Place tunnel under the lid of Parking Structure 8 / Spaulding Field). The ground is one heightfield
// with one set of paint per (x, z), and everything that describes the surface seen from above — the lidar's trees,
// the lawn class and its carpet, the painted pitch — belongs to the lid, not to the street below it. Inside a
// covered region the ground layers therefore show plain asphalt and nothing grows or is painted:
//   ground.ts  the terrain's colour is asphalt (COVERED_GLSL);     grass.ts   no lawn / planting carpet;
//   sites.ts   no court / field / car-park paint;                  greenery.ts, props.ts, bikeScenery.ts
//                                                                   no tree, shrub or bike prop placed inside.
// Outside the regions nothing changes. The regions come from world/passages.json: the deck outline of every
// 'underpass' passage (passages/apply.ts registers them at load; tools/src/passages.ts writes the outline from
// data/passage-overrides.json). Pure: no three.js (the uniform is a flat array).
import type { XZ } from '../../../shared/types.ts';

/** Axis-aligned bounds of a covered region: [x0, x1, z0, z1]. */
export type CoveredRect = [number, number, number, number];
/** Regions a zone's shaders can hold (uCovered). */
export const MAX_COVERED = 4;

const REGIONS = new Map<string, CoveredRect[]>();

/** Register a zone's covered regions (the bounding rectangles of `rings`; deck outlines are rectangles). Replaces earlier ones. */
export function setCoveredGround(zone: string, rings: ReadonlyArray<ReadonlyArray<XZ>>): void {
  const rects: CoveredRect[] = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const r: CoveredRect = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of ring) { r[0] = Math.min(r[0], p[0]); r[1] = Math.max(r[1], p[0]); r[2] = Math.min(r[2], p[1]); r[3] = Math.max(r[3], p[1]); }
    rects.push(r);
  }
  if (rects.length > MAX_COVERED) console.warn(`[covered] zone ${zone}: ${rects.length} regions, only ${MAX_COVERED} are masked`);
  REGIONS.set(zone, rects.slice(0, MAX_COVERED));
}

export function coveredRects(zone: string): ReadonlyArray<CoveredRect> { return REGIONS.get(zone) ?? []; }

/** Is (x, z) street-level ground under a structure? */
export function coveredGroundAt(zone: string, x: number, z: number): boolean {
  const rects = REGIONS.get(zone);
  if (rects) for (const r of rects) if (x > r[0] && x < r[1] && z > r[2] && z < r[3]) return true;
  return false;
}

/** Shader uniform `uCovered` of a zone: MAX_COVERED vec4 (x0, x1, z0, z1), unused ones empty. */
export function coveredUniforms(zone: string): { uCovered: { value: number[] } } {
  const value: number[] = [];
  const rects = coveredRects(zone);
  for (let i = 0; i < MAX_COVERED; i++) value.push(...(rects[i] ?? [1, 0, 1, 0]));
  return { uCovered: { value } };
}

/** GLSL: `coveredGround(xz)` (world x, z) and the asphalt shown there (display colour of a shaded road, before the ground's tint). */
export const COVERED_GLSL = /* glsl */ `
  uniform vec4 uCovered[ ${MAX_COVERED} ];
  const vec3 COVERED_ASPHALT = vec3( 0.105, 0.108, 0.115 );
  bool coveredGround( vec2 xz ) {
    for ( int i = 0; i < ${MAX_COVERED}; i ++ ) { vec4 r = uCovered[ i ]; if ( xz.x > r.x && xz.x < r.y && xz.y > r.z && xz.y < r.w ) return true; }
    return false;
  }`;
