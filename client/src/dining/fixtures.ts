// Fixture venues for tests / offline harness (shape of world/dining.json; content is illustrative).
import type { DiningVenue } from '../../../shared/dining.ts';

const hours = { weekday: [{ period: 'breakfast' as const, open: '07:00', close: '10:00' }, { period: 'lunch' as const, open: '11:00', close: '15:00' }, { period: 'dinner' as const, open: '17:00', close: '21:00' }], weekend: [{ period: 'brunch' as const, open: '10:00', close: '15:00' }, { period: 'dinner' as const, open: '17:00', close: '21:00' }], sourced: false };
const look = { floor: '#9a8a74', wall: '#efe6d6', accent: '#2774ae', ceiling: 'acoustic' as const, windows: 'band' as const };

export const FIXTURE_VENUES: DiningVenue[] = [
  {
    id: 'fixture-hall', name: 'Fixture Residential Restaurant', shortName: 'Fixture Hall', style: 'ayce', concept: 'Test all-you-care-to-eat hall',
    buildingId: null, buildingName: 'Test Commons', hostDormId: null, entry: 'own', size: { w: 32, d: 26 },
    stations: [
      { id: 'grill', name: 'Grill', kind: 'grill', dishes: ['burgers', 'fries'], named: false },
      { id: 'pizza', name: 'Pizza', kind: 'pizza', dishes: ['pizza'], named: false },
      { id: 'hot', name: 'Entrées', kind: 'hot-line', dishes: ['entrées'], named: false },
      { id: 'wok', name: 'Wok', kind: 'wok', dishes: ['stir-fry'], named: false },
      { id: 'salad', name: 'Salad Bar', kind: 'salad', dishes: ['greens'], named: false },
      { id: 'dessert', name: 'Desserts', kind: 'dessert', dishes: ['cookies'], named: false },
      { id: 'soft', name: 'Soft Serve', kind: 'soft-serve', dishes: ['soft serve'], named: false },
      { id: 'bev', name: 'Beverages', kind: 'beverage', dishes: ['juice'], named: false },
    ],
    seating: { seats: 400, seatsSourced: false, booths: true, communal: true, highTops: true, lounge: true, patio: { side: 'E', view: 'test view' } },
    hours, swipe: 'Tap a BruinCard at the host stand.', look, claims: [], notFound: [],
  },
  {
    id: 'fixture-cafe', name: 'Fixture Café', shortName: 'Fixture Café', style: 'quick-service', concept: 'Test take-out counter',
    buildingId: null, buildingName: 'Test Hall', hostDormId: 'test-dorm', entry: 'dorm', size: { w: 15, d: 11 },
    stations: [
      { id: 'coffee', name: 'Coffee', kind: 'coffee', dishes: ['espresso'], named: false },
      { id: 'deli', name: 'Sandwiches', kind: 'deli', dishes: ['sandwiches'], named: false },
      { id: 'grab', name: 'Grab & Go', kind: 'grab-go', dishes: ['salads'], named: false },
    ],
    seating: { seats: 40, seatsSourced: false, booths: false, communal: false, highTops: true, lounge: false, patio: { side: 'S', view: 'courtyard' } },
    hours: { ...hours, weekday: [{ period: 'all-day', open: '08:00', close: '26:00' }] }, swipe: 'Order at the counter.', look, claims: [], notFound: [],
  },
];
