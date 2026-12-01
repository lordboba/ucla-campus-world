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
//
// A second kind of region, MODEL FLOORS (below): ground that lies under the floor of a landmark model — a stadium's
// pitch, track and stands (the footprint of a walk-in model, or its manifest's `apron`), the paved plaza a model
// brings (Pauley Pavilion's apron). The model draws that surface itself, so what the ground layers would put there
// a second time is left out: no painted pitch / track (sites.ts), no lawn / planting carpet (grass.ts), no shrub or
// bike prop (greenery.ts, bikeScenery.ts). The terrain keeps its own colour (no asphalt) and the lidar's trees stay.
// Fed from the zone's landmarks at load (world/apron.ts modelFloorRings <- world/loader.ts).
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

// ---------------------------------------------------------------- model floors
/** Models per zone whose floor regions the shaders can hold, and rectangles per model (uFloorBox / uFloorRect). */
export const MAX_FLOOR_MODELS = 4;
export const FLOOR_RECTS = 8;

interface ModelFloor { box: CoveredRect; rects: CoveredRect[] }
const FLOORS = new Map<string, ModelFloor[]>();

/**
 * A polygon as at most `max` axis-aligned rectangles that together cover it: one slab between every two
 * consecutive vertex z's, as wide as the polygon is there (exact for outlines with axis-aligned edges; a slanted
 * edge overshoots by its run across the slab), then the neighbours whose union wastes the least area are merged
 * until `max` are left.
 */
export function ringRects(ring: ReadonlyArray<XZ>, max = FLOOR_RECTS): CoveredRect[] {
  if (ring.length < 3) return [];
  const zs = [...new Set(ring.map((p) => p[1]))].sort((a, b) => a - b);
  const rects: CoveredRect[] = [];
  for (let k = 0; k + 1 < zs.length; k++) {
    const z0 = zs[k], z1 = zs[k + 1];
    let x0 = Infinity, x1 = -Infinity;
    // the polygon's extent in x over the slab: every edge crossing it, clipped to it
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if (Math.max(a[1], b[1]) < z0 || Math.min(a[1], b[1]) > z1) continue;
      for (const z of [Math.max(z0, Math.min(a[1], b[1])), Math.min(z1, Math.max(a[1], b[1]))]) {
        const x = a[1] === b[1] ? NaN : a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
        for (const v of Number.isNaN(x) ? [a[0], b[0]] : [x]) { x0 = Math.min(x0, v); x1 = Math.max(x1, v); }
      }
    }
    if (x1 > x0 && z1 > z0) rects.push([x0, x1, z0, z1]);
  }
  const area = (r: CoveredRect): number => (r[1] - r[0]) * (r[3] - r[2]);
  const join = (a: CoveredRect, b: CoveredRect): CoveredRect => [Math.min(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3])];
  while (rects.length > Math.max(1, max)) {
    let best = 0, waste = Infinity;
    for (let k = 0; k + 1 < rects.length; k++) { const w = area(join(rects[k], rects[k + 1])) - area(rects[k]) - area(rects[k + 1]); if (w < waste) { waste = w; best = k; } }
    rects.splice(best, 2, join(rects[best], rects[best + 1]));
  }
  return rects;
}

/** Register a zone's model floors (one ring per model: its apron or footprint). Replaces earlier ones. */
export function setModelFloors(zone: string, rings: ReadonlyArray<ReadonlyArray<XZ>>): void {
  const list: ModelFloor[] = [];
  for (const ring of rings) {
    const rects = ringRects(ring);
    if (!rects.length) continue;
    list.push({ rects, box: [Math.min(...rects.map((r) => r[0])), Math.max(...rects.map((r) => r[1])), Math.min(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))] });
  }
  if (list.length > MAX_FLOOR_MODELS) console.warn(`[covered] zone ${zone}: ${list.length} model floors, only ${MAX_FLOOR_MODELS} are masked`);
  FLOORS.set(zone, list.slice(0, MAX_FLOOR_MODELS));
}

/** The rectangles of every model floor of a zone (reports, tests). */
export function modelFloorRects(zone: string): ReadonlyArray<CoveredRect> { return (FLOORS.get(zone) ?? []).flatMap((f) => f.rects); }

/** Is (x, z) ground under a landmark model's own floor? */
export function modelFloorAt(zone: string, x: number, z: number): boolean {
  const list = FLOORS.get(zone);
  if (list) for (const f of list) {
    if (x <= f.box[0] || x >= f.box[1] || z <= f.box[2] || z >= f.box[3]) continue;
    for (const r of f.rects) if (x > r[0] && x < r[1] && z > r[2] && z < r[3]) return true;
  }
  return false;
}

/** Shader uniforms of a zone's model floors: MAX_FLOOR_MODELS boxes and FLOOR_RECTS rectangles each (x0, x1, z0, z1; unused ones empty). */
export function modelFloorUniforms(zone: string): { uFloorBox: { value: number[] }; uFloorRect: { value: number[] } } {
  const box: number[] = [], rect: number[] = [], list = FLOORS.get(zone) ?? [];
  for (let i = 0; i < MAX_FLOOR_MODELS; i++) {
    box.push(...(list[i]?.box ?? [1, 0, 1, 0]));
    for (let k = 0; k < FLOOR_RECTS; k++) rect.push(...(list[i]?.rects[k] ?? [1, 0, 1, 0]));
  }
  return { uFloorBox: { value: box }, uFloorRect: { value: rect } };
}

/** GLSL: `modelFloor(xz)` (world x, z). A fragment outside every model's box pays MAX_FLOOR_MODELS comparisons. */
export const MODEL_FLOOR_GLSL = /* glsl */ `
  uniform vec4 uFloorBox[ ${MAX_FLOOR_MODELS} ];
  uniform vec4 uFloorRect[ ${MAX_FLOOR_MODELS * FLOOR_RECTS} ];
  bool modelFloor( vec2 xz ) {
    for ( int i = 0; i < ${MAX_FLOOR_MODELS}; i ++ ) {
      vec4 b = uFloorBox[ i ];
      if ( xz.x > b.x && xz.x < b.y && xz.y > b.z && xz.y < b.w ) {
        for ( int k = 0; k < ${FLOOR_RECTS}; k ++ ) { vec4 r = uFloorRect[ i * ${FLOOR_RECTS} + k ]; if ( xz.x > r.x && xz.x < r.y && xz.y > r.z && xz.y < r.w ) return true; }
      }
    }
    return false;
  }`;
