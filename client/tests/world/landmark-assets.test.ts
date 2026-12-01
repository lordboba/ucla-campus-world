// Cheap automated checks on every shipped landmark model + manifest, so nobody has to eyeball an export:
// Draco compression, a real (not blank) ambient-occlusion image, triangle / size budgets, finite collision
// data, and a home in the world (an OSM building of its zone, or a free-standing placement).
// Reads only files in the repository: no network, no data/raw.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { siteFor } from '../../src/landmarks/glbSites.ts';
import { LANDMARK_DATA_ZONES } from '../../src/world/landmarks.ts';

const dir = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const MANIFESTS = dir('../../src/world/landmarks/');
const PUBLIC = dir('../../public/');

/** Budgets per model. Raise one only with a measured reason (payload is fetched by every player near it). */
const MAX_GLB_BYTES = 3 * 1024 * 1024;
const MAX_TRIANGLES = 150_000;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
/**
 * Models over MAX_TRIANGLES when the generated set (landmarks/gen) came under this test (2026-12): their own limit,
 * which may only shrink. Not a way to admit a new model: re-export it lighter.
 */
const OVER_TRIANGLES: Readonly<Record<string, number>> = { 'gen/courtside': 159_172 };
/** A far model may have more triangles than its full model only when both are this small (a kiosk: 859 vs 614). */
const FAR_SMALL = 2_000;
/** A flat single-colour WebP of any size is a few hundred bytes; a baked AO map is tens of kilobytes. */
const MIN_AO_BYTES = 4096;

interface Manifest {
  slug: string; name: string; zone: string; buildingId: string | null; url: string;
  /** Generated models (landmarks/gen): the light model shown at a distance, and the flag that `blocks` are the collision. */
  farUrl?: string; ownCollision?: boolean;
  solids: number[][]; ramps: Record<string, number | string>[];
  holes?: number[][][]; clearances?: Record<string, number>[];
  // optional fields of world/landmarks.ts LandmarkManifest (oriented collision, second walkable layer, level ground)
  frame?: Record<string, unknown>;
  walls?: { a: number[]; b: number[]; thickness: number; base: number; top: number; kind: unknown }[];
  blocks?: { ring: number[][]; base: number; top: number; kind: unknown; name?: unknown }[];
  decks?: { ring: number[][]; y: number[]; under?: number }[];
  tunnels?: { id: unknown; a: number[]; b: number[]; width: number; open: unknown; note?: unknown }[];
  gates?: { name: unknown; a: number[]; b: number[] }[];
  apron?: number[][];
}
const isPoint = (p: unknown): boolean => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const isRing = (r: unknown, min = 3): boolean => Array.isArray(r) && r.length >= min && r.every(isPoint);
interface Gltf {
  extensionsUsed?: string[]; extensionsRequired?: string[];
  meshes?: { primitives: { indices?: number; attributes: Record<string, number> }[] }[];
  accessors?: { count: number }[];
  materials?: { name?: string; occlusionTexture?: { index: number } }[];
  textures?: { source?: number; extensions?: Record<string, { source?: number }> }[];
  images?: { bufferView?: number; uri?: string }[];
  bufferViews?: { byteLength: number }[];
}

const readAll = <T>(sub: string): { file: string; data: T }[] => readdirSync(MANIFESTS + sub).filter((f) => f.endsWith('.json')).sort()
  .map((f) => ({ file: MANIFESTS + sub + f, data: JSON.parse(readFileSync(MANIFESTS + sub + f, 'utf8')) as T }));
/** Hand-built manifests (in the entry chunk, but for the Rose Bowl's) and generated ones (landmarks/gen: one lazily loaded chunk). */
const hand = readAll<Manifest>(''), gen = readAll<Manifest>('gen/');
const manifests: Manifest[] = hand.map((e) => e.data);
const all = [...hand.map((e) => ({ ...e, m: e.data, sub: '' })), ...gen.map((e) => ({ ...e, m: e.data, sub: 'gen/' }))];
/** Roof-true collision of hand-built models (landmarks/collision: one lazily loaded chunk). */
const collisions = readAll<{ buildingId: string; blocks: NonNullable<Manifest['blocks']> }>('collision/');
const checkBlock = (b: NonNullable<Manifest['blocks']>[number]): void => {
  expect(isRing(b.ring) && Number.isFinite(b.base) && Number.isFinite(b.top) && b.base < b.top, JSON.stringify(b).slice(0, 300)).toBe(true);
  expect(typeof b.kind === 'string' && (b.name === undefined || typeof b.name === 'string'), JSON.stringify(b).slice(0, 300)).toBe(true);
};

function readGlb(file: string): Gltf {
  const b = readFileSync(file);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = (from: number, to: number): string => new TextDecoder().decode(b.subarray(from, to));
  expect(text(0, 4), `${file} magic`).toBe('glTF');
  expect(dv.getUint32(8, true), `${file} declared length`).toBe(b.byteLength);
  const jsonLen = dv.getUint32(12, true);
  expect(text(16, 20), `${file} first chunk`).toBe('JSON');
  return JSON.parse(text(20, 20 + jsonLen)) as Gltf;
}

const zoneBuildings = new Map<string, Set<string>>();
function buildingsOf(zone: string): Set<string> {
  let s = zoneBuildings.get(zone);
  if (!s) {
    const z = JSON.parse(readFileSync(`${PUBLIC}world/${zone}.json`, 'utf8')) as { buildings: { id: string }[] };
    zoneBuildings.set(zone, (s = new Set(z.buildings.map((b) => b.id))));
  }
  return s;
}

describe('landmark assets', () => {
  it('there are manifests to check', () => { expect(manifests.length).toBeGreaterThanOrEqual(9); expect(gen.length).toBeGreaterThanOrEqual(100); expect(collisions.length).toBeGreaterThanOrEqual(80); });

  // world/landmarks.ts loads the two lazy chunks only for LANDMARK_DATA_ZONES: a file of another zone would never be seen
  it('generated manifests and roof collision belong to zones whose landmark data is loaded', () => {
    for (const { m } of all.filter((e) => e.sub)) expect(LANDMARK_DATA_ZONES, `gen/${m.slug}: zone ${m.zone}`).toContain(m.zone);
    const bySlug = new Map(manifests.map((m) => [m.slug, m]));
    for (const c of collisions) {
      const slug = c.file.replace(/^.*\//, '').replace(/\.json$/, ''), m = bySlug.get(slug);
      expect(m, `collision/${slug}.json has a hand-built manifest`).toBeTruthy();
      expect(c.data.buildingId, `collision/${slug}.json buildingId`).toBe(m!.buildingId);
      expect(LANDMARK_DATA_ZONES, `collision/${slug}: zone ${m!.zone}`).toContain(m!.zone);
    }
  });

  it('roof collision files: blocks are finite and well-formed, files within the size budget', () => {
    for (const c of collisions) {
      expect(statSync(c.file).size, c.file).toBeLessThanOrEqual(MAX_MANIFEST_BYTES);
      expect(Array.isArray(c.data.blocks) && c.data.blocks.length > 0, c.file).toBe(true);
      for (const b of c.data.blocks) checkBlock(b);
    }
  });

  it('a generated model brings its own collision, a light far model, and a building no other generated model has', () => {
    const seen = new Map<string, string>();
    for (const { m } of all.filter((e) => e.sub)) {
      expect(m.ownCollision === true && (m.blocks?.length ?? 0) > 0, `${m.slug}: ownCollision + blocks`).toBe(true);
      expect(m.farUrl, m.slug).toBe(`models/gen/${m.slug}_far.glb`);
      expect(m.buildingId, m.slug).toBeTruthy();
      expect(seen.get(m.buildingId!), `${m.slug}: ${m.buildingId} also modelled by`).toBeUndefined();
      seen.set(m.buildingId!, m.slug);
    }
  });

  for (const { m, file, sub } of all) {
    describe(sub + m.slug, () => {
      const glbPath = PUBLIC + m.url;

      it('manifest is well-formed and within the size budget', () => {
        expect(m.url).toBe(`models/${sub}${m.slug}.glb`);
        expect(file.endsWith(`/${sub}${m.slug}.json`), file).toBe(true);
        expect(m.name.length).toBeGreaterThan(0);
        expect(statSync(file).size).toBeLessThanOrEqual(MAX_MANIFEST_BYTES);
      });

      it('solids and ramps are finite and not inverted', () => {
        for (const s of m.solids) {
          expect(s.length).toBe(5);
          expect(s.every(Number.isFinite), JSON.stringify(s)).toBe(true);
          expect(s[0] <= s[1] && s[2] <= s[3], JSON.stringify(s)).toBe(true);
        }
        for (const r of m.ramps) {
          for (const k of ['x0', 'x1', 'z0', 'z1', 'a0', 'a1', 'h0', 'h1']) expect(Number.isFinite(r[k] as number), `${k} ${JSON.stringify(r)}`).toBe(true);
          expect(r.axis === 'x' || r.axis === 'z', JSON.stringify(r)).toBe(true);
          expect((r.x0 as number) <= (r.x1 as number) && (r.z0 as number) <= (r.z1 as number), JSON.stringify(r)).toBe(true);
        }
      });

      it('optional courtyard holes and walk-under clearances are finite and well-formed', () => {
        for (const ring of m.holes ?? []) {
          expect(ring.length, 'hole ring').toBeGreaterThanOrEqual(3);
          for (const p of ring) expect(p.length === 2 && p.every(Number.isFinite), JSON.stringify(p)).toBe(true);
        }
        for (const c of m.clearances ?? []) {
          for (const k of ['x0', 'x1', 'z0', 'z1', 'under']) expect(Number.isFinite(c[k]), `${k} ${JSON.stringify(c)}`).toBe(true);
          expect(c.x0 < c.x1 && c.z0 < c.z1 && c.under > 0, JSON.stringify(c)).toBe(true);
        }
      });

      it('optional frame, walls, blocks, decks, tunnels, gates and apron are finite and well-formed', () => {
        if (m.frame) {
          for (const k of ['centre', 'u', 'v']) expect(isPoint(m.frame[k]), `frame.${k}`).toBe(true);
          for (const k of ['u', 'v']) expect(Math.abs(Math.hypot(...(m.frame[k] as number[])) - 1), `frame.${k} is a unit vector`).toBeLessThan(1e-3);
          expect(Number.isFinite(m.frame.ground), 'frame.ground').toBe(true);
          for (const [k, v] of Object.entries(m.frame)) if (typeof v === 'number') expect(Number.isFinite(v), `frame.${k}`).toBe(true);
        }
        for (const w of m.walls ?? []) {
          expect(isPoint(w.a) && isPoint(w.b) && [w.thickness, w.base, w.top].every(Number.isFinite), JSON.stringify(w)).toBe(true);
          expect(w.thickness > 0 && w.base < w.top && Math.hypot(w.a[0] - w.b[0], w.a[1] - w.b[1]) > 0, JSON.stringify(w)).toBe(true);
          expect(typeof w.kind, JSON.stringify(w)).toBe('string');
        }
        for (const b of m.blocks ?? []) checkBlock(b);
        for (const d of m.decks ?? []) {
          expect(isRing(d.ring, 4) && d.ring.length === 4, JSON.stringify(d)).toBe(true);
          expect(Array.isArray(d.y) && d.y.length === 4 && d.y.every(Number.isFinite), JSON.stringify(d)).toBe(true);
          if (d.under !== undefined) expect(Number.isFinite(d.under) && d.under > 0, JSON.stringify(d)).toBe(true);
        }
        for (const t of m.tunnels ?? []) {
          expect(isPoint(t.a) && isPoint(t.b) && Number.isFinite(t.width) && t.width > 0 && typeof t.open === 'boolean', JSON.stringify(t)).toBe(true);
          expect((typeof t.id === 'number' || typeof t.id === 'string') && (t.note === undefined || typeof t.note === 'string'), JSON.stringify(t)).toBe(true);
        }
        for (const g of m.gates ?? []) expect(isPoint(g.a) && isPoint(g.b) && typeof g.name === 'string', JSON.stringify(g)).toBe(true);
        if (m.apron) expect(isRing(m.apron), 'apron ring').toBe(true);
      });

      it('has a home: an OSM building of its zone, or a free-standing placement', () => {
        expect(existsSync(`${PUBLIC}world/${m.zone}.json`), `zone ${m.zone}`).toBe(true);
        if (m.buildingId) expect(buildingsOf(m.zone).has(m.buildingId), `${m.buildingId} in ${m.zone}`).toBe(true);
        else expect(siteFor(m), 'placement in landmarks/glbSites.ts').toBeTruthy();
      });

      it('model is Draco-compressed and within the size and triangle budgets', () => {
        expect(existsSync(glbPath), m.url).toBe(true);
        expect(statSync(glbPath).size).toBeLessThanOrEqual(MAX_GLB_BYTES);
        const g = readGlb(glbPath);
        expect(g.extensionsUsed ?? []).toContain('KHR_draco_mesh_compression');
        expect(g.extensionsRequired ?? []).toContain('KHR_draco_mesh_compression');
        let tris = 0;
        for (const mesh of g.meshes ?? []) for (const p of mesh.primitives) tris += (g.accessors![p.indices ?? p.attributes.POSITION].count) / 3;
        expect(tris).toBeGreaterThan(0);
        expect(tris).toBeLessThanOrEqual(OVER_TRIANGLES[sub + m.slug] ?? MAX_TRIANGLES);
        if (m.farUrl) { // the light model: Draco too, within the budgets, not more triangles than the full model + FAR_SLACK
          const far = PUBLIC + m.farUrl;
          expect(existsSync(far), m.farUrl).toBe(true);
          expect(statSync(far).size, m.farUrl).toBeLessThanOrEqual(MAX_GLB_BYTES);
          const f = readGlb(far);
          expect(f.extensionsRequired ?? [], m.farUrl).toContain('KHR_draco_mesh_compression');
          let ft = 0;
          for (const mesh of f.meshes ?? []) for (const p of mesh.primitives) ft += (f.accessors![p.indices ?? p.attributes.POSITION].count) / 3;
          expect(ft > 0 && ft <= Math.max(tris, FAR_SMALL), `${m.farUrl}: ${ft} triangles (near ${tris})`).toBe(true);
        }
      });

      it('ambient-occlusion image, when the model has one, is embedded and not blank', () => {
        const g = readGlb(glbPath);
        const aoImages = new Set<number>();
        for (const mat of g.materials ?? []) {
          if (!mat.occlusionTexture) continue;
          const t = g.textures![mat.occlusionTexture.index];
          const src = t.extensions?.EXT_texture_webp?.source ?? t.source;
          expect(src, `AO texture source of ${mat.name}`).toBeTypeOf('number');
          aoImages.add(src as number);
        }
        for (const i of aoImages) {
          const img = g.images![i];
          expect(img.bufferView, 'AO image embedded in the GLB').toBeTypeOf('number');
          expect(g.bufferViews![img.bufferView as number].byteLength, 'AO image bytes (a constant image is tiny)').toBeGreaterThanOrEqual(MIN_AO_BYTES);
        }
      });
    });
  }
});
