// Runs the interior generator over EVERY building of zone 'ucla' and EVERY
// classroom in classrooms.json (using the same Campus join as the game) and
// fails (exit code 1) when a building cannot produce a valid interior, a
// classroom has no door / room layout, generation is not deterministic, or an
// enterable building has no entrance that can win the "Enter" focus from a
// walkable point (scripts/entrance-reach.ts; that is how a classroom becomes
// unreachable on foot).
//
//   npx vite-node scripts/check-interiors.ts        (from client/)

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClassroomFile, Zone } from '../../shared/types.ts';
import { classroomLayout, genericLayout } from '../src/classroom/layout.ts';
import { Campus, isEnterable } from '../src/data/campus.ts';
import { findDoor, generateInterior, validatePlan } from '../src/interior/plan.ts';
import { entranceReach } from './entrance-reach.ts';

const here = dirname(fileURLToPath(import.meta.url));
const world = resolve(here, '../public/world');
const zone = JSON.parse(readFileSync(resolve(world, 'ucla.json'), 'utf8')) as Zone;
const file = JSON.parse(readFileSync(resolve(world, 'classrooms.json'), 'utf8')) as ClassroomFile;
const campus = new Campus(zone, file);

const problems: string[] = [];
let enterable = 0, skipped = 0, floors = 0, doors = 0, classroomDoors = 0, genericDoors = 0, withRooms = 0, maxFloors = 0, maxDoors = 0;
const skippedKinds = new Map<string, number>();
const layoutKinds = new Map<string, number>();

for (const b of zone.buildings) {
  if (!isEnterable(b)) {
    skipped++; skippedKinds.set(b.kind, (skippedKinds.get(b.kind) ?? 0) + 1);
    if (campus.roomsOf(b.id).length) problems.push(`${b.id}: hosts classrooms but is not enterable`);
    continue;
  }
  enterable++;
  const rooms = campus.roomsOf(b.id);
  try {
    const plan = generateInterior(b, rooms);
    for (const e of validatePlan(plan, rooms)) problems.push(`${b.id} (${b.name ?? b.kind}): ${e}`);
    if (JSON.stringify(generateInterior(b, [...rooms].reverse())) !== JSON.stringify(plan)) problems.push(`${b.id}: plan is not deterministic`);
    if (rooms.length) withRooms++;
    floors += plan.floors.length; maxFloors = Math.max(maxFloors, plan.floors.length);
    for (const f of plan.floors) {
      doors += f.doors.length; maxDoors = Math.max(maxDoors, f.doors.length);
      for (const d of f.doors) {
        if (d.kind === 'classroom') classroomDoors++;
        else {
          genericDoors++;
          const l = genericLayout(d.key, d.generic!);
          if (!(l.width > 3 && l.depth > 3)) problems.push(`${d.key}: bad generic room`);
        }
      }
    }
  } catch (err) {
    problems.push(`${b.id}: generator threw ${(err as Error).message}`);
  }
}

let photos = 0, knownCap = 0;
for (const c of file.classrooms) {
  const host = campus.hostBuilding(c.id);
  if (!host) { problems.push(`${c.id}: no host building`); continue; }
  const plan = generateInterior(host, campus.roomsOf(host.id));
  const d = findDoor(plan, c.id);
  if (!d) { problems.push(`${c.id}: no door in ${host.id}`); continue; }
  if (d.floor !== c.floor) problems.push(`${c.id}: door on floor ${d.floor}, expected ${c.floor}`);
  const l = classroomLayout(c);
  layoutKinds.set(l.kind, (layoutKinds.get(l.kind) ?? 0) + 1);
  if (c.capacity) { knownCap++; if (l.seats.length !== c.capacity) problems.push(`${c.id}: ${l.seats.length} seats for capacity ${c.capacity}`); }
  if (!l.seats.length) problems.push(`${c.id}: empty room`);
  photos += c.photos.length;
}

console.log(`buildings: ${zone.buildings.length} total, ${enterable} enterable with a valid interior, ${skipped} not enterable (${[...skippedKinds].map(([k, n]) => `${k}: ${n}`).join(', ')})`);
console.log(`floors generated: ${floors} (max ${maxFloors} in one building); doors: ${doors} = ${classroomDoors} classroom + ${genericDoors} generic (max ${maxDoors} on one floor)`);
console.log(`classrooms: ${file.classrooms.length} total, ${classroomDoors} doors in ${withRooms} buildings; ${campus.approximate.size} hosted by a stand-in building; ${knownCap} with published capacity; ${photos} photos`);
console.log(`room layouts: ${[...layoutKinds].map(([k, n]) => `${k}: ${n}`).join(', ')}`);
const reach = entranceReach(zone, isEnterable);
console.log(`entrances: ${reach.checked - reach.unreachable.length} of ${reach.checked} enterable buildings have a door that wins the Enter prompt from a walkable point; ${reach.exitInside.length} exit spots inside a solid`);
for (const id of reach.unreachable) problems.push(`${id}: no entrance can be focused from a walkable point${campus.roomsOf(id).length ? ` (hosts ${campus.roomsOf(id).length} classrooms)` : ''}`);
for (const id of reach.exitInside) problems.push(`entrance ${id}: the exit spot is inside a solid`);
const unhosted = zone.buildings.filter((b) => b.code && !isEnterable(b)).map((b) => b.id);
if (unhosted.length) console.log(`note: matched but not enterable (rooms moved to a stand-in): ${unhosted.join(', ')}`);
if (classroomDoors !== file.classrooms.length) problems.push(`classroom doors (${classroomDoors}) != classrooms (${file.classrooms.length})`);
if (problems.length) {
  console.error(`\nFAILED — ${problems.length} problem(s):`);
  for (const p of problems.slice(0, 50)) console.error('  ' + p);
  process.exit(1);
}
console.log('OK — every enterable building has an interior and every classroom has exactly one door on its floor.');
