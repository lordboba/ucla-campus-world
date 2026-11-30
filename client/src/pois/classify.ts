// Pure classification: what the POI layer does with each Poi (prop / area / line builder, named place, or
// explicitly not rendered with a reason). The table is keyed by PoiKind so a new kind fails the typecheck.
import type { Poi, PoiKind } from '../../../shared/types.ts';
import { cleanLine, cleanRing } from './util.ts';

export type PropType =
  | 'lamp' | 'bench' | 'bollard' | 'bike_rack' | 'bike' | 'hydrant' | 'picnic_table' | 'seating_set' | 'vending'
  | 'drinking_fountain' | 'post_box' | 'emergency_phone' | 'waste_bin' | 'recycling_bins' | 'mast' | 'flagpole'
  | 'info_board' | 'guidepost' | 'bike_dock' | 'repair_stand' | 'memorial_stone' | 'plaque' | 'gate_posts' | 'atm'
  | 'parking_sign' | 'fountain' | 'kiosk' | 'clock' | 'sculpture' | 'playset' | 'planter' | 'flower_clump';

export const PROP_TYPES: readonly PropType[] = [
  'lamp', 'bench', 'bollard', 'bike_rack', 'bike', 'hydrant', 'picnic_table', 'seating_set', 'vending',
  'drinking_fountain', 'post_box', 'emergency_phone', 'waste_bin', 'recycling_bins', 'mast', 'flagpole',
  'info_board', 'guidepost', 'bike_dock', 'repair_stand', 'memorial_stone', 'plaque', 'gate_posts', 'atm',
  'parking_sign', 'fountain', 'kiosk', 'clock', 'sculpture', 'playset', 'planter', 'flower_clump',
];

export type AreaBuilder = 'pool' | 'pond' | 'pitch' | 'garden' | 'playground' | 'bleachers' | 'shelter' | 'bridge_deck' | 'fountain_basin' | 'seating_area' | 'bike_parking_area';
export type LineBuilder = 'stairs' | 'bridge' | 'wall' | 'fence' | 'hedge' | 'stream' | 'bollard_row' | 'bench_row';

export type PlaceCategory =
  | 'dining' | 'cafe' | 'shop' | 'library' | 'theatre' | 'museum' | 'sports' | 'garden' | 'plaza' | 'sight'
  | 'service' | 'lodging' | 'worship' | 'parking' | 'campus' | 'other';

export const PLACE_CATEGORIES: readonly { id: PlaceCategory; label: string }[] = [
  { id: 'dining', label: 'Dining' },
  { id: 'cafe', label: 'Cafés' },
  { id: 'shop', label: 'Shops' },
  { id: 'library', label: 'Libraries' },
  { id: 'theatre', label: 'Theatres & Cinemas' },
  { id: 'museum', label: 'Museums & Galleries' },
  { id: 'sports', label: 'Sports & Recreation' },
  { id: 'garden', label: 'Gardens & Parks' },
  { id: 'plaza', label: 'Plazas, Courts & Quads' },
  { id: 'sight', label: 'Sights & Landmarks' },
  { id: 'service', label: 'Services' },
  { id: 'lodging', label: 'Lodging' },
  { id: 'worship', label: 'Places of Worship' },
  { id: 'parking', label: 'Parking' },
  { id: 'campus', label: 'Campuses' },
  { id: 'other', label: 'Other' },
];

/** Categories whose named places are worth a passport stamp (plus every `landmark` POI). */
export const STAMP_CATEGORIES: ReadonlySet<PlaceCategory> = new Set<PlaceCategory>(['dining', 'cafe', 'library', 'sports', 'garden', 'museum', 'theatre']);

export type Render =
  | { mode: 'prop'; prop: PropType }
  | { mode: 'area'; builder: AreaBuilder }
  | { mode: 'line'; builder: LineBuilder };

export interface Handling {
  /** How the layer draws it; null = not drawn by this module (see `reason`). */
  render: Render | null;
  /** Directory category when the POI is a named place; null otherwise. */
  place: PlaceCategory | null;
  /** Worth a stamp (named place in a stamp category, or a landmark). */
  stamp: boolean;
  /** Why `render` is null, or why it may be skipped (indoor). Always set when render is null. */
  reason?: string;
  /** The POI sits inside / on a building: only drawn when the integrator supplies a roof height (rooftop kinds). */
  indoor?: boolean;
  /** Indoor POI that makes sense on a flat roof (parking-deck lamps, stadium floodlights, rooftop courts). */
  rooftop?: boolean;
}

type Rule = (p: Poi) => { render: Render | null; place?: PlaceCategory | null; reason?: string };

const prop = (t: PropType): Render => ({ mode: 'prop', prop: t });
const area = (b: AreaBuilder): Render => ({ mode: 'area', builder: b });
const line = (b: LineBuilder): Render => ({ mode: 'line', builder: b });
// Usable geometry = enough DISTINCT vertices (duplicated / closing vertices do not count).
const hasRing = (p: Poi): boolean => !!p.ring && p.ring.length >= 3 && cleanRing(p.ring).length >= 3;
const hasLine = (p: Poi): boolean => !!p.line && p.line.length >= 2 && cleanLine(p.line).length >= 2;

const R_GROUND = 'surface is drawn by the ground layer (Zone.areas); named place only';
const R_BUILDING = 'is a building (drawn by the buildings layer); named place only';
const R_PLACE = 'tenant / venue inside a building; named place only';

const placeOnly = (cat: PlaceCategory, reason = R_PLACE): Rule => () => ({ render: null, place: cat, reason });
const simpleProp = (t: PropType): Rule => () => ({ render: prop(t) });

const RULES: Record<PoiKind, Rule> = {
  // art / history / sights
  artwork: () => ({ render: prop('sculpture'), place: 'sight' }),
  statue: () => ({ render: prop('sculpture'), place: 'sight' }),
  memorial: (p) => ({ render: prop(p.sub === 'plaque' ? 'plaque' : 'memorial_stone'), place: 'sight' }),
  historic: (p) => (hasRing(p) || p.buildingId
    ? { render: null, place: 'sight', reason: R_BUILDING }
    : { render: prop('memorial_stone'), place: 'sight' }),
  fountain: (p) => ({ render: hasRing(p) ? area('fountain_basin') : prop('fountain'), place: 'sight' }),
  water: (p) => hasRing(p) ? { render: area('pond'), place: 'sight' }
    : hasLine(p) ? { render: line('stream'), place: null }
    : { render: null, place: null, reason: `point water feature (${p.sub ?? 'water'}) has no outline to draw` },
  attraction: placeOnly('sight', 'attraction without geometry; named place only'),
  information: (p) => ({ render: prop(p.sub === 'guidepost' ? 'guidepost' : 'info_board'), place: null }),
  museum: placeOnly('museum'),
  gallery: placeOnly('museum'),
  // food, shops, services
  cafe: placeOnly('cafe'),
  restaurant: placeOnly('dining'),
  fast_food: placeOnly('dining'),
  food_court: placeOnly('dining'),
  bar: placeOnly('dining'),
  shop: placeOnly('shop'),
  service: placeOnly('service'),
  office: placeOnly('service'),
  hotel: placeOnly('lodging'),
  campus: placeOnly('campus', 'campus outline; named place only'),
  library: placeOnly('library'),
  theatre: placeOnly('theatre'),
  cinema: placeOnly('theatre'),
  place_of_worship: placeOnly('worship'),
  // street furniture
  bench: (p) => ({ render: hasLine(p) ? line('bench_row') : prop('bench') }),
  picnic_table: simpleProp('picnic_table'),
  outdoor_seating: (p) => ({ render: hasRing(p) ? area('seating_area') : prop('seating_set') }),
  bicycle_parking: (p) => ({ render: hasRing(p) ? area('bike_parking_area') : prop('bike_rack') }),
  bicycle_rental: simpleProp('bike_dock'),
  bicycle_repair: simpleProp('repair_stand'),
  drinking_water: simpleProp('drinking_fountain'),
  toilets: simpleProp('kiosk'),
  shelter: (p) => hasRing(p) ? { render: area('shelter') } : { render: null, reason: 'shelter without an outline' },
  post_box: simpleProp('post_box'),
  atm: simpleProp('atm'),
  vending_machine: simpleProp('vending'),
  waste_basket: simpleProp('waste_bin'),
  recycling: simpleProp('recycling_bins'),
  street_lamp: simpleProp('lamp'),
  fire_hydrant: simpleProp('hydrant'),
  emergency_phone: simpleProp('emergency_phone'),
  elevator: () => ({ render: null, reason: 'vertical transport is part of building interiors' }),
  clock: simpleProp('clock'),
  flagpole: simpleProp('flagpole'),
  mast: simpleProp('mast'),
  tower: () => ({ render: null, reason: 'chimney / tower is part of its building' }),
  parking: placeOnly('parking', R_GROUND),
  parking_entrance: simpleProp('parking_sign'),
  // open spaces
  garden: (p) => ({ render: hasRing(p) ? area('garden') : prop('planter'), place: 'garden' }),
  park: placeOnly('garden', R_GROUND),
  plaza: placeOnly('plaza', R_GROUND),
  court: placeOnly('plaza', R_GROUND),
  quad: placeOnly('plaza', R_GROUND),
  playground: (p) => ({ render: hasRing(p) ? area('playground') : prop('playset') }),
  // sports
  pitch: () => ({ render: area('pitch'), place: 'sports' }),
  pool: (p) => hasRing(p) ? { render: area('pool'), place: 'sports' } : { render: null, place: 'sports', reason: 'pool without an outline' },
  track: placeOnly('sports', R_GROUND),
  stadium: placeOnly('sports', R_BUILDING),
  sports_venue: placeOnly('sports', 'venue outline / building; named place only'),
  bleachers: () => ({ render: area('bleachers') }),
  // linear
  gate: simpleProp('gate_posts'),
  stairs: (p) => hasLine(p) ? { render: line('stairs') } : { render: null, reason: 'stairs without a line' },
  bridge: (p) => hasLine(p) ? { render: line('bridge') } : hasRing(p) ? { render: area('bridge_deck') } : { render: null, reason: 'bridge without geometry' },
  wall: (p) => hasLine(p) ? { render: line('wall') } : { render: null, reason: 'wall without a line' },
  fence: (p) => hasLine(p) ? { render: line('fence') } : { render: null, reason: 'fence without a line' },
  hedge: (p) => hasLine(p) ? { render: line('hedge') } : { render: null, reason: 'hedge without a line' },
  bollard: (p) => ({ render: hasLine(p) ? line('bollard_row') : prop('bollard') }),
  other: (p) => ({ render: null, place: 'other', reason: `unclassified OSM feature (${p.sub ?? 'other'}); named place only when named` }),
};

/** POI kinds that carry a buildingId but stand outdoors at the building edge. */
const OUTDOOR_WITH_BUILDING: ReadonlySet<PoiKind> = new Set<PoiKind>(['parking_entrance']);
/** Indoor-tagged kinds that can be placed on a flat roof when the integrator supplies `buildingTopAt`. */
const ROOFTOP_KINDS: ReadonlySet<PoiKind> = new Set<PoiKind>(['street_lamp', 'mast', 'pitch', 'pool', 'bleachers']);

/** Ids of landmark POIs that have dedicated models in the landmarks module. */
export const LANDMARK_MODEL_IDS: readonly string[] = ['way/179397901', 'way/521857915', 'way/44653986', 'node/566579946'];
/** Default `exclude` set: the four dedicated landmark POIs plus every artwork / statue (landmarks module renders them). */
export const DEFAULT_EXCLUDE: ReadonlySet<string> = new Set<string>([...LANDMARK_MODEL_IDS, 'artwork', 'statue']);

export const R_EXCLUDED = 'excluded: rendered by another module (landmarks)';

export function isKnownKind(kind: string): kind is PoiKind {
  return Object.prototype.hasOwnProperty.call(RULES, kind);
}

function upperLevel(p: Poi): boolean {
  const lv = p.tags?.level;
  if (lv === undefined) return false;
  const n = Number(lv.split(';')[0]);
  return Number.isFinite(n) && n !== 0;
}

/**
 * Decide how a POI is handled. `exclude` holds POI ids and/or kinds rendered elsewhere: excluded POIs are never
 * drawn here but still appear in the place directory. Throws on a kind missing from the table.
 */
export function classifyPoi(p: Poi, exclude?: ReadonlySet<string>): Handling {
  if (!isKnownKind(p.kind)) throw new Error(`pois: unhandled POI kind "${String(p.kind)}" (${p.id})`);
  const r = RULES[p.kind](p);
  const place = p.name && r.place ? r.place : null;
  const h: Handling = {
    render: r.render,
    place,
    stamp: !!p.name && (p.landmark === true || (place !== null && STAMP_CATEGORIES.has(place))),
  };
  if (r.reason !== undefined) h.reason = r.reason;
  if (h.render && exclude && (exclude.has(p.id) || exclude.has(p.kind))) {
    h.render = null;
    h.reason = R_EXCLUDED;
  }
  if (h.render && p.buildingId && !OUTDOOR_WITH_BUILDING.has(p.kind)) {
    h.indoor = true;
    h.rooftop = ROOFTOP_KINDS.has(p.kind);
    h.reason = h.rooftop ? 'on / in a building: drawn only when buildingTopAt() gives a roof height' : 'inside a building (interiors are not part of this layer)';
  } else if (h.render && h.render.mode === 'prop' && upperLevel(p)) {
    h.indoor = true;
    h.rooftop = false;
    h.reason = 'tagged on an upper / lower level, not at grade';
  }
  if (!h.render && h.reason === undefined) h.reason = 'not drawn';
  return h;
}
