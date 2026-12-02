// THE ENTERABLE RULE (shared/importance.ts): unit tests of the pure function on synthetic data, and its promises on
// the published world files (only signature, dorm and dining-venue buildings are enterable, nothing else gets a door, the exterior scene's door list follows it, the stamp books follow it).
import { describe, expect, it } from 'vitest';
import {
  FLESHED_OUT_REASONS, VENUE_BUILDINGS, LANDMARK_BUILDINGS, LANDMARK_ROOM_BUILDINGS, MINIGAME_VENUE_BUILDINGS, PUBLIC_KINDS, SIGNATURE_INTERIOR_BUILDINGS, WALK_IN_VENUE_BUILDINGS,
  buildingImportance, clauseOf, enterablePredicate, hasUsableDoor, importanceContext, publicKinds, summarizeImportance,
  roomsInEnterableBuildings,
} from '../../shared/importance.ts';
import { questDataFromFiles } from '../../shared/quests/data.ts';
import { generateHideSeek } from '../../shared/quests/generators.ts';
import { buildStampBook } from '../../shared/quests/stamps.ts';
import type { Building, XZ, Zone } from '../../shared/types.ts';
import { installImportanceFromWorld, readWorldFiles } from '../scripts/importance-node.ts';
import { Campus, isEnterable, isExteriorOnly, searchDirectory } from '../src/data/campus.ts';
import { extendImportance, importanceCtx, importanceInputFromFiles, importanceOf, installImportance } from '../src/data/importance.ts';
import { streetSideStamps, STREET_SIDE_RADIUS } from '../src/facts/reach.ts';
import { collectDoors } from '../src/world/props.ts';

const sq = (x: number, z: number, s = 20): XZ[] => [[x, z], [x + s, z], [x + s, z + s], [x, z + s]];
const bld = (id: string, o: Partial<Building> = {}): Building => ({
  id, kind: 'yes', footprint: sq(0, 0), height: 10, levels: 2, centroid: [10, 10], entrances: [[10, 0]], ...o,
});
const CAMPUS_RING: XZ[] = [[-100, -100], [100, -100], [100, 100], [-100, 100]];

describe('buildingImportance (synthetic)', () => {
  const zones = { ucla: { buildings: [
    bld('way/a', { name: 'Lecture Hall', kind: 'university' }), bld('way/b', { kind: 'residential' }), bld('way/t'), bld('way/f', { name: 'Athletics Center' }),
    bld('way/lib', { name: 'Science Library' }), bld('way/cafe', { name: 'North Annex' }), bld('way/park', { name: 'Parking 9', kind: 'parking' }),
    bld('way/house', { kind: 'house' }), bld('way/named', { name: 'Maintenance Yard Office' }),
    bld('way/west', { name: 'Village Diner', centroid: [500, 500] }), bld('way/part', { name: 'Tower Library', kind: 'part', entrances: [] }),
    bld('way/coded', { name: 'Faculty Center', code: 'FAC', centroid: [900, 900] }),
  ] } };
  const ctx = importanceContext({
    zones,
    classrooms: [{ osmBuildingId: 'way/a' }, { offCampusId: 'offcampus/X' }], offCampus: [{ id: 'offcampus/X', building: { id: 'way/site' } }],
    dorms: [{ osmBuildingIds: ['way/b'] }, { osmBuildingIds: null }],
    tunnelNodes: [{ kind: 'access', accessKind: 'basement-door', buildingId: 'way/t' }, { kind: 'access', accessKind: 'hatch', buildingId: 'way/house' }, { kind: 'junction', buildingId: 'way/house' }],
    factPlaces: [{ id: 'place/hall-of-fame', buildingId: 'way/f' }, { id: 'way/named', buildingId: 'way/named' }, { id: 'place/dorm', buildingId: 'way/house', dormId: 'd' }],
    pois: [
      { id: 'relation/7493269', kind: 'campus', ring: CAMPUS_RING }, { id: 'n1', kind: 'cafe', buildingId: 'way/cafe' }, { id: 'n2', kind: 'restaurant', buildingId: 'way/west' },
      { id: 'n3', kind: 'cafe', buildingId: 'way/park' }, { id: 'n4', kind: 'service', sub: 'clinic', buildingId: 'way/cafe' }, { id: 'n5', kind: 'bench', buildingId: 'way/named' },
    ],
    signature: ['way/sig'], landmarkBuildings: ['way/lm'],
    dining: [{ buildingId: 'way/din', entry: 'own' }, { buildingId: 'way/b', entry: 'dorm' }, { buildingId: null, entry: 'none' }],
  });
  const of = (id: string, o: Partial<Building> = {}) => buildingImportance(zones.ucla.buildings.find((b) => b.id === id) ?? bld(id, o), ctx);

  it('(a) classrooms, (b) housing / dining venue, (c) signature / landmark / landmark room, (d) tunnel door / minigame / indoor fact', () => {
    expect(of('way/a')).toEqual({ enterable: false, reasons: ['classroom'], hasDoor: true }); // important, but only a generic interior
    expect(of('way/din')).toEqual({ enterable: true, reasons: ['dining'], hasDoor: true });   // a venue's own building
    expect(of('way/b')).toEqual({ enterable: true, reasons: ['dorm'], hasDoor: true });       // a venue in a dorm adds nothing
    expect(of('way/site').reasons).toEqual(['classroom']);            // the off-campus site's building
    expect(of('way/b').reasons).toEqual(['dorm']);
    expect(of('way/sig').reasons).toEqual(['signature']);
    expect(of('way/lm').reasons).toEqual(['landmark']);
    expect(of(Object.keys(LANDMARK_ROOM_BUILDINGS)[0]!).reasons).toContain('landmark-room');
    expect(of('way/t').reasons).toEqual(['quest:tunnel-door']);        // only a basement DOOR counts, not a hatch / junction
    expect(of(Object.keys(MINIGAME_VENUE_BUILDINGS)[0]!).reasons).toContain('quest:minigame');
    expect(of('way/f').reasons).toEqual(['quest:fact']);               // an exhibit inside; a place that IS the building / a dorm does not count
    for (const id of Object.keys(SIGNATURE_INTERIOR_BUILDINGS)) expect(of(id).reasons).toContain('signature');
    for (const id of Object.keys(LANDMARK_BUILDINGS)) expect(of(id).reasons).toContain('landmark');
  });
  it('(e) a named campus building of a public kind — by POI, OSM kind or name; never parking; never off campus', () => {
    expect(of('way/lib').reasons).toEqual(['public:library']);
    expect(of('way/cafe').reasons).toEqual(['public:dining', 'public:medical']);
    expect(of('way/park').reasons).toEqual([]);
    expect(of('way/west').reasons).toEqual([]);                        // a Westwood restaurant
    expect(of('way/coded').reasons).toEqual(['public:conference']);    // registrar-coded counts as campus
    expect(publicKinds(bld('way/lib'), ctx)).toEqual([]);              // unnamed: never
    expect(PUBLIC_KINDS.map((r) => r.kind)).toEqual(['library', 'student-union', 'museum', 'theatre', 'gym-arena', 'dining', 'store', 'conference', 'medical']);
  });
  it('only a fleshed-out interior (signature, dorm, dining venue) opens; everything else is exterior only; no usable door: not enterable', () => {
    for (const id of ['way/house', 'way/named', 'way/unknown']) expect(of(id)).toEqual({ enterable: false, reasons: [], hasDoor: true });
    expect(of('way/part')).toEqual({ enterable: false, reasons: [], hasDoor: false }); // a building:part is never public by itself
    for (const id of ['way/a', 'way/site', 'way/lm', 'way/t', 'way/f', 'way/lib', 'way/cafe', 'way/coded']) expect(of(id).enterable, id).toBe(false);
    for (const id of ['way/b', 'way/sig', 'way/din', ...Object.keys(SIGNATURE_INTERIOR_BUILDINGS)]) expect(of(id).enterable, id).toBe(true);
    expect(buildingImportance(bld('way/b', { entrances: [] }), ctx).enterable).toBe(false);
    expect(buildingImportance(bld('way/b', { minHeight: 6 }), ctx).enterable).toBe(false);
    expect(hasUsableDoor({ id: 'x', kind: 'yes', entrances: [[0, 0]] })).toBe(true); // a summary without an outline
    expect(enterablePredicate(ctx)(bld('way/b'))).toBe(true);
    expect(enterablePredicate(ctx)(bld('way/a'))).toBe(false);
    expect([...FLESHED_OUT_REASONS].sort()).toEqual(['dining', 'dorm', 'signature', 'venue']);
    expect(clauseOf('classroom') + clauseOf('dorm') + clauseOf('landmark') + clauseOf('quest:fact') + clauseOf('public:store')).toBe('abcde');
    expect(clauseOf('dining')).toBe('b');
  });
  it('summarizeImportance counts per clause and lists the named exterior-only buildings', () => {
    const s = summarizeImportance(zones.ucla.buildings, ctx);
    expect(s).toMatchObject({ buildings: 12, enterable: 1, exteriorOnly: 10, importantNoDoor: [], byClause: { a: 0, b: 1, c: 0, d: 0, e: 0 } });
    expect(s.namedExteriorOnly.map((n) => n.id)).toEqual(['way/a', 'way/f', 'way/lib', 'way/cafe', 'way/park', 'way/named', 'way/west', 'way/coded']);
    expect(summarizeImportance([bld('way/b', { entrances: [] })], ctx).importantNoDoor).toEqual(['way/b']);
    expect(summarizeImportance([bld('way/a', { entrances: [] })], ctx).importantNoDoor).toEqual([]); // no interior to miss
  });
  it('an empty context only knows the built-in registries', () => {
    const empty = importanceContext();
    expect(buildingImportance(bld('way/a', { name: 'Science Library' }), empty).enterable).toBe(false);
    expect(buildingImportance(bld('way/422876626'), empty).reasons).toEqual(['signature', 'landmark']);
  });
});

describe('the rule on the published world', () => {
  const files = readWorldFiles();
  const ctx = installImportanceFromWorld(undefined, files);
  const ucla = files.zones.ucla!, campus = new Campus(ucla, files.classrooms!);
  const byId = new Map(ucla.buildings.map((b) => [b.id, b]));

  it('Class Rush targets (server and offline): only rooms in enterable buildings, by the one shared filter', () => {
    const rooms = campus.classrooms.filter((r) => campus.hostOf.has(r.id)).map((r) => ({ id: r.id, osmBuildingId: campus.hostOf.get(r.id) }));
    const enterable = (id: string): boolean | undefined => { const b = campus.buildingById.get(id); return b ? isEnterable(b) : undefined; };
    const targets = roomsInEnterableBuildings(rooms, enterable);
    expect(targets.length).toBeGreaterThan(20);
    expect(targets.length).toBeLessThan(rooms.length);
    for (const t of targets) expect(enterable(t.osmBuildingId!), t.id).toBe(true);
    expect(targets.some((t) => t.id === 'GEFFENHL-207' || t.id === 'BOELTER-3400')).toBe(false); // the rooms the offline rush used to pick
    expect(targets.some((t) => t.osmBuildingId === 'way/422876632')).toBe(true);                // Royce Hall's rooms stay
    // a room whose building is not known stays (nothing to check it against); one without a building id stays too
    expect(roomsInEnterableBuildings([{ id: 'a', osmBuildingId: 'way/x' }, { id: 'b' }], () => undefined).map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('zone ucla: only the buildings with a fleshed-out interior open — signature interiors, dorms, dining venues', () => {
    const s = summarizeImportance(ucla.buildings, ctx);
    expect(s.withDoor).toBeGreaterThan(1400);
    expect(s.enterable).toBeGreaterThan(40);
    expect(s.enterable).toBeLessThan(120);
    expect(s.importantNoDoor).toEqual([]);
    for (const b of ucla.buildings) {
      if (!isEnterable(b)) continue;
      const r = buildingImportance(b, ctx).reasons;
      expect(r.some((x) => FLESHED_OUT_REASONS.has(x)), `${b.id} ${b.name ?? ''}: ${r.join(',')}`).toBe(true);
    }
  });
  it('every dorm building, signature building and own-building dining venue is enterable; generic-interior buildings are not', () => {
    expect(campus.unhosted).toEqual([]);
    for (const d of files.dorms!.dorms) for (const id of d.osmBuildingIds ?? []) expect(isEnterable(byId.get(id)!), `${d.id} ${id}`).toBe(true);
    for (const [id, name] of Object.entries(SIGNATURE_INTERIOR_BUILDINGS)) expect(isEnterable(byId.get(id)!), name).toBe(true);
    for (const v of files.dining!.venues) if (v.entry === 'own') expect(isEnterable(byId.get(v.buildingId!)!), v.buildingId!).toBe(true);
    expect(isEnterable(byId.get(Object.keys(LANDMARK_ROOM_BUILDINGS)[0]!)!), 'Boelter Hall').toBe(false);
    expect(isEnterable(byId.get('way/422876622')!), 'Pauley Pavilion').toBe(false);
    // classrooms: some are still reachable indoors (Royce, Powell, the dorm classroom wings), most are not
    const reachable = campus.classrooms.filter((c) => isEnterable(campus.hostBuilding(c.id)!));
    expect(reachable.length).toBeGreaterThan(20);
    expect(reachable.length).toBeLessThan(campus.classrooms.length);
  });
  it('the Rose Bowl and Jackie Robinson Stadium zones: only the stadium (a venue: its model is the place)', () => {
    expect(files.zones.rosebowl!.buildings.filter(isEnterable).map((b) => b.id)).toEqual(['relation/1640891']);
    expect(files.zones.jrs!.buildings.filter(isEnterable).map((b) => b.id)).toEqual(['way/232920641']);
    for (const id of Object.keys(VENUE_BUILDINGS)) expect(importanceOf([...files.zones.rosebowl!.buildings, ...files.zones.jrs!.buildings].find((b) => b.id === id)!).reasons).toContain('venue');
  });
  it('the exterior scene has a door for every entrance of an enterable building and for nothing else', () => {
    for (const zone of Object.values(files.zones) as Zone[]) {
      const doors = collectDoors(zone, isEnterable);
      const want = zone.buildings.filter(isEnterable).reduce((n, b) => n + b.entrances.length, 0);
      expect(doors.length, zone.id).toBe(want);
      expect(doors.every((d) => d.enterable && isEnterable(d.building)), zone.id).toBe(true);
    }
    expect(collectDoors(ucla, isEnterable).length).toBeLessThan(400);
  });
  it('the directory keeps named exterior-only buildings, marked as such', () => {
    const dir = campus.directory();
    const inn = dir.find((e) => e.id === 'way/425181723')!; // In-N-Out Burger, Westwood
    expect(inn).toMatchObject({ kind: 'building', badge: 'Exterior', sub: 'exterior only' });
    expect(isExteriorOnly(byId.get('way/425181723')!)).toBe(true);
    expect(dir.find((e) => e.id === 'way/422876626')!.badge).toBeUndefined(); // Powell Library
    expect(searchDirectory(dir, 'in-n-out').some((e) => e.id === 'way/425181723')).toBe(true);
    const unnamed = ucla.buildings.find((b) => !b.name && !isEnterable(b))!;
    expect(dir.some((e) => e.id === unnamed.id)).toBe(false);
    expect(dir.filter((e) => e.badge === 'Exterior').length).toBe(summarizeImportance(ucla.buildings, ctx).namedExteriorOnly.length);
  });
  it('Drake Stadium is a walk-in venue: important, with its gate in the data, but no door, no interior, no "Buildings entered" stamp', () => {
    const drake = byId.get('way/665447306')!;
    expect(Object.keys(WALK_IN_VENUE_BUILDINGS)).toEqual(['way/665447306']);
    const imp = buildingImportance(drake, ctx);
    expect(imp).toMatchObject({ enterable: false, walkIn: true, hasDoor: true });
    expect(imp.reasons).toContain('landmark');
    expect(isEnterable(drake)).toBe(false);
    expect(collectDoors(ucla, isEnterable).some((d) => d.building.id === drake.id)).toBe(false);          // no door marker, no "Enter Drake Stadium" prompt
    const s = summarizeImportance(ucla.buildings, ctx);
    expect(s.walkIn).toEqual(['way/665447306']);
    expect(s.importantNoDoor).toEqual([]);                                                                 // not a broken important building
    expect(s.namedExteriorOnly.some((n) => n.id === drake.id)).toBe(true);
    // the directory still lists it (a waypoint to the gate), worded as a venue to walk into
    expect(campus.directory().find((e) => e.id === drake.id)).toMatchObject({ badge: 'Exterior', sub: 'open-air venue · walk in through the gate' });
    const qd = questDataFromFiles({ ucla, rosebowl: files.zones.rosebowl, jrs: files.zones.jrs, classrooms: files.classrooms!, dorms: files.dorms, dining: files.dining, facts: files.facts, pois: files.pois, tunnels: files.tunnels });
    expect(buildStampBook(qd).keys.building).not.toContain('building:way/665447306');
    // every other building keeps its answer: the walk-in registry takes no door away (Drake, a landmark model with no
    // fleshed-out interior, would have none anyway)
    const plain = { ...ctx, walkInVenues: new Set<string>() };
    expect(ucla.buildings.filter((b) => buildingImportance(b, plain).enterable !== buildingImportance(b, ctx).enterable).map((b) => b.id)).toEqual([]);
  });
  it('the stamp book counts only enterable buildings; quest targets that need a door are enterable', () => {
    const qd = questDataFromFiles({ ucla, rosebowl: files.zones.rosebowl, jrs: files.zones.jrs, classrooms: files.classrooms!, dorms: files.dorms, dining: files.dining, facts: files.facts, pois: files.pois, tunnels: files.tunnels });
    const book = buildStampBook(qd);
    const all = new Map<string, Building>();
    for (const z of Object.values(files.zones)) for (const b of z!.buildings) all.set(b.id, b);
    expect(book.keys.building.length).toBeGreaterThan(20);
    for (const k of book.keys.building) expect(isEnterable(all.get(k.slice('building:'.length))!), k).toBe(true);
    const named = [...all.values()].filter((b) => b.name && isEnterable(b)).length;
    expect(book.keys.building.length).toBe(named);
    // every classroom stamp is a room in an enterable building
    for (const k of book.keys.classroom) expect(isEnterable(campus.hostBuilding(k.slice('classroom:'.length))!), k).toBe(true);
    // the derived context (no data.importance) equals the installed one
    expect(buildStampBook({ ...qd, importance: ctx }).keys.building).toEqual(book.keys.building);
    for (let seed = 1; seed <= 25; seed++) {
      const g = generateHideSeek(qd, seed);
      if (g.quest) expect(isEnterable(byId.get(g.config.buildingId)!), g.config.buildingId).toBe(true);
    }
  });
  it('proximity stamps inside an exterior-only building get an award point outside its door', () => {
    const pois = files.pois!.pois.filter((p) => p.zone === 'ucla' && p.name && ['cafe', 'restaurant', 'fast_food'].includes(p.kind));
    const defs = pois.map((p) => ({ key: `dining:${p.id}`, category: 'dining' as const, id: p.id, name: p.name!, zone: p.zone, pos: p.pos }));
    const street = streetSideStamps(defs, [ucla], (b) => isEnterable(b as Building));
    expect(street.length).toBeGreaterThan(10);
    for (const s of street) {
      const b = byId.get(s.buildingId)!;
      expect(isEnterable(b), s.def.name).toBe(false);
      // outside the footprint, at a door
      expect(b.entrances.some((e) => Math.hypot(e[0] - s.pos[0], e[1] - s.pos[1]) < STREET_SIDE_RADIUS), s.def.name).toBe(true);
    }
    expect(streetSideStamps(defs, [ucla], () => true)).toEqual([]);
  });
  it('the remembered answer (data/importance.ts importanceOf) equals the rule for every building, also after the building or the rule changes', () => {
    const all = (Object.values(files.zones) as Zone[]).flatMap((z) => z.buildings);
    expect(all.length).toBeGreaterThan(3000);
    for (let pass = 0; pass < 2; pass++) for (const b of all) expect(importanceOf(b), b.id).toEqual(buildingImportance(b, importanceCtx()));
    expect(importanceOf(all[0])).toBe(importanceOf(all[0])); // remembered: the same object
    // the building changes (doors appended after loading, renamed, re-kinded): the entry is not used
    const cases: Array<(b: Building) => () => void> = [
      (b) => { const e = b.entrances; b.entrances = []; return () => { b.entrances = e; }; },
      (b) => { b.entrances.push([0, 0]); return () => { b.entrances.pop(); }; },
      (b) => { const n = b.name; b.name = 'Science Library'; return () => { b.name = n; }; },
      (b) => { const k = b.kind; b.kind = 'part'; return () => { b.kind = k; }; },
      (b) => { const k = b.kind; b.kind = 'library'; return () => { b.kind = k; }; },
      (b) => { const m = b.minHeight; b.minHeight = 9; return () => { b.minHeight = m; }; },
      (b) => { const f = b.footprint; b.footprint = f.slice(0, 2); return () => { b.footprint = f; }; },
    ];
    for (const b of [...ucla.buildings.slice(0, 150), ...ucla.buildings.filter(isEnterable)]) {
      for (const change of cases) {
        importanceOf(b);
        const undo = change(b);
        expect(importanceOf(b), b.id).toEqual(buildingImportance(b, importanceCtx()));
        undo();
        expect(importanceOf(b), b.id).toEqual(buildingImportance(b, importanceCtx()));
      }
    }
    // the rule changes: a new context drops every entry
    const house = ucla.buildings.find((b) => b.kind === 'house' && b.entrances.length > 0)!;
    expect(importanceOf(house).enterable).toBe(false);
    extendImportance({ signature: [house.id] });
    for (const b of all) expect(importanceOf(b), b.id).toEqual(buildingImportance(b, importanceCtx()));
    expect(importanceOf(house).enterable).toBe(true);
    installImportance(importanceInputFromFiles(files));
    for (const b of all) expect(importanceOf(b), b.id).toEqual(buildingImportance(b, importanceCtx()));
  });
  it('a registry extension (a new signature interior) makes that building enterable and tells the listeners', () => {
    const house = ucla.buildings.find((b) => b.kind === 'house' && b.entrances.length > 0)!;
    expect(isEnterable(house)).toBe(false);
    extendImportance({ signature: [house.id] });
    expect(isEnterable(house)).toBe(true);
    installImportance(importanceInputFromFiles(files)); // back to the published rule for the other tests in this worker
    expect(isEnterable(house)).toBe(false);
  });
});
