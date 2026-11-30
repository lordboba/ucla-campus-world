// Documented override tables (data/building-overrides.json, data/classroom-overrides.json):
// types, validation and loaders. The tables are data, not code, so every exception to the generic
// OSM / matching rules stays reviewable in one place with its justification and source.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ZoneId } from '../../shared/types.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const BUILDING_OVERRIDES_FILE = resolve(ROOT, 'data/building-overrides.json');
export const CLASSROOM_OVERRIDES_FILE = resolve(ROOT, 'data/classroom-overrides.json');

/** One row of data/building-overrides.json (keyed by Building.id). */
export interface BuildingOverride {
  label?: string;          // human-readable label of the row (not used by code)
  zone?: ZoneId;           // zone whose file carries the building; default 'ucla'
  name?: string;           // display name for the building
  levels?: number;         // numbered floors 1..levels
  basementLevels?: number; // floors below floor 1
  ignoreOsmHeight?: boolean; // the OSM `height` tag is not credible: drop it and derive height (and, without a levels
                           // row or building:levels tag, levels) from the generic no-height rules of osm-geo.ts
  minHeight?: number;      // metres; 0 = the building stands on the ground: replaces a documented-wrong OSM
                           // min_height / building:min_level (an elevated outline has no door and cannot host rooms)
  why: string;
  source: string;
}
export interface BuildingOverridesFile { buildings: Record<string, BuildingOverride> }

export interface OffCampusOverride {
  name: string; address: string; lat: number; lon: number;
  osmId: string; // "way/<id>" of the footprint inside `bbox`
  bbox: { minLon: number; minLat: number; maxLon: number; maxLat: number };
}
/** codes.<CODE>: either an on-campus Building.id or an off-campus site. */
export interface CodeOverride { osmId?: string; offCampus?: OffCampusOverride; method: string; why: string; source: string }
/** rooms[]: rooms of `code` whose derived floor is within [minFloor, maxFloor] sit in `osmId`. */
export interface RoomRule { code: string; minFloor?: number; maxFloor?: number; osmId: string; method: string; why: string; source: string }
/** expect.<CODE>: the matched building must be `osmId` (if given) and lie within maxMeters of lat/lon. */
export interface PlacementExpectation { osmId?: string; lat: number; lon: number; maxMeters: number; why: string }
export interface ClassroomOverridesFile {
  codes: Record<string, CodeOverride>;
  rooms: RoomRule[];
  expect: Record<string, PlacementExpectation>;
}

const OSM_ID = /^(way|relation)\/\d+(#\d+)?$/;
const OVERRIDE_ZONES: readonly ZoneId[] = ['ucla', 'rosebowl', 'jrs'];
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length >= 10;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Problems in a building-overrides table (empty = valid). */
export function validateBuildingOverrides(f: BuildingOverridesFile): string[] {
  const errs: string[] = [];
  if (!f || typeof f.buildings !== 'object' || !f.buildings) return ['buildings: missing'];
  for (const [id, o] of Object.entries(f.buildings)) {
    if (!OSM_ID.test(id)) errs.push(`${id}: not an OSM id`);
    if (!isText(o.why)) errs.push(`${id}: missing why`);
    if (!isText(o.source)) errs.push(`${id}: missing source`);
    if (o.levels == null && o.basementLevels == null && !o.name && !o.ignoreOsmHeight && o.minHeight == null) errs.push(`${id}: row changes nothing`);
    if (o.minHeight != null && !(typeof o.minHeight === 'number' && o.minHeight >= 0 && o.minHeight <= 200)) errs.push(`${id}: minHeight`);
    if (o.levels != null && !(isInt(o.levels) && o.levels >= 1 && o.levels <= 60)) errs.push(`${id}: levels`);
    if (o.basementLevels != null && !(isInt(o.basementLevels) && o.basementLevels >= 1 && o.basementLevels <= 6)) errs.push(`${id}: basementLevels`);
    if (o.name != null && !o.name.trim()) errs.push(`${id}: empty name`);
    if (o.zone != null && !OVERRIDE_ZONES.includes(o.zone)) errs.push(`${id}: unknown zone`);
    if (o.ignoreOsmHeight != null && typeof o.ignoreOsmHeight !== 'boolean') errs.push(`${id}: ignoreOsmHeight`);
  }
  return errs;
}

/** Problems in a classroom-overrides table (empty = valid). */
export function validateClassroomOverrides(f: ClassroomOverridesFile): string[] {
  const errs: string[] = [];
  if (!f || typeof f.codes !== 'object' || !Array.isArray(f.rooms) || typeof f.expect !== 'object') return ['codes / rooms / expect: missing'];
  const okLatLon = (lat: unknown, lon: unknown) => typeof lat === 'number' && typeof lon === 'number' && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  for (const [code, o] of Object.entries(f.codes)) {
    if (code !== code.toUpperCase().trim()) errs.push(`codes.${code}: code must be upper case`);
    if (!isText(o.why)) errs.push(`codes.${code}: missing why`);
    if (!isText(o.source)) errs.push(`codes.${code}: missing source`);
    if (!o.method) errs.push(`codes.${code}: missing method`);
    if (!!o.osmId === !!o.offCampus) errs.push(`codes.${code}: exactly one of osmId / offCampus`);
    if (o.osmId && !OSM_ID.test(o.osmId)) errs.push(`codes.${code}: osmId`);
    if (o.offCampus) {
      const s = o.offCampus;
      if (!s.name || !s.address) errs.push(`codes.${code}: offCampus name/address`);
      if (!okLatLon(s.lat, s.lon)) errs.push(`codes.${code}: offCampus lat/lon`);
      if (!OSM_ID.test(s.osmId ?? '')) errs.push(`codes.${code}: offCampus osmId`);
      const b = s.bbox;
      if (!b || !(b.minLon < s.lon && s.lon < b.maxLon && b.minLat < s.lat && s.lat < b.maxLat)) errs.push(`codes.${code}: offCampus bbox must contain lat/lon`);
      else if (b.maxLon - b.minLon > 0.01 || b.maxLat - b.minLat > 0.01) errs.push(`codes.${code}: offCampus bbox too large`);
    }
  }
  f.rooms.forEach((r, i) => {
    if (!r.code || !OSM_ID.test(r.osmId ?? '')) errs.push(`rooms[${i}]: code / osmId`);
    if (r.minFloor == null && r.maxFloor == null) errs.push(`rooms[${i}]: needs minFloor and/or maxFloor`);
    if ((r.minFloor != null && !isInt(r.minFloor)) || (r.maxFloor != null && !isInt(r.maxFloor))) errs.push(`rooms[${i}]: floors must be integers`);
    if (!isText(r.why) || !isText(r.source) || !r.method) errs.push(`rooms[${i}]: missing method / why / source`);
  });
  for (const [code, e] of Object.entries(f.expect)) {
    if (!okLatLon(e.lat, e.lon) || !(e.maxMeters > 0)) errs.push(`expect.${code}: lat / lon / maxMeters`);
    if (e.osmId && !OSM_ID.test(e.osmId)) errs.push(`expect.${code}: osmId`);
    if (!isText(e.why)) errs.push(`expect.${code}: missing why`);
  }
  return errs;
}

export const EMPTY_CLASSROOM_OVERRIDES: ClassroomOverridesFile = { codes: {}, rooms: [], expect: {} };

function readJson<T>(file: string): T | undefined {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as T : undefined;
}

/**
 * Load + validate data/building-overrides.json (throws on an invalid table; empty when the file is absent).
 * Returns the rows of one zone (a row without a `zone` field belongs to 'ucla').
 */
export function loadBuildingOverrides(file = BUILDING_OVERRIDES_FILE, zone: ZoneId = 'ucla'): Record<string, BuildingOverride> {
  const f = readJson<BuildingOverridesFile>(file);
  if (!f) return {};
  const errs = validateBuildingOverrides(f);
  if (errs.length) throw new Error(`${file}: ${errs.join('; ')}`);
  return Object.fromEntries(Object.entries(f.buildings).filter(([, o]) => (o.zone ?? 'ucla') === zone));
}

/** Load + validate data/classroom-overrides.json (throws on an invalid table; empty when the file is absent). */
export function loadClassroomOverrides(file = CLASSROOM_OVERRIDES_FILE): ClassroomOverridesFile {
  const f = readJson<ClassroomOverridesFile>(file);
  if (!f) return EMPTY_CLASSROOM_OVERRIDES;
  const errs = validateClassroomOverrides(f);
  if (errs.length) throw new Error(`${file}: ${errs.join('; ')}`);
  return { codes: f.codes, rooms: f.rooms, expect: f.expect };
}
