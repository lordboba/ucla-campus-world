// The generated models' manifests and the hand-built models' roof collision are lazily loaded chunks
// (world/landmarks.ts loadZoneLandmarkData): what LANDMARKS holds before and after, and that nobody reads it too early.
import { PROCEDURAL_SUPERSEDES } from '../../src/landmarks/supersede.ts';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LANDMARKS, LANDMARK_DATA_ZONES, OUTLINES_DRAWN_BY, landmarksFor, loadZoneLandmarks, zoneLandmarksReady } from '../../src/world/landmarks.ts';

const path = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const SRC = path('../../src/'), DATA = path('../../src/world/landmarks/');
const json = <T>(dir: string): { slug: string; data: T }[] => readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
  .map((f) => ({ slug: f.replace(/\.json$/, ''), data: JSON.parse(readFileSync(dir + f, 'utf8')) as T }));
function walk(dir: string, out: string[] = []): string[] {
  // (a name without a dot is a directory: the node shim of the tests has no isDirectory)
  for (const n of readdirSync(dir)) { const p = `${dir}/${n}`; if (!n.includes('.')) walk(p, out); else if (/\.(ts|cjs|mjs|js)$/.test(n)) out.push(p); }
  return out;
}
type M = { slug: string; zone: string; buildingId: string | null };
const hand = json<M>(DATA).filter((m) => m.slug !== 'rose_bowl'), gen = json<M>(`${DATA}gen/`), roofs = json<{ buildingId: string; blocks: unknown[] }>(`${DATA}collision/`);

describe('lazily loaded landmark data', () => {
  // ONE test, in order: module state (LANDMARKS) is what is under test
  it('before the zone is loaded: hand-built only, and the scene\'s query refuses to answer; after: complete, same objects', async () => {
    expect(LANDMARK_DATA_ZONES).toEqual(['ucla']);
    expect(LANDMARKS.map((l) => l.slug)).toEqual(hand.map((m) => m.slug));
    expect(LANDMARKS.some((l) => l.farUrl || l.ownCollision)).toBe(false);
    expect(zoneLandmarksReady('ucla')).toBe(false);
    expect(() => landmarksFor('ucla', [])).toThrow(/loadZoneLandmarks/);
    const before = [...LANDMARKS];

    await loadZoneLandmarks('ucla');
    expect(zoneLandmarksReady('ucla')).toBe(true);
    // in-place completion: one object per landmark, the ones handed out before
    expect(LANDMARKS.slice(0, before.length).every((l, i) => l === before[i])).toBe(true);
    const handIds = new Set(hand.map((m) => m.data.buildingId).filter(Boolean));
    // a hand-built model wins over a generated one of the same building (Wallis Annenberg Stadium, way/1350369662)
    // ... and an outline drawn by another building's hand-built model gets no generated model either (OUTLINES_DRAWN_BY),
    // nor does a building one of our procedural models supersedes (landmarks/supersede.ts: Straus, Ashe, Wooden, James West)
    const dup = gen.filter((m) => handIds.has(m.data.buildingId) || (m.data.buildingId ?? '') in OUTLINES_DRAWN_BY || (m.data.buildingId ?? '') in PROCEDURAL_SUPERSEDES);
    expect(dup.map((m) => m.data.buildingId).sort()).toEqual([
      'way/1350369662', 'way/188532291', 'way/30724960',
      'way/422876522', 'way/422876578', 'way/422876655',
    ]);
    expect(LANDMARKS.length).toBe(hand.length + gen.length - dup.length);
    expect(LANDMARKS.filter((l) => l.farUrl).length).toBe(gen.length - dup.length);
    const ids = LANDMARKS.map((l) => l.buildingId).filter(Boolean);
    expect(new Set(ids).size, 'one landmark per building id').toBe(ids.length);
    expect(LANDMARKS.find((l) => l.buildingId === 'way/1350369662')!.url).toBe('models/wallis_annenberg_stadium.glb');
    // every roof collision file reached its landmark
    expect(roofs.length).toBeGreaterThanOrEqual(80);
    for (const r of roofs) {
      const lm = LANDMARKS.find((l) => l.slug === r.slug && !l.farUrl)!;
      expect(lm.ownCollision, r.slug).toBe(true);
      expect((lm.walls ?? []).length, r.slug).toBeGreaterThanOrEqual(r.data.blocks.length);
    }
    expect(LANDMARKS.filter((l) => l.ownCollision).length).toBe(roofs.length + gen.length - dup.length);
    // a second call adds nothing
    await loadZoneLandmarks('ucla');
    expect(LANDMARKS.length).toBe(hand.length + gen.length - dup.length);
  });

  it('only world/landmarks.ts reaches the two data sets, through a dynamic import (a static one puts 1.3 MB back into the entry chunk)', () => {
    for (const f of walk(SRC.replace(/\/$/, ''))) {
      const text = readFileSync(f, 'utf8'), rel = f.slice(SRC.length);
      if (/landmarks\/(gen|collision)\//.test(text.replace(/^\s*(\/\/|\*|\/\*).*$/gm, ''))) expect(['world/landmarksGen.ts', 'world/landmarksCollision.ts'], rel).toContain(rel);
      for (const m of text.matchAll(/^.*landmarks(Gen|Collision)\.ts['"].*$/gm)) {
        if (/^\s*(\/\/|\*)/.test(m[0])) continue;
        expect(rel, m[0]).toBe('world/landmarks.ts');
        expect(/import\(\s*['"]\.\/landmarks(Gen|Collision)\.ts['"]\s*\)/.test(m[0]), m[0]).toBe(true);
      }
    }
  });

  it('every test and script that reads the landmark list loads the zone first', () => {
    const forgot: string[] = [];
    for (const dir of ['../', '../../scripts']) {
      for (const f of walk(path(dir).replace(/\/$/, ''))) {
        const text = readFileSync(f, 'utf8');
        const imp = text.match(/import\s*\{([^}]*)\}\s*from\s*['"][^'"]*world\/(landmarks|stairSkips)\.ts['"]/g) ?? [];
        if (imp.some((i) => /\b(LANDMARKS|landmarkById|landmarksFor|landmarkRampRects)\b/.test(i)) && !/await loadZoneLandmarks\(/.test(text)) forgot.push(f);
      }
    }
    expect(forgot).toEqual([]);
  });
});

describe('outlines drawn by another building\'s hand-built model', () => {
  it('get no generated model of their own (the Anderson complex outline under Marion Anderson Hall)', async () => {
    await loadZoneLandmarks('ucla');
    for (const [outline, slug] of Object.entries(OUTLINES_DRAWN_BY)) {
      expect(LANDMARKS.some((l) => l.slug === slug), slug).toBe(true);
      expect(LANDMARKS.filter((l) => l.buildingId === outline), outline).toEqual([]);
    }
  });
});
