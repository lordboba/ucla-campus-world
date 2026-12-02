// Feature wiring: Boelter Hall 3420 — "Birthplace of the Internet" — as a real room on Boelter's 3rd floor.
//   - interiors.addSpecialRoom(): a gold-framed door "3420 · Birthplace of the Internet" in the corridor core of
//     floor 3 (next to 3400, across from 3424); entering opens classroom/landmarkRoom.ts (the 1969 lab of
//     landmarks/boelter3420.ts: IMP cabinet, teletype, plaque, stamp pedestal).
//   - plaque -> info card with the two VERIFIED facts of facts.json for place/boelter-3420
//     ('boelter-3420-first-internet-message', 'boelter-3420-kleinrock-heritage-site'); IMP / teletype -> flavour
//     cards (what the object is; the historical sentence is again the verified fact); stamp -> the Campus
//     Explorer landmark stamp 'boelter-3420' through the facts service (looked up at use time).
//   - findable: directory entry "Boelter 3420: Birthplace of the Internet" (badge Landmark), goTo('BOELTER-3420')
//     sets a waypoint with indoor guidance (floor 3, room 3420), enterRoom('BOELTER-3420') works like for any
//     classroom, and the room is listed in ctx.services 'landmarks' (indoor: true).
// The room is an original reconstruction for the game, not a survey of the real room (said on the card).

import type { Building, Fact } from '../../../../shared/types.ts';
import { Boelter3420Scene, LANDMARK_ROOM_KIND, type LandmarkRoomData } from '../../classroom/landmarkRoom.ts';
import { nearestEntrance } from '../../game/waypoints.ts';
import { ARPANET_DOOR, BOELTER_HALL_ID } from '../../interior/boelterRooms.ts';
import { BOELTER_3420_FACT } from '../../landmarks/boelter3420.ts';
import type { AppContext } from '../context.ts';
import { asCardFacts, discoverQuietly, infoCard, landmarkList, stampIfPossible, verifiedFacts } from './interiorsPlus.ts';
import { isEnterable } from '../../data/campus.ts';

export const BOELTER_3420 = {
  key: ARPANET_DOOR.key, buildingId: BOELTER_HALL_ID, floor: ARPANET_DOOR.floor, room: ARPANET_DOOR.label, placeId: 'place/boelter-3420', landmarkId: 'boelter-3420',
  title: 'Boelter 3420: Birthplace of the Internet',
  factIds: ['boelter-3420-first-internet-message', 'boelter-3420-kleinrock-heritage-site'],
} as const;

const ROOM_NOTE = 'The lab is an original reconstruction made for this game (period furniture, an Interface Message Processor cabinet, a teletype). It is not a survey of the real room.';
// on the info cards, which list the verified facts above the note
const RECONSTRUCTION_NOTE = `${ROOM_NOTE} The facts above are verified against their sources.`;

export async function register(ctx: AppContext): Promise<void> {
  const { game, campus, interiors, gameplay } = ctx;
  const building: Building | undefined = campus.buildingById.get(BOELTER_3420.buildingId)
    ?? campus.zone.buildings.find((b) => b.code === 'BOELTER' && b.entrances.length > 0)
    ?? campus.zone.buildings.find((b) => /^boelter hall$/i.test(b.name ?? '') && b.entrances.length > 0);
  if (!building) throw new Error('Boelter Hall is not in the zone data');

  // verified wording (facts.json); the model's built-in text is the same sourced sentence when the file is missing
  let facts: Fact[] = [];
  void verifiedFacts(BOELTER_3420.factIds).then((f) => { facts = f; });
  let stamped = false;
  let active: Boelter3420Scene | null = null;

  interiors.addSpecialRoom(building.id, {
    ...ARPANET_DOOR,
    title: 'Boelter Hall 3420: Birthplace of the Internet', subtitle: 'Floor 3 · landmark room · the 1969 ARPANET lab',
    notes: [ROOM_NOTE], // room info (P): no fact list there
    create: (info) => {
      const first = facts.find((f) => f.id === BOELTER_3420.factIds[0]);
      active = new Boelter3420Scene(info, game.interactions, { quality: ctx.quality, plaqueText: first?.text, stampCollected: stamped });
      return active;
    },
  });

  const showPlaque = (): void => {
    const list = facts.length ? asCardFacts(facts) : [{ title: BOELTER_3420_FACT.title, text: BOELTER_3420_FACT.text, sourceUrl: BOELTER_3420_FACT.sourceUrl }];
    infoCard(ctx).show({ title: 'Boelter Hall 3420', subtitle: 'Birthplace of the Internet · October 29, 1969', facts: list, note: RECONSTRUCTION_NOTE });
    discoverQuietly(ctx, facts.map((f) => f.id));
  };
  const flavour = (title: string, subtitle: string, body: string[]): void => {
    const first = facts.find((f) => f.id === BOELTER_3420.factIds[0]);
    infoCard(ctx).show({ title, subtitle, body, facts: first ? asCardFacts([first]) : [], note: RECONSTRUCTION_NOTE });
  };
  const collectStamp = (): boolean => {
    const fresh = !stamped;
    stamped = true;
    active?.setStampCollected(true);
    const viaFacts = stampIfPossible(ctx, 'landmark', BOELTER_3420.landmarkId); // toasts itself when it is a new stamp
    if (!viaFacts) game.bus.emit('ui:toast', { text: fresh ? 'Stamp collected: Boelter 3420: Birthplace of the Internet' : 'Already stamped: Boelter 3420', ms: 2600 });
    return fresh;
  };
  const use = (kind: string): boolean => {
    if (kind === 'plaque') showPlaque();
    else if (kind === 'imp') flavour('Interface Message Processor', 'Model of the lab\'s network machine', ['This cabinet is the game\'s model of an Interface Message Processor (IMP), the machine this room is known for. The lamp panel blinks for atmosphere; it is not a working replica.']);
    else if (kind === 'teletype') flavour('Teletype printout', '"LO"', ['The sheet in the teletype shows the two letters that got through.']);
    else if (kind === 'stamp') collectStamp();
    else return false;
    return true;
  };
  game.bus.on('interact', (ev) => {
    if (ev.target.kind !== LANDMARK_ROOM_KIND) return;
    const d = ev.target.data as LandmarkRoomData;
    if (d.roomKey !== BOELTER_3420.key) return;
    ev.handled = use(d.item.kind);
  });
  game.bus.on('scene:changed', ({ id }) => { if (active && id !== active.id) active = null; });

  // ---- findable: waypoint target, directory, landmark list - only while Boelter Hall can be entered (THE ENTERABLE
  // RULE, shared/importance.ts: only fleshed-out interiors open; a room in a building without a door is not pointed at)
  if (isEnterable(building)) {
    gameplay.guidance.extraTargets.set(BOELTER_3420.key, (from) => {
      const e = nearestEntrance(building, from.x, from.z);
      return { x: e[0], z: e[1], zone: 'ucla', label: BOELTER_3420.title, buildingId: building.id, classroomId: BOELTER_3420.key, floor: BOELTER_3420.floor, room: BOELTER_3420.room };
    });
    campus.addDirectoryEntries([{
      kind: 'classroom', badge: 'Landmark', id: BOELTER_3420.key, title: BOELTER_3420.title,
      sub: 'Boelter Hall · floor 3 · landmark room (1969 ARPANET lab)', buildingId: building.id,
      hay: `${BOELTER_3420.title} boelter hall 3420 ${BOELTER_3420.key} landmark internet arpanet kleinrock imp`,
    }]);
    gameplay.directory?.refresh();
    const list = landmarkList(ctx);
    if (!list.some((l) => l.id === BOELTER_3420.landmarkId && l.indoor)) {
      const e = building.entrances[0] ?? building.centroid;
      list.push({ id: BOELTER_3420.landmarkId, name: BOELTER_3420.title, zone: 'ucla', pos: [e[0], e[1]], buildingId: building.id, classroomId: BOELTER_3420.key, indoor: true });
    }
  }

  // ---- test hooks
  ctx.testApi.boelter3420 = {
    key: BOELTER_3420.key, buildingId: building.id,
    /** Walk in (same as enterRoom('BOELTER-3420')). */
    enter: () => interiors.enterRoom(BOELTER_3420.key),
    /** Interactables of the room in scene coordinates (null when not inside). */
    spots: () => active?.spots() ?? null,
    /** Use an interactable: 'plaque' | 'imp' | 'teletype' | 'stamp' (like pressing E next to it). */
    use: (kind: string) => (active ? use(kind) : false),
    card: () => infoCard(ctx).current,
    closeCard: () => infoCard(ctx).close(),
    state: () => ({ inside: !!active && game.scenes.current === active, stamped, facts: facts.map((f) => f.id), stats: active?.room.stats ?? null }),
  };
}
