// Style rules per housing type / room type, shared by the fixture and real-data tests.
// Returns human-readable violations (empty = OK).

import type { Dorm } from '../../../shared/types.ts';
import { countKind, sleepsOf } from '../../src/dorms/index.ts';
import type { DormFloor, DormLayout, DormRoom, DormUnit } from '../../src/dorms/index.ts';

const roomsOf = (fl: DormFloor, u: DormUnit): DormRoom[] => fl.rooms.filter((r) => u.roomIds.includes(r.id));

export function checkStyleRules(dorm: Dorm, layout: DormLayout): string[] {
  const out: string[] = [];
  const bad = (m: string): void => { if (out.length < 50) out.push(`${dorm.id}: ${m}`); };
  const types = new Map(dorm.roomTypes.map((t) => [t.id, t]));
  const allCommunal = dorm.roomTypes.every((t) => t.bath === 'communal');
  const anyCommunal = dorm.roomTypes.some((t) => t.bath === 'communal');
  const halls = dorm.housingType === 'classic-hall' || dorm.housingType === 'deluxe-hall';
  let units = 0;
  const usedTypes = new Set<string>();

  const diningRooms = layout.floors.flatMap((f) => f.rooms.filter((r) => r.kind === 'dining'));
  if ((dorm.dining.length > 0) !== (diningRooms.length === 1)) bad(`dining hall presence ${diningRooms.length} vs dorm.dining ${dorm.dining.length}`);
  if (diningRooms[0] && diningRooms[0].label !== dorm.dining[0]) bad('dining hall is not named after the venue');

  for (const fl of layout.floors) {
    const tag = `F${fl.level}`;
    const kinds = new Set(fl.rooms.map((r) => r.kind));
    const hasResidents = fl.units.length > 0;
    if (fl.index > 0 && !hasResidents) bad(`${tag} is a resident floor without units`);
    if (anyCommunal && hasResidents && !kinds.has('communal-bath')) bad(`${tag} has communal-bath rooms but no communal bathroom`);
    // gender-specific community bathrooms (classic / deluxe): one men's and one women's on every resident floor
    const restrooms = fl.rooms.filter((r) => r.kind === 'communal-bath').map((r) => r.label).sort().join('|');
    if (anyCommunal && hasResidents && restrooms !== "Men's Restroom|Women's Restroom") bad(`${tag} should have a men's and a women's restroom, has ${restrooms}`);
    if (allCommunal && kinds.has('bath')) bad(`${tag} has a private/shared bath in an all-communal hall`);
    if (dorm.housingType === 'suite') {
      // suites: outside entrance to every unit, no indoor hallway or lounges (open-air walkway instead)
      if (kinds.has('corridor') || kinds.has('lounge') || kinds.has('study')) bad(`${tag} suites must not have an indoor corridor / lounge / study room`);
      if (!kinds.has('gallery')) bad(`${tag} suites need an open-air walkway`);
    } else if (kinds.has('gallery')) bad(`${tag} has an open-air walkway but is not a suite building`);
    if (halls || dorm.housingType === 'plaza') {
      // study lounge on every floor (UCLA Housing: "study lounges on every floor"); laundry on the ground floor only
      if (!kinds.has('study')) bad(`${tag} has no study lounge`);
      if ((fl.index === 0) !== kinds.has('laundry')) bad(`${tag} laundry must be on the ground floor only`);
    }
    if (fl.index > 0) {
      if (dorm.housingType !== 'apartment' && dorm.housingType !== 'suite' && !kinds.has('lounge')) bad(`${tag} has no floor lounge`);
      if ((halls || dorm.housingType === 'plaza') && (!kinds.has('study') || !kinds.has('ra'))) bad(`${tag} lacks study room / RA room`);
    }
    // AC units only where the hall type has air conditioning (deluxe, plaza)
    const ac = dorm.housingType === 'deluxe-hall' || dorm.housingType === 'plaza';
    if (!ac && fl.rooms.some((r) => countKind([r], 'ac-unit') > 0)) bad(`${tag} has an AC unit but ${dorm.housingType} has no air conditioning`);
    for (const room of fl.rooms) {
      if (room.kind === 'communal-bath') {
        if (countKind([room], 'toilet-stall') < 2 || countKind([room], 'shower-stall') < 2 || countKind([room], 'sink-counter') < 2) bad(`${tag} communal bath ${room.id} lacks stalls/showers/sinks`);
      }
      if (room.kind === 'bath') {
        if (countKind([room], 'toilet') !== 1 || countKind([room], 'shower-stall') !== 1 || countKind([room], 'sink-counter') < 1) bad(`${tag} bath ${room.id} lacks toilet/shower/sink`);
      }
      if (room.kind === 'bedroom' && allCommunal && room.furniture.some((f) => f.kind === 'toilet' || f.kind === 'shower-stall')) bad(`${tag} ${room.id} has bath fixtures`);
      if (room.kind === 'kitchen' && (countKind([room], 'stove') !== 1 || countKind([room], 'kitchen-sink') !== 1 || countKind([room], 'fridge-tall') !== 1)) bad(`${tag} kitchen ${room.id} lacks stove/sink/fridge`);
    }
    for (const u of fl.units) {
      units++;
      usedTypes.add(u.roomTypeId);
      const rt = types.get(u.roomTypeId);
      if (!rt) { bad(`${tag} unit ${u.number} has unknown room type ${u.roomTypeId}`); continue; }
      const rooms = roomsOf(fl, u);
      const ids = new Set(rooms.map((r) => r.id));
      const bedrooms = rooms.filter((r) => r.kind === 'bedroom');
      const frontDoors = fl.doors.filter((d) => ids.has(d.b) && !ids.has(d.a));
      const count = (k: DormRoom['kind']): number => rooms.filter((r) => r.kind === k).length;
      if (u.layout !== rt.layout) bad(`${tag} unit ${u.number} layout ${u.layout} != ${rt.layout}`);
      if (rt.layout === 'room') {
        if (bedrooms.length !== 1) bad(`${tag} room ${u.number} has ${bedrooms.length} bedrooms`);
        if (u.occupancy !== Math.min(4, rt.occupancy)) bad(`${tag} room ${u.number} sleeps ${u.occupancy}, type says ${rt.occupancy}`);
        const sleeps = bedrooms.reduce((s, r) => s + r.furniture.reduce((a, f) => a + sleepsOf(f.kind), 0), 0);
        if (sleeps !== Math.min(4, rt.occupancy)) bad(`${tag} room ${u.number}: ${sleeps} beds for a ${rt.occupancy}-person room`);
        if (rt.bath === 'communal' && rooms.length !== 1) bad(`${tag} communal room ${u.number} has extra rooms`);
        if (rt.bath === 'private') {
          const baths = rooms.filter((r) => r.kind === 'bath');
          if (baths.length !== 1 || baths[0].bathKind !== 'private') bad(`${tag} room ${u.number} lacks its private bath pod`);
          else if (fl.doors.filter((d) => d.b === baths[0].id || d.a === baths[0].id).some((d) => !ids.has(d.a) || !ids.has(d.b))) bad(`${tag} private bath of ${u.number} opens outside the unit`);
          if (frontDoors.length !== 1) bad(`${tag} room ${u.number} has ${frontDoors.length} front doors`);
        }
        if (rt.bath === 'shared' && (rt.bathSharedByRooms ?? 2) === 2) {
          // one bathroom between two adjacent rooms with a door on each side
          const myEntry = rooms.find((r) => r.kind === 'entry');
          const bathDoor = myEntry && fl.doors.find((d) => d.a === myEntry.id && fl.rooms.find((r) => r.id === d.b)?.kind === 'bath');
          if (!bathDoor) bad(`${tag} room ${u.number} has no door to a shared bath`);
          else {
            const into = fl.doors.filter((d) => d.b === bathDoor.b);
            const owners = new Set(into.map((d) => fl.rooms.find((r) => r.id === d.a)?.unitId));
            if (into.length !== 2 || owners.size !== 2) bad(`${tag} shared bath ${bathDoor.b} should have doors from exactly two rooms`);
            const sides = into.map((d) => d.x);
            if (into.length === 2 && Math.abs(sides[0] - sides[1]) < 1) bad(`${tag} shared bath ${bathDoor.b} doors are not on opposite sides`);
          }
        }
        if (rt.bath === 'shared' && (rt.bathSharedByRooms ?? 2) > 2) {
          const bath = fl.rooms.find((r) => r.kind === 'bath' && r.bathKind === 'shared' && Math.abs((r.rect.x0 + r.rect.x1) / 2 - (bedrooms[0].rect.x0 + bedrooms[0].rect.x1) / 2) < 12);
          if (!bath) bad(`${tag} pod room ${u.number} has no shared bath nearby`);
        }
      } else if (rt.layout === 'suite') {
        if (count('living') !== 1) bad(`${tag} suite ${u.number} has no living room`);
        if (bedrooms.length !== Math.max(2, rt.bedrooms ?? 2)) bad(`${tag} suite ${u.number} has ${bedrooms.length} bedrooms`);
        if (count('bath') !== 1) bad(`${tag} suite ${u.number} has ${count('bath')} baths`);
        if (frontDoors.length !== 1 || frontDoors[0].b !== u.entryRoomId) bad(`${tag} suite ${u.number} must sit behind one front door`);
        for (const b of bedrooms) if (b.beds !== Math.min(4, rt.occupancy)) bad(`${tag} suite ${u.number} bedroom sleeps ${b.beds}, type says ${rt.occupancy}`);
        const living = rooms.find((r) => r.kind === 'living');
        if (living && countKind([living], 'sofa') < 1) bad(`${tag} suite ${u.number} living room has no sofa`);
      } else {
        if (count('kitchen') !== 1) bad(`${tag} apartment ${u.number} has no kitchen`);
        if (count('bath') < 1) bad(`${tag} apartment ${u.number} has no bath`);
        const nb = rt.bedrooms ?? (rt.livingRoom ? 1 : 0);
        if (nb > 0 && count('living') !== 1) bad(`${tag} apartment ${u.number} has no living room`);
        if (bedrooms.length !== Math.max(1, nb)) bad(`${tag} apartment ${u.number} has ${bedrooms.length} bedrooms, type says ${nb}`);
        if (frontDoors.length !== 1 || frontDoors[0].b !== u.entryRoomId) bad(`${tag} apartment ${u.number} must sit behind one front door`);
        if (rt.occupancyScope === 'unit' && nb > 0 && rt.occupancy >= nb && rt.occupancy <= nb * 4 && u.occupancy !== rt.occupancy) bad(`${tag} apartment ${u.number} sleeps ${u.occupancy}, type says ${rt.occupancy}`);
      }
      // "triple => 3 beds"
      if (rt.occupancy === 3 && rt.occupancyScope !== 'unit') for (const b of bedrooms) {
        const sleeps = b.furniture.reduce((a, f) => a + sleepsOf(f.kind), 0);
        if (sleeps !== 3) bad(`${tag} triple ${b.id} has ${sleeps} beds`);
      }
    }
  }
  if (!units) bad('no resident units at all');
  // the room mix follows the dorm's list: every offered type that can fit appears somewhere
  if (layout.floors.length >= 3) for (const t of dorm.roomTypes) if (!usedTypes.has(t.id)) bad(`room type ${t.id} never appears`);
  return out;
}
