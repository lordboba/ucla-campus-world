// A tiny hand-made campus for tests and for the harness when the real world files cannot be fetched.
// Every name is a real UCLA place name, every coordinate is made up; it exists only so that all eight solo
// generators and both multiplayer generators succeed without the published data.
import type { Building, BusStop, Classroom, Dorm, Poi, TunnelStamp, XZ, Zone } from '../../../shared/types.ts';
import { questDataFromFiles, ringSections } from '../../../shared/quests.ts';
import type { QuestData } from '../../../shared/quests.ts';
import { importanceContext } from '../../../shared/importance.ts';

function building(id: string, name: string, code: string | undefined, cx: number, cz: number, height = 18): Building {
  const h = 20;
  const footprint: XZ[] = [[cx - h, cz - h], [cx - h, cz + h], [cx + h, cz + h], [cx + h, cz - h]];
  const b: Building = { id, name, kind: 'university', footprint, height, levels: 4, centroid: [cx, cz], entrances: [[cx, cz + h]] };
  if (code !== undefined) b.code = code;
  return b;
}
function rooms(b: Building, name: string, numbers: string[], photos: boolean): Classroom[] {
  return numbers.map((room, i) => ({
    id: `${b.code}-${room}`, buildingCode: b.code!, buildingName: name, room, floor: Math.max(1, Math.floor(parseInt(room, 10) / 1000)),
    type: 'Classroom', features: [], photos: photos && i === 0 ? [`photos/${b.code}-${room}-1.webp`] : [], generalAssignment: true,
    osmBuildingId: b.id, door: { entrance: 0, slot: i, slots: numbers.length },
  }));
}

export function makeFixtureWorld(): { ucla: Zone; rosebowl: Zone; classrooms: Classroom[]; dorms: Dorm[]; pois: Poi[]; tunnelStamps: TunnelStamp[] } {
  const royce = building('way/1', 'Royce Hall', 'ROYCE', 150, -150, 30);
  const powell = building('way/2', 'Powell Library', 'POWELL', 150, 50, 24);
  const boelter = building('way/3', 'Boelter Hall', 'BOELTER', 120, 330, 32);
  const pauley = building('way/4', 'Pauley Pavilion', undefined, -280, 60, 22);
  const kerckhoff = building('way/5', 'Kerckhoff Hall', 'KERCKHF', -20, 120, 20);
  const moore = building('way/6', 'Moore Hall', 'MOORE', -60, -40, 18);
  const dykstra = building('way/7', 'Dykstra Hall', undefined, -560, 0, 36);
  dykstra.kind = 'dormitory';
  const stops: BusStop[] = [
    { id: 'node/901', name: 'Hilgard Terminal', pos: [330, -60], routes: ['Campus Loop'] },
    { id: 'node/902', name: 'De Neve Turnaround', pos: [-480, 90], routes: ['Campus Loop'] },
  ];
  const ucla: Zone = {
    id: 'ucla', name: 'UCLA (fixture)', origin: { lat: 34.0689, lon: -118.4452 }, bounds: { minX: -737, maxX: 737, minZ: -884, maxZ: 884 },
    spawn: [0, 0], buildings: [royce, powell, boelter, pauley, kerckhoff, moore, dykstra], roads: [], paths: [], areas: [], trees: [],
    busStops: stops, attribution: 'fixture',
  };
  const stadium = building('way/50', 'Rose Bowl Stadium', undefined, 0, 0, 25);
  stadium.kind = 'stadium';
  const rosebowl: Zone = {
    id: 'rosebowl', name: 'Rose Bowl (fixture)', origin: { lat: 34.1613, lon: -118.1676 }, bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 },
    spawn: [0, 200], buildings: [stadium], roads: [], paths: [], areas: [], trees: [],
    busStops: [{ id: 'node/950', name: 'Rose Bowl Lot B', pos: [60, 220], routes: ['Game Day Shuttle'] }], attribution: 'fixture',
  };
  const classrooms = [
    ...rooms(royce, 'Royce Hall', ['1190', '2160', '3620', '1620'], true),
    ...rooms(boelter, 'Boelter Hall', ['3400', '3420', '2444', '5249'], true),
    ...rooms(kerckhoff, 'Kerckhoff Hall', ['1131', '1350', '2340', '2380'], true),
    ...rooms(moore, 'Moore Hall', ['1100', '2120', '3340', '3027'], true),
  ];
  const poi = (id: string, kind: Poi['kind'], name: string, pos: XZ, buildingId?: string): Poi => (buildingId !== undefined ? { id, kind, name, zone: 'ucla', pos, buildingId } : { id, kind, name, zone: 'ucla', pos });
  const pois: Poi[] = [
    poi('node/566579946', 'statue', 'The Bruin Bear', [-150, 70]),
    poi('way/800', 'stairs', 'Janss Steps', [-90, -150]),
    poi('way/801', 'fountain', 'Inverted Fountain', [200, 220]),
    poi('node/802', 'cafe', 'Kerckhoff Coffee House', [-20, 140], 'way/5'),
    poi('node/803', 'library', 'Powell Library Desk', [150, 70], 'way/2'),
    poi('node/804', 'cafe', 'Northern Lights', [60, -260]),
    { ...poi('node/805', 'cinema', 'Fox Westwood Village Theater', [-40, 800]) },
  ];
  const dorms: Dorm[] = [{
    id: 'dykstra-hall', name: 'Dykstra Hall', housingType: 'classic-hall', population: 'undergraduate', onHill: true,
    roomTypes: [{ id: 'classic-triple', label: 'Classic Triple', occupancy: 3, bath: 'communal', layout: 'room', floorPlans: [], photos: [], sourceUrl: 'https://housing.ucla.edu' }],
    floors: 10, floorsSource: 'estimate', floorsNote: 'fixture', dining: [], amenities: [], photos: [], sourceUrls: ['https://housing.ucla.edu'],
    inZone: true, osmBuildingIds: ['way/7'], primaryOsmBuildingId: 'way/7', location: { lat: 34.07, lon: -118.45 },
  }];
  const tunnelStamps: TunnelStamp[] = ['Boiler Bend', 'Valve Gallery', 'Echo Junction', 'Copper Crossing', 'Lantern Niche', 'Drip Corner', 'Quiet Vault']
    .map((name, i) => ({ id: `stamp-${i + 1}`, nodeId: `tn${String(i + 1).padStart(3, '0')}`, name, note: 'fixture marker' }));
  return { ucla, rosebowl, classrooms, dorms, pois, tunnelStamps };
}

/** QuestData for the fixture campus (seat sections are a ring around the fixture stadium). */
export function makeFixtureQuestData(): QuestData {
  const w = makeFixtureWorld();
  const data = questDataFromFiles({
    ucla: w.ucla, rosebowl: w.rosebowl, classrooms: { generatedAt: 'fixture', sources: [], classrooms: w.classrooms },
    dorms: { generatedAt: 'fixture', sources: [], dorms: w.dorms }, pois: { generatedAt: 'fixture', attribution: 'fixture', pois: w.pois },
    seatSections: ringSections([0, 0], 110, 140, 28),
  });
  // THE ENTERABLE RULE opens only fleshed-out interiors: the fixture's classroom halls stand in for signature interiors
  // (their ids are not the real ones), so every fixture room can be entered
  data.importance = importanceContext({ zones: data.zones, classrooms: data.classrooms, dorms: data.dorms, pois: data.pois, signature: [...new Set(w.classrooms.map((c) => c.osmBuildingId!))] });
  data.tunnelStamps = w.tunnelStamps;
  data.tunnelNodes = w.tunnelStamps.map((s, i) => ({ id: s.nodeId, pos: [-200 + i * 70, 100 + (i % 2) * 60] as XZ, y: -6 }));
  return data;
}
