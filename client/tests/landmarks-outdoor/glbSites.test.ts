// The placement table for free-standing GLB landmarks, checked against the REAL manifests and research notes.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GLB_SITES, siteBaseY, siteCoversPiece, siteCutRects, siteFor, siteSolids, siteSurface, type SiteManifestLike } from '../../src/landmarks/glbSites.ts';
import { GLB_RULES, glbFor } from '../../src/landmarks/supersede.ts';
import { loadZoneLandmarks, LANDMARKS } from '../../src/world/landmarks.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

const manifest = (slug: string): SiteManifestLike => JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/world/landmarks/${slug}.json`, import.meta.url)), 'utf8'));
const inRing = (ring: [number, number][], x: number, z: number): boolean => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > z) !== (ring[j][1] > z) && x < ((ring[j][0] - ring[i][0]) * (z - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) c = !c;
  return c;
};

describe('free-standing GLB landmarks', () => {
  it('every manifest without a building has a placement, and our procedural version steps aside for it', () => {
    const free = LANDMARKS.filter((l) => !l.buildingId);
    expect(free.map((l) => l.url).sort()).toEqual(['models/bruin_bear.glb', 'models/inverted_fountain.glb', 'models/janss_steps.glb', 'models/sculpture_garden.glb', 'models/shapiro_fountain.glb']);
    for (const l of free) {
      const site = siteFor(l)!;
      expect(site, l.url).toBeTruthy();
      expect(GLB_RULES[site.landmarkId], site.landmarkId).toBeTruthy();
      expect(glbFor(site.landmarkId, 'ucla', LANDMARKS)).toBe(l);
    }
    // building landmarks are the exterior scene's business
    expect(siteFor({ url: 'models/powell_library.glb', buildingId: 'way/422876626' })).toBeUndefined();
    // models that are walked in (stadiums, parking decks: no footprint prism, loaded on every setting); dressed buildings are not
    const structural = LANDMARKS.filter((l) => l.structural).map((l) => l.url);
    expect(structural).toContain('models/drake_stadium.glb');
    expect(structural).toContain('models/wallis_annenberg_stadium.glb');
    expect(structural.filter((u) => !/^models\/(drake_stadium|wallis_annenberg_stadium|parking_\w+)\.glb$/.test(u))).toEqual([]);
    expect(structural).not.toContain('models/powell_library.glb');
    expect(glbFor('drake-stadium', 'ucla', LANDMARKS)?.url).toBe('models/drake_stadium.glb');
    // Pauley Pavilion's exterior is a dressed building (no ramps): not structural, and our procedural arena steps aside for it
    expect(structural).not.toContain('models/pauley_pavilion.glb');
    expect(glbFor('pauley-pavilion', 'ucla', LANDMARKS)?.url).toBe('models/pauley_pavilion.glb');
  });

  it('puts the Bruin Bear on its map node and seats it on the ground there', () => {
    const m = manifest('bruin_bear'), site = siteFor(m)!;
    const base = siteBaseY(site, (x, z) => 0.1 * x + 0.02 * z);
    const [plinth] = siteSolids(m, site, base);
    expect(inRing(plinth.ring, -93.4, 6.5)).toBe(true);     // pois.json node/566579946
    expect(inRing(plinth.ring, -94.2, -0.3)).toBe(false);   // where the model was authored (the data's spawn point)
    expect(inRing(plinth.ring, -87.6, 4.4)).toBe(false);    // world/loader.ts SPAWN_OVERRIDES.ucla
    expect(plinth.top - base).toBeCloseTo(2.75);
    expect(base).toBeGreaterThanOrEqual(0.1 * -93.4 + 0.02 * 6.5);
    expect(siteSurface(m, site, base)).toBeNull();
  });

  it('gives the Inverted Fountain a walkable basin, a solid well and rim, and cuts the ground inside the rim', () => {
    const m = manifest('inverted_fountain'), site = siteFor(m)!;
    const base = siteBaseY(site, () => 14);
    const surface = siteSurface(m, site, base)!;
    expect(surface(297, 102.15)).toBeCloseTo(14.2);
    expect(surface(320, 102)).toBeUndefined();
    const [well, rim] = siteSolids(m, site, base);
    expect(inRing(well.ring, 299, 100.65)).toBe(true);
    expect(inRing(well.ring, 297, 104)).toBe(false);
    expect(inRing(rim.ring, 304.7, 102.15) && !inRing(rim.holes![0], 304.7, 102.15)).toBe(true);
    expect(inRing(rim.holes![0], 297, 102.15)).toBe(true);
    expect(rim.top - base).toBeLessThan(1.07);              // a jump (6.2 m/s, g 18) clears it
    expect(site.holes![0].radius).toBeLessThan(7.96);
  });

  it('serves the Janss Steps ramps bottom to top without a step a walker cannot take', () => {
    const m = manifest('janss_steps'), site = siteFor(m)!;
    const surface = siteSurface(m, site, siteBaseY(site, () => 99))!;
    expect(surface(43.01, -132.2)).toBeCloseTo(4.25, 1);
    expect(surface(108, -132.2)).toBeCloseTo(17.85);
    let prev = surface(43.01, -132.2)!;
    for (let x = 43.1; x <= 110; x += 0.1) { const y = surface(x, -132.2)!; expect(Math.abs(y - prev)).toBeLessThan(0.35); prev = y; }
    expect(siteCutRects(m, site)).toHaveLength(m.ramps.length);
    expect(siteSolids(m, site, 0)).toHaveLength(m.solids.length);
  });

  it('keeps the sculpture plaques in step with the research notes and supersedes only the garden pieces', () => {
    const site = GLB_SITES.find((s) => s.slug === 'sculpture_garden')!;
    const notes = JSON.parse(readFileSync(fileURLToPath(new URL('../../../data/arch/sculpture_garden/refs/notes.json', import.meta.url)), 'utf8'));
    expect(site.works!.map((w) => [w.title, w.artist, w.pos, w.verified])).toEqual(notes.modelPlacement.works.map((w: { title: string; artist: string; game: number[]; positionVerified: boolean }) => [w.title, w.artist, w.game, w.positionVerified]));
    expect(siteCoversPiece(site, 358.7, -467.9, 'Pensive')).toBe(true);                       // inside the model
    expect(siteCoversPiece(site, 320.8, -500.8, 'Walking Man')).toBe(true);                   // just outside, same work
    expect(siteCoversPiece(site, 288, -519.7, 'Bas Relief II')).toBe(true);
    expect(siteCoversPiece(site, 448.1, -531.1, 'Tower of Masks')).toBe(false);               // just outside, no stand-in
    expect(siteCoversPiece(site, -223.5, 10.3, 'John R. Wooden')).toBe(false);                // elsewhere on campus
  });
});
