// Registry of signature interiors: which Building.id has a hand-authored interior
// and how to load it. Building files (buildings/<key>.ts) are found with
// import.meta.glob and imported lazily, so every building is its own chunk.
//
// A manifest entry whose file does not exist yet is "planned": the building keeps
// the generic interior until buildings/<key>.ts lands (so parallel authors never
// have to edit this file). Files starting with '_' are test fixtures (the demo),
// registered only under the ?sigdemo URL flag or explicitly in tests.

import { EXTRA_ENTRANCES } from '../../../../shared/extraEntrances.ts';
import type { SignatureDef } from './author.ts';

export interface SignatureManifestEntry {
  key: string;
  /** Building.id in zone 'ucla'. */
  buildingId: string;
  name: string;
  /**
   * Real street doors missing from the map data (world x, z on the footprint outline), appended to
   * Building.entrances before the exterior builds its doors (indices continue after the mapped ones).
   * Map them to an interior entrance with Author.entrance(..., { entrances: [index] }).
   * The DATA lives in shared/extraEntrances.ts (EXTRA_ENTRANCES), because the server must know the same doors
   * (relocation rules); list a building there and reference it here.
   */
  extraEntrances?: readonly (readonly [number, number])[];
}

/** One line per signature building. Add yours here, then create buildings/<key>.ts. */
export const SIGNATURE_MANIFEST: readonly SignatureManifestEntry[] = [
  { key: 'powell', buildingId: 'way/422876626', name: 'Powell Library' },
  // OSM has only the rear (Royce Drive) door; the main entrance is the arcaded porch on the quad (south face).
  { key: 'royce', buildingId: 'way/422876632', name: 'Royce Hall', extraEntrances: EXTRA_ENTRANCES.ucla!['way/422876632'] },
  { key: 'kerckhoff', buildingId: 'way/422876581', name: 'Kerckhoff Hall' },
];

/** The demo / test fixture interior and the synthetic building it is attached to. */
export const DEMO_KEY = '_demo';
export const DEMO_BUILDING_ID = 'test/signature-demo';

type Loader = () => Promise<{ default: SignatureDef }>;
const MODULES = import.meta.glob<{ default: SignatureDef }>('./buildings/*.ts');

/** Loader of buildings/<key>.ts, or undefined when the file does not exist. */
export function moduleLoader(key: string): Loader | undefined { return MODULES[`./buildings/${key}.ts`] as Loader | undefined; }
/** Keys of every building file present (fixtures included). */
export function moduleKeys(): string[] { return Object.keys(MODULES).map((p) => p.replace(/^\.\/buildings\//, '').replace(/\.ts$/, '')).sort(); }

/**
 * Append the manifest's extra entrances to the zone's buildings (idempotent; skipped with ?sig=0 and for
 * buildings whose file is missing). Called on zone data before the exterior is created.
 */
export function addSignatureEntrances(zone: { buildings: { id: string; entrances: [number, number][] }[] }, opts: RegistryOptions = registryOptionsFromUrl()): number {
  if (opts.disabled) return 0;
  let added = 0;
  for (const e of SIGNATURE_MANIFEST) {
    if (!e.extraEntrances?.length || !moduleLoader(e.key)) continue;
    const b = zone.buildings.find((x) => x.id === e.buildingId);
    if (!b) continue;
    for (const [x, z] of e.extraEntrances) {
      if (b.entrances.some((p) => Math.hypot(p[0] - x, p[1] - z) < 0.5)) continue;
      b.entrances.push([x, z]);
      added++;
    }
  }
  return added;
}

export interface RegistryOptions {
  /** Register the demo interior (test flag). */
  demo?: boolean;
  /** Disable every signature interior (?sig=0: compare with the generic interior). */
  disabled?: boolean;
}

/** URL flags: ?sigdemo registers the demo, ?sig=0 disables signature interiors. */
export function registryOptionsFromUrl(search: string = typeof location !== 'undefined' ? location.search : ''): RegistryOptions {
  const q = new URLSearchParams(search);
  return { demo: q.has('sigdemo'), disabled: q.get('sig') === '0' };
}

export class SignatureRegistry {
  private entries = new Map<string, SignatureManifestEntry>();
  private defs = new Map<string, SignatureDef>();
  private pending = new Map<string, Promise<SignatureDef | null>>();
  private failed = new Set<string>();

  constructor(opts: RegistryOptions = {}) {
    if (opts.disabled) return;
    for (const e of SIGNATURE_MANIFEST) if (moduleLoader(e.key)) this.entries.set(e.buildingId, e);
    if (opts.demo && moduleLoader(DEMO_KEY)) this.entries.set(DEMO_BUILDING_ID, { key: DEMO_KEY, buildingId: DEMO_BUILDING_ID, name: 'Signature demo' });
  }

  /** Registered (file present, not failed) entries. */
  list(): SignatureManifestEntry[] { return [...this.entries.values()].filter((e) => !this.failed.has(e.buildingId)); }
  entry(buildingId: string): SignatureManifestEntry | undefined { return this.failed.has(buildingId) ? undefined : this.entries.get(buildingId); }
  byKey(key: string): SignatureManifestEntry | undefined { return this.list().find((e) => e.key === key); }
  has(buildingId: string): boolean { return !!this.entry(buildingId); }
  /** The loaded definition, or null (not a signature building, or still loading). */
  loaded(buildingId: string): SignatureDef | null { return this.defs.get(buildingId) ?? null; }

  /** Load (once) the definition of a building; null when it has none or the chunk failed. */
  load(buildingId: string): Promise<SignatureDef | null> {
    const e = this.entry(buildingId);
    if (!e) return Promise.resolve(null);
    const have = this.defs.get(buildingId);
    if (have) return Promise.resolve(have);
    let p = this.pending.get(buildingId);
    if (!p) {
      p = moduleLoader(e.key)!().then((m) => {
        const def = m.default;
        if (!def || typeof def.build !== 'function') throw new Error(`buildings/${e.key}.ts has no default defineSignature(...) export`);
        this.defs.set(buildingId, def);
        return def;
      }).catch((err) => {
        console.warn(`[signature] ${e.key} failed to load; using the generic interior`, err);
        this.failed.add(buildingId);
        return null;
      });
      this.pending.set(buildingId, p);
    }
    return p;
  }

  /** Fetch every registered chunk in the background (small: geometry is built on entry). */
  preloadAll(): Promise<unknown> { return Promise.all(this.list().map((e) => this.load(e.buildingId))); }
}
