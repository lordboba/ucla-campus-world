// Campus index: joins the classroom list with the buildings of zone 'ucla'.
// Every classroom gets a host building: the matched OSM building when the data
// pipeline found one, otherwise a documented nearby stand-in (flagged
// "approximate") so that every room in classrooms.json can be walked into.

import type { Building, Classroom, ClassroomFile, Zone } from '../../../shared/types.ts';

/** Registrar codes without a named OSM building → name of the building that hosts their rooms in the game. */
export const FALLBACK_HOSTS: Record<string, string> = {
  'CARNESL': 'Sproul Hall',     // Carnesale Commons is not mapped (by name) in OpenStreetMap; Sproul Hall is next door
  'CNSI': 'La Kretz Hall',      // the CNSI outline is an elevated block (OSM min_height 25 m) without a ground-level door
  'CLARK': 'Powell Library',    // the William Andrews Clark Memorial Library is off campus (West Adams)
};
const LAST_RESORT_HOST = 'Ackerman Union';

const KIND_LABEL: Record<string, string> = {
  house: 'House', apartments: 'Apartment building', residential: 'Residence', university: 'University building', retail: 'Shop',
  commercial: 'Commercial building', school: 'School building', garage: 'Garage', parking: 'Parking structure', dormitory: 'Dormitory',
  roof: 'Canopy', stadium: 'Stadium', hotel: 'Hotel', church: 'Church', greenhouse: 'Greenhouse', hospital: 'Hospital', office: 'Office building',
  college: 'College building', grandstand: 'Grandstand', industrial: 'Industrial building', auditorium: 'Auditorium', warehouse: 'Warehouse', tent: 'Tent', yes: 'Building',
};

export function isEnterable(b: Building): boolean {
  return b.kind !== 'part' && b.entrances.length > 0 && b.footprint.length >= 3 && (b.minHeight ?? 0) <= 1;
}

export function buildingDisplayName(b: Building): string {
  return b.name ?? `${KIND_LABEL[b.kind] ?? 'Building'} ${b.id.replace(/^(way|relation)\//, '#')}`;
}

export interface DirectoryEntry {
  kind: 'building' | 'classroom';
  id: string;
  title: string;
  sub: string;
  /** lower-cased search text */
  hay: string;
  buildingId: string;
  classroom?: Classroom;
}

export class Campus {
  readonly classrooms: Classroom[];
  readonly classroomById = new Map<string, Classroom>();
  readonly buildingById = new Map<string, Building>();
  /** Classroom.id → Building.id of the building whose interior contains it. */
  readonly hostOf = new Map<string, string>();
  /** Classroom ids whose host is a stand-in (no named OSM building for their registrar code). */
  readonly approximate = new Set<string>();
  readonly roomsByBuilding = new Map<string, Classroom[]>();
  /** Building.id → registrar codes taught there. */
  readonly codesByBuilding = new Map<string, string[]>();
  private dir: DirectoryEntry[] | null = null;

  constructor(readonly zone: Zone, file: ClassroomFile) {
    this.classrooms = file.classrooms;
    const byName = new Map<string, Building>();
    for (const b of zone.buildings) {
      this.buildingById.set(b.id, b);
      if (b.name && isEnterable(b) && !byName.has(b.name)) byName.set(b.name, b);
    }
    const lastResort = byName.get(LAST_RESORT_HOST) ?? zone.buildings.find(isEnterable);
    for (const c of file.classrooms) {
      this.classroomById.set(c.id, c);
      let host = c.osmBuildingId ? this.buildingById.get(c.osmBuildingId) : undefined;
      if (host && !isEnterable(host)) host = undefined;
      if (!host) {
        host = byName.get(FALLBACK_HOSTS[c.buildingCode] ?? '') ?? lastResort;
        if (host) this.approximate.add(c.id);
      }
      if (!host) continue;
      this.hostOf.set(c.id, host.id);
      const list = this.roomsByBuilding.get(host.id);
      if (list) list.push(c); else this.roomsByBuilding.set(host.id, [c]);
      const codes = this.codesByBuilding.get(host.id) ?? [];
      if (!codes.includes(c.buildingCode)) { codes.push(c.buildingCode); this.codesByBuilding.set(host.id, codes); }
    }
  }

  roomsOf(buildingId: string): Classroom[] { return this.roomsByBuilding.get(buildingId) ?? []; }
  hostBuilding(classroomId: string): Building | undefined { return this.buildingById.get(this.hostOf.get(classroomId) ?? ''); }

  /** All enterable buildings and all classrooms, for the map directory. */
  directory(): DirectoryEntry[] {
    if (this.dir) return this.dir;
    const out: DirectoryEntry[] = [];
    for (const b of this.zone.buildings) {
      if (!isEnterable(b)) continue;
      const rooms = this.roomsOf(b.id).length, codes = this.codesByBuilding.get(b.id) ?? [];
      const title = buildingDisplayName(b);
      const sub = [codes.join(' / '), rooms ? `${rooms} classroom${rooms === 1 ? '' : 's'}` : '', b.name ? '' : `${b.levels} floor${b.levels === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
      out.push({ kind: 'building', id: b.id, title, sub, hay: `${title} ${codes.join(' ')} ${b.kind} ${b.id}`.toLowerCase(), buildingId: b.id });
    }
    for (const c of this.classrooms) {
      const hostId = this.hostOf.get(c.id);
      if (!hostId) continue;
      const title = `${c.buildingName} ${c.room}`;
      const sub = [c.buildingCode, c.type, c.capacity ? `${c.capacity} seats` : '', c.photos.length ? 'photo' : '', this.approximate.has(c.id) ? 'approx. location' : ''].filter(Boolean).join(' · ');
      out.push({ kind: 'classroom', id: c.id, title, sub, hay: `${title} ${c.buildingCode} ${c.room} ${c.id} ${c.type ?? ''}`.toLowerCase(), buildingId: hostId, classroom: c });
    }
    this.dir = out;
    return out;
  }
}

// One shared collator: String.localeCompare with options sets up a new one on every comparison.
const titleOrder = new Intl.Collator(undefined, { numeric: true });

/** Every query word must occur; named buildings first, then by title (natural order). */
export function searchDirectory(entries: DirectoryEntry[], query: string, kind: 'all' | 'building' | 'classroom' = 'all'): DirectoryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const res = entries.filter((e) => (kind === 'all' || e.kind === kind) && words.every((w) => e.hay.includes(w)));
  const rank = (e: DirectoryEntry): number => (e.kind === 'building' ? (/#\d+$/.test(e.title) ? 2 : 0) : 1);
  return res.sort((a, b) => rank(a) - rank(b) || titleOrder.compare(a.title, b.title));
}
