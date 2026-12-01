// The client's copy of THE ENTERABLE RULE (shared/importance.ts): which buildings get a door and an interior.
// One ImportanceCtx is installed once the world files are in (main.ts: loadImportance) and everything asks it
// through data/campus.ts isEnterable() / importanceOf(). Until then only the built-in registries apply (the signature
// interiors, landmark buildings and minigame venues), so nothing gets a door by accident.
// No three.js / DOM besides fetch in loadImportance, so node scripts and tests can install a context from files.

import {
  buildingImportance, importanceContext, summarizeImportance,
  type Importance, type ImportanceBuilding, type ImportanceCtx, type ImportanceInput, type ImportanceSummary,
} from '../../../shared/importance.ts';
import type { ClassroomFile, DormFile, FactFile, PoiFile, TunnelFile, Zone, ZoneId } from '../../../shared/types.ts';

let input: ImportanceInput = {};
let ctx: ImportanceCtx = importanceContext(input);
let installed = false;
const listeners = new Set<() => void>();

/** Install the rule's data (replaces what was there) and tell the listeners (door markers are rebuilt). */
export function installImportance(next: ImportanceInput): ImportanceCtx {
  input = next;
  ctx = importanceContext(input);
  installed = true;
  for (const fn of listeners) fn();
  return ctx;
}
/**
 * Plug more ids into the registries: `signature` = buildings with a bespoke signature interior
 * (client/src/interior/signature registers its building ids here), `landmarkBuildings` = landmark models.
 */
export function extendImportance(extra: { signature?: Iterable<string>; landmarkBuildings?: Iterable<string> }): ImportanceCtx {
  return installImportance({
    ...input,
    signature: [...(input.signature ?? []), ...(extra.signature ?? [])],
    landmarkBuildings: [...(input.landmarkBuildings ?? []), ...(extra.landmarkBuildings ?? [])],
  });
}
export function importanceCtx(): ImportanceCtx { return ctx; }
/** True once the world files were installed (false: built-in registries only). */
export function importanceInstalled(): boolean { return installed; }
export function importanceOf(b: ImportanceBuilding): Importance { return buildingImportance(b, ctx); }
export function importanceSummary(buildings: ReadonlyArray<ImportanceBuilding>): ImportanceSummary { return summarizeImportance(buildings, ctx); }
/** Called after every install / extend. Returns the unsubscribe function. */
export function onImportanceChanged(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }

/** The rule's input from parsed world files (any optional file may be null). */
export function importanceInputFromFiles(files: {
  zones: Partial<Record<ZoneId, Pick<Zone, 'buildings'> | null | undefined>>; classrooms?: ClassroomFile | null; dorms?: DormFile | null;
  tunnels?: TunnelFile | null; facts?: FactFile | null; pois?: PoiFile | null;
}): ImportanceInput {
  return {
    zones: files.zones, classrooms: files.classrooms?.classrooms ?? null, offCampus: files.classrooms?.offCampus ?? null,
    dorms: files.dorms?.dorms ?? null, tunnelNodes: files.tunnels?.nodes ?? null, factPlaces: files.facts?.places ?? null, pois: files.pois?.pois ?? null,
  };
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null;
    return (await res.json()) as T;
  } catch { return null; }
}

/** Fetch the files the rule reads besides the zone + classroom list (already loaded by the caller) and install it. */
export async function loadImportance(ucla: Pick<Zone, 'buildings'>, classrooms: ClassroomFile | null, base = 'world/'): Promise<ImportanceCtx> {
  const [dorms, tunnels, facts, pois] = await Promise.all([
    fetchJson<DormFile>(`${base}dorms.json`), fetchJson<TunnelFile>(`${base}tunnels.json`), fetchJson<FactFile>(`${base}facts.json`), fetchJson<PoiFile>(`${base}pois.json`),
  ]);
  return installImportance(importanceInputFromFiles({ zones: { ucla }, classrooms, dorms, tunnels, facts, pois }));
}
