// Hand-curated overlay for the dorms pipeline. Everything here is either
//  (a) a join key onto data parsed live from housing.ucla.edu (list names, rate-group keys, apartment codes), or
//  (b) a claim backed by `evidence`: a URL on an allowed host plus a pattern that dorms.ts re-checks against the
//      cached page text on every run (the build fails when the page no longer says so), or
//  (c) an OSM match with the method spelled out; dorms.ts re-verifies names / tags against ucla.json and data/raw/osm.
import type { Dorm, DormHousingType } from '../../shared/types.ts';

export const P = 'https://portal.housing.ucla.edu';
export const WIKI = 'https://en.wikipedia.org/wiki/UCLA_student_housing';
export const WIKI_RAW = 'https://en.wikipedia.org/w/index.php?title=UCLA_student_housing&action=raw';
const G = `${P}/student-housing/graduate-students-and-students-with-families`;

export const URLS = {
  och: `${P}/OCH-Buildings`,
  owned: `${P}/university-owned-housing`,
  campusBuildings: `${P}/campus-buildings`,
  classic: `${P}/new-students/classic-residence-hall`,
  deluxe: `${P}/new-students/deluxe-residence-hall`,
  plaza: `${P}/new-students/plaza-residences`,
  suites: `${P}/new-students/suites`,
  newStudents: `${P}/new-students`,
  ratesIndex: `${P}/2026-2027-academic-year-rates`,
  ugApts: `${P}/single-undergraduate-university-apartments`,
  ugAptAmenities: `${P}/student-housing/transfer-students/undergraduate-university-apartment-amenities`,
  ugAptTours: `${P}/my-housing/maps-and-tours/virtual-tours-contract-university-apartments`,
  gradList: `${P}/graduate-students/single-graduate-students`,
  gradRates: `${P}/2026-2027-single-graduate-housing-contract-rates`,
  gradAmenities: `${G}/university-apartments-eligibility-amenities`,
  gradTours: `${P}/my-housing/maps-and-tours/single-graduate-student-housing-virtual-tours`,
  virtualTours: `${P}/my-housing/maps-and-tours/virtual-housing-tours`,
  hilgard: `${G}/single-graduate-students/hilgard-apartments`,
  universityVillage: `${G}/students-with-families/university-village-apartment`,
  keystoneMentone: `${G}/living-in-university-apartments/keystone-mentone-apartments`,
  roseAvenue: `${G}/living-in-university-apartments/rose-avenue-apartments`,
  veniceBarry: `${G}/living-in-university-apartments/venice-barry-apartments`,
  boulevard: `${G}/boulevard-apartments`,
  canfield: `${P}/canfield-apartments-0`,
  veniceBerryman: `${P}/venice-berryman-apartments`,
  newSingleGrad: `${P}/new-single-graduate-housing`,
  wilshire: `${P}/wilshire-apartments`,
  gradMail: `${P}/my-housing/moving-in/mailing-addresses-for-university-apartments-for-graduate-family-students`,
  weyburnMail: `${P}/my-housing/moving-in/mailing-addresses-for-weyburn-terrace-hilgard`,
  diningDeNeve: `${P}/dining-locations/de-neve`,
  diningFeast: `${P}/dining-locations/feast-at-rieber`,
  diningRendezvous: `${P}/dining-locations/rendezvous`,
  diningStudy: `${P}/dining-services/the-study-at-hedrick`,
  leveringConstruction: `${P}/construction/margan-apartments-project`,
  glenrockWestDraft: `${P}/drafts/glenrock-west`,
  wikiRaw: WIKI_RAW,
} as const;

export interface Evidence { url: string; pattern: RegExp }
export interface OsmPart { id: string; name?: string; tag?: [string, RegExp] }
export interface OsmRule { parts: OsmPart[]; primary?: string; method: string; confidence: 'high' | 'medium' | 'low' }
export type LocationRule =
  | { kind: 'osm-addr'; bbox: [number, number, number, number]; housenumber: RegExp; street: RegExp; note: string }
  | { kind: 'osm-named'; bbox: [number, number, number, number]; name: string; note: string }
  | { kind: 'interpolate'; bbox: [number, number, number, number]; street: RegExp; a: number; b: number; target: number; note: string }
  | { kind: 'street-near'; bbox: [number, number, number, number]; street: string; nearName: string; note: string };

export interface CuratedDorm {
  id: string;
  name: string;                 // as published in the list it comes from
  shortName?: string;
  complex?: string;
  housingType: DormHousingType;
  population: Dorm['population'];
  onHill: boolean;
  listNames: RegExp;            // rows of the OCH / university-owned tables that belong to this entry
  aptName?: RegExp;             // paragraph heading on the undergraduate apartments page
  aptCode?: string;             // abbreviation used on the apartment rate/amenity pages
  rateKey?: RegExp;             // matched against the building list of the Hill rate groups / rate pages
  onlyBath?: 'shared' | 'private'; // per-building restriction of a complex-wide rate group (needs `onlyBathEvidence`)
  onlyBathEvidence?: Evidence;
  gradTable?: RegExp;           // table title(s) on the graduate rates page
  gradAmenityCol?: RegExp;      // column of the graduate amenities matrix
  gradListName?: RegExp;        // link text on the single-graduate-students page
  osm?: OsmRule;                // in-zone buildings
  locationRule?: LocationRule;  // off-zone buildings
  address?: string;             // only when not parsed from a list table
  addressEvidence?: Evidence;
  floors?: { value: number; source: Dorm['floorsSource']; note?: string; evidence?: Evidence; osmTag?: [string, string] };
  dining?: { name: string; evidence: Evidence }[];
  diningNearby?: { name: string; evidence: Evidence }[];
  yearOpened?: { value: number; evidence: Evidence };
  capacity?: { value: number; evidence: Evidence; note: string };
  extraSources?: string[];
  notes?: string;
}

const ev = (url: string, pattern: RegExp): Evidence => ({ url, pattern });
const named = (name: string, ids: string[], primary?: string): OsmRule => ({
  parts: ids.map(id => ({ id, name })), primary,
  method: `OSM name "${name}" (all ${ids.length} building footprint${ids.length > 1 ? 's' : ''} carrying that name in zone 'ucla')`, confidence: 'high',
});

// ---- dining claims (in-building) ------------------------------------------------------------
const FEAST = { name: 'FEAST at Rieber', evidence: ev(URLS.diningFeast, /FEAST at Rieber is located in Rieber Hall/) };
const RENDEZVOUS = { name: 'Rendezvous', evidence: ev(URLS.diningRendezvous, /Rendezvous is located at Rieber Terrace/) };
const STUDY = { name: 'The Study at Hedrick', evidence: ev(WIKI_RAW, /"The Study at Hedrick", a takeout option connected to a 24-hour study lounge, is adjacent to the ground floor of Hedrick Hall/) };
const BCAFE = { name: 'Bruin Café', evidence: ev(WIKI_RAW, /Bruin Café, is adjacent to the ground floor of Sproul Hall/) };
const DREY = { name: 'The Drey', evidence: ev(WIKI_RAW, /==== Olympic Hall ====[^=]*Includes The Drey as a quick-service food option/) };
const CAFE1919 = { name: 'Café 1919', evidence: ev(WIKI_RAW, /Café 1919 adjacent to the ground floor of Delta Terrace/) };
// ---- dining of the same complex, located in commons buildings (not housing) -------------------
const near = (name: string, evidence: Evidence) => ({ name, evidence });
const N_DENEVE = near('De Neve Residential Restaurant (De Neve Commons)', ev(URLS.diningDeNeve, /De Neve is located in the lower leve?l? of De Neve Commons/));
const N_EPICURIA = near('Epicuria at Covel (Covel Commons)', ev(WIKI_RAW, /located in Covel Commons\. Dining facilities include the Epicuria/));
const N_BPLATE = near('Bruin Plate (Carnesale Commons)', ev(WIKI_RAW, /Bruin Plate, is located in Carnesale Commons/));
const N_BCAFE = near('Bruin Café (Sproul Hall)', BCAFE.evidence);
const N_FEAST = near('FEAST at Rieber (Rieber Hall)', FEAST.evidence);
const N_RDV = near('Rendezvous (Rieber Terrace)', RENDEZVOUS.evidence);
const N_STUDY = near('The Study at Hedrick (Hedrick Hall)', STUDY.evidence);
const N_1919 = near('Café 1919 (Delta Terrace)', CAFE1919.evidence);
const N_DREY = near('The Drey (Olympic Hall)', DREY.evidence);

const SV_SPLIT = ev(WIKI_RAW, /Canyon Point and Delta Terrace consist of solely "plaza shared" rooms[\s\S]{0,200}Courtside, on the other hand, consists of only "plaza private" rooms/);
const est = (note: string) => ({ value: 0, source: 'estimate' as const, note });
const HEIGHT_EST = 'Not published by UCLA Housing; estimated as round(OSM building height / 3.8 m); LA County heights include roof structures and hillside podiums, so this can be off by a floor or two.';

const deNeveHouse = (letter: string, osmName: string, way: string): CuratedDorm => ({
  id: `de-neve-${letter.toLowerCase()}`, name: `De Neve Plaza - ${letter}`, shortName: `De Neve ${letter}`, complex: 'De Neve Plaza',
  housingType: 'plaza', population: 'undergraduate', onHill: true,
  listNames: new RegExp(`^De Neve Plaza - ${letter}$`), rateKey: /De Neve Plaza/,
  osm: named(osmName, [way]), floors: est(HEIGHT_EST), diningNearby: [N_DENEVE],
});
const weyburn = (tree: string, osmId: string, number: string, osmName = `${tree} Court`): CuratedDorm => ({
  id: `weyburn-terrace-${tree.toLowerCase()}`, name: `Weyburn Terrace - ${tree}`, shortName: tree === 'Paseo' ? 'The Paseo' : `${tree} Court`, complex: 'Weyburn Terrace',
  housingType: 'apartment', population: 'mixed', onHill: false,
  listNames: new RegExp(`^Weyburn Terrace - ${tree}$`), aptCode: tree === 'Paseo' ? undefined : 'WEY', gradAmenityCol: /^Weyburn ?Terrace$/i,
  osm: { parts: [{ id: osmId, name: osmName, tag: ['addr:housenumber', new RegExp(`^${number}$`)] }], method: `OSM name "${osmName}" and addr:housenumber=${number}, equal to the street number UCLA Housing publishes`, confidence: 'high' },
  floors: tree === 'Paseo'
    ? { value: 8, source: 'ucla-housing', evidence: ev(URLS.virtualTours, /the Paseo, a 491-unit, eight-story building/) }
    : est(HEIGHT_EST),
  extraSources: [URLS.virtualTours, URLS.gradTours, WIKI],
  notes: tree === 'Paseo'
    ? 'Studios only (UCLA Housing: "Paseo, built in Phase II, consist of studio apartments only").'
    : 'Unit mix is published for Weyburn Terrace as a whole, not per court. The 2026-27 undergraduate rates list Weyburn Terrace (WEY) units; Wikipedia reports the complex is being converted from graduate to undergraduate housing (Aloe, Magnolia and Sycamore first).',
});

export const CURATED: CuratedDorm[] = [
  // ------------------------------------------------------------------ classic residence halls
  { id: 'dykstra-hall', name: 'Dykstra Hall', housingType: 'classic-hall', population: 'undergraduate', onHill: true, complex: 'De Neve Plaza',
    listNames: /^Dykstra Hall$/, rateKey: /Dykstra/, osm: named('Dykstra Hall', ['way/422876544']), floors: est(HEIGHT_EST),
    diningNearby: [N_DENEVE], yearOpened: { value: 1959, evidence: ev(WIKI_RAW, /Built in 1959, Dykstra/) }, extraSources: [WIKI] },
  { id: 'hedrick-hall', name: 'Hedrick Hall', housingType: 'classic-hall', population: 'undergraduate', onHill: true, complex: 'Hedrick Court',
    listNames: /^Hedrick Hall$/, rateKey: /Hedrick(?! Summit)/, osm: named('Hedrick Hall', ['way/422876571']), floors: est(HEIGHT_EST),
    dining: [STUDY], extraSources: [URLS.diningStudy, WIKI] },
  { id: 'rieber-hall', name: 'Rieber Hall', housingType: 'classic-hall', population: 'undergraduate', onHill: true, complex: 'Rieber Court',
    listNames: /^Rieber Hall$/, rateKey: /Rieber(?! Terrace| Vista)/, osm: named('Rieber Hall', ['way/422876628']), floors: est(HEIGHT_EST),
    dining: [FEAST], diningNearby: [N_RDV], extraSources: [URLS.diningFeast] },
  { id: 'sproul-hall', name: 'Sproul Hall', housingType: 'classic-hall', population: 'undergraduate', onHill: true, complex: 'Sproul Plaza',
    listNames: /^Sproul Hall$/, rateKey: /Sproul(?! Cove| Landing)/,
    osm: { ...named('Sproul Hall', ['way/422876661', 'way/1083630084'], 'way/422876661'), method: 'OSM name "Sproul Hall": the main footprint (building=dormitory, way/422876661) plus the adjoining north wing mapped separately under the same name (way/1083630084, shares nodes with the main footprint)' },
    floors: { value: 7, source: 'osm', osmTag: ['way/422876661', 'building:levels'], note: 'OSM building:levels=7 on way/422876661.' },
    dining: [BCAFE], diningNearby: [N_BPLATE], extraSources: [WIKI] },
  // ------------------------------------------------------------------ deluxe residence halls
  { id: 'sproul-cove', name: 'Sproul Cove', housingType: 'deluxe-hall', population: 'undergraduate', onHill: true, complex: 'Sproul Plaza',
    listNames: /^Sproul Cove$/, rateKey: /Sproul Cove/, osm: named('Sproul Cove', ['way/422876642']), floors: est(HEIGHT_EST),
    diningNearby: [N_BPLATE, N_BCAFE], yearOpened: { value: 2013, evidence: ev(WIKI_RAW, /Sproul Cove and Sproul Landing, were completed in September 2013/) }, extraSources: [WIKI] },
  { id: 'sproul-landing', name: 'Sproul Landing', housingType: 'deluxe-hall', population: 'undergraduate', onHill: true, complex: 'Sproul Plaza',
    listNames: /^Sproul Landing$/, rateKey: /Sproul Cove & Landing|Sproul Landing/, osm: named('Sproul Landing', ['way/422876643']), floors: est(HEIGHT_EST),
    diningNearby: [N_BPLATE, N_BCAFE], yearOpened: { value: 2013, evidence: ev(WIKI_RAW, /Sproul Cove and Sproul Landing, were completed in September 2013/) }, extraSources: [WIKI] },
  { id: 'de-neve-gardenia', name: 'De Neve Plaza - Gardenia', shortName: 'Gardenia Way', complex: 'De Neve Plaza', housingType: 'deluxe-hall', population: 'undergraduate', onHill: true,
    listNames: /^De Neve Plaza - Gardenia$/, rateKey: /Gardenia/, osm: named('Gardenia Residential Building', ['way/422876568']), floors: est(HEIGHT_EST),
    diningNearby: [N_DENEVE], yearOpened: { value: 2012, evidence: ev(WIKI_RAW, /Holly Ridge and Gardenia Way, which are part of De Neve Plaza, opened February 2012/) }, extraSources: [WIKI] },
  { id: 'de-neve-holly', name: 'De Neve Plaza - Holly', shortName: 'Holly Ridge', complex: 'De Neve Plaza', housingType: 'deluxe-hall', population: 'undergraduate', onHill: true,
    listNames: /^De Neve Plaza - Holly$/, rateKey: /Holly/, osm: named('Holly Residential Building', ['way/422876574']), floors: est(HEIGHT_EST),
    diningNearby: [N_DENEVE], yearOpened: { value: 2012, evidence: ev(WIKI_RAW, /Holly Ridge and Gardenia Way, which are part of De Neve Plaza, opened February 2012/) }, extraSources: [WIKI] },
  { id: 'olympic-hall', name: 'Olympic Hall', housingType: 'deluxe-hall', population: 'undergraduate', onHill: true,
    listNames: /^Olympic Hall$/, rateKey: /Olympic/, osm: named('Olympic Hall', ['way/964842615']),
    floors: { value: 9, source: 'wikipedia', evidence: ev(WIKI_RAW, /==== Olympic Hall ====[^=]*this building has 9 stories/) },
    dining: [DREY], diningNearby: [N_FEAST, N_RDV], yearOpened: { value: 2021, evidence: ev(WIKI_RAW, /==== Olympic Hall ====[^=]*It was completed in 2021/) }, extraSources: [WIKI] },
  { id: 'centennial-hall', name: 'Centennial Hall', housingType: 'deluxe-hall', population: 'undergraduate', onHill: true,
    listNames: /^Centennial Hall$/, rateKey: /Centennial/, osm: named('Centennial Hall', ['way/964842613']),
    floors: { value: 9, source: 'estimate', note: 'Not published (OSM has neither height nor levels for this building); assumed equal to its twin Olympic Hall, which Wikipedia gives as 9 stories.' },
    diningNearby: [N_DREY, N_FEAST, N_RDV], yearOpened: { value: 2021, evidence: ev(WIKI_RAW, /==== Centennial Hall ====[^=]*it was completed in 2021/) }, extraSources: [WIKI] },
  // ------------------------------------------------------------------ plazas
  deNeveHouse('Acacia', 'Acacia Residential Building', 'way/422876517'),
  deNeveHouse('Birch', 'Birch Residential Building', 'way/422876523'),
  deNeveHouse('Cedar', 'Cedar Residential Building', 'way/422876534'),
  deNeveHouse('Dogwood', 'Dogwood Residential Building', 'way/422876542'),
  deNeveHouse('Evergreen', 'Evergreen Residential Building', 'way/422876552'),
  deNeveHouse('Fir', 'Firgrove Residential Building', 'way/422876563'),
  { id: 'rieber-terrace', name: 'Rieber Terrace', housingType: 'plaza', population: 'undergraduate', onHill: true, complex: 'Rieber Court',
    listNames: /^Rieber Terrace$/, rateKey: /Rieber Terrace/, osm: named('Rieber Terrace', ['way/422876629']), floors: est(HEIGHT_EST),
    dining: [RENDEZVOUS], diningNearby: [N_FEAST], extraSources: [URLS.diningRendezvous] },
  { id: 'rieber-vista', name: 'Rieber Vista', housingType: 'plaza', population: 'undergraduate', onHill: true, complex: 'Rieber Court',
    listNames: /^Rieber Vista$/, rateKey: /Rieber Vista/, osm: named('Rieber Vista', ['way/422876630']), floors: est(HEIGHT_EST),
    diningNearby: [N_FEAST, N_RDV] },
  { id: 'hedrick-summit', name: 'Hedrick Summit', housingType: 'plaza', population: 'undergraduate', onHill: true, complex: 'Hedrick Court',
    listNames: /^Hedrick Summit$/, rateKey: /Hedrick Summit/, osm: named('Hedrick Summit', ['way/422876572']),
    floors: { value: 9, source: 'wikipedia', evidence: ev(WIKI_RAW, /\*Hedrick Summit\s+This building consists of nine floors/) },
    diningNearby: [N_STUDY], yearOpened: { value: 2005, evidence: ev(WIKI_RAW, /Hedrick Summit was built in 2005/) },
    capacity: { value: 900, evidence: ev(WIKI_RAW, /nine floors and approximately 900 people/), note: 'Approximate ("approximately 900 people", Wikipedia).' }, extraSources: [WIKI] },
  { id: 'sunset-village-canyon-point', name: 'Sunset Village - Canyon Point (A)', shortName: 'Canyon Point', complex: 'Sunset Village', housingType: 'plaza', population: 'undergraduate', onHill: true,
    listNames: /^Sunset Village - Canyon Point \(A\)$/, rateKey: /Sunset Village/, onlyBath: 'shared', onlyBathEvidence: SV_SPLIT,
    osm: named('Canyon Point', ['relation/6287583']), floors: est(HEIGHT_EST), diningNearby: [N_EPICURIA, N_1919], extraSources: [WIKI] },
  { id: 'sunset-village-delta-terrace', name: 'Sunset Village - Delta Terrace (B)', shortName: 'Delta Terrace', complex: 'Sunset Village', housingType: 'plaza', population: 'undergraduate', onHill: true,
    listNames: /^Sunset Village - Delta Terrace \(B\)$/, rateKey: /Sunset Village/, onlyBath: 'shared', onlyBathEvidence: SV_SPLIT,
    osm: named('Delta Terrace', ['way/422876540', 'way/422876539'], 'way/422876540'), floors: est(HEIGHT_EST),
    dining: [CAFE1919], diningNearby: [N_EPICURIA], extraSources: [WIKI] },
  { id: 'sunset-village-courtside', name: 'Sunset Village - Courtside (C)', shortName: 'Courtside', complex: 'Sunset Village', housingType: 'plaza', population: 'undergraduate', onHill: true,
    listNames: /^Sunset Village - Courtside \(C\)$/, rateKey: /Sunset Village/, onlyBath: 'private', onlyBathEvidence: SV_SPLIT,
    osm: named('Courtside', ['relation/6287584']),
    floors: { value: 4, source: 'osm', osmTag: ['relation/6287584', 'building:levels'], note: 'OSM building:levels=4 on relation/6287584.' },
    diningNearby: [N_EPICURIA, N_1919], extraSources: [WIKI] },
  // ------------------------------------------------------------------ suites
  { id: 'hitch-suites', name: 'Hitch Suites (A, B, C, D)', shortName: 'Hitch Suites', housingType: 'suite', population: 'undergraduate', onHill: true, complex: 'Hedrick Court',
    listNames: /^Hitch Suites \(A, B, C, D\)$/, rateKey: /Hitch/,
    osm: named('Hitch Residential Suites', ['way/422876637', 'way/422876636', 'way/422876634', 'way/422876573'], 'way/422876637'), floors: est(HEIGHT_EST),
    diningNearby: [N_STUDY] },
  { id: 'saxon-suites', name: 'Saxon Suites (E, F, G, H, J)', shortName: 'Saxon Suites', housingType: 'suite', population: 'undergraduate', onHill: true, complex: 'Rieber Court',
    listNames: /^Saxon Suites \(E, F, G, H, J\)$/, rateKey: /Saxon/,
    osm: { ...named('Saxon Residential Suites', ['way/422876638', 'way/422876635', 'way/422876633'], 'way/422876638'), method: 'OSM name "Saxon Residential Suites" (3 footprints cover the five lettered buildings E-J; "Saxon Commons", way/590016591, is a common building and is not claimed)' },
    floors: est(HEIGHT_EST), diningNearby: [N_FEAST, N_RDV] },

  // ------------------------------------------------------------------ undergraduate university apartments
  { id: 'gayley-court', name: 'Gayley Court', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Gayley Court$/, aptName: /^Gayley Court Apartments$/, aptCode: 'GC',
    osm: { parts: [{ id: 'way/184711064', tag: ['lacounty:ain', /\b4363007901\b/] }], confidence: 'medium',
      method: 'Unnamed in OSM. Matched by parcel: the only publicly-owned assessor parcel (LA County AIN 4363-007-901, 9xx = government-owned) fronting Gayley Avenue in the 700 block (16 m from the street centreline), consistent with the published address 715 Gayley Avenue' } },
  { id: 'gayley-heights', name: 'Gayley Heights', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Gayley Heights$/, aptName: /^Gayley Heights Apartments$/, aptCode: 'GH',
    osm: { parts: [{ id: 'way/1100753653', name: 'Gayley Heights', tag: ['operator', /^UCLA$/] }], method: 'OSM name "Gayley Heights" (operator=UCLA) at the corner of Le Conte and Gayley', confidence: 'high' } },
  { id: 'gayley-towers', name: 'Gayley Towers', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Gayley Towers$/, aptName: /^Gayley Towers$/,
    osm: { parts: [{ id: 'way/424705769', tag: ['lacounty:ain', /\b4363005904\b/] }], confidence: 'medium',
      method: 'Unnamed in OSM. Matched by parcel: publicly-owned assessor parcel (AIN 4363-005-904) on Gayley Avenue next to the Strathmore Place corner (16 m from Gayley Ave, 54 m from Strathmore Pl), consistent with "565 Gayley Avenue, near the corner of Strathmore Place and Gayley Avenue"' },
    notes: 'Gayley Towers is described on the undergraduate apartments page but appears in none of the 2026-27 rate tables or the amenities chart, so its unit mix is not published.' },
  { id: 'glenrock', name: 'Glenrock', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Glenrock$/, aptName: /^Glenrock Apartments$/, aptCode: 'GR',
    osm: { parts: [{ id: 'way/424705777', tag: ['lacounty:ain', /\b8217032901\b/] }], confidence: 'low',
      method: 'Unnamed in OSM. Matched by position: government-owned-series parcel building (AIN ...901) fronting Glenrock Avenue (11 m), directly east of the Glenrock West match across Glenrock Avenue; consistent with 558 Glenrock Avenue but not confirmed by an address tag' } },
  { id: 'glenrock-west', name: 'Glenrock West', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Glenrock West$/, aptName: /^Glenrock West Apartments$/, aptCode: 'GW',
    osm: { parts: [{ id: 'relation/6311881', tag: ['lacounty:ain', /\b4363010900\b/] }], confidence: 'medium',
      method: 'Unnamed in OSM. Matched by parcel and position: publicly-owned assessor parcel (AIN 4363-010-900) at the corner of Levering Avenue (13 m) and Glenrock Avenue (11 m), as UCLA Housing describes 555 Glenrock Avenue' },
    extraSources: [URLS.glenrockWestDraft] },
  { id: 'landfair', name: 'Landfair', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Landfair$/, aptName: /^Landfair Apartments$/, aptCode: 'LF',
    osm: { parts: [{ id: 'way/230372380', tag: ['lacounty:bld_id', /^2014/] }, { id: 'way/230372389', tag: ['lacounty:bld_id', /^2014/] }], primary: 'way/230372380', confidence: 'low',
      method: 'Unnamed in OSM and no address tag. Matched by position: the two post-2014 footprints (LA County building ids 2014...) on Landfair Avenue between Strathmore Drive and Roebling Avenue, where UCLA Housing places 625 Landfair Avenue. Not confirmed by an address tag' } },
  { id: 'landfair-vista', name: 'Landfair Vista', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Landfair Vista$/, aptName: /^Landfair Vista Apartments$/, aptCode: 'LV',
    osm: { parts: [{ id: 'way/231967251', tag: ['addr:housenumber', /^510$/] }], method: 'OSM address tags addr:housenumber=510, addr:street=Landfair Avenue (published address 510 Landfair Avenue)', confidence: 'high' } },
  { id: 'laurel-apartments', name: 'Laurel Apartments', shortName: 'Laurel', complex: 'Southwest Campus Apartments', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Laurel( Apartments)?$/, aptName: /^Laurel Apartments$/, aptCode: 'LA',
    osm: { parts: [{ id: 'way/965850074', name: 'Southwest Campus Apartments' }], confidence: 'medium',
      method: 'One of three OSM buildings named "Southwest Campus Apartments" (operator UCLA). OSM does not say which is Laurel/Palo Verde/Tipuana; this is the southernmost one on Weyburn Place, opposite Sycamore Court (925 Weyburn Place), so it takes the highest number, 920 Weyburn Place = Laurel' } },
  { id: 'palo-verde', name: 'Palo Verde Apartments', shortName: 'Palo Verde', complex: 'Southwest Campus Apartments', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Palo Verde( Apartments)?$/, aptName: /^Palo Verde Apartments$/, aptCode: 'PV',
    osm: { parts: [{ id: 'way/965850073', name: 'Southwest Campus Apartments' }], confidence: 'low',
      method: 'One of three OSM buildings named "Southwest Campus Apartments". Assigned by street-number order (900 Tipuana, 910 Palo Verde, 920 Laurel, numbers rising southward on Weyburn Place); Palo Verde vs Tipuana is NOT confirmed by any tag and may be swapped' } },
  { id: 'tipuana', name: 'Tipuana Apartments', shortName: 'Tipuana', complex: 'Southwest Campus Apartments', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Tipuana( Apartments)?$/, aptName: /^Tipuana Apartments$/, aptCode: 'TN',
    osm: { parts: [{ id: 'way/965850072', name: 'Southwest Campus Apartments' }], confidence: 'low',
      method: 'One of three OSM buildings named "Southwest Campus Apartments". Assigned by street-number order (900 Tipuana is the northernmost on Weyburn Place); Palo Verde vs Tipuana is NOT confirmed by any tag and may be swapped' } },
  { id: 'levering-terrace', name: 'Levering Terrace', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Levering Terrace$/, aptName: /^Levering Terrace$/, aptCode: 'LT',
    osm: { parts: [{ id: 'way/229816689', name: 'UCLA Levering Terrace Apartments Student Housing' }], method: 'OSM name "UCLA Levering Terrace Apartments Student Housing"; position between Faculty Levering (827) and Village Terrace on Levering Avenue agrees with 885 Levering Avenue', confidence: 'high' },
    extraSources: [URLS.leveringConstruction] },
  { id: 'westwood-chateau', name: 'Westwood Chateau', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Westwood Chateau$/, aptName: /^Westwood Chateau Apartments$/, aptCode: 'WC',
    osm: { parts: [{ id: 'way/185084331', tag: ['lacounty:ain', /\b436300590[0-3]\b/] }], confidence: 'medium',
      method: 'Unnamed in OSM. Matched by parcel: building on four publicly-owned assessor parcels (AIN 4363-005-900..903) fronting Landfair Avenue (12 m) north of 500/510 Landfair, consistent with 456 Landfair Avenue' } },
  { id: 'westwood-palm', name: 'Westwood Palm', housingType: 'apartment', population: 'undergraduate', onHill: false,
    listNames: /^Westwood Palm$/, aptName: /^Westwood Palms? Apartments$/, aptCode: 'WP',
    osm: { parts: [{ id: 'way/185084345', tag: ['addr:housenumber', /^475$/] }], method: 'OSM addr:housenumber=475 on a publicly-owned parcel (AIN 4363-005-905) fronting Gayley Avenue (published address 475 Gayley Avenue, "directly across the street from the on-campus housing community")', confidence: 'high' } },

  // ------------------------------------------------------------------ Weyburn Terrace (graduate -> undergraduate conversion)
  weyburn('Aloe', 'relation/6318832', '740'),
  weyburn('Cypress', 'relation/6318834', '725'),
  weyburn('Jacaranda', 'way/44631681', '785'),
  weyburn('Magnolia', 'way/44631685', '765'),
  weyburn('Olive', 'way/44631689', '825'),
  weyburn('Palm', 'relation/6318836', '945'),
  weyburn('Paseo', 'way/199954904', '11000', 'The Paseo'),
  weyburn('Sycamore', 'way/44631687', '925'),

  // ------------------------------------------------------------------ graduate / family apartments
  ...(['720', '824'] as const).map((n): CuratedDorm => ({
    id: `hilgard-${n}`, name: `Hilgard - ${n}`, shortName: `Hilgard Apartments (${n} Hilgard)`, complex: 'Hilgard Apartments', housingType: 'apartment', population: 'graduate', onHill: false,
    listNames: new RegExp(`^Hilgard - ${n}$`), gradTable: /^Hilgard/, gradAmenityCol: /^Hilgard$/, gradListName: /^Hilgard Apartments$/,
    osm: { parts: [{ id: n === '720' ? 'way/422245702' : 'way/422242539', tag: ['lacounty:ain', n === '720' ? /\b4360015900\b/ : /\b4360007900\b/] }], confidence: 'medium',
      method: `Unnamed in OSM. Matched by parcel: publicly-owned assessor parcel (AIN ${n === '720' ? '4360-015-900' : '4360-007-900'}) fronting the east side of Hilgard Avenue at the position the street numbering gives for ${n} Hilgard (OSM has 888 and 930 Hilgard tagged further south)` },
    floors: { value: 3, source: 'ucla-housing', evidence: ev(URLS.hilgard, /Each three-story building has a central courtyard/) },
    extraSources: [URLS.hilgard],
  })),
  { id: 'keystone-mentone', name: 'Keystone/Mentone', shortName: 'Keystone-Mentone Apartments', housingType: 'apartment', population: 'graduate', onHill: false,
    listNames: /^Keystone\/Mentone - \d+$/, gradTable: /^Keystone-Mentone/, gradAmenityCol: /^Keystone\/Mentone$/, gradListName: /^Keystone-Mentone$/,
    address: '3767-3777 Mentone Avenue and 3770-3780 Keystone Avenue, Los Angeles 90034', addressEvidence: ev(URLS.keystoneMentone, /3767-3777 Mentone Avenue\s*3770-3780 Keystone Avenue\s*Los Angeles, CA 90034/),
    locationRule: { kind: 'interpolate', bbox: [-118.411, 34.017, -118.404, 34.023], street: /^Mentone Avenue$/, a: 3755, b: 3800, target: 3772,
      note: 'Approximate: the complex is not mapped by name/address in OSM; interpolated along Mentone Avenue between OSM-addressed 3755 and 3800 Mentone Avenue.' },
    extraSources: [URLS.keystoneMentone] },
  { id: 'rose-avenue', name: 'Rose Avenue', shortName: 'Rose Avenue Apartments', housingType: 'apartment', population: 'graduate', onHill: false,
    listNames: /^Rose Avenue - \d+$/, gradTable: /^Rose Avenue/, gradAmenityCol: /^Rose ?Avenue$/, gradListName: /^Rose Avenue$/,
    address: '11130 & 11140 Rose Avenue, Los Angeles 90034', addressEvidence: ev(URLS.roseAvenue, /11140 & 11130 Rose Avenue\s*Los Angeles, CA 90034/),
    locationRule: { kind: 'street-near', bbox: [-118.429, 34.018, -118.422, 34.024], street: 'Rose Avenue', nearName: 'University Village',
      note: 'Approximate: not mapped by name/address in OSM. UCLA Housing says the complex is "located across from the University Village complex"; the point is the spot on Rose Avenue closest to the OSM University Village area.' },
    extraSources: [URLS.roseAvenue] },
  { id: 'university-village', name: 'University Village', housingType: 'apartment', population: 'family', onHill: false,
    listNames: /^University Village$/, gradTable: /^University Village/, gradAmenityCol: /^University ?Village$/,
    address: '3100-3360 Sawtelle Boulevard, Los Angeles 90066 and 3151-3281 Sepulveda Boulevard, Los Angeles 90034',
    addressEvidence: ev(URLS.gradMail, /University Village\s*3100-3360 Sawtelle Boulevard/),
    locationRule: { kind: 'osm-named', bbox: [-118.4275, 34.015, -118.4195, 34.0225], name: 'University Village', note: 'Centre of the OSM residential area named "University Village" (operator=UCLA).' },
    extraSources: [URLS.universityVillage, `${G}/students-with-families/university-apartments-for-student-families`],
    notes: 'Family housing; two-bedroom units are also offered to single graduate students (UCLA Housing).' },
  { id: 'venice-barry', name: 'Venice Barry', shortName: 'Venice-Barry Apartments', housingType: 'apartment', population: 'graduate', onHill: false,
    listNames: /^Venice Barry$/, gradTable: /^Venice-Barry/, gradAmenityCol: /^Venice\/Barry$/, gradListName: /^Venice-Barry$/,
    locationRule: { kind: 'interpolate', bbox: [-118.433, 34.005, -118.426, 34.0105], street: /^Venice Boulevard$/, a: 12108, b: 11970, target: 11811,
      note: 'Approximate: not mapped by name/address in OSM; extrapolated along Venice Boulevard from OSM-addressed 12108 and 11970 Venice Boulevard to the published number 11811.' },
    extraSources: [URLS.veniceBarry] },
  { id: 'the-boulevard', name: 'The Boulevard', shortName: 'The Boulevard Apartments', housingType: 'apartment', population: 'graduate', onHill: false,
    listNames: /^The Boulevard$/, gradTable: /^The Boulevard/, gradAmenityCol: /^THE ?Boulevard$/i, gradListName: /^The Boulevard$/,
    address: '1500, 1515, 1519 Granville Avenue and 1515, 1522 Westgate Avenue, Los Angeles 90025', addressEvidence: ev(URLS.gradMail, /The Boulevard\s*1500 Granville Avenue/),
    locationRule: { kind: 'osm-addr', bbox: [-118.463, 34.041, -118.456, 34.047], housenumber: /^1515$/, street: /^Granville Avenue$/, note: 'OSM building tagged addr:housenumber=1515, addr:street=Granville Avenue (one of the five published addresses).' },
    extraSources: [URLS.boulevard] },
  { id: 'canfield-apartments', name: 'Canfield Apartments', housingType: 'apartment', population: 'graduate', onHill: false,
    listNames: /^Canfield Apartments$/, gradTable: /^Canfield/, gradAmenityCol: /^Canfield$/, gradListName: /^Canfield Apartments$/,
    address: '3301 S Canfield Ave, Los Angeles, CA 90034', addressEvidence: ev(URLS.canfield, /3301 S Canfield Ave\s*Los Angeles, CA 90034/),
    locationRule: { kind: 'osm-addr', bbox: [-118.399, 34.027, -118.392, 34.033], housenumber: /(^|[,;])3301([,;]|$)/, street: /^South Canfield Avenue$/, note: 'OSM feature tagged addr:housenumber=3301,3305 on South Canfield Avenue.' },
    extraSources: [URLS.canfield] },
  { id: 'venice-berryman-apartments', name: 'Venice & Berryman Apartments', housingType: 'apartment', population: 'graduate', onHill: false,
    listNames: /^Venice & Berryman Apartments$/, gradTable: /^(Berryman Apts|Venice Apts)/, gradListName: /^Venice & Berryman Apartments$/,
    address: '12518 Venice Blvd, 4339 Berryman Ave and 4367 Berryman Ave (West Los Angeles)', addressEvidence: ev(URLS.newSingleGrad, /4367 Berryman Ave[\s\S]*?4339 Berryman Ave[\s\S]*?12518 Venice Blvd/),
    locationRule: { kind: 'interpolate', bbox: [-118.442, 33.999, -118.434, 34.005], street: /^Venice Boulevard$/, a: 12511, b: 12553, target: 12518,
      note: 'Approximate: UCLA Housing publishes the three street addresses (12518 Venice Blvd, 4339 and 4367 Berryman Ave; no city/ZIP) on its "New Single Graduate Housing" page; 12518 Venice Blvd is not address-tagged in OSM, so the point is interpolated along Venice Boulevard between OSM-addressed 12511 and 12553; it marks the Venice building only (the two Berryman Avenue buildings lie outside the fetched OSM tile and were not located).' },
    extraSources: [URLS.veniceBerryman, URLS.newSingleGrad] },
];

/** Listed by UCLA Housing but intentionally not emitted to dorms.json, with the reason. */
export const OMITTED: { name: string; listName: RegExp; reason: string; url: string }[] = [
  { name: 'Wilshire Apartments', listName: /^Wilshire Apartments$/, url: URLS.wilshire,
    reason: 'Single-graduate building listed by UCLA Housing (studios, studio + den, 4 bedroom / 5 bathroom), but no street address or coordinates are published on any allowed host, so the required location cannot be filled honestly.' },
  { name: 'South Bay Villas', listName: /^South Bay Villas$/, url: `${P}/south-bay-villas`,
    reason: 'Temporary/emergency lease property in Harbor City (1600 Palos Verdes Drive North), not part of the student-housing listings.' },
];

/** University-owned-housing rows for buildings that the current pages list under another name/grouping. */
export const OWNED_ROW_ALIASES: [RegExp, string][] = [
  [/^The Boulevard$/, 'the-boulevard'],
];

// ---- published areas (square feet); capture group 1 (and 2 for ranges) --------------------------
export const AREA_RULES: { dorm: RegExp; roomType: RegExp; evidence: Evidence }[] = [
  { dorm: /^hilgard-/, roomType: /^studio$/, evidence: ev(URLS.hilgard, /Studio apartments average (\d+) square feet/) },
  { dorm: /^university-village$/, roomType: /^one-bedroom$/, evidence: ev(URLS.universityVillage, /One-bedroom\s*(\d{3})\s*Two-bedroom/) },
  { dorm: /^university-village$/, roomType: /^2-bedroom-1-bathroom$/, evidence: ev(URLS.universityVillage, /Two-bedroom\/one bath\s*(\d{3}) - (\d{3})/) },
  { dorm: /^university-village$/, roomType: /^2-bedroom-2-bathroom$/, evidence: ev(URLS.universityVillage, /Two-bedroom\/two bath\s*(\d{3}) - (\d{3})/) },
  { dorm: /^university-village$/, roomType: /^three-bedroom-two-bath$/, evidence: ev(URLS.universityVillage, /Three-bedroom\/two bath\s*(\d{4})/) },
  { dorm: /^keystone-mentone$/, roomType: /^one-bedroom/, evidence: ev(URLS.keystoneMentone, /One-bedroom: approximately (\d+)-(\d+) square feet/) },
  { dorm: /^keystone-mentone$/, roomType: /^two-bedroom/, evidence: ev(URLS.keystoneMentone, /Two-bedroom: approximately (\d+)-(\d+) square feet/) },
  { dorm: /^rose-avenue$/, roomType: /^one-bedroom/, evidence: ev(URLS.roseAvenue, /One-bedroom: approximately (\d+)-(\d+) square feet/) },
  { dorm: /^rose-avenue$/, roomType: /^two-bedroom/, evidence: ev(URLS.roseAvenue, /Two-bedroom: approximately (\d+)-(\d+) square feet/) },
  { dorm: /^venice-barry$/, roomType: /^studio/, evidence: ev(URLS.veniceBarry, /Unfurnished studio: (\d+) – (\d+) square feet/) },
  { dorm: /^venice-barry$/, roomType: /^one-bedroom/, evidence: ev(URLS.veniceBarry, /One-bedroom: (\d+) – (\d+) square feet/) },
  { dorm: /^venice-barry$/, roomType: /^two-bedroom/, evidence: ev(URLS.veniceBarry, /Two-bedroom: (\d+) – (\d+) square feet/) },
  { dorm: /^the-boulevard$/, roomType: /^studio$/, evidence: ev(URLS.boulevard, /Studio \(approx (\d+)-(\d+) sq ft\)/) },
  { dorm: /^the-boulevard$/, roomType: /^studio-loft$/, evidence: ev(URLS.boulevard, /Studio Lofts \(approx (\d+)-(\d+) sq ft\)/) },
  { dorm: /^the-boulevard$/, roomType: /^one-bedroom-one-bathroom$/, evidence: ev(URLS.boulevard, /One-Bedroom \(approx (\d+)-(\d+) sq ft\)/) },
  { dorm: /^the-boulevard$/, roomType: /^two-bedroom-two-bathroom$/, evidence: ev(URLS.boulevard, /Two-Bedroom \(approx (\d+)-([\d,]+) sq ft\)/) },
  { dorm: /^the-boulevard$/, roomType: /^three-bedroom-two-bathroom$/, evidence: ev(URLS.boulevard, /Three-Bedroom \(approx ([\d,]+)-([\d,]+) sq ft\)/) },
];

// ---- photos published on housing.ucla.edu pages (building-level) --------------------------------
// `img` is the file under /sites/default/files/media/images/; `page` + `alt` are re-checked against the page HTML.
export interface PhotoRule { dorms: string[]; img: string; page: string; alt: string }
export const PHOTO_RULES: PhotoRule[] = [
  { dorms: ['dykstra-hall'], img: 'classic-hero.jpg', page: URLS.classic, alt: 'Dykstra Hall' },
  { dorms: ['olympic-hall', 'centennial-hall'], img: 'deluxe-hero.jpg', page: URLS.deluxe, alt: 'Olympic and Centennial Residences' },
  { dorms: ['olympic-hall', 'centennial-hall'], img: 'olympic-centennial.jpg', page: URLS.newStudents, alt: 'Olympic and Centennial' },
  { dorms: ['rieber-terrace'], img: 'plaza-hero-2.jpg', page: URLS.plaza, alt: 'Rieber Terrace' },
  { dorms: ['hitch-suites'], img: 'suites-hero.jpg', page: URLS.suites, alt: 'Hitch Suites Courtyard' },
  { dorms: ['sproul-hall'], img: 'sproul-hall.jpg', page: URLS.newStudents, alt: 'Sproul Hall' },
  { dorms: ['sunset-village-courtside'], img: 'courtside.jpg', page: URLS.newStudents, alt: 'Courtside' },
  { dorms: ['sunset-village-delta-terrace'], img: 'delta-terrace.jpg', page: URLS.newStudents, alt: 'Delta Terrace' },
  { dorms: ['venice-berryman-apartments'], img: '12518%20Venice%20Blvd.png', page: URLS.veniceBerryman, alt: '12518 Venice Blvd Exterior' },
  { dorms: ['venice-berryman-apartments'], img: 'Bedroom.png', page: URLS.veniceBerryman, alt: 'Bedroom' },
  { dorms: ['venice-berryman-apartments'], img: 'living%20room.png', page: URLS.veniceBerryman, alt: 'Living Room' },
  { dorms: ['canfield-apartments'], img: 'Canfield%20Ext%201%20Cropped.PNG', page: URLS.canfield, alt: 'Canfield Exterior' },
  { dorms: ['canfield-apartments'], img: 'Canfield%20Kitchen.PNG', page: URLS.canfield, alt: 'Canfield Interior' },
  { dorms: ['canfield-apartments'], img: 'Canfield%20Int%202.PNG', page: URLS.canfield, alt: 'Canfield Interior' },
];
export const FLOORPLAN_RULES: PhotoRule[] = [
  { dorms: ['glenrock-west'], img: 'glenrock_west.gif', page: URLS.glenrockWestDraft, alt: 'Floor plans' },
];

/** The list this pipeline must never silently shrink below (ids as emitted on 2026-11-30). */
export const PINNED_ON_CAMPUS = [
  'centennial-hall', 'de-neve-acacia', 'de-neve-birch', 'de-neve-cedar', 'de-neve-dogwood', 'de-neve-evergreen', 'de-neve-fir',
  'de-neve-gardenia', 'de-neve-holly', 'dykstra-hall', 'hedrick-hall', 'hedrick-summit', 'hitch-suites', 'olympic-hall', 'rieber-hall',
  'rieber-terrace', 'rieber-vista', 'saxon-suites', 'sproul-hall', 'sproul-cove', 'sproul-landing', 'sunset-village-canyon-point',
  'sunset-village-delta-terrace', 'sunset-village-courtside',
];
export const PINNED_UNDERGRAD_APARTMENTS = [
  'gayley-court', 'gayley-heights', 'gayley-towers', 'glenrock', 'glenrock-west', 'landfair', 'landfair-vista', 'laurel-apartments',
  'levering-terrace', 'palo-verde', 'tipuana', 'westwood-chateau', 'westwood-palm',
];
