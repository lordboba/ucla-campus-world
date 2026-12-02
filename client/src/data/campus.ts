// Campus index: joins the classroom list with the buildings of zone 'ucla'.
// Every classroom is hosted by the building the data pipeline placed it in: `osmBuildingId` (an enterable
// building of the zone) or `offCampusId` (an OffCampusSite whose `building` is a full Building record with
// site-local coordinates, e.g. the Clark Library). There are NO stand-in hosts any more: a room whose building
// cannot be resolved is left out of `hostOf` and reported by scripts/check-interiors.ts (`approximate` stays
// as an always-empty set for the modules that still read it).

import { hasUsableDoor, roomsInEnterableBuildings } from '../../../shared/importance.ts';
import type { Building, Classroom, ClassroomFile, OffCampusSite, Zone } from '../../../shared/types.ts';
import { importanceOf } from './importance.ts';

const KIND_LABEL: Record<string, string> = {
  house: 'House', apartments: 'Apartment building', residential: 'Residence', university: 'University building', retail: 'Shop',
  commercial: 'Commercial building', school: 'School building', garage: 'Garage', parking: 'Parking structure', dormitory: 'Dormitory',
  roof: 'Canopy', stadium: 'Stadium', hotel: 'Hotel', church: 'Church', greenhouse: 'Greenhouse', hospital: 'Hospital', office: 'Office building',
  college: 'College building', grandstand: 'Grandstand', industrial: 'Industrial building', auditorium: 'Auditorium', warehouse: 'Warehouse', tent: 'Tent', yes: 'Building',
};

/**
 * THE rule for doors and interiors (shared/importance.ts, installed by data/importance.ts): the building is
 * IMPORTANT (classrooms, housing, a signature interior / landmark, a quest or tunnel door, a public campus
 * building) and has a usable door. Everything else is exterior only: solid, no door, no interior.
 */
export function isEnterable(b: Building): boolean { return importanceOf(b).enterable; }
/** The structural part alone: a ground-level outline (not a building:part) with a door in the data. */
export { hasUsableDoor };
/** A named building the player cannot enter: listed in the directory as "exterior only". */
export function isExteriorOnly(b: Building): boolean { return b.kind !== 'part' && b.footprint.length >= 3 && !isEnterable(b); }

export function buildingDisplayName(b: Building): string {
  return b.name ?? `${KIND_LABEL[b.kind] ?? 'Building'} ${b.id.replace(/^(way|relation)\//, '#')}`;
}

export interface DirectoryEntry {
  /** List tab the entry belongs to ('building' also holds dorms / off-campus places, 'classroom' also landmark rooms). */
  kind: 'building' | 'classroom' | 'place';
  /** 'place' entries only (POIs / landmarks, app/features/pois.ts): the category chip the entry is listed under. */
  category?: string;
  /** Badge text when not the default 'Bldg' / 'Room' (e.g. 'Dorm', 'Landmark', 'Off campus'). */
  badge?: string;
  /** When set, picking the entry runs this instead of setting a waypoint (off-campus visits, info cards). */
  action?: () => void;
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
  /** Always empty (no stand-in hosts are left); kept for the modules that still read it. */
  readonly approximate = new Set<string>();
  /** Off-campus sites by the Building.id of their building (coordinates are site-local, NOT zone coordinates). */
  readonly offCampus = new Map<string, OffCampusSite>();
  /** Classroom ids that could not be placed in any building (data errors; check:interiors fails on them). */
  readonly unhosted: string[] = [];
  private extra: DirectoryEntry[] = [];
  readonly roomsByBuilding = new Map<string, Classroom[]>();
  /** Building.id → registrar codes taught there. */
  readonly codesByBuilding = new Map<string, string[]>();
  private dir: DirectoryEntry[] | null = null;

  constructor(readonly zone: Zone, file: ClassroomFile) {
    this.classrooms = file.classrooms;
    for (const b of zone.buildings) this.buildingById.set(b.id, b);
    const sites = new Map<string, OffCampusSite>();
    for (const site of file.offCampus ?? []) {
      sites.set(site.id, site);
      // the site's building is enterable like any other (generateInterior only needs the record)
      if (!this.buildingById.has(site.building.id)) { this.buildingById.set(site.building.id, site.building); this.offCampus.set(site.building.id, site); }
    }
    for (const c of file.classrooms) {
      this.classroomById.set(c.id, c);
      let host = c.osmBuildingId ? this.buildingById.get(c.osmBuildingId) : undefined;
      if (host && !hasUsableDoor(host)) host = undefined; // (a host is important by clause (a) of the rule: door = enterable)
      if (!host && c.offCampusId) { const site = sites.get(c.offCampusId); if (site && this.offCampus.has(site.building.id)) host = site.building; }
      if (!host) { this.unhosted.push(c.id); continue; }
      this.hostOf.set(c.id, host.id);
      const list = this.roomsByBuilding.get(host.id);
      if (list) list.push(c); else this.roomsByBuilding.set(host.id, [c]);
      const codes = this.codesByBuilding.get(host.id) ?? [];
      if (!codes.includes(c.buildingCode)) { codes.push(c.buildingCode); this.codesByBuilding.set(host.id, codes); }
    }
  }

  roomsOf(buildingId: string): Classroom[] { return this.roomsByBuilding.get(buildingId) ?? []; }
  hostBuilding(classroomId: string): Building | undefined { return this.buildingById.get(this.hostOf.get(classroomId) ?? ''); }
  /** The off-campus site a building / classroom belongs to, if any. */
  siteOf(id: string): OffCampusSite | undefined { return this.offCampus.get(id) ?? this.offCampus.get(this.hostOf.get(id) ?? ''); }

  /** Add entries to the directory (dorms, landmark rooms, off-campus places); replaces an entry with the same kind + id. */
  addDirectoryEntries(entries: DirectoryEntry[]): void {
    for (const e of entries) {
      e.hay = e.hay.toLowerCase();
      this.extra = this.extra.filter((x) => !(x.id === e.id && x.kind === e.kind));
      this.extra.push(e);
    }
    this.dir = null;
  }

  /** Forget the cached directory (the enterable rule changed). */
  invalidateDirectory(): void { this.dir = null; }

  /**
   * All enterable buildings and all classrooms, for the map directory — plus the NAMED buildings that are
   * exterior only (badge "Exterior": picking one sets a plain waypoint to the building, no indoor guidance).
   */
  directory(): DirectoryEntry[] {
    if (this.dir) return this.dir;
    const out: DirectoryEntry[] = [];
    for (const b of this.zone.buildings) {
      if (!isEnterable(b)) {
        // (a walk-in venue — Drake Stadium — has no interior either, but the waypoint to its gate is the way in)
        const sub = importanceOf(b).walkIn ? 'open-air venue · walk in through the gate' : 'exterior only';
        if (b.name && isExteriorOnly(b)) out.push({ kind: 'building', badge: 'Exterior', id: b.id, title: b.name, sub, hay: `${b.name} ${b.kind} ${b.id} ${sub}`.toLowerCase(), buildingId: b.id });
        continue;
      }
      const rooms = this.roomsOf(b.id).length, codes = this.codesByBuilding.get(b.id) ?? [];
      const title = buildingDisplayName(b);
      const sub = [codes.join(' / '), rooms ? `${rooms} classroom${rooms === 1 ? '' : 's'}` : '', b.name ? '' : `${b.levels} floor${b.levels === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
      out.push({ kind: 'building', id: b.id, title, sub, hay: `${title} ${codes.join(' ')} ${b.kind} ${b.id}`.toLowerCase(), buildingId: b.id });
    }
    // only rooms a player can walk into (THE ENTERABLE RULE, the shared filter the Class Rush targets use): a room in a
    // building without a door would set a waypoint to a door that does not open; its building keeps its own entry
    const hosted = this.classrooms.filter((c) => this.hostOf.has(c.id)).map((c) => ({ c, osmBuildingId: this.hostOf.get(c.id)! }));
    for (const { c, osmBuildingId: hostId } of roomsInEnterableBuildings(hosted, (id) => { const b = this.buildingById.get(id); return b ? isEnterable(b) : undefined; })) {
      const title = `${c.buildingName} ${c.room}`;
      const sub = [c.buildingCode, c.type, c.capacity ? `${c.capacity} seats` : '', c.photos.length ? 'photo' : '', this.offCampus.has(hostId) ? 'off campus' : ''].filter(Boolean).join(' · ');
      out.push({ kind: 'classroom', id: c.id, title, sub, hay: `${title} ${c.buildingCode} ${c.room} ${c.id} ${c.type ?? ''}`.toLowerCase(), buildingId: hostId, classroom: c });
    }
    // feature entries override generated ones with the same kind + id (e.g. a dorm building's richer entry)
    for (const e of this.extra) {
      const i = out.findIndex((x) => x.id === e.id && x.kind === e.kind);
      if (i >= 0) out[i] = e; else out.push(e);
    }
    this.dir = out;
    return out;
  }
}

// One shared collator: String.localeCompare with options sets up a new one on every comparison.
const titleOrder = new Intl.Collator(undefined, { numeric: true });

/** Every query word must occur; enterable named buildings first (see rank), then by title (natural order). */
export function searchDirectory(entries: DirectoryEntry[], query: string, kind: 'all' | 'building' | 'classroom' | 'place' = 'all'): DirectoryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const res = entries.filter((e) => (kind === 'all' || e.kind === kind) && words.every((w) => e.hay.includes(w)));
  // Places you can go INTO lead: buildings with classrooms, then the other enterable named buildings, classrooms,
  // then exterior-only buildings (the alphabet used to open the list with a page of fraternity houses), unnamed
  // buildings, and places last (POIs / landmarks: they have their own tab).
  const rank = (e: DirectoryEntry): number => (e.kind === 'place' ? 5 : e.kind === 'classroom' ? 2
    : /#\d+$/.test(e.title) ? 4 : e.badge === 'Exterior' || e.badge === 'Off campus' ? 3 : /\bclassrooms?\b/.test(e.sub) || (e.badge !== undefined && e.badge !== '') ? 0 : 1);
  return res.sort((a, b) => rank(a) - rank(b) || titleOrder.compare(a.title, b.title));
}
