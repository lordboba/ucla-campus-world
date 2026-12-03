// Which of our procedural landmark models gives way to a landmark model of the lit exterior layer.
// The exterior layer (world/landmarks.ts) loads GLB landmarks from manifests (world/landmarks/<slug>.json:
// { slug, zone, buildingId, url, solids, ramps }). When such a manifest exists for the building / POI one of our
// procedural models stands for, ours is an INTERIM and must step aside automatically (as it already does for
// Powell Library). Pure: no three.js, unit tested.

/** What this needs to know about an exterior-layer landmark (world/landmarks.ts Landmark). */
export interface GlbLandmarkLike { zone: string; buildingId: string; url: string; farUrl?: string }

/** Per procedural landmark id (app/features/landmarks.ts): the OSM ids it stands for and the slug a GLB of it would carry. */
export const GLB_RULES: Readonly<Record<string, { ids: readonly string[]; slug: RegExp }>> = {
  'royce-hall': { ids: ['way/422876632'], slug: /royce/i },
  'drake-stadium': { ids: ['way/665447306'], slug: /drake/i },
  'pauley-pavilion': { ids: ['way/422876622'], slug: /pauley/i },
  'fox-theater': { ids: ['way/425181752'], slug: /fox[_-]?(westwood|theat)/i },
  'bruin-theater': { ids: ['way/425181743'], slug: /bruin[_-]?theat/i },
  'the-glendon': { ids: ['relation/6317800'], slug: /glendon/i },
  'janss-steps': { ids: ['way/179397901'], slug: /janss/i },
  'bruin-bear': { ids: ['node/566579946'], slug: /bruin[_-]?bear/i },
  'inverted-fountain': { ids: ['way/521857915'], slug: /inverted[_-]?fountain/i },
  'shapiro-fountain': { ids: ['way/44653986'], slug: /shapiro/i },
  sculptures: { ids: [], slug: /sculpture[_-]?garden|murphy/i },
  'jackie-robinson-stadium': { ids: ['way/232920641', 'relation/6335719'], slug: /jackie[_-]?robinson|\bjrs\b/i },
};

const slugOf = (url: string): string => url.replace(/^.*\//, '').replace(/\.[a-z0-9]+$/i, '');

/** The exterior-layer landmark that supersedes our procedural model `landmarkId` in `zone`, if any. */
export function glbFor<T extends GlbLandmarkLike>(landmarkId: string, zone: string, list: ReadonlyArray<T>): T | undefined {
  const rule = GLB_RULES[landmarkId];
  if (!rule) return undefined;
  return list.find((l) => l.zone === zone && (rule.ids.includes(l.buildingId) || rule.slug.test(slugOf(l.url)) || (!!l.farUrl && rule.slug.test(slugOf(l.farUrl)))));
}

// ---------------------------------------------------------------- grapple points of a superseded model
/** How far (m) from its authored spot the drawn model is looked for under a grapple point. */
export const GRAPPLE_SEAT_REACH = 1.5;
/** A point this much above the drawn model's top hangs in the air and comes down onto it. */
export const GRAPPLE_SEAT_SLACK = 0.5;
/** A seated point lower than this above the ground beside it is nothing to swing from. */
export const GRAPPLE_SEAT_MIN_ABOVE = 3;

/**
 * The grapple points of a procedural model whose place a drawn GLB model has taken. They were authored on OUR
 * shape (Pauley Pavilion: arch crowns at 22.8 m where the drawn roof ends at 18.5 m), so each is checked against
 * what is drawn and collides instead: `topAt(x, z)` is the top of the drawn model's collision there (absolute;
 * undefined off the model).
 *  - the model is under the point (or within GRAPPLE_SEAT_REACH of it) and the point is more than GRAPPLE_SEAT_SLACK
 *    above its top: the point comes DOWN onto the model there (never up: a point on a lower roof or a wall face of
 *    our shape is still on the building);
 *  - no model within reach: the point is dropped — nothing is drawn there to hang a line from;
 *  - points that end up less than GRAPPLE_SEAT_MIN_ABOVE over the ground (`groundAt`) and duplicates are dropped.
 * Pure.
 */
export function seatGrapplePoints(
  points: ReadonlyArray<readonly [number, number, number]>, topAt: (x: number, z: number) => number | undefined, groundAt: (x: number, z: number) => number,
  opts: { reach?: number; minAbove?: number; slack?: number } = {},
): [number, number, number][] {
  const reach = opts.reach ?? GRAPPLE_SEAT_REACH, minAbove = opts.minAbove ?? GRAPPLE_SEAT_MIN_ABOVE, slack = opts.slack ?? GRAPPLE_SEAT_SLACK;
  const out: [number, number, number][] = [];
  for (const [x, y, z] of points) {
    // the model's top under the point, else at the spot within reach whose top is nearest the authored height
    let at: [number, number, number] | null = null;
    const here = topAt(x, z);
    if (here !== undefined && Number.isFinite(here)) at = [x, here, z];
    else {
      for (const r of [reach / 2, reach]) {
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4, cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r, t = topAt(cx, cz);
          if (t !== undefined && Number.isFinite(t) && (!at || Math.abs(t - y) < Math.abs(at[1] - y))) at = [cx, t, cz];
        }
        if (at) break;
      }
    }
    if (!at) continue;
    const b: [number, number, number] = y > at[1] + slack ? at : [x, y, z];
    if (b[1] - groundAt(b[0], b[2]) < minAbove) continue;
    if (!out.some((o) => Math.hypot(o[0] - b[0], o[2] - b[2]) < 1 && Math.abs(o[1] - b[1]) < 0.5)) out.push(b);
  }
  return out;
}

/**
 * The other way round: generated lidar models (world/landmarks/gen, written by tools/blender/procgen) that one of OUR
 * procedural models supersedes, by OSM building id -> our landmark id. The generated manifest and GLB stay as they are
 * (another contributor's output); world/landmarks.ts just does not load them, so the building is drawn, walked and
 * collided by our model alone. Straus Stadium: the generated one is a solid slab with roofs over the stands.
 */
export const PROCEDURAL_SUPERSEDES: Readonly<Record<string, string>> = {
  'way/188532291': 'straus-stadium',
  'way/422876655': 'james-west-alumni-center',
  'way/422876522': 'ashe-center',
  'way/422876578': 'john-wooden-center',
};
