// Feature wiring: dorm interiors (client/src/dorms) for every building of world/dorms.json.
//   - interior/dormProvider.ts plugs the DormInteriorScene into the base InteriorSystem as an alternative
//     interior provider, so enterBuilding / exitBuilding / setFloor / describe / guidance / the chip and the
//     floor picker work on dorms exactly like on generic interiors (state.interior = Building.id,
//     state.room = "#floor:<index>" so remote players are filtered by floor, state.floor = level).
//   - Dorm buildings that also host registrar classrooms (Sproul / Carnesale rooms, Hedrick, Hitch, Rieber,
//     Olympic, Canyon Point) keep them in the generic interior: the dorm lobby has a "Classroom wing" door and
//     the wing's ground floor has a "Residence floors" door back; enterRoom(classroomId) goes straight there.
//   - The info plaque opens a card: name, housing type, room types, dining, capacity, year opened, source.
//   - Directory: every dorm building is listed with a 'Dorm' badge; the 7 residences outside the map are listed
//     as 'Off campus' entries that open an info card only — they have no interior and none is faked.
//   - ctx.services 'dorms' (dormsService): byBuilding, layout, roomNumbers (for the Dorm Move-In quest:
//     generateDormMoveIn(data, seed, { roomNumbers: (d) => dormsService(ctx)!.roomNumbers(d) })), enterRoom.
// Interiors are procedural approximations of each housing type, not real floor plans (said on every plaque).

import type { Building, Dorm, DormFile } from '../../../../shared/types.ts';
import { buildingDisplayName, type DirectoryEntry } from '../../data/campus.ts';
import { HOUSING_LABEL, setDormDaylight, type DormLayout, type DormPlaque } from '../../dorms/index.ts';
import { DormAlt, DormInteriors, type DormLink } from '../../interior/dormProvider.ts';
import type { InfoCardModel } from '../../interior/infoCard.ts';
import type { AppContext } from '../context.ts';
import { infoCard, stampIfPossible } from './interiorsPlus.ts';
import { requireJson } from '../../data/json.ts';

export interface DormSweepEntry {
  dormId: string; name: string; buildingIds: string[];
  /** Floors and room refs of the PRIMARY building (enterRoom(dormId, ref)). */
  floors: number; rooms: string[];
  /** The other buildings of the dorm (wings / houses), each with its own layout: enterRoom(dormId, ref, undefined, buildingId). */
  wings: Array<{ buildingId: string; floors: number; rooms: string[] }>;
}

export interface DormsService {
  list(): Dorm[];
  /** The dorm a Building.id belongs to (any wing / house of it). */
  byBuilding(buildingId: string): Dorm | undefined;
  /** Generated layout of a dorm's primary building (deterministic; null for off-map dorms). */
  layout(dormId: string): DormLayout | null;
  /** Real resident-room numbers of a dorm: [{ room: "304", floor: 3 }] (floor = level, 1 = ground). */
  roomNumbers(dorm: Dorm): { room: string; floor: number }[];
  /** Enter the dorm's primary building and stand in the room with this door label / room id ("304", "Lobby", "304@f3.u4.bed"). */
  enterRoom(dormId: string, roomLabel: string, floor?: number, buildingId?: string): boolean;
  /** Enter a dorm's primary building (lobby). */
  enter(dormId: string): boolean;
  /** The dorm interior the player is in, if any. */
  current(): DormAlt | null;
  /** Other features add lobby doors here (the tunnels feature adds its hatch). */
  readonly linkSources: Array<(b: Building) => DormLink[]>;
  /** [{ dormId, buildingIds, floors, rooms }] for the exhaustive sweep; duplicate labels are listed as "label@roomId". */
  sweepList(): DormSweepEntry[];
}
export const dormsService = (ctx: AppContext): DormsService | undefined => ctx.services.get('dorms') as DormsService | undefined;

function plaqueCard(dorm: Dorm, p: DormPlaque): InfoCardModel {
  return {
    title: p.name,
    subtitle: [p.complex, p.housingTypeLabel].filter(Boolean).join(' · '),
    rows: [
      ['Housing type', p.housingTypeLabel],
      ['Room types', p.roomTypes.join('; ')],
      ['Dining here', p.dining.length ? p.dining.join(', ') : undefined],
      ['Dining nearby', dorm.diningNearby?.length ? dorm.diningNearby.join(', ') : undefined],
      ['Capacity', p.capacity ? `${p.capacity} residents` : undefined],
      ['Opened', p.yearOpened ? String(p.yearOpened) : undefined],
      ['Floors', `${p.floors}${dorm.floorsSource === 'estimate' ? ' (estimated)' : ''}`],
    ],
    sourceUrl: p.sourceUrl || undefined,
    note: `${p.disclaimer} Housing type, room types, dining and capacity are as published by UCLA Housing.`,
  };
}

function offMapCard(dorm: Dorm): InfoCardModel {
  return {
    title: `${dorm.name} (off campus)`,
    subtitle: HOUSING_LABEL[dorm.housingType] ?? dorm.housingType,
    rows: [
      ['Address', dorm.address],
      ['Room types', dorm.roomTypes.map((t) => t.label).join('; ')],
      ['Residents', dorm.population],
      ['Capacity', dorm.capacity ? `${dorm.capacity} residents` : undefined],
      ['Opened', dorm.yearOpened ? String(dorm.yearOpened) : undefined],
    ],
    body: dorm.description ? [dorm.description] : [],
    sourceUrl: dorm.sourceUrls[0],
    note: 'This residence is outside the game map. It is listed for completeness: there is no building to walk to and no interior here.',
  };
}

export async function register(ctx: AppContext): Promise<void> {
  const { game, campus, interiors, gameplay } = ctx;
  const file = await requireJson<DormFile>('world/dorms.json'); // shared with the other readers of the file (data/json.ts)
  const linkSources: Array<(b: Building) => DormLink[]> = [];

  const provider = new DormInteriors(game, interiors, campus.buildingById, file.dorms, {
    quality: () => ctx.quality,
    classroomsIn: (id) => campus.roomsOf(id).length,
    links: (b) => linkSources.flatMap((fn) => fn(b)),
    onPlaque: (dorm, plaque) => {
      const card = plaqueCard(dorm, plaque);
      // the dorm's verified facts (facts.json places of this dorm / its buildings) are readable from its plaque;
      // the facts feature is looked up at use time (ctx.services 'facts', see app/features/facts.ts factAction)
      const svc = ctx.services.get('facts') as { factAction?(ids: readonly string[]): { label: string; run(): void } | null } | undefined;
      const act = svc?.factAction?.([dorm.id, ...dorm.osmBuildingIds]);
      if (act) card.actions = [act];
      infoCard(ctx).show(card);
    },
    onEnter: (dorm) => { stampIfPossible(ctx, 'dorm', dorm.id); },
  });
  interiors.providers.push(provider);
  // dorm lighting follows the real time of day (sky feature: 0 night .. 1 day), sampled once a second
  let dayAt = -1;
  game.addSystem((_dt, now) => {
    if (now - dayAt < 1000) return;
    dayAt = now;
    const k = (ctx.services.get('sky') as { state?: { daylight?: number } } | undefined)?.state?.daylight;
    if (typeof k === 'number') setDormDaylight(k);
  });

  const current = (): DormAlt | null => (interiors.currentAlt instanceof DormAlt ? interiors.currentAlt : null);
  const enter = (dormId: string): boolean => {
    const dorm = provider.byId.get(dormId), b = dorm && provider.primaryBuilding(dorm);
    return !!b && interiors.enterBuilding(b.id) && !!current();
  };
  const enterRoom = (dormId: string, roomLabel: string, floor?: number, buildingId?: string): boolean => {
    if (buildingId) {
      // a specific wing / house of the dorm
      if (provider.byBuilding.get(buildingId)?.id !== dormId) return false;
      if (current()?.building.id !== buildingId && !(interiors.enterBuilding(buildingId) && current())) return false;
    } else if (current()?.dorm.id !== dormId || current()?.building !== provider.primaryBuilding(current()!.dorm)) {
      if (!enter(dormId)) return false;
    }
    const alt = current();
    if (!alt) return false;
    const at = roomLabel.lastIndexOf('@');
    return !!(at > 0 ? alt.goToRoom(roomLabel.slice(at + 1)) : alt.goToRoom(roomLabel, floor));
  };
  const roomRefs = (l: DormLayout): string[] => {
    const seen = new Map<string, number>();
    for (const f of l.floors) for (const r of f.rooms) seen.set(r.label, (seen.get(r.label) ?? 0) + 1);
    const rooms: string[] = [];
    for (const f of l.floors) for (const r of f.rooms) rooms.push(seen.get(r.label) === 1 ? r.label : `${r.label}@${r.id}`);
    return rooms;
  };
  const sweepList = (): DormSweepEntry[] => file.dorms.filter((d) => d.inZone && provider.primaryBuilding(d)).map((d) => {
    const primary = provider.primaryBuilding(d)!, l = provider.layoutFor(primary.id)!;
    const wings = d.osmBuildingIds.filter((id) => id !== primary.id && provider.layoutFor(id) && campus.buildingById.get(id)?.entrances.length)
      .map((id) => { const wl = provider.layoutFor(id)!; return { buildingId: id, floors: wl.floors.length, rooms: roomRefs(wl) }; });
    return { dormId: d.id, name: d.name, buildingIds: d.osmBuildingIds.slice(), floors: l.floors.length, rooms: roomRefs(l), wings };
  });

  const service: DormsService = {
    list: () => file.dorms,
    byBuilding: (id) => provider.byBuilding.get(id),
    layout: (id) => provider.layout(id),
    roomNumbers: (d) => provider.roomNumbers(d),
    enterRoom, enter, current, linkSources, sweepList,
  };
  ctx.services.set('dorms', service);

  // ---- classroom wing <-> residence floors (dorm buildings that host registrar classrooms)
  for (const [buildingId, dorm] of provider.byBuilding) {
    if (!campus.roomsOf(buildingId).length) continue;
    interiors.addPortal(buildingId, {
      id: 'residence', floor: 'entry', style: 'door', label: 'Residence floors', lines: [dorm.shortName ?? dorm.name],
      prompt: `Residence floors of ${dorm.shortName ?? dorm.name}`,
      onUse: () => { interiors.enterBuilding(buildingId, interiors.currentEntrance); },
    });
  }

  // ---- directory
  const entries: DirectoryEntry[] = [];
  for (const dorm of file.dorms) {
    const typeLabel = HOUSING_LABEL[dorm.housingType] ?? dorm.housingType;
    if (!dorm.inZone || !dorm.osmBuildingIds.length) {
      entries.push({
        kind: 'building', badge: 'Off campus', id: `offcampus-dorm:${dorm.id}`, title: `${dorm.name} (off campus)`,
        sub: `${typeLabel} · outside the map — info only`, hay: `${dorm.name} ${dorm.shortName ?? ''} ${typeLabel} dorm housing residence apartments off campus`,
        buildingId: '', action: () => infoCard(ctx).show(offMapCard(dorm)),
      });
      continue;
    }
    const primary = provider.primaryBuilding(dorm);
    for (const id of dorm.osmBuildingIds) {
      const b = campus.buildingById.get(id);
      if (!b || !b.entrances.length) continue;
      const main = b === primary, rooms = campus.roomsOf(id).length;
      const wing = dorm.osmBuildingIds.length > 1 && !main ? ` — ${b.name && b.name !== dorm.name ? b.name : `building ${dorm.osmBuildingIds.indexOf(id) + 1}`}` : '';
      entries.push({
        kind: 'building', badge: 'Dorm', id, title: `${dorm.name}${wing}`,
        sub: [typeLabel, `${dorm.floors} floor${dorm.floors === 1 ? '' : 's'}`, dorm.dining.length ? `dining: ${dorm.dining.join(', ')}` : '', rooms ? `${rooms} classroom${rooms === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '),
        hay: `${dorm.name} ${dorm.shortName ?? ''} ${dorm.complex ?? ''} ${buildingDisplayName(b)} ${typeLabel} ${(campus.codesByBuilding.get(id) ?? []).join(' ')} dorm housing residence ${id}`,
        buildingId: id,
      });
    }
  }
  campus.addDirectoryEntries(entries);
  gameplay.directory?.refresh();

  // ---- test hooks
  ctx.testApi.dorms = {
    list: () => file.dorms.map((d) => ({ id: d.id, name: d.name, inZone: d.inZone, housingType: d.housingType, floors: d.floors, buildingIds: d.osmBuildingIds })),
    enter, enterRoom,
    /** Every room of the dorm the player is in: [{ roomId, floor, kind, label, number }]. */
    rooms: () => current()?.targets().map((t) => ({ roomId: t.roomId, floor: t.floor, kind: t.kind, label: t.label, number: t.number ?? null })) ?? [],
    roomNumbers: (dormId: string) => { const d = provider.byId.get(dormId); return d ? provider.roomNumbers(d) : []; },
    state: () => current()?.describe() ?? null,
    /** Open the plaque card of the current dorm (like pressing E at the plaque). */
    readPlaque: () => { const a = current(); if (!a) return null; const m = plaqueCard(a.dorm, a.layout.plaque); infoCard(ctx).show(m); return m; },
    card: () => infoCard(ctx).current,
    closeCard: () => infoCard(ctx).close(),
    /** Use a lobby link of the current dorm ('classrooms' | 'tunnel:<node>'), like pressing E at its door. */
    useLink: (id: string) => {
      const a = current();
      if (!a) return false;
      const ev = { target: { id: `${a.scene.id}:links:${id}`, kind: 'dorm:link', owner: `${a.scene.id}:links`, x: 0, z: 0, radius: 1, prompt: '', data: { id } }, handled: false };
      a.handleInteract(ev);
      return ev.handled;
    },
  };
}
