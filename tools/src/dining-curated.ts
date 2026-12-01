// Curated layout table for world/dining.json. FACTS (names, buildings, stations, concepts, hours) come from the
// sourced dossier data/hill/refs/dining-<id>.json (built from dining.ucla.edu / housing pages, see dining-index.json);
// this table only adds what the interior generator needs and the dossier marks as not published: floor size,
// seating style, patio side, palette, the station archetype each published station maps to, and the
// OSM building that carries the venue. Everything here is an ESTIMATE unless a comment cites a source.

import type { DiningSeating, DiningStationKind, DiningVenue } from '../../shared/dining.ts';

export interface CuratedVenue {
  /** Dossier file id (data/hill/refs/dining-<ref>.json). */
  ref: string;
  id: string;
  shortName: string;
  buildingId: string | null;
  buildingName: string;
  hostDormId: string | null;
  entry: DiningVenue['entry'];
  size: { w: number; d: number };
  seating: Omit<DiningSeating, 'seatsSourced'> & { seatsSource?: string };
  look: DiningVenue['look'];
  /** Published station name -> archetype. Stations not listed here are left out of the interior (named in notes). */
  stations: Record<string, DiningStationKind>;
  /** Extra published sub-bars (dossier stationsNote). */
  extraStations?: { name: string; kind: DiningStationKind; dishes: string[] }[];
  notes?: string[];
}

export const CURATED_VENUES: CuratedVenue[] = [
  {
    ref: 'de-neve', id: 'de-neve', shortName: 'De Neve',
    // OSM way/422876538 "De Neve Commons Building"; dossier: "De Neve Commons, lower level"
    buildingId: 'way/422876538', buildingName: 'De Neve Commons', hostDormId: null, entry: 'own',
    size: { w: 40, d: 30 },
    seating: { seats: 520, booths: false, communal: true, highTops: true, lounge: false },
    // dossier appearance: double-height glazed hall, rust-clad columns, light-wood slat lattice, blue carpet islands
    look: { floor: '#3f5a86', wall: '#efe7d8', accent: '#a5522f', ceiling: 'wood', windows: 'tall' , chair: '#b8895a' , height: 6.2, column: '#8a4a2e', aisle: '#d8d0c2' },
    stations: {
      'Theme of the Day': 'hot-line', 'The Front Burner': 'hot-line', 'The Kitchen': 'hot-line', 'The Pizzeria': 'pizza', 'The Grill': 'grill',
      'Harvest Kitchen': 'hot-line', 'Seasonal Sides': 'hot-line', 'Field Greens Bar': 'salad', 'Market Salads & Fruit': 'salad', 'The Sweet Stop': 'dessert', 'Bakery': 'bakery',
    },
    extraStations: [{ name: 'Ice Cream & Frozen Yogurt Bar', kind: 'soft-serve', dishes: ['soft serve', 'frozen yogurt', 'toppings'] }],
  },
  {
    ref: 'bruin-plate', id: 'bruin-plate', shortName: 'Bruin Plate',
    // OSM has no Carnesale Commons outline: data/classroom-overrides.json places the Bruin Plate node on the SE block of
    // way/422876661 (Sproul Hall), so the venue is entered from Sproul Hall's ground floor here.
    buildingId: 'way/422876661', buildingName: 'Carnesale Commons', hostDormId: 'sproul-hall', entry: 'dorm',
    size: { w: 42, d: 30 },
    seating: { seats: 750, seatsSource: 'https://en.wikipedia.org/wiki/UCLA_student_housing', booths: true, communal: true, highTops: true, lounge: false },
    // dossier: "large floor-to-ceiling windows with views of campus"; glass box on a brick podium
    look: { floor: '#b99c76', wall: '#f2ede2', accent: '#5f8a3a', ceiling: 'open', windows: 'tall' , chair: '#c9a77a' , height: 5.0, column: '#e8e4da', pendant: '#f4f1e6' },
    stations: {
      'Soups': 'hot-line', 'Freshly Bowled': 'hot-line', 'Harvest': 'hot-line', 'Farmstand': 'hot-line', 'Stone Fired': 'pizza', 'Simply Grilled': 'grill',
      'Fruit': 'salad', "Greens 'N More": 'salad', 'Sweet Bites': 'dessert', 'Frozen Yogurt': 'soft-serve', 'Cereal / Oatmeal': 'cereal', 'Beverage Special': 'beverage',
    },
    notes: ['Yogurt Bar is published but folded into the Frozen Yogurt island here.'],
  },
  {
    ref: 'epicuria-covel', id: 'epicuria-covel', shortName: 'Epicuria',
    buildingId: 'way/422876537', buildingName: 'Covel Commons', hostDormId: null, entry: 'own',
    size: { w: 34, d: 26 },
    // dossier: cozy seating, modern lighting, Mediterranean colours; navy map mural, sage pendants, light-wood chairs, terrazzo
    seating: { seats: 380, booths: true, communal: false, highTops: false, lounge: true },
    look: { floor: '#cdc4b3', wall: '#f1ead9', accent: '#1f3b6b', ceiling: 'acoustic', windows: 'band' , chair: '#d2b48a' , height: 3.8, pendant: '#9db58a', mural: 'map', aisle: '#e2dccf' },
    stations: { 'Capri': 'pasta', 'Psistaris': 'grill', 'Alimenti': 'hot-line', 'Mezze': 'salad', 'Capri Pizza': 'pizza', 'Dolce': 'dessert' },
  },
  {
    ref: 'feast-rieber', id: 'feast-rieber', shortName: 'FEAST',
    buildingId: 'way/422876628', buildingName: 'Rieber Hall', hostDormId: 'rieber-hall', entry: 'dorm',
    size: { w: 32, d: 24 },
    // dossier: frameless glass wall at treetop height, dark wood furniture, white paper lanterns
    seating: { seats: 350, booths: true, communal: true, highTops: false, lounge: false, patio: undefined },
    look: { floor: '#6b4f3a', wall: '#ece4d6', accent: '#b03a2e', ceiling: 'open', windows: 'tall' , chair: '#5b3b28' , height: 4.4, pendant: '#fbf8ef', column: '#3b2a20' },
    stations: {
      'Bruin Wok': 'wok', 'Spice Kitchen': 'hot-line', 'Stone Oven': 'pizza', 'Iron Grill': 'grill', 'Hot Food Bar': 'hot-line',
      'BYO Poke Bowl': 'salad', 'Feast Salad Bar': 'salad', 'Sweets Station': 'dessert',
    },
    notes: ['Toppings (bowl toppings) is published; it shares the poke island here.'],
  },
  {
    ref: 'bruin-cafe', id: 'bruin-cafe', shortName: 'Bruin Café',
    buildingId: 'way/422876661', buildingName: 'Sproul Hall', hostDormId: 'sproul-hall', entry: 'dorm',
    size: { w: 16, d: 12 },
    seating: { seats: 60, booths: false, communal: false, highTops: true, lounge: false, patio: { side: 'S', view: 'Sproul plaza trees and the walk toward Drake Stadium (direction estimated)' } },
    look: { floor: '#8a7660', wall: '#efe6d6', accent: '#2774ae', ceiling: 'acoustic', windows: 'band' , chair: '#2f4858' },
    stations: { 'Toasted Sandwiches': 'deli', 'Entree Salads': 'salad', 'Acai Bowls & Fresh Fruit Smoothies': 'smoothie', 'Fair Trade Coffee & Tea': 'coffee', 'Grab & Go Sandwiches': 'grab-go' },
  },
  {
    ref: 'rendezvous', id: 'rendezvous', shortName: 'Rendezvous',
    buildingId: 'way/422876629', buildingName: 'Rieber Terrace', hostDormId: 'rieber-terrace', entry: 'dorm',
    size: { w: 18, d: 12 },
    seating: { seats: 50, booths: false, communal: false, highTops: true, lounge: false, patio: { side: 'S', view: 'tree-shaded terrace with benches (dossier); direction estimated' } },
    look: { floor: '#9a6b4c', wall: '#f0e3cf', accent: '#c0392b', ceiling: 'acoustic', windows: 'band' , chair: '#8a3b2e' },
    stations: { 'Latin Build Your Own': 'deli', 'Asian Daily Special': 'wok', 'Salsa Bar': 'salad', 'Boba Drinks': 'coffee', 'Drinks': 'grab-go' },
    notes: ['Rendezvous West (Latin) and East (Asian) are one two-sided counter here.'],
  },
  {
    ref: 'the-study', id: 'the-study', shortName: 'The Study',
    buildingId: 'way/422876571', buildingName: 'Hedrick Hall', hostDormId: 'hedrick-hall', entry: 'dorm',
    size: { w: 22, d: 16 },
    // dossier: charcoal walls, wood-tile fireplace, pod lounge chairs, timber-beam ceiling, study carrels
    seating: { seats: 110, booths: true, communal: true, highTops: true, lounge: true },
    look: { floor: '#7a6650', wall: '#4a4d52', accent: '#c9a227', ceiling: 'wood', windows: 'band' , chair: '#6b5a48' , fireplace: true, height: 3.6 },
    stations: { 'Crêpes': 'breakfast', 'Tartines': 'deli', 'Espresso / Nitro': 'coffee', 'Cakes & Tarts': 'bakery', 'Kombucha on Tap': 'coffee', 'Market Sandwiches': 'grab-go' },
  },
  {
    ref: 'the-drey', id: 'the-drey', shortName: 'The Drey',
    buildingId: 'way/964842615', buildingName: 'Olympic Hall', hostDormId: 'olympic-hall', entry: 'dorm',
    size: { w: 18, d: 13 },
    seating: { seats: 60, booths: false, communal: true, highTops: true, lounge: true },
    look: { floor: '#a88b6a', wall: '#ede7dc', accent: '#3f6f5a', ceiling: 'wood', windows: 'tall' , chair: '#c9a77a' , fireplace: true },
    stations: { 'Sushi at Drey': 'deli', 'Noodle Bowls': 'wok', 'Sandwiches': 'deli', 'Beverages': 'coffee', 'Bento Boxes': 'grab-go' },
  },
  {
    ref: 'cafe-1919', id: 'cafe-1919', shortName: 'Café 1919',
    buildingId: 'way/422876540', buildingName: 'Delta Terrace', hostDormId: 'sunset-village-delta-terrace', entry: 'dorm',
    size: { w: 15, d: 11 },
    // dossier: stucco courtyard, brown umbrellas, string lights, wrought-iron bistro tables
    seating: { seats: 70, booths: false, communal: false, highTops: true, lounge: false, patio: { side: 'S', view: 'Sunset Village courtyard with bistro tables (dossier photo)' } },
    look: { floor: '#b98b62', wall: '#efe2c8', accent: '#6b4a30', ceiling: 'wood', windows: 'band' , chair: '#2b2b2b' , pendant: '#ffe7a8' , umbrella: '#6b4a30' },
    stations: { 'Pizzette': 'pizza', 'Panini': 'deli', 'Insalate': 'salad', 'Gelato': 'dessert', 'Dolci': 'bakery' },
  },
  {
    ref: 'bruin-bowl', id: 'bruin-bowl', shortName: 'Bruin Bowl',
    // location not published (dossier notFound): listed for completeness, no interior
    buildingId: null, buildingName: 'location not published', hostDormId: null, entry: 'none',
    size: { w: 14, d: 10 },
    seating: { seats: 0, booths: false, communal: false, highTops: false, lounge: false },
    look: { floor: '#7a6650', wall: '#efe6d6', accent: '#8a5a33', ceiling: 'acoustic', windows: 'few' , chair: '#6b5a48' },
    stations: {},
  },
];
