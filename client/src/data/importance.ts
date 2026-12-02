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
import { loadJson } from './json.ts';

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
/**
 * The rule for one building, remembered per building object for the installed context: start-up asks ~314,000
 * times for 1,454 buildings (door collection, directory, stamp filters, labels ...). An entry is only used while
 * the context is the same object and every building field the rule reads is unchanged (entrances are appended and
 * buildings renamed after loading), so the answer is always what buildingImportance() would return now.
 * The returned object is shared: read it, do not change it.
 */
interface Memo { ctx: ImportanceCtx; imp: Importance; kind: string | undefined; name: string | undefined; doors: number; outline: number; minHeight: number | undefined; id: string }
const memo = new WeakMap<ImportanceBuilding, Memo>();
export function importanceOf(b: ImportanceBuilding): Importance {
  const doors = b.entrances?.length ?? 0, outline = b.footprint === undefined ? -1 : b.footprint.length;
  const m = memo.get(b);
  if (m && m.ctx === ctx && m.id === b.id && m.kind === b.kind && m.name === b.name && m.doors === doors && m.outline === outline && m.minHeight === b.minHeight) return m.imp;
  const imp = buildingImportance(b, ctx);
  memo.set(b, { ctx, imp, kind: b.kind, name: b.name, doors, outline, minHeight: b.minHeight, id: b.id });
  return imp;
}
export function importanceSummary(buildings: ReadonlyArray<ImportanceBuilding>): ImportanceSummary { return summarizeImportance(buildings, ctx); }
/** Called after every install / extend. Returns the unsubscribe function. */
export function onImportanceChanged(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }

/** The rule's input from parsed world files (any optional file may be null). */
export function importanceInputFromFiles(files: {
  zones: Partial<Record<ZoneId, Pick<Zone, 'buildings'> | null | undefined>>; classrooms?: ClassroomFile | null; dorms?: DormFile | null;
  tunnels?: TunnelFile | null; facts?: FactFile | null; pois?: PoiFile | null; dining?: DiningVenues | null;
}): ImportanceInput {
  return {
    zones: files.zones, classrooms: files.classrooms?.classrooms ?? null, offCampus: files.classrooms?.offCampus ?? null,
    dorms: files.dorms?.dorms ?? null, dining: files.dining?.venues ?? null, tunnelNodes: files.tunnels?.nodes ?? null, factPlaces: files.facts?.places ?? null, pois: files.pois?.pois ?? null,
  };
}

/** The slice of dining.json the rule reads. */
export type DiningVenues = { venues: ReadonlyArray<{ buildingId?: string | null; entry?: string }> };

const fetchJson = loadJson; // shared with every other reader of these files (data/json.ts)

/** Fetch the files the rule reads besides the zone + classroom list (already loaded by the caller) and install it. */
export async function loadImportance(ucla: Pick<Zone, 'buildings'>, classrooms: ClassroomFile | null, base = 'world/'): Promise<ImportanceCtx> {
  const [dorms, dining, tunnels, facts, pois] = await Promise.all([
    fetchJson<DormFile>(`${base}dorms.json`), fetchJson<DiningVenues>(`${base}dining.json`), fetchJson<TunnelFile>(`${base}tunnels.json`), fetchJson<FactFile>(`${base}facts.json`), fetchJson<PoiFile>(`${base}pois.json`),
  ]);
  return installImportance(importanceInputFromFiles({ zones: { ucla }, classrooms, dorms, dining, tunnels, facts, pois }));
}
