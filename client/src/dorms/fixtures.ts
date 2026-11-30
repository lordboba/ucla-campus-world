// Five representative dorms (one per housing type) used by tests and by the harness when
// world/dorms.json cannot be loaded. Shaped like the real data, not copied from it.

import type { Dorm, DormRoomType } from '../../../shared/types.ts';

const rt = (id: string, label: string, occupancy: number, bath: DormRoomType['bath'], extra: Partial<DormRoomType> = {}): DormRoomType => ({
  id, label, occupancy, bath, layout: 'room', floorPlans: [], photos: [], sourceUrl: 'https://portal.housing.ucla.edu/', ...extra,
});
const dorm = (id: string, name: string, housingType: Dorm['housingType'], floors: number, roomTypes: DormRoomType[], extra: Partial<Dorm> = {}): Dorm => ({
  id, name, housingType, population: 'undergraduate', onHill: true, roomTypes, floors, floorsSource: 'estimate', floorsNote: 'fixture',
  dining: [], amenities: [], photos: [], sourceUrls: ['https://portal.housing.ucla.edu/'], inZone: true, osmBuildingIds: [],
  location: { lat: 34.07, lon: -118.45 }, ...extra,
});

export const FIXTURE_DORMS: Dorm[] = [
  dorm('fixture-classic', 'Fixture Classic Hall', 'classic-hall', 4, [
    rt('classic-double', 'Classic Double', 2, 'communal'),
    rt('classic-triple', 'Classic Triple', 3, 'communal'),
  ], { dining: ['Fixture Dining Commons'], yearOpened: 1959, capacity: 800 }),
  dorm('fixture-deluxe', 'Fixture Deluxe Hall', 'deluxe-hall', 3, [
    rt('deluxe-double', 'Deluxe Double', 2, 'communal'),
    rt('deluxe-triple', 'Deluxe Triple', 3, 'communal'),
  ], { yearOpened: 2013 }),
  dorm('fixture-plaza', 'Fixture Plaza', 'plaza', 3, [
    rt('plaza-double-shared-bath', 'Plaza Double, Shared Bath', 2, 'shared', { bathSharedByRooms: 2 }),
    rt('plaza-triple-private-bath', 'Plaza Triple, Private Bath', 3, 'private'),
    rt('plaza-double-private-bath', 'Plaza Double, Private Bath', 2, 'private'),
    rt('plaza-single-pod', 'Plaza Single (pod)', 1, 'shared', { bathSharedByRooms: 5 }),
  ], { dining: ['Fixture Café'] }),
  dorm('fixture-suite', 'Fixture Suites', 'suite', 2, [
    rt('suite-double', 'Suite, Double Bedrooms', 2, 'shared', { layout: 'suite', bedrooms: 2, livingRoom: true, bathSharedByRooms: 2 }),
    rt('suite-triple', 'Suite, Triple Bedrooms', 3, 'shared', { layout: 'suite', bedrooms: 2, livingRoom: true, bathSharedByRooms: 2 }),
  ]),
  dorm('fixture-apartment', 'Fixture Apartments', 'apartment', 3, [
    rt('apt-2bd-4p', '2 Bedroom / 4 Person Apartment', 4, 'shared', { layout: 'apartment', occupancyScope: 'unit', bedrooms: 2, livingRoom: true, kitchen: true }),
    rt('apt-1bd-3p', '1 Bedroom / 3 Person Apartment', 3, 'shared', { layout: 'apartment', occupancyScope: 'unit', bedrooms: 1, livingRoom: true, kitchen: true }),
    rt('studio-2p', 'Studio / 2 Person', 2, 'private', { layout: 'apartment', occupancyScope: 'unit', kitchen: true }),
  ], { population: 'mixed', onHill: false }),
];
