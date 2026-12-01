/**
 * Romanesque texture override for Royce Hall and Powell Library ONLY.
 *
 * NOTE FOR WHOEVER OWNS THE EXTERIOR VISUALS (client/src/world, tools/blender, the landmark GLBs):
 *
 * - What this does. After `loadLandmarkModel` has loaded `models/royce_hall.glb` or
 *   `models/powell_library.glb`, the kit materials listed in ROMANESQUE_ROLES below (by their
 *   `ucla_<name>` material name) are CLONED and the clones get real scanned textures (CC0, Poly Haven;
 *   files and provenance in client/public/textures/romanesque/manifest.json and
 *   data/textures/romanesque/SOURCES.json): base colour, normal and roughness. Everything else on the
 *   material stays as exported: the baked AO map on the second UV set, colour factor, vertex data,
 *   double-sidedness. Materials that are not listed (roof, ornament, paving, glass, door, hedge, flat
 *   roof, ...) are not touched. No GLB, kit file or generated manifest is edited; the only change outside
 *   this module is the two-line hook in landmarks.ts.
 * - Which buildings. Only the slugs in ROMANESQUE_SLUGS. Any other landmark (Haines, Kaplan, the
 *   generated buildings) takes the early `return null` in `romanesqueOverride` and renders exactly as
 *   before; each GLB also has its own material instances, so nothing is shared between landmarks.
 * - Scale. The kit's planar UVs are "metres / kit tile" (materials.py SPECS[...]['tile'], mirrored in
 *   KIT_TILE). Each scanned texture has a physical size in the manifest (`tileMetres`), so
 *   texture.repeat = kitTile / tileMetres puts bricks at real size and keeps them continuous across
 *   faces. The banded / tower composites keep V repeat = 1, so their stone courses stay on the kit's
 *   modelled rustication courses (period 0.55 m / 0.6 m); only U is re-spaced.
 * - How to turn it off. `?romanesque=0` in the URL (procedural kit textures everywhere, nothing is
 *   fetched). `?romanesque=1k` halves the texture size on the GPU, `?romanesque=2k` forces full size.
 *   Without the flag: full size (2K colour + normal, 1K roughness) on desktops, 1K on machines that
 *   report 4 GB of memory or less, off on phones (coarse pointer and a small screen), which keep the
 *   kit's procedural textures. `?romanesqueSkip=ucla_tower,ucla_stone` leaves
 *   single materials procedural, for A/B checks. Deleting the hook in landmarks.ts removes it for good.
 * - Where this should really live. This is a stop-gap. The better long-term home for these textures
 *   is the Blender kit: define Royce/Powell-specific materials in ucla_arch (materials.define(...)
 *   with image textures instead of textures.py generators) so the bakes, the Blender renders and the
 *   exported GLBs all agree, and then delete this module and its hook.
 */

import * as THREE from 'three';

/** The only landmarks that are ever overridden. */
export const ROMANESQUE_SLUGS: readonly string[] = ['royce_hall', 'powell_library'];

export const ROMANESQUE_DIR = 'textures/romanesque/';

/** World-space metres covered by one UV unit of each kit material (tools/blender/ucla_arch/materials.py SPECS). */
export const KIT_TILE: Readonly<Record<string, readonly [number, number]>> = {
  ucla_brick: [2.0, 1.0],
  ucla_banded: [2.0, 1.1],
  ucla_tower: [2.0, 1.2],
  ucla_stone: [2.0, 2.0],
};

export interface RoleSpec {
  /** Key in manifest.json `textures`. */
  role: string;
  /** Strength of the scanned normal map (the kit's value was tuned for its procedural normals). */
  normalScale: number;
  /** Physical size to lay the texture at, when it should differ from the manifest's `tileMetres`. */
  tileMetres?: readonly [number, number];
  /** The texture bakes courses the geometry depends on: V must keep repeat 1 (checked in tests). */
  lockV?: boolean;
}

/**
 * Kit material name -> sourced texture role. Materials not listed here are left alone:
 * - ucla_roof: tried with `roof_tile` (clay_roof_tiles_02 at a 4 m tile) and reverted. The colour was
 *   truer in sun, but the scan's small tiles lost the barrel-tile rows and went muddy brown in shade.
 * - ucla_ornament: its texture IS the ornament (painted bands locked to the 2.0 x 2.1 m tile).
 * - ucla_paving: its texture holds the brick-band grid the plaza geometry is laid out on.
 * - glass, door, hedge, flat roof, dark, metal, lamp: not masonry.
 */
export const ROMANESQUE_ROLES: Readonly<Record<string, RoleSpec>> = {
  ucla_brick: { role: 'brick_wall', normalScale: 1.0 },
  ucla_banded: { role: 'banded', normalScale: 1.0, lockV: true },
  ucla_tower: { role: 'tower', normalScale: 1.0, lockV: true },
  ucla_stone: { role: 'stone_band', normalScale: 0.6 },
};

export type RomanesqueMode = 'off' | '1k' | 'full';

export interface RomanesqueOptions { mode: RomanesqueMode; skip: ReadonlySet<string> }

/** `?romanesque=0|off` off, `1k` half size, `1|2k|full` full size; default: off on phones, 1k on low-memory machines, else full. */
export function readRomanesqueOptions(search: string, phone: boolean, lowMemory = false): RomanesqueOptions {
  const q = new URLSearchParams(search);
  const v = (q.get('romanesque') ?? '').toLowerCase();
  const mode: RomanesqueMode = v === '0' || v === 'off' ? 'off' : v === '1k' ? '1k' : v === '1' || v === '2k' || v === 'full' ? 'full' : phone ? 'off' : lowMemory ? '1k' : 'full';
  return { mode, skip: new Set((q.get('romanesqueSkip') ?? '').split(',').map((s) => s.trim()).filter(Boolean)) };
}

/** `models/royce_hall.glb` -> `royce_hall`. */
export function slugOfUrl(url: string): string {
  return url.split(/[?#]/)[0].split('/').pop()!.replace(/\.glb$/i, '');
}

/** The role a kit material gets on a landmark, or null when it keeps its own textures. */
export function roleFor(slug: string, materialName: string, opts: RomanesqueOptions = { mode: 'full', skip: new Set() }): RoleSpec | null {
  if (opts.mode === 'off' || !ROMANESQUE_SLUGS.includes(slug) || opts.skip.has(materialName)) return null;
  return Object.prototype.hasOwnProperty.call(ROMANESQUE_ROLES, materialName) ? ROMANESQUE_ROLES[materialName] : null;
}

/** Texture repeat that lays a `tileMetres` texture over UVs measured in kit tiles. */
export function repeatFor(materialName: string, spec: RoleSpec, tileMetres: readonly [number, number]): [number, number] {
  const kit = KIT_TILE[materialName];
  const t = spec.tileMetres ?? tileMetres;
  return [kit[0] / t[0], spec.lockV ? 1 : kit[1] / t[1]];
}

export interface RomanesqueManifest {
  textures: Record<string, { files: { albedo: string; normal: string; orm: string }; pixels: [number, number]; tileMetres: [number, number]; bytes: number }>;
}

// ---------------------------------------------------------------------------------------------
// Runtime: shared, reference-counted images; one Texture object per material slot.
// ---------------------------------------------------------------------------------------------

export type Slot = 'albedo' | 'normal' | 'orm';

interface Shared { ready: Promise<THREE.Texture>; users: number }
const shared = new Map<string, Shared>();
let manifestPromise: Promise<RomanesqueManifest> | null = null;

function manifest(): Promise<RomanesqueManifest> {
  manifestPromise ??= fetch(ROMANESQUE_DIR + 'manifest.json').then((r) => {
    if (!r.ok) throw new Error(`manifest.json: HTTP ${r.status}`);
    return r.json() as Promise<RomanesqueManifest>;
  });
  manifestPromise.catch(() => { manifestPromise = null; });
  return manifestPromise;
}

/** Longest side in pixels a slot is decoded to: roughness never needs more than 1K; `1k` mode caps everything. */
export function sizeCap(slot: Slot, mode: RomanesqueMode): number {
  return mode === '1k' || slot === 'orm' ? 1024 : 2048;
}

async function loadImage(file: string, pixels: [number, number], cap: number): Promise<THREE.Texture> {
  const res = await fetch(ROMANESQUE_DIR + file);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  const blob = await res.blob();
  // Same decoding as GLTFLoader (no flip, no colour conversion), so `flipY = false` means the same thing.
  const opts: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
  const longest = Math.max(pixels[0], pixels[1]);
  if (longest > cap) {
    opts.resizeWidth = Math.round(pixels[0] * cap / longest);
    opts.resizeHeight = Math.round(pixels[1] * cap / longest);
    opts.resizeQuality = 'high';
  }
  const tex = new THREE.Texture(await createImageBitmap(blob, opts));
  tex.name = `romanesque:${file}`;
  return tex;
}

/** One per-slot Texture sharing the cached image (and, in three, its GPU upload); released on dispose. */
async function acquire(file: string, pixels: [number, number], cap: number): Promise<THREE.Texture> {
  const key = `${cap}:${file}`;
  let s = shared.get(key);
  if (!s) {
    s = { ready: loadImage(file, pixels, cap), users: 0 };
    shared.set(key, s);
    s.ready.catch(() => { if (shared.get(key) === s) shared.delete(key); });
  }
  const entry = s;
  entry.users++;
  let base: THREE.Texture;
  try { base = await entry.ready; } catch (err) { entry.users--; throw err; }
  const t = base.clone();
  const release = (): void => {
    t.removeEventListener('dispose', release);
    // last user gone: forget the image so it can be collected (three frees the shared GPU texture itself)
    if (--entry.users <= 0 && shared.get(key) === entry) shared.delete(key);
  };
  t.addEventListener('dispose', release);
  return t;
}

function configure(t: THREE.Texture, slot: Slot, repeat: [number, number], anisotropy: number): THREE.Texture {
  t.flipY = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = slot === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

const MAP_SLOTS = ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'emissiveMap'] as const;

let cachedOptions: RomanesqueOptions | null = null;
function currentOptions(): RomanesqueOptions {
  if (!cachedOptions) {
    const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 700;
    const gb = typeof navigator === 'undefined' ? undefined : (navigator as { deviceMemory?: number }).deviceMemory;
    cachedOptions = readRomanesqueOptions(typeof location === 'undefined' ? '' : location.search, phone, gb !== undefined && gb <= 4);
  }
  return cachedOptions;
}

/**
 * Called by `loadLandmarkModel` BEFORE it loads `url`. Returns null (and fetches nothing) unless the
 * model is one of ROMANESQUE_SLUGS and the override is on; otherwise starts fetching the manifest and
 * returns the function that swaps the textures into the loaded model. That function never rejects:
 * a material whose textures fail to load simply keeps its kit textures.
 */
export function romanesqueOverride(url: string, opts: RomanesqueOptions = currentOptions()): ((root: THREE.Object3D, anisotropy: number) => Promise<void>) | null {
  const slug = slugOfUrl(url);
  if (opts.mode === 'off' || !ROMANESQUE_SLUGS.includes(slug)) return null;
  const man = manifest();
  man.catch(() => { /* reported in apply */ });

  return async (root, anisotropy) => {
    try {
      const textures = (await man).textures;
      // Every material instance that gets a role (GLTFLoader may hold several instances of one name).
      const targets = new Map<THREE.MeshStandardMaterial, RoleSpec>();
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const spec = roleFor(slug, m.name, opts);
          if (spec && textures[spec.role] && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) targets.set(m as THREE.MeshStandardMaterial, spec);
        }
      });

      const replaced = new Map<THREE.Material, THREE.Material>();
      const dropped: THREE.Texture[] = [];
      await Promise.all([...targets].map(async ([orig, spec]) => {
        const entry = textures[spec.role];
        const got = await Promise.allSettled((['albedo', 'normal', 'orm'] as const).map((slot) => acquire(entry.files[slot], entry.pixels, sizeCap(slot, opts.mode))));
        if (got.some((g) => g.status === 'rejected')) {
          for (const g of got) if (g.status === 'fulfilled') g.value.dispose();
          console.warn(`[romanesque] ${slug}/${orig.name}: textures failed to load, keeping the kit material`, got.find((g) => g.status === 'rejected'));
          return;
        }
        const [albedo, normal, orm] = got.map((g) => (g as PromiseFulfilledResult<THREE.Texture>).value);
        const repeat = repeatFor(orig.name, spec, entry.tileMetres);
        const m = orig.clone();   // keeps name, colour, aoMap (2nd UV set), side, vertexColors, ...
        for (const t of [orig.map, orig.normalMap, orig.roughnessMap]) if (t) dropped.push(t);
        m.map = configure(albedo, 'albedo', repeat, anisotropy);
        m.normalMap = configure(normal, 'normal', repeat, anisotropy);
        // GLTFLoader negates normalScale.y for meshes without tangents: keep the signs, set the strength.
        m.normalScale.set(Math.sign(orig.normalScale.x || 1) * spec.normalScale, Math.sign(orig.normalScale.y || 1) * spec.normalScale);
        m.roughnessMap = configure(orm, 'orm', repeat, anisotropy);   // green channel; AO stays the baked map
        m.roughness = 1;
        m.userData = { ...orig.userData, romanesque: spec.role };
        replaced.set(orig, m);
      }));

      const inUse = new Set<unknown>();
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => replaced.get(m) ?? m) : replaced.get(mesh.material) ?? mesh.material;
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          for (const k of MAP_SLOTS) { const t = (m as THREE.MeshStandardMaterial)[k]; if (t) inUse.add(t.source); }
        }
      });
      // The kit textures these materials no longer use: free them (nothing else in this GLB uses them).
      for (const t of dropped) {
        if (inUse.has(t.source)) continue;
        t.dispose();
        (t.image as ImageBitmap | undefined)?.close?.();
      }
      for (const orig of replaced.keys()) orig.dispose();
    } catch (err) {
      console.warn(`[romanesque] ${slug}: override not applied, keeping the kit materials`, err);
    }
  };
}
