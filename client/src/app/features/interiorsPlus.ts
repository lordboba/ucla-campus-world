// Feature wiring: the "interiors plus" base items —
//   - the shared info card (interior/infoCard.ts) used by the dorm / landmark-room / tunnel plaques;
//   - terrain-aware exit placement for the interior system (ctx.world().groundAt; 0 on a flat world);
//   - OFF-CAMPUS sites of classrooms.json (the William Andrews Clark Memorial Library, room CLARK-B10): the
//     site's building is a normal generated interior, reached from the directory entry
//     "Off-campus: … — Visit Clark Library (off campus)". The player is taken straight into the lobby and, on
//     leaving, put back exactly where they were. Nothing pretends the library is on campus. Only sites whose
//     building is enterable are offered: with only fleshed-out interiors opening, the Clark Library has no visit.
//   - window.__game.sweep: exhaustive-sweep helpers over every enterable building, classroom, dorm room and
//     tunnel node (the dorm / tunnel parts read the 'dorms' / 'tunnels' services lazily).
// Register this BEFORE the dorms / tunnels / boelter3420 features (they use infoCard()).

import type { Fact, FactFile, OffCampusSite, XZ, ZoneId } from '../../../../shared/types.ts';
import type { Waypoint } from '../../core/events.ts';
import { isEnterable } from '../../data/campus.ts';
import { hasFleshedOutInterior, roomsInEnterableBuildings } from '../../../../shared/importance.ts';
import { importanceOf } from '../../data/importance.ts';
import { InfoCard, type InfoCardFact } from '../../interior/infoCard.ts';
import type { AppContext } from '../context.ts';
import { loadJson } from '../../data/json.ts';

// ---------------------------------------------------------------- shared helpers (used by the sibling features)
/** The one info-card overlay (created on first use). */
export function infoCard(ctx: AppContext): InfoCard {
  let card = ctx.services.get('infoCard') as InfoCard | undefined;
  if (!card) {
    const { game } = ctx;
    card = new InfoCard(game.ui.root, (open) => { game.blockInput('info-card', open); if (open) game.input.releaseLock(); });
    ctx.services.set('infoCard', card);
  }
  return card;
}

let factFile: Promise<FactFile | null> | null = null;
/** Verified facts by id from world/facts.json (fetched once; missing ids / a missing file are skipped). */
export async function verifiedFacts(ids: readonly string[]): Promise<Fact[]> {
  factFile ??= loadJson<FactFile>('world/facts.json');
  const file = await factFile;
  if (!file) return [];
  return ids.map((id) => file.facts.find((f) => f.id === id)).filter((f): f is Fact => !!f);
}
export const asCardFacts = (facts: readonly Fact[]): InfoCardFact[] => facts.map((f) => ({ title: f.title, text: f.text, sourceUrl: f.sourceUrl }));

/** Mark facts as found in the Almanac without popping the facts card (our own card already shows the text). */
export function discoverQuietly(ctx: AppContext, factIds: readonly string[]): void {
  const svc = ctx.services.get('facts') as { almanac?: { discoverFact?(id: string): boolean } } | undefined;
  for (const id of factIds) { try { svc?.almanac?.discoverFact?.(id); } catch { /* facts feature not ready */ } }
}

/** Award a stamp through the facts feature when it is there (looked up at call time; the stages run in parallel). */
export function stampIfPossible(ctx: AppContext, category: string, id: string): boolean {
  const svc = ctx.services.get('facts') as { stamp?(c: string, i: string): boolean } | undefined;
  try { return !!svc?.stamp?.(category, id); } catch { return false; }
}

// ---------------------------------------------------------------- 'landmarks' service (shared with the world track)
/** One entry of ctx.services 'landmarks': outdoor landmark models (world track) and indoor landmark rooms. */
export interface LandmarkEntry {
  id: string; name: string; zone: ZoneId; pos: XZ;
  buildingId?: string; poiId?: string; classroomId?: string;
  /** True for a room inside a building (reach it with enterRoom(classroomId)). */
  indoor?: true;
}
/**
 * The landmark list, created when missing. The service value is a plain LandmarkEntry[]; an object that carries
 * the list as `.list` / `.entries` (should another feature have registered one) is understood too.
 */
export function landmarkList(ctx: AppContext): LandmarkEntry[] {
  const cur = ctx.services.get('landmarks') as LandmarkEntry[] | { list?: LandmarkEntry[]; entries?: LandmarkEntry[] } | undefined;
  if (Array.isArray(cur)) return cur;
  if (cur && Array.isArray(cur.list)) return cur.list;
  if (cur && Array.isArray(cur.entries)) return cur.entries;
  const list: LandmarkEntry[] = [];
  if (cur && typeof cur === 'object') (cur as { list?: LandmarkEntry[] }).list = list; else ctx.services.set('landmarks', list);
  return list;
}

// ---------------------------------------------------------------- off-campus service
export interface OffCampusService {
  sites(): OffCampusSite[];
  /** Take the player into a site's building (and optionally one of its rooms). Leaving returns them to where they were. */
  visit(siteOrBuildingId?: string, classroomId?: string): boolean;
}
export const offCampusService = (ctx: AppContext): OffCampusService | undefined => ctx.services.get('offCampus') as OffCampusService | undefined;

const visitLabel = (site: OffCampusSite): string => `Off-campus: ${site.name}`;

export function register(ctx: AppContext): void {
  const { game, campus, interiors, gameplay } = ctx;
  infoCard(ctx);

  // leaving a building: stand on the terrain (flat world: 0). The world may not have this zone yet -> 0.
  interiors.exteriorGround = (x, z, fromY) => { try { return ctx.world().groundAt(x, z, fromY ?? 'floor'); } catch { return 0; } };

  // ---------------------------------------------------------------- off-campus sites
  // only a site whose building can be entered (THE ENTERABLE RULE opens only fleshed-out interiors; a generated
  // generic interior, such as the Clark Library's, gets no visit)
  const sites = [...campus.offCampus.values()].filter((s) => isEnterable(s.building));
  const findSite = (ref?: string): OffCampusSite | undefined => (ref ? sites.find((s) => s.id === ref || s.building.id === ref || s.code === ref) : sites[0]);

  const visit = (ref?: string, classroomId?: string): boolean => {
    const site = findSite(ref);
    if (!site) return false;
    const s = game.state;
    if (interiors.inside && interiors.currentBuilding?.id === site.building.id) return classroomId ? interiors.enterRoom(classroomId) : true;
    if (interiors.inside) interiors.exitBuilding();
    if (s.interior || !(game.scenes.current?.id ?? '').startsWith('exterior:')) {
      game.bus.emit('ui:toast', { text: `Come back to the surface first, then pick "${visitLabel(site)}" again.`, ms: 3200 });
      return false;
    }
    const ok = interiors.enterBuilding(site.building, 0, { returnPos: { x: s.pos[0], z: s.pos[2] }, silent: true });
    if (!ok) return false;
    game.bus.emit('ui:toast', { text: `${site.name} is off campus (${site.address}). Leave the building to return to where you were.`, ms: 5200 });
    return classroomId ? interiors.enterRoom(classroomId) : true;
  };
  ctx.services.set('offCampus', { sites: () => sites, visit } satisfies OffCampusService);

  for (const site of sites) {
    const rooms = campus.roomsOf(site.building.id);
    const label = visitLabel(site);
    // waypoints: there is nowhere to walk to — the guide bar names the directory action instead (game/guidance.ts)
    const waypoint = (from: { x: number; z: number }, classroomId?: string): Waypoint => {
      const c = classroomId ? campus.classroomById.get(classroomId) : undefined;
      return {
        x: from.x, z: from.z, zone: 'ucla', label: c ? `${c.buildingName} ${c.room}` : site.name, buildingId: site.building.id,
        ...(c ? { classroomId: c.id, floor: c.floor, room: c.room } : {}), offCampus: label,
      };
    };
    gameplay.guidance.extraTargets.set(site.building.id, (from) => waypoint(from));
    for (const c of rooms) gameplay.guidance.extraTargets.set(c.id, (from) => waypoint(from, c.id));

    campus.addDirectoryEntries([
      {
        kind: 'building', badge: 'Off campus', id: site.building.id, title: label,
        sub: `Visit ${site.code === 'CLARK' ? 'Clark Library' : site.name} (off campus) · ${rooms.length} classroom${rooms.length === 1 ? '' : 's'} · ${site.address}`,
        hay: `${label} ${site.name} ${site.code} ${site.address} off campus offcampus visit`, buildingId: site.building.id,
        action: () => { visit(site.id); },
      },
      ...rooms.map((c) => ({
        kind: 'classroom' as const, badge: 'Off campus', id: c.id, title: `${c.buildingName} ${c.room}`,
        sub: [c.buildingCode, c.type, c.capacity ? `${c.capacity} seats` : '', `off campus, at ${site.name}`].filter(Boolean).join(' · '),
        hay: `${c.buildingName} ${c.room} ${c.buildingCode} ${c.id} ${c.type ?? ''} off campus`, buildingId: site.building.id, classroom: c,
        action: () => { visit(site.id, c.id); },
      })),
    ]);
  }
  gameplay.directory?.refresh();

  // ---------------------------------------------------------------- test hooks
  type DormsApi = { sweepList(): unknown[]; enterRoom(dormId: string, label: string, floor?: number, buildingId?: string): boolean };
  type TunnelsApi = { listNodes(): unknown[] };
  ctx.testApi.visitOffCampus = (ref?: string, classroomId?: string) => visit(ref, classroomId);
  ctx.testApi.sweep = {
    /** Ids of every building that can be entered (zone 'ucla' + off-campus sites). */
    buildings: (): string[] => [...campus.zone.buildings.filter(isEnterable).map((b) => b.id), ...sites.map((s) => s.building.id)],
    /**
     * Every room that enterRoom() accepts: the classrooms of enterable buildings (THE ENTERABLE RULE, the shared filter
     * of the directory and the Class Rush targets) + the landmark rooms registered (none while their building is shut).
     */
    classrooms: (): string[] => {
      const hosted = campus.classrooms.filter((c) => campus.hostOf.has(c.id)).map((c) => ({ id: c.id, osmBuildingId: campus.hostOf.get(c.id)! }));
      const open = roomsInEnterableBuildings(hosted, (id) => { const b = campus.buildingById.get(id); return b ? isEnterable(b) : undefined; });
      return [...open.map((c) => c.id), ...landmarkList(ctx).filter((l) => l.indoor && l.classroomId).map((l) => l.classroomId!)];
    },
    /**
     * [{ dormId, buildingIds, floors, rooms: [refs], wings: [{ buildingId, floors, rooms }] }] for every in-zone dorm
     * (empty until the dorms feature is up). A ref is the door label, or "label@roomId" when the label is not unique.
     */
    dorms: (): unknown[] => (ctx.services.get('dorms') as DormsApi | undefined)?.sweepList() ?? [],
    /** Stand in a dorm room; pass `buildingId` for a room of a wing (default: the dorm's primary building). */
    enterDormRoom: (dormId: string, label: string, buildingId?: string): boolean => (ctx.services.get('dorms') as DormsApi | undefined)?.enterRoom(dormId, label, undefined, buildingId) ?? false,
    tunnelNodes: (): unknown[] => (ctx.services.get('tunnels') as TunnelsApi | undefined)?.listNodes() ?? [],
    /**
     * THE ENTERABLE RULE (shared/importance.ts) as the running game applies it: every building that has a door and
     * an interior, with why — [{ id, zone, name, kind, reasons: ['classroom', 'dorm', 'landmark', 'public:library', ...],
     * doors (entrances), prompts (their "Enter" interactables registered right now; only the current zone has any) }]
     * for every loaded zone, plus the off-campus sites (zone 'offcampus').
     */
    importantBuildings: (): unknown[] => {
      const out: unknown[] = [];
      for (const zid of game.loadedZones()) {
        for (const b of game.zoneData(zid)?.buildings ?? []) {
          const imp = importanceOf(b);
          if (!imp.enterable) continue;
          const sealed = game.exterior(zid)?.sealedDoors;
          out.push({ id: b.id, zone: zid, name: b.name ?? null, kind: b.kind, reasons: imp.reasons, doors: b.entrances.length,
            prompts: b.entrances.filter((_, i) => !!game.interactions.get(`entrance:${b.id}:${i}`)).length,
            /** court doors into a court with no other way out: no prompt on purpose (app/features/courtyards.ts) */
            sealed: b.entrances.filter((_, i) => !!sealed?.has(`${b.id}:${i}`)).length });
        }
      }
      for (const st of sites) out.push({ id: st.building.id, zone: 'offcampus', name: st.name, kind: st.building.kind, reasons: importanceOf(st.building).reasons, doors: st.building.entrances.length, prompts: 0 });
      return out;
    },
    /**
     * The rest: solid buildings without a door or interior. { count, byZone, named: [{ id, zone, name, kind }],
     * doorPrompts: entrance interactables that exist for one of them right now (must be 0),
     * unregisteredLandmarkBuildings: buildings of the landmark registry that the rule does not know (must be empty) }.
     */
    exteriorOnlyBuildings: (): unknown => {
      const named: unknown[] = [], byZone: Record<string, number> = {};
      let count = 0, doorPrompts = 0;
      const enterable = new Set<string>(), walkIn = new Set<string>(), byRule = new Set<string>(); // walk-in venues (Drake Stadium) are known to the rule: walked into, not entered
      for (const zid of game.loadedZones()) {
        for (const b of game.zoneData(zid)?.buildings ?? []) {
          if (isEnterable(b)) { enterable.add(b.id); continue; }
          if (importanceOf(b).walkIn) walkIn.add(b.id);
          // exterior only BY THE RULE: no reason that comes with a fleshed-out interior (owner decision, 6249ded) - a
          // landmark there (Pauley, the Westwood theaters, Boelter) is visited from outside, it is not a missing door
          if (!hasFleshedOutInterior(importanceOf(b).reasons)) byRule.add(b.id);
          if (b.kind === 'part') continue;
          count++; byZone[zid] = (byZone[zid] ?? 0) + 1;
          if (b.name) named.push({ id: b.id, zone: zid, name: b.name, kind: b.kind });
          for (let i = 0; i < b.entrances.length; i++) if (game.interactions.get(`entrance:${b.id}:${i}`)) doorPrompts++;
        }
      }
      const unregisteredLandmarkBuildings = landmarkList(ctx).filter((l) => l.buildingId && game.loadedZones().includes(l.zone) && !enterable.has(l.buildingId) && !walkIn.has(l.buildingId) && !byRule.has(l.buildingId) && !campus.offCampus.has(l.buildingId)).map((l) => `${l.id}:${l.buildingId}`);
      return { count, byZone, named, doorPrompts, unregisteredLandmarkBuildings };
    },
    /** Door markers of the current exterior: { doors, meshes, triangles, entrancePrompts, interactables }. */
    doorStats: (): Record<string, number> => {
      const ext = game.exterior();
      let meshes = 0, triangles = 0;
      ext?.scene.getObjectByName('doors')?.traverse((o) => {
        const g = (o as { geometry?: { index: { count: number } | null; attributes: { position?: { count: number } } } }).geometry;
        if (!g) return;
        meshes++; triangles += (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3;
      });
      let entrancePrompts = 0;
      for (const it of game.interactions.all()) if (it.kind === 'entrance') entrancePrompts++;
      return { doors: ext?.doors.length ?? 0, meshes, triangles, entrancePrompts, interactables: game.interactions.count };
    },
    /** GPU resource counters (leak checks): renderer.info.memory + programs + registered scenes / interactables. */
    memory: (): Record<string, number> => {
      const info = game.renderer.info;
      return { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length ?? 0, scenes: game.scenes.ids().length, interactables: game.interactions.count };
    },
  };
}
