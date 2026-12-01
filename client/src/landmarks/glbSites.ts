// Placement table for FREE-STANDING landmark models of the lit exterior layer: GLB + manifest pairs whose manifest
// has no buildingId (statues, fountains, gardens, stairways — world/landmarks/<slug>.json, loaded with
// world/landmarks.ts). The exterior scene only places landmarks that stand in for a BUILDING of the zone; these are
// placed by app/features/siteLandmarks.ts from this table. Pure data + helpers (no three.js), unit tested against
// the real manifests. Nothing here changes the authored models or manifests.
//
// Adding a model:
//   - a BUILDING landmark (manifest.buildingId = an id of the zone's buildings; e.g. Kerckhoff Hall, Drake Stadium):
//     NO entry here and no code — the exterior scene loads it, hides the extrusion and serves its solids / ramps;
//     our procedural interim model steps aside through landmarks/supersede.ts (matched by building id or slug).
//   - a free-standing landmark (manifest.buildingId null): one entry in GLB_SITES below (slug, our landmark id,
//     how its y = 0 relates to the terrain), nothing else.
//   - the Rose Bowl: see the header of app/features/siteLandmarks.ts.
import type { XZ } from '../../../shared/types.ts';

/** What this needs of a manifest (world/landmarks.ts LandmarkManifest). */
export interface SiteManifestLike {
  slug?: string; url: string; zone: string; buildingId: string | null;
  solids: ReadonlyArray<readonly [number, number, number, number, number]>;
  ramps: ReadonlyArray<{ x0: number; x1: number; z0: number; z1: number; axis: 'x' | 'z'; a0: number; a1: number; h0: number; h1: number }>;
}

export interface GlbSite {
  /** Manifest slug (models/<slug>.glb). */
  slug: string;
  /** Our landmark id (app/features/landmarks.ts registry; landmarks/supersede.ts GLB_RULES). */
  landmarkId: string;
  /** Translation (game x, z) applied to the authored model, its solids and ramps. */
  offset: XZ;
  /**
   * Where the model's y = 0 is: 'absolute' = authored in absolute game heights (it follows the lidar terrain itself);
   * 'terrain' = y = 0 is local ground: the lowest / highest terrain on a circle (after `offset`) is the base.
   */
  base: { kind: 'absolute' } | { kind: 'terrain'; at: XZ; radius: number; pick: 'min' | 'max' };
  /** Discs of terrain not drawn while the model is shown (the model covers them with its own geometry). After `offset`. */
  holes?: { center: XZ; radius: number }[];
  /** The terrain under the manifest's ramps is not drawn either (a stairway that covers its ground completely). */
  cutRamps?: boolean;
  /** More rectangles [x0, x1, z0, z1] (after `offset`) of terrain the model covers itself. */
  cutRects?: ReadonlyArray<readonly [number, number, number, number]>;
  /**
   * The model's ramps win over terrain that pokes through them by less than this (m): the player stands on the
   * model's surface, not on the lidar bump hidden under it. Without it the higher of the two is walked on.
   */
  surfaceWins?: number;
  /** Extra solid cylinders / rings (game x, z after `offset`; heights relative to the base): things the manifest lacks. */
  cylinders?: { center: XZ; radius: number; inner?: number; bottom: number; top: number }[];
  /** Water of this model flows towards this point (after `offset`); otherwise it only drifts. */
  flowTo?: XZ;
  /**
   * [minX, maxX, minZ, maxZ]: our procedural pieces inside this box give way, those outside stay (campus sculptures);
   * within `coversMargin` metres round the box, pieces carrying the title of one of `works` give way too (the map has
   * some of the garden's works just outside it — no second stand-in of the same work).
   */
  covers?: readonly [number, number, number, number];
  coversMargin?: number;
  /** Plaques of the individual works (info card on interaction). */
  works?: ReadonlyArray<{ title: string; artist: string; pos: XZ; verified: boolean }>;
}

// Bruin Bear: the model was authored standing on the zone's spawn point (-94.2, -0.3), which its notes took for the
// statue's OSM node. The statue's node (pois.json node/566579946) is at (-93.4, 6.5) — 6.8 m further south — and that
// is where the registry entry, the fact plaque and the grapple point already are, so the model is moved there.
const BEAR_AUTHORED: XZ = [-94.2, -0.3], BEAR_POI: XZ = [-93.4, 6.5];
// Inverted Fountain: authored at the OSM ring centre (297.0, 102.15); its well is off centre at (299.0, 100.65),
// measured from the model itself (dark well floor r = 1.83 m, falling water r = 2.13 m at the lip).
const FOUNTAIN_CENTRE: XZ = [297, 102.15], FOUNTAIN_WELL: XZ = [299, 100.65];

export const GLB_SITES: ReadonlyArray<GlbSite> = [
  {
    slug: 'bruin_bear', landmarkId: 'bruin-bear',
    offset: [BEAR_POI[0] - BEAR_AUTHORED[0], BEAR_POI[1] - BEAR_AUTHORED[1]],
    // the plinth reaches 0.2 m below y = 0: seated on the highest ground under it
    base: { kind: 'terrain', at: BEAR_POI, radius: 2, pick: 'max' },
  },
  {
    slug: 'inverted_fountain', landmarkId: 'inverted-fountain', offset: [0, 0],
    // the brick rim (r = 7.96 m, 0.46 m high, bottom at y = 0) stands on the lowest ground round it so no gap opens
    // under it; the terrain inside the rim is not drawn (the basin, its water and the 1.5 m well replace it)
    base: { kind: 'terrain', at: FOUNTAIN_CENTRE, radius: 7.96, pick: 'min' },
    holes: [{ center: FOUNTAIN_CENTRE, radius: 7.9 }],
    // nobody walks on air over the well: it is a solid up to above head height; the brick rim (the manifest has no
    // solids) blocks a walker and is low enough to jump over, in and out
    cylinders: [{ center: FOUNTAIN_WELL, radius: 2.0, bottom: -2, top: 2.6 }, { center: FOUNTAIN_CENTRE, radius: 7.96, inner: 7.5, bottom: -2, top: 0.46 }],
    flowTo: FOUNTAIN_WELL,
  },
  // the lidar ground is up to 0.31 m above the model's middle landing: the terrain under the stair is not drawn and
  // the stair's own surface is what is walked on
  { slug: 'janss_steps', landmarkId: 'janss-steps', offset: [0, 0], base: { kind: 'absolute' }, cutRamps: true, surfaceWins: 0.6 },
  // Shapiro Fountain (absolute heights): the basin — floor 17.75, walkable: graduates wade in — replaces the ground
  // under it; its floor is what is stood on where the lidar ground is a little higher
  {
    slug: 'shapiro_fountain', landmarkId: 'shapiro-fountain', offset: [0, 0], base: { kind: 'absolute' },
    cutRects: [[131.0, 135.6, -136.95, -127.75]], surfaceWins: 0.8,
  },
  {
    slug: 'sculpture_garden', landmarkId: 'sculptures', offset: [0, 0], base: { kind: 'absolute' },
    covers: [289, 439.1, -496.5, -394.5], coversMargin: 40,
    // titles, artists and positions: data/arch/sculpture_garden/refs/notes.json -> modelPlacement.works (kept in step
    // by tests/landmarks-outdoor/glbSites.test.ts). The models are original abstract stand-ins.
    works: [
      { title: 'Two Piece Reclining Figure No. 3', artist: 'Henry Moore', pos: [304.4, -464.0], verified: true },
      { title: 'Song of the Vowels', artist: 'Jacques Lipchitz', pos: [372.0, -406.5], verified: false },
      { title: 'Standing Woman', artist: 'Gaston Lachaise', pos: [348.0, -402.5], verified: false },
      { title: 'Elegy III', artist: 'Barbara Hepworth', pos: [318.0, -425.0], verified: false },
      { title: 'Oval Form (Trezion)', artist: 'Barbara Hepworth', pos: [362.0, -441.0], verified: false },
      { title: 'Cubi XX', artist: 'David Smith', pos: [396.0, -442.0], verified: false },
      { title: 'Button Flower', artist: 'Alexander Calder', pos: [409.0, -432.0], verified: false },
      { title: 'Pensive', artist: 'Deborah Butterfield', pos: [316.0, -456.0], verified: false },
      { title: 'The Walking Man', artist: 'Auguste Rodin', pos: [338.0, -449.0], verified: false },
      { title: 'Mère Ubu', artist: 'Joan Miró', pos: [366.0, -470.0], verified: false },
      { title: 'T.E.U.C.L.A.', artist: 'Richard Serra', pos: [322.0, -487.0], verified: false },
      { title: 'Dance Columns I and II', artist: 'Robert Graham', pos: [392.0, -462.0], verified: false },
      { title: 'Bas-Relief I-IV (The Backs)', artist: 'Henri Matisse', pos: [308.0, -404.0], verified: false },
    ],
  },
];

export const slugOfUrl = (url: string): string => url.replace(/^.*\//, '').replace(/\.[a-z0-9]+$/i, '');

/** The placement of a free-standing manifest, or undefined (a building landmark, or one nobody placed yet). */
export function siteFor(m: Pick<SiteManifestLike, 'url' | 'buildingId' | 'slug'>): GlbSite | undefined {
  if (m.buildingId) return undefined;
  const slug = m.slug ?? slugOfUrl(m.url);
  return GLB_SITES.find((s) => s.slug === slug);
}

/** Models whose file could not be loaded this session: our procedural version stands in again (supersede lookups skip them). */
export const GLB_UNAVAILABLE = new Set<string>();

/** Base height of a site on a terrain. */
export function siteBaseY(site: GlbSite, terrainAt: (x: number, z: number) => number): number {
  const b = site.base;
  if (b.kind === 'absolute') return 0;
  let y = b.pick === 'max' ? -Infinity : Infinity;
  const take = (v: number): void => { if (Number.isFinite(v)) y = b.pick === 'max' ? Math.max(y, v) : Math.min(y, v); };
  for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2; take(terrainAt(b.at[0] + Math.cos(a) * b.radius, b.at[1] + Math.sin(a) * b.radius)); }
  if (b.pick === 'max') take(terrainAt(b.at[0], b.at[1]));
  return Number.isFinite(y) ? y : 0;
}

export interface PlacedSolid { ring: [number, number][]; holes?: [number, number][][]; bottom: number; top: number }

/** The manifest's solids (and the site's extra cylinders) in zone coordinates with absolute heights. */
export function siteSolids(m: SiteManifestLike, site: GlbSite, baseY: number): PlacedSolid[] {
  const [dx, dz] = site.offset, out: PlacedSolid[] = [];
  for (const [x0, x1, z0, z1, top] of m.solids) {
    // like the exterior scene's own landmark solids: deep enough that nobody slips under one on a slope
    out.push({ ring: [[x0 + dx, z0 + dz], [x1 + dx, z0 + dz], [x1 + dx, z1 + dz], [x0 + dx, z1 + dz]], bottom: baseY + top - 60, top: baseY + top });
  }
  for (const c of site.cylinders ?? []) {
    const circle = (r: number, n: number): [number, number][] => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [c.center[0] + Math.cos(a) * r, c.center[1] + Math.sin(a) * r] as [number, number]; });
    const n = c.radius > 4 ? 32 : 16;
    out.push({ ring: circle(c.radius, n), holes: c.inner ? [circle(c.inner, n)] : undefined, bottom: baseY + c.bottom, top: baseY + c.top });
  }
  return out;
}

/** Walkable height of the manifest's ramps at (x, z) (absolute; highest wins), or undefined off them. */
export function siteSurface(m: SiteManifestLike, site: GlbSite, baseY: number): ((x: number, z: number) => number | undefined) | null {
  if (!m.ramps.length) return null;
  const [dx, dz] = site.offset;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const r of m.ramps) { minX = Math.min(minX, r.x0); maxX = Math.max(maxX, r.x1); minZ = Math.min(minZ, r.z0); maxZ = Math.max(maxZ, r.z1); }
  return (wx, wz) => {
    const x = wx - dx, z = wz - dz;
    if (x < minX || x > maxX || z < minZ || z > maxZ) return undefined;
    let best: number | undefined;
    for (const r of m.ramps) {
      if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) continue;
      const a = r.axis === 'x' ? x : z;
      const t = r.a1 === r.a0 ? 1 : Math.min(1, Math.max(0, (a - r.a0) / (r.a1 - r.a0)));
      const h = r.h0 + (r.h1 - r.h0) * t;
      if (best === undefined || h > best) best = h;
    }
    return best === undefined ? undefined : best + baseY;
  };
}

export const inBox = (box: readonly [number, number, number, number], x: number, z: number): boolean => x >= box[0] && x <= box[1] && z >= box[2] && z <= box[3];

/** Rectangles [x0, x1, z0, z1] of terrain a site covers itself (its ramps, when cutRamps is set), in zone coordinates. */
export function siteCutRects(m: SiteManifestLike, site: GlbSite): [number, number, number, number][] {
  const [dx, dz] = site.offset;
  const out: [number, number, number, number][] = (site.cutRects ?? []).map((r) => [r[0], r[1], r[2], r[3]]);
  if (site.cutRamps) for (const r of m.ramps) out.push([r.x0 + dx, r.x1 + dx, r.z0 + dz, r.z1 + dz]);
  return out;
}

/** First two words of a title, without accents, punctuation or a leading article: "The Walking Man" = "Walking Man". */
const workKey = (title: string): string => title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '').split(' ').slice(0, 2).join(' ');

/** Does the site's model stand in for a procedural piece at (x, z) named `name`? */
export function siteCoversPiece(site: GlbSite, x: number, z: number, name?: string): boolean {
  const b = site.covers;
  if (!b) return false;
  if (inBox(b, x, z)) return true;
  const m = site.coversMargin ?? 0;
  if (!m || !name || !inBox([b[0] - m, b[1] + m, b[2] - m, b[3] + m], x, z)) return false;
  const key = workKey(name);
  return !!key && (site.works ?? []).some((w) => workKey(w.title) === key);
}
