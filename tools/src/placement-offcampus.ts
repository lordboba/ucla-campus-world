// Off-campus classroom buildings (data/classroom-overrides.json codes.<CODE>.offCampus):
// fetches (cached, one small bbox per site) the raw OSM around the published coordinates and turns the
// named OSM way into a full Building record in a local frame centred on the site (OffCampusSite.building).
import { join } from 'node:path';
import type { OffCampusSite } from '../../shared/types.ts';
import { offCampusId } from './classrooms-lib.ts';
import { buildZone } from './osm-build.ts';
import { fetchBBox, type OsmData } from './osm-fetch.ts';
import type { CodeOverride } from './overrides.ts';

/** Build the site from already-loaded OSM data (pure; unit-tested). Throws when the OSM id is not a building there. */
export function offCampusSiteFromOsm(code: string, o: CodeOverride, data: OsmData): OffCampusSite {
  const s = o.offCampus!;
  const { zone } = buildZone({
    id: 'ucla', name: s.name, bbox: s.bbox, origin: { lat: s.lat, lon: s.lon }, spawnNames: [], spawnHint: { lat: s.lat, lon: s.lon },
  }, data);
  const building = zone.buildings.find((b) => b.id === s.osmId);
  if (!building) throw new Error(`off-campus ${code}: ${s.osmId} is not a building inside the configured bbox`);
  if (building.kind === 'part') throw new Error(`off-campus ${code}: ${s.osmId} is a building:part`);
  building.name = s.name;
  building.code = code;
  return {
    id: offCampusId(code), code, name: s.name, address: s.address, lat: s.lat, lon: s.lon, building,
    sourceUrl: (/https?:\/\/\S+/.exec(o.source)?.[0] ?? '').replace(/[),.;]+$/, ''),
    note: o.why,
  };
}

/** All off-campus sites of the override table (raw OSM cached under `cacheDir`). */
export async function buildOffCampusSites(codes: Record<string, CodeOverride>, cacheDir: string, log: (s: string) => void = () => {}): Promise<OffCampusSite[]> {
  const out: OffCampusSite[] = [];
  for (const code of Object.keys(codes).sort()) {
    const o = codes[code];
    if (!o.offCampus) continue;
    const data = await fetchBBox(o.offCampus.bbox, join(cacheDir), 1, log);
    out.push(offCampusSiteFromOsm(code, o, data));
  }
  return out;
}
