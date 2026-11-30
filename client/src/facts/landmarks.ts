// Default landmark list for the Landmarks tab. The integrator may pass any LandmarkDef[] instead; this helper
// resolves the well-known spots against the loaded data (buildings, POIs, fact places) so positions always
// come from the data files, and appends every POI flagged `landmark`. Pure.

import type { Building, ClassroomFile, FactFile, PoiFile, XZ, ZoneId } from '../../../shared/types.ts';
import type { LandmarkDef } from './types.ts';

export interface LandmarkSources {
  zones?: ReadonlyArray<{ id: ZoneId; buildings: ReadonlyArray<Pick<Building, 'id' | 'name' | 'centroid' | 'entrances'>> }> | null;
  pois?: PoiFile | null;
  facts?: Pick<FactFile, 'places'> | null;
  classrooms?: ClassroomFile | null;
}

interface Wanted {
  id: string;
  name: string;
  match: RegExp;
  zone?: ZoneId;
  /** Classroom the landmark is, when it is a room. */
  classroomId?: string;
  blurb: string;
}

const WANTED: readonly Wanted[] = [
  { id: 'royce-hall', name: 'Royce Hall', match: /^royce hall$/i, blurb: 'Twin-towered concert hall on Dickson Plaza' },
  { id: 'powell-library', name: 'Powell Library', match: /^powell library/i, blurb: 'The undergraduate library facing Royce' },
  { id: 'janss-steps', name: 'Janss Steps', match: /^janss steps$/i, blurb: 'The original grand entrance to campus' },
  { id: 'bruin-bear', name: 'Bruin Bear', match: /^(the )?bruin bear$/i, blurb: 'The bronze bear in Bruin Plaza' },
  { id: 'inverted-fountain', name: 'Inverted Fountain', match: /^inverted fountain$/i, blurb: 'Water flows inward, not up' },
  { id: 'pauley-pavilion', name: 'Pauley Pavilion', match: /pauley pavilion/i, blurb: 'Home court of Bruin basketball' },
  { id: 'boelter-3420', name: 'Boelter 3420', match: /^boelter hall$/i, classroomId: 'BOELTER-3420', blurb: 'The room where the first ARPANET message was sent' },
  { id: 'fox-theater', name: 'Fox Westwood Village Theater', match: /^fox (westwood )?(village )?theat/i, blurb: 'Westwood’s white-towered movie palace' },
  { id: 'rose-bowl', name: 'Rose Bowl', match: /^rose bowl( stadium)?$/i, zone: 'rosebowl', blurb: 'UCLA football’s home in Pasadena' },
  { id: 'jackie-robinson-stadium', name: 'Jackie Robinson Stadium', match: /^jackie robinson stadium$/i, blurb: 'Bruin baseball’s ballpark' },
];

function slug(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/**
 * Builds the landmark list. `unresolved` names the wanted landmarks the data has no position for (they are
 * left out rather than invented).
 */
export function buildLandmarks(src: LandmarkSources): { landmarks: LandmarkDef[]; unresolved: string[] } {
  const landmarks: LandmarkDef[] = [];
  const unresolved: string[] = [];
  const usedPoi = new Set<string>();
  const usedNames = new Set<string>();
  const pois = (src.pois?.pois ?? []).filter((p) => !!p && typeof p.id === 'string' && Array.isArray(p.pos));

  for (const w of WANTED) {
    let def: LandmarkDef | null = null;
    const base = { id: w.id, name: w.name, blurb: w.blurb };
    const okZone = (z: ZoneId): boolean => !w.zone || w.zone === z;
    // 1. a fact place tied to the classroom (most precise for rooms)
    if (w.classroomId) {
      const p = (src.facts?.places ?? []).find((pl) => pl.classroomId === w.classroomId);
      if (p) def = { ...base, zone: p.zone, pos: p.pos, classroomId: w.classroomId, buildingId: p.buildingId };
    }
    // 2. a named POI (prefer ones flagged landmark)
    if (!def) {
      const cands = pois.filter((p) => p.name && w.match.test(p.name) && okZone(p.zone));
      const poi = cands.find((p) => p.landmark) ?? cands[0];
      if (poi) { def = { ...base, zone: poi.zone, pos: poi.pos, poiId: poi.id, buildingId: poi.buildingId }; usedPoi.add(poi.id); }
    }
    // 3. a named building (stand at its first entrance)
    if (!def) {
      for (const z of src.zones ?? []) {
        if (!z || !okZone(z.id)) continue;
        const b = (z?.buildings ?? []).find((bb) => bb.name && w.match.test(bb.name) && !bb.id.includes('#'));
        if (b) { def = { ...base, zone: z.id, pos: (b.entrances?.[0] ?? b.centroid) as XZ, buildingId: b.id, classroomId: w.classroomId }; break; }
      }
    }
    // 4. a fact place with that name
    if (!def) {
      const p = (src.facts?.places ?? []).find((pl) => w.match.test(pl.name) && okZone(pl.zone));
      if (p) def = { ...base, zone: p.zone, pos: p.pos, buildingId: p.buildingId };
    }
    if (def) { landmarks.push(def); usedNames.add(slug(w.name)); } else unresolved.push(w.name);
  }

  for (const p of pois) {
    if (!p.landmark || !p.name || usedPoi.has(p.id)) continue;
    const id = slug(p.name);
    if (usedNames.has(id) || landmarks.some((l) => l.id === id)) continue;
    landmarks.push({ id, name: p.name, zone: p.zone, pos: p.pos, poiId: p.id, buildingId: p.buildingId });
  }
  return { landmarks, unresolved };
}
