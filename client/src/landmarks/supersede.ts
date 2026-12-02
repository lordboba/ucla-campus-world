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

/**
 * The other way round: generated lidar models (world/landmarks/gen, written by tools/blender/procgen) that one of OUR
 * procedural models supersedes, by OSM building id -> our landmark id. The generated manifest and GLB stay as they are
 * (another contributor's output); world/landmarks.ts just does not load them, so the building is drawn, walked and
 * collided by our model alone. Straus Stadium: the generated one is a solid slab with roofs over the stands.
 */
export const PROCEDURAL_SUPERSEDES: Readonly<Record<string, string>> = {
  'way/188532291': 'straus-stadium',
};
