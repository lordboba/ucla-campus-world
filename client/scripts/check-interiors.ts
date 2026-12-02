// Runs the interior generator over EVERY building of zone 'ucla' and EVERY
// classroom in classrooms.json (using the same Campus join as the game) and
// fails (exit code 1) when a building cannot produce a valid interior, a
// classroom has no door / room layout, generation is not deterministic, or an
// enterable building has no entrance that can win the "Enter" focus from a
// walkable point (scripts/entrance-reach.ts; that is how a classroom becomes
// unreachable on foot).
// THE ENTERABLE RULE (shared/importance.ts) is installed from the published files first, so "enterable" here is
// exactly what the game offers a door for: only buildings with a FLESHED-OUT interior (signature interior, dorm,
// dining venue) open. Each must have a usable, reachable door and a valid interior; every dorm building and dining
// venue must be one; and no other building may get a door (also checked for the Rose Bowl and Jackie Robinson Stadium
// zones). Classrooms in other buildings have no door (reported, not a problem); a tunnel basement door into such a
// building works as a surface exit.
//
//   npx vite-node scripts/check-interiors.ts        (from client/)

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClassroomFile, CourtyardFile, DormFile, PassageFile, TunnelFile, Zone } from '../../shared/types.ts';
import { applyCourtyards } from '../src/courtyards/apply.ts';
import { applyPassages } from '../src/passages/apply.ts';
import { classroomLayout, genericLayout } from '../src/classroom/layout.ts';
import { LANDMARK_ROOM_BUILDINGS, buildingImportance, clauseOf, summarizeImportance } from '../../shared/importance.ts';
import { Campus, isEnterable } from '../src/data/campus.ts';
import { generateDormBuilding, listEnterableRooms, reachableRooms, roomKey, validateLayout } from '../src/dorms/index.ts';
import { footprintHintFromRing } from '../src/dorms/index.ts';
import { findDoor, generateInterior, validatePlan, type SpecialRoom } from '../src/interior/plan.ts';
import { entranceReach } from './entrance-reach.ts';
import type { DiningFile } from '../../shared/dining.ts';
import { generateDiningLayout, validateDiningLayout } from '../src/dining/index.ts';
import { installImportanceFromWorld, readWorldFiles } from './importance-node.ts';
import { compileSignature, type SignatureDef } from '../src/interior/signature/author.ts';
import { DEMO_KEY, moduleKeys, moduleLoader, SIGNATURE_MANIFEST } from '../src/interior/signature/registry.ts';
import { validateSignature } from '../src/interior/signature/validate.ts';
import { toInteriorPlan } from '../src/interior/signature/compat.ts';
import { EXTRA_ENTRANCES, applyExtraEntrances } from '../../shared/extraEntrances.ts';
import { segDist } from '../src/interior/signature/geom.ts';
import { ARPANET_DOOR, BOELTER_HALL_ID, SCI_LAB } from '../src/interior/boelterRooms.ts';

const here = dirname(fileURLToPath(import.meta.url));
const world = resolve(here, '../public/world');
const zone = JSON.parse(readFileSync(resolve(world, 'ucla.json'), 'utf8')) as Zone;
// the zone as the game builds it: courts cut / court doors appended (world/loader.ts -> courtyards/apply.ts)
applyCourtyards(zone, JSON.parse(readFileSync(resolve(world, 'courtyards.json'), 'utf8')) as CourtyardFile);
applyPassages(zone, JSON.parse(readFileSync(resolve(world, 'passages.json'), 'utf8')) as PassageFile);
// real doors missing from the map data (shared/extraEntrances.ts: Royce Hall's quad porch): the game appends them before
// the exterior builds its doors, so every door check below sees them too
const extraDoors = applyExtraEntrances(zone, 'ucla');
const file = JSON.parse(readFileSync(resolve(world, 'classrooms.json'), 'utf8')) as ClassroomFile;
const dormFile = JSON.parse(readFileSync(resolve(world, 'dorms.json'), 'utf8')) as DormFile;
const tunnelFile = JSON.parse(readFileSync(resolve(world, 'tunnels.json'), 'utf8')) as TunnelFile;
const worldFiles = readWorldFiles(world);
const importance = installImportanceFromWorld(world, worldFiles);
const campus = new Campus(zone, file);
const SPECIALS: Record<string, SpecialRoom[]> = { [BOELTER_HALL_ID]: [ARPANET_DOOR, SCI_LAB] };

const problems: string[] = [];
let enterable = 0, skipped = 0, floors = 0, doors = 0, classroomDoors = 0, genericDoors = 0, withRooms = 0, maxFloors = 0, maxDoors = 0;
const skippedKinds = new Map<string, number>();
const layoutKinds = new Map<string, number>();

// zone buildings + the buildings of the off-campus sites (Clark Library): all get a generated interior
const allBuildings = [...zone.buildings, ...[...campus.offCampus.values()].map((s) => s.building)];
let basementFloors = 0, withBasement = 0, specialDoors = 0;
for (const b of allBuildings) {
  if (!isEnterable(b)) {
    skipped++; skippedKinds.set(b.kind, (skippedKinds.get(b.kind) ?? 0) + 1);
    continue;
  }
  enterable++;
  const rooms = campus.roomsOf(b.id);
  try {
    const specials = SPECIALS[b.id] ?? [];
    const plan = generateInterior(b, rooms, specials);
    for (const e of validatePlan(plan, rooms)) problems.push(`${b.id} (${b.name ?? b.kind}): ${e}`);
    if (JSON.stringify(generateInterior(b, [...rooms].reverse(), [...specials].reverse())) !== JSON.stringify(plan)) problems.push(`${b.id}: plan is not deterministic`);
    // basements published in the zone data must show up as floors below the entry floor
    const want = b.basementLevels ?? 0, got = plan.floors.filter((f) => f.floor < plan.entryFloor).length;
    if (got < want) problems.push(`${b.id}: ${want} basement level(s) in the data, ${got} generated`);
    if (want) { withBasement++; basementFloors += got; }
    for (const sp of specials) {
      const d = findDoor(plan, sp.key);
      if (!d || d.kind !== 'special' || d.floor !== sp.floor) problems.push(`${b.id}: landmark room ${sp.key} has no door on floor ${sp.floor}`); else specialDoors++;
    }
    if (rooms.length) withRooms++;
    floors += plan.floors.length; maxFloors = Math.max(maxFloors, plan.floors.length);
    for (const f of plan.floors) {
      doors += f.doors.length; maxDoors = Math.max(maxDoors, f.doors.length);
      for (const d of f.doors) {
        if (d.kind === 'classroom') classroomDoors++;
        else if (d.kind === 'special') continue;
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

let photos = 0, knownCap = 0, offCampusRooms = 0, slotMismatch = 0;
const unknownKinds = new Map<string, number>(), unknownStyles = new Set<number>();
for (const c of file.classrooms) {
  const host = campus.hostBuilding(c.id);
  if (!host) { problems.push(`${c.id}: no host building`); continue; }
  if (campus.offCampus.has(host.id)) offCampusRooms++;
  else if (c.osmBuildingId !== host.id) problems.push(`${c.id}: hosted by ${host.id}, the data says ${c.osmBuildingId}`);
  const plan = generateInterior(host, campus.roomsOf(host.id), SPECIALS[host.id] ?? []);
  const d = findDoor(plan, c.id);
  if (!d) { problems.push(`${c.id}: no door in ${host.id}`); continue; }
  if (d.floor !== c.floor) problems.push(`${c.id}: door on floor ${d.floor}, expected ${c.floor}`);
  // Classroom.door (data pipeline) and the client's own slot derivation must agree
  if (c.door && c.door.slot !== d.index * 2 + (d.side < 0 ? 0 : 1)) slotMismatch++;
  const l = classroomLayout(c);
  if (!c.capacity) { unknownKinds.set(l.kind, (unknownKinds.get(l.kind) ?? 0) + 1); unknownStyles.add(l.style); }
  // the player must be able to stand at the spawn point and at the exit
  for (const s of l.solids) if (l.spawn.x > s.minX - 0.3 && l.spawn.x < s.maxX + 0.3 && l.spawn.z > s.minZ - 0.3 && l.spawn.z < s.maxZ + 0.3) { problems.push(`${c.id}: spawn point inside furniture (${l.kind})`); break; }
  for (const st of l.seats) if (Math.abs(st.x) > l.width / 2 - 0.2 || st.z < 0.2 || st.z > l.depth - 0.2) { problems.push(`${c.id}: seat outside the room (${l.kind})`); break; }
  layoutKinds.set(l.kind, (layoutKinds.get(l.kind) ?? 0) + 1);
  if (c.capacity) { knownCap++; if (l.seats.length !== c.capacity) problems.push(`${c.id}: ${l.seats.length} seats for capacity ${c.capacity}`); }
  if (!l.seats.length) problems.push(`${c.id}: empty room`);
  photos += c.photos.length;
}

console.log(`buildings: ${zone.buildings.length} total, ${enterable} enterable with a valid interior, ${skipped} not enterable (${[...skippedKinds].map(([k, n]) => `${k}: ${n}`).join(', ')})`);
console.log(`floors generated: ${floors} (max ${maxFloors} in one building); doors: ${doors} = ${classroomDoors} classroom + ${genericDoors} generic (max ${maxDoors} on one floor)`);
console.log(`classrooms: ${file.classrooms.length} total, ${classroomDoors} doors in ${withRooms} buildings; ${campus.approximate.size + campus.unhosted.length} hosted by a stand-in building; ${offCampusRooms} off campus (${[...campus.offCampus.values()].map((s) => s.name).join(', ') || 'none'}); ${knownCap} with published capacity; ${photos} photos`);
console.log(`room layouts: ${[...layoutKinds].map(([k, n]) => `${k}: ${n}`).join(', ')}`);
console.log(`rooms without a published capacity: ${[...unknownKinds.values()].reduce((a, b) => a + b, 0)} in ${unknownKinds.size} arrangements (${[...unknownKinds].map(([k, n]) => `${k}: ${n}`).join(', ')}) x ${unknownStyles.size} finishes`);
console.log(`basements: ${withBasement} buildings with basementLevels, ${basementFloors} basement floors generated; landmark rooms: ${specialDoors}; Classroom.door slot mismatches: ${slotMismatch}`);
if (campus.approximate.size || campus.unhosted.length) problems.push(`${campus.approximate.size + campus.unhosted.length} classroom(s) without their own building: ${[...campus.approximate, ...campus.unhosted].slice(0, 8).join(', ')}`);
if (slotMismatch) problems.push(`${slotMismatch} classroom door slot(s) differ from Classroom.door`);
if (unknownKinds.size < 3 || unknownStyles.size < 3) problems.push('rooms without capacity are not varied (need >= 3 arrangements and >= 3 finishes)');

// ---- dorms: every building of every in-zone dorm generates a valid layout and every room is reachable ----
let dormBuildings = 0, dormFloors = 0, dormRooms = 0, dormUnits = 0, dormWithClassrooms = 0;
const dormIds = new Set<string>();
for (const dorm of dormFile.dorms) {
  if (!dorm.inZone) { if (dorm.osmBuildingIds.length) problems.push(`dorm ${dorm.id}: off-map but has building ids`); continue; }
  if (!dorm.osmBuildingIds.length) { problems.push(`dorm ${dorm.id}: in zone without a building`); continue; }
  for (const id of dorm.osmBuildingIds) {
    const b = campus.buildingById.get(id);
    if (!b) { problems.push(`dorm ${dorm.id}: building ${id} is not in the zone`); continue; }
    if (!isEnterable(b)) { problems.push(`dorm ${dorm.id}: building ${id} is not enterable`); continue; }
    if (dormIds.has(id)) problems.push(`dorm ${dorm.id}: building ${id} belongs to two dorms`);
    dormIds.add(id);
    try {
      const layout = generateDormBuilding(dorm, { footprintHint: footprintHintFromRing(b.footprint) });
      for (const e of validateLayout(layout)) problems.push(`dorm ${dorm.id} (${id}): ${e}`);
      if (JSON.stringify(generateDormBuilding(dorm, { footprintHint: footprintHintFromRing(b.footprint) })) !== JSON.stringify(layout)) problems.push(`dorm ${dorm.id} (${id}): layout is not deterministic`);
      const reach = reachableRooms(layout), targets = listEnterableRooms(layout);
      for (const f of layout.floors) {
        for (const r of f.rooms) if (!reach.has(roomKey(f.index, r.id))) problems.push(`dorm ${dorm.id} (${id}): room ${r.id} is not reachable from the entrance`);
        // Dorm Move-In numbering: units are level * 100 + n, at least x01..x04 on every floor
        const nums = new Set(f.units.map((u) => u.number));
        for (let n = 1; n <= 4; n++) if (!nums.has(f.level * 100 + n)) problems.push(`dorm ${dorm.id} (${id}): floor ${f.level} has no room ${f.level * 100 + n}`);
        dormUnits += f.units.length;
      }
      if (layout.floors.length !== Math.max(1, Math.floor(dorm.floors))) problems.push(`dorm ${dorm.id} (${id}): ${layout.floors.length} floors generated, ${dorm.floors} in the data`);
      if (dorm.dining.length && !layout.floors[0].rooms.some((r) => r.kind === 'dining')) problems.push(`dorm ${dorm.id} (${id}): has dining (${dorm.dining.join(', ')}) but no dining hall`);
      if (!layout.floors[0].rooms.some((r) => r.kind === 'lobby')) problems.push(`dorm ${dorm.id} (${id}): no lobby`);
      dormBuildings++; dormFloors += layout.floors.length; dormRooms += targets.length;
      if (campus.roomsOf(id).length) dormWithClassrooms++;
    } catch (err) {
      problems.push(`dorm ${dorm.id} (${id}): generator threw ${(err as Error).message}`);
    }
  }
}
console.log(`dorms: ${dormFile.dorms.length} total, ${dormFile.dorms.filter((d) => d.inZone).length} in the zone with ${dormBuildings} enterable buildings (${dormWithClassrooms} also host classrooms: classroom wing), ${dormFile.dorms.filter((d) => !d.inZone).length} off the map (directory info only); ${dormFloors} floors, ${dormRooms} rooms (${dormUnits} resident units), all reachable`);

// ---- dining venues: every venue reachable with a door, valid + deterministic interior ----
const diningFile = JSON.parse(readFileSync(resolve(world, 'dining.json'), 'utf8')) as DiningFile;
let venuesOk = 0, venueSeats = 0, venueStations = 0;
for (const v of diningFile.venues) {
  if (v.entry === 'none') continue;
  const b = v.buildingId ? campus.buildingById.get(v.buildingId) : undefined;
  if (!b || !isEnterable(b)) { problems.push(`dining ${v.id}: building ${v.buildingId} missing or not enterable`); continue; }
  if (v.entry === 'dorm') {
    // entered through the venue doors of the host dorm's ground-floor foyer: the foyer must exist and be reachable
    const dorm = dormFile.dorms.find((d) => d.id === v.hostDormId);
    if (!dorm || !dorm.osmBuildingIds.includes(b.id)) { problems.push(`dining ${v.id}: host dorm ${v.hostDormId} does not own ${b.id}`); continue; }
    const host = campus.buildingById.get(dorm.primaryOsmBuildingId ?? dorm.osmBuildingIds[0])!;
    const layout = generateDormBuilding(dorm, { footprintHint: footprintHintFromRing(host.footprint) });
    const foyer = layout.floors[0].rooms.find((r) => r.kind === 'dining');
    if (!foyer) { problems.push(`dining ${v.id}: ${dorm.id} has no dining foyer (venue door)`); continue; }
    if (!reachableRooms(layout).has(roomKey(0, foyer.id))) problems.push(`dining ${v.id}: foyer in ${dorm.id} is not reachable`);
  }
  const l = generateDiningLayout(v);
  for (const e of validateDiningLayout(l)) problems.push(`dining ${v.id}: ${e}`);
  if (JSON.stringify(generateDiningLayout(v)) !== JSON.stringify(l)) problems.push(`dining ${v.id}: layout is not deterministic`);
  venuesOk++; venueSeats += l.seats.length; venueStations += l.stations.length;
}
console.log(`dining: ${diningFile.venues.length} venues, ${venuesOk} with an interior reachable through a door (${venueStations} stations, ${venueSeats} seats), ${diningFile.venues.filter((v) => v.entry === 'none').length} info-only (location not published)`);

// ---- tunnels: every way in / out resolves ----
let basementDoors = 0, surfaceAccess = 0;
for (const n of tunnelFile.nodes) {
  if (n.kind !== 'access') continue;
  if (n.accessKind === 'basement-door') {
    const b = n.buildingId ? campus.buildingById.get(n.buildingId) : undefined;
    if (b && isEnterable(b)) { basementDoors++; continue; }
    if (!b) problems.push(`tunnel access ${n.id}: basement door into ${n.buildingId ?? '?'} which is not in the zone`);
    // a basement door into a building without a door works as a surface exit (app/features/tunnels.ts doorBuilding)
  }
  const p = n.surfacePos ?? n.pos;
  if (!(p[0] >= zone.bounds.minX && p[0] <= zone.bounds.maxX && p[1] >= zone.bounds.minZ && p[1] <= zone.bounds.maxZ)) problems.push(`tunnel access ${n.id}: surface point outside the zone`);
  surfaceAccess++;
}
if (!/imaginative approximation/i.test(tunnelFile.disclaimer)) problems.push('tunnels.json: the disclaimer does not say "imaginative approximation"');
console.log(`tunnels: ${tunnelFile.nodes.length} nodes, ${basementDoors} hatch doors inside enterable buildings (${[...dormIds].filter((id) => tunnelFile.nodes.some((n) => n.accessKind === 'basement-door' && n.buildingId === id)).length} in dorm buildings), ${surfaceAccess} surface entrances, ${tunnelFile.stamps.length} stamps`);
const reach = entranceReach(zone, isEnterable);
console.log(`entrances: ${reach.checked - reach.unreachable.length} of ${reach.checked} enterable buildings have a door that wins the Enter prompt from a walkable point; ${reach.exitInside.length} exit spots inside a solid`);
for (const id of reach.unreachable) problems.push(`${id}: no entrance can be focused from a walkable point${campus.roomsOf(id).length ? ` (hosts ${campus.roomsOf(id).length} classrooms)` : ''}`);
for (const id of reach.exitInside) problems.push(`entrance ${id}: the exit spot is inside a solid`);
// ---- the enterable rule: counts per zone, and its promises ----
for (const z of Object.values(worldFiles.zones)) {
  if (!z) continue;
  const s = summarizeImportance(z.buildings, importance);
  const kinds = Object.entries(s.byReason).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');
  console.log(`enterable rule, zone ${z.id}: ${s.enterable} of ${s.buildings} buildings are enterable (${s.withDoor} have a door in the data); by clause a classrooms ${s.byClause.a}, b housing ${s.byClause.b}, c signature/landmark ${s.byClause.c}, d quest/tunnel ${s.byClause.d}, e public ${s.byClause.e} [${kinds}]; exterior only ${s.exteriorOnly} (${s.namedExteriorOnly.length} named)`);
  for (const id of s.importantNoDoor) {
    const b = z.buildings.find((x) => x.id === id)!;
    // a classroom host / dorm / landmark must be enterable; a public-kind outline without a door is only reported
    const imp = buildingImportance(b, importance);
    if (imp.reasons.some((r) => clauseOf(r) !== 'e')) problems.push(`${z.id} ${id} (${b.name ?? b.kind}): important (${imp.reasons.join(', ')}) but has no usable door`);
    else console.log(`note: ${z.id} ${id} (${b.name ?? b.kind}) is a public building without a usable door (${b.kind === 'part' ? 'building:part' : 'no entrance'})`);
  }
  for (const b of z.buildings) if (isEnterable(b) && !buildingImportance(b, importance).reasons.length) problems.push(`${z.id} ${b.id}: enterable without a reason`);
}
for (const id of Object.keys(LANDMARK_ROOM_BUILDINGS)) { const b = campus.buildingById.get(id); if (!b) problems.push(`landmark room building ${id} is missing`); }
const roomsInEnterable = file.classrooms.filter((c) => { const h = campus.hostBuilding(c.id); return h && isEnterable(h); }).length;
console.log(`classrooms in enterable buildings: ${roomsInEnterable} of ${file.classrooms.length} (the others are in buildings with only a generic interior: no door)`);
if (roomsInEnterable < 20) problems.push(`only ${roomsInEnterable} classrooms are in enterable buildings (Class Rush, quests and stamps need some)`);
const notEnterable = zone.buildings.filter((b) => b.code && !isEnterable(b)).map((b) => b.id);
if (notEnterable.length) console.log(`note: buildings with a registrar code that are not enterable (their rooms are placed in the enclosing outline by the data pipeline): ${notEnterable.join(', ')}`);
if (classroomDoors !== roomsInEnterable) problems.push(`classroom doors (${classroomDoors}) != classrooms in enterable buildings (${roomsInEnterable})`);

// ---- signature interiors (interior/signature/): every building file compiles and validates ----
console.log(`extra entrances (shared/extraEntrances.ts): ${extraDoors} appended to zone ucla`);
const files = moduleKeys();
for (const k of files) if (!k.startsWith('_') && !SIGNATURE_MANIFEST.some((e) => e.key === k)) problems.push(`signature: buildings/${k}.ts has no SIGNATURE_MANIFEST entry`);
const planned = SIGNATURE_MANIFEST.filter((e) => !files.includes(e.key)).map((e) => e.key);
for (const key of [...SIGNATURE_MANIFEST.map((e) => e.key).filter((k) => files.includes(k)), ...(files.includes(DEMO_KEY) ? [DEMO_KEY] : [])]) {
  const entry = SIGNATURE_MANIFEST.find((e) => e.key === key);
  const t0 = performance.now();
  try {
    const def = (await moduleLoader(key)!()).default as SignatureDef;
    if (def.key !== key) problems.push(`signature ${key}: defineSignature key is "${def.key}"`);
    let rooms = def.fixtureClassrooms ?? [];
    if (entry) {
      if (def.buildingId !== entry.buildingId) problems.push(`signature ${key}: buildingId ${def.buildingId} != manifest ${entry.buildingId}`);
      const b = zone.buildings.find((x) => x.id === entry.buildingId);
      if (!b) { problems.push(`signature ${key}: building ${entry.buildingId} is not in zone ucla`); continue; }
      if (!isEnterable(b)) problems.push(`signature ${key}: building ${entry.buildingId} is not enterable`);
      rooms = campus.roomsOf(b.id);
    }
    const L = compileSignature(def, { classrooms: rooms });
    const r = validateSignature(L, { classrooms: rooms });
    for (const e of r.errors) problems.push(`signature ${key}: ${e}`);
    if (entry) {
      // the game's view of it (compat.ts): every registrar classroom of the building has exactly ONE door, and every
      // door of the building outside (mapped + extra entrances) leads to an authored exit
      const b = zone.buildings.find((x) => x.id === entry.buildingId)!;
      const plan = toInteriorPlan(L, b);
      const doors = plan.floors.flatMap((f) => f.doors);
      for (const c of rooms) {
        const n = doors.filter((d) => d.classroomId === c.id).length;
        if (n !== 1) problems.push(`signature ${key}: classroom ${c.id} has ${n} doors (must be exactly 1)`);
        else if (findDoor(plan, c.id)?.key !== c.id) problems.push(`signature ${key}: classroom ${c.id} is not found by findDoor`);
      }
      for (const d of doors) if (!rooms.some((c) => c.id === d.classroomId)) problems.push(`signature ${key}: door ${d.key} is not a classroom of the building`);
      b.entrances.forEach((_, i) => { if (!plan.exits[plan.entranceMap?.[i] ?? -1]) problems.push(`signature ${key}: outside entrance ${i} has no interior exit`); });
      const extra = EXTRA_ENTRANCES.ucla?.[entry.buildingId] ?? [];
      if ((entry.extraEntrances?.length ?? 0) !== extra.length) problems.push(`signature ${key}: manifest extraEntrances differ from shared/extraEntrances.ts`);
      for (const [x, z] of extra) {
        const i = b.entrances.findIndex((p) => Math.hypot(p[0] - x, p[1] - z) < 0.5);
        if (i < 0) { problems.push(`signature ${key}: extra entrance (${x}, ${z}) was not appended to the building`); continue; }
        let dOut = Infinity;
        for (let a = 0, n = b.footprint.length; a < n; a++) { const p = b.footprint[a], q = b.footprint[(a + 1) % n]; dOut = Math.min(dOut, segDist(x, z, p[0], p[1], q[0], q[1]).d); }
        if (dOut > 0.6) problems.push(`signature ${key}: extra entrance (${x}, ${z}) is ${dOut.toFixed(1)} m off the footprint outline`);
        if (!L.entrances.some((e) => e.entrances.includes(i))) problems.push(`signature ${key}: extra entrance ${i} (${x}, ${z}) is not mapped to an authored entrance (Author.entrance entrances: [${i}])`);
        console.log(`signature ${key.padEnd(10)} extra entrance ${i} at (${x}, ${z}) -> exit ${plan.entranceMap?.[i]}`);
      }
    }
    const st = r.stats;
    console.log(`signature ${key.padEnd(10)} ${st.spaces} spaces, floors ${st.floors.join('/')}, ${st.stairs} stairs, ${st.openings} openings, ${st.parts} parts, ${st.lights} lights, ${st.classroomDoors}/${rooms.length} classroom doors, ${st.reachableNodes}/${st.freeNodes} walkable cells reachable, ${r.warnings.length} warnings (${Math.round(performance.now() - t0)} ms)`);
    for (const w of r.warnings.slice(0, 8)) console.log(`  warning: ${w}`);
  } catch (err) {
    problems.push(`signature ${key}: threw ${(err as Error).message}`);
  }
}
if (planned.length) console.log(`signature interiors planned (no buildings/<key>.ts yet, generic interior used): ${planned.join(', ')}`);
if (problems.length) {
  console.error(`\nFAILED — ${problems.length} problem(s):`);
  for (const p of problems.slice(0, 50)) console.error('  ' + p);
  process.exit(1);
}
console.log('OK — only buildings with a fleshed-out interior are enterable and each of them has a reachable door and an interior, every classroom in an enterable building has exactly one door on its floor in its own building (0 stand-ins), every dorm building generates with every room reachable.');
