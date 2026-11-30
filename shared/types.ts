// Shared contracts between tools (data pipeline), server and client.
// Coordinates: local metres per zone. x = east, z = south (so north is -z), y = up.
// Convert with: x = (lon - origin.lon) * cos(origin.lat) * 111320 ; z = -(lat - origin.lat) * 110540.

export type ZoneId = 'ucla' | 'rosebowl';
export type XZ = [number, number];

export interface Building {
  id: string;            // "way/123" or "relation/456" (OSM id)
  name?: string;
  code?: string;         // registrar abbreviation, e.g. "BOELTER" (set when matched to the registrar building list)
  kind: string;          // OSM building=* value (university, dormitory, stadium, yes, ...)
  footprint: XZ[];       // outer ring, closed implicitly, counter-clockwise
  holes?: XZ[][];
  height: number;        // metres (from height / building:levels*3.6 / default)
  minHeight?: number;    // for building:part
  levels: number;        // >= 1: numbered floors 1..levels (floor 1 = entrance level)
  basementLevels?: number; // >= 1 when present: floors below floor 1, numbered 0 (UCLA "A level"), -1 ("B level"), -2 ...
                         // => the building's valid Classroom.floor range is [1 - (basementLevels ?? 0), levels]
  levelsSource?: 'osm' | 'height' | 'default' | 'parts' | 'override' | 'rooms'; // provenance of `levels`:
                         // building:levels tag | estimated from the height tag | kind default | tallest building:part |
                         // data/building-overrides.json | raised to the highest floor in the registrar room list
  centroid: XZ;
  entrances: XZ[];       // points on the footprint edge (OSM entrance nodes, or synthesized: at least one;
                         // kind 'part' has none unless the part is named, e.g. "Marion Anderson Hall")
  color?: string;        // hex, from building:colour or kind-based default
  roofShape?: string;
}

export interface Polyline { id: string; kind: string; name?: string; width: number; points: XZ[]; }
export interface Area { id: string; kind: 'grass' | 'water' | 'pitch' | 'parking' | 'plaza' | 'forest' | 'sand' | 'track'; name?: string; ring: XZ[]; }
export interface BusStop { id: string; name: string; pos: XZ; routes: string[]; }

export interface Zone {
  id: ZoneId;
  name: string;
  origin: { lat: number; lon: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  spawn: XZ;
  buildings: Building[];
  roads: Polyline[];     // highway=* for vehicles
  paths: Polyline[];     // footway / path / steps / pedestrian
  areas: Area[];
  trees: XZ[];
  busStops: BusStop[];
  attribution: string;   // "© OpenStreetMap contributors (ODbL)"
}

export interface Classroom {
  id: string;            // `${buildingCode}-${room}` uppercased, spaces removed, e.g. "BOELTER-3400"
  buildingCode: string;  // registrar abbreviation
  buildingName: string;
  room: string;          // as displayed, e.g. "3400", "A51", "1209B"
  floor: number;         // derived from the room number (A level / 1-2 digit rooms => 0, B => -1, C => -2);
                         // always inside its building's range [1 - (basementLevels ?? 0), levels]
  capacity?: number;
  type?: string;         // Classroom / Auditorium / Seminar / Lab ...
  features: string[];
  photos: string[];      // URLs relative to the client root, e.g. "photos/BOELTER-3400-1.webp"
  sourceUrl?: string;
  generalAssignment: boolean;
  osmBuildingId?: string; // Building.id in zone 'ucla' (on-campus rooms)
  offCampusId?: string;  // OffCampusSite.id in ClassroomFile.offCampus (rooms outside the zone, e.g. Clark Library)
  door?: ClassroomDoor;  // where the room's door is; present on every placed room
}
// Placement contract (enforced by tools/src/placement.test.ts on the published files): every classroom has
//  - exactly one of `osmBuildingId` (a Building in world/ucla.json) or `offCampusId` (an OffCampusSite whose
//    `building` is a full Building record), so `buildingOf(c)` always resolves;
//  - a `floor` inside that building's range [1 - (basementLevels ?? 0), levels];
//  - a `door`. Interiors are procedural, so the door is a deterministic corridor slot, not a surveyed position:
//    on floor `floor` of the building, lay out `door.slots` doors along the corridor (even slots on one side,
//    odd slots on the other, ascending room number away from the entrance) and give this room number `door.slot`.
//    `door.entrance` is the index into Building.entrances of the outside door to use (0 = main entrance).
export interface ClassroomDoor {
  entrance: number;      // index into the building's `entrances` (always valid)
  slot: number;          // 0-based, unique among the classrooms on this floor of this building
  slots: number;         // number of classroom doors on this floor of this building (>= slot + 1)
}
// A building outside every zone that still hosts schedulable rooms. `building` is the real OSM footprint
// projected with origin {lat, lon} (so its coordinates are local metres around the site, NOT zone coordinates);
// the client can render it as a stand-alone interior reached from the bus / a portal.
export interface OffCampusSite {
  id: string;            // "offcampus/<registrar code>", e.g. "offcampus/CLARK"
  code: string;          // registrar abbreviation
  name: string;
  address: string;
  lat: number; lon: number;
  building: Building;    // id = OSM id; footprint/centroid/entrances in metres relative to {lat, lon}
  sourceUrl: string;     // where the address/coordinates were published
  note: string;          // one-line justification of the placement
}
export interface ClassroomFile { generatedAt: string; sources: string[]; classrooms: Classroom[]; offCampus?: OffCampusSite[]; }

// ---------------- dorms (world/dorms.json) ----------------
// One entry per UCLA Housing building as listed on housing.ucla.edu. Interiors are generated
// procedurally from `housingType` + `roomTypes`; nothing here is a real floor plan.
export type DormHousingType = 'classic-hall' | 'deluxe-hall' | 'plaza' | 'suite' | 'apartment';
export type DormBath = 'communal' | 'shared' | 'private'; // communal = per-floor bathroom; shared = between rooms / within a suite; private = in the room
export interface DormRoomType {
  id: string;                  // slug unique within the dorm, e.g. "classic-triple"
  label: string;               // as published by UCLA Housing
  occupancy: number;           // residents per bedroom/unit as published (1 single, 2 double, 3 triple, ...)
  bath: DormBath;
  layout: 'room' | 'suite' | 'apartment';
  bedrooms?: number;           // suites/apartments
  livingRoom?: boolean;
  kitchen?: boolean;
  loftedBeds?: boolean;        // bunked/lofted beds published for this type
  dimensionsFt?: { width: number; length: number }; // only when published
  areaSqFt?: number;           // only when published
  floorPlans: string[];        // URLs relative to the client root (downloaded published plans), may be empty
  photos: string[];            // URLs relative to the client root, e.g. "photos/dorms/dykstra-classic-triple-1.webp"
  sourceUrl: string;
}
export interface Dorm {
  id: string;                  // slug, e.g. "dykstra-hall"
  name: string;                // as published
  complex?: string;            // e.g. "De Neve", "Sunset Village", "Rieber"
  housingType: DormHousingType;
  population: 'undergraduate' | 'graduate' | 'family' | 'mixed';
  onHill: boolean;             // on "the Hill" (northwest residential area) vs other university housing
  roomTypes: DormRoomType[];   // >= 1, only types actually offered in this building per UCLA Housing
  floors: number;              // residential floors (>= 1)
  floorsSource: 'ucla-housing' | 'ucla' | 'wikipedia' | 'osm' | 'estimate';
  dining: string[];            // dining halls / restaurants located in this building
  amenities: string[];
  capacity?: number;           // residents, when published
  yearOpened?: number;
  address?: string;
  description?: string;
  photos: string[];            // building-level photos, relative to client root
  sourceUrls: string[];        // >= 1, pages the entry was built from
  inZone: boolean;             // true when the building lies inside zone 'ucla'
  osmBuildingIds: string[];    // Building.id(s) in zone 'ucla' (all wings/houses); empty only when !inZone
  primaryOsmBuildingId?: string; // the one carrying the main entrance / plaque
  location: { lat: number; lon: number };
}
export interface DormFile { generatedAt: string; sources: string[]; dorms: Dorm[]; }

// ---------------- fun facts (world/facts.json) ----------------
// Every fact has a source URL on an allow-listed host and passed an independent verification pass.
export interface FactPlace {
  id: string;                  // Building.id ("way/1"), or "place/<slug>" for non-building spots (statues, steps, fountains)
  name: string;
  zone: ZoneId;
  pos: XZ;                     // where the marker goes (building entrance/centroid or the spot itself)
  buildingId?: string;         // Building.id when the place is (in) a building
  dormId?: string;             // Dorm.id when the place is a dorm
  classroomId?: string;        // Classroom.id when the fact is about a specific room (e.g. BOELTER-3420)
}
export interface Fact {
  id: string;                  // slug, unique
  placeId: string;             // FactPlace.id
  title: string;
  text: string;                // 1-3 sentences, wording matches what the source supports
  sourceUrl: string;
  category: 'history' | 'architecture' | 'sports' | 'science' | 'culture' | 'legend' | 'housing' | 'olympics';
  legend?: boolean;            // true when the claim is campus lore rather than documented fact (text must say so)
  verifiedAt: string;          // ISO date of the independent verification
}
export interface FactFile { generatedAt: string; sources: string[]; places: FactPlace[]; facts: Fact[]; }

// ---------------- points of interest (world/pois.json) ----------------
// Additive layer over the zone files: every OSM feature the Zone schema has no slot for (artworks, fountains,
// stairs, benches, plazas, sports venues, shops, ...). Built by tools/src/pois.ts from the same cached OSM data.
// Geometry: `pos` always; `ring` for area features (implicitly closed, counter-clockwise like Area.ring);
// `line` for linear features. Coordinates are zone-local metres rounded to 0.1 m, clipped to Zone.bounds.
export type PoiKind =
  // art / history / sights
  | 'artwork' | 'statue' | 'memorial' | 'historic' | 'fountain' | 'water' | 'attraction' | 'information' | 'museum' | 'gallery'
  // food, shops, services
  | 'cafe' | 'restaurant' | 'fast_food' | 'food_court' | 'bar' | 'shop' | 'service' | 'office' | 'hotel' | 'campus'
  | 'library' | 'theatre' | 'cinema' | 'place_of_worship'
  // street furniture: instanced props, normally just { id, kind, zone, pos }
  | 'bench' | 'picnic_table' | 'outdoor_seating' | 'bicycle_parking' | 'bicycle_rental' | 'bicycle_repair' | 'drinking_water'
  | 'toilets' | 'shelter' | 'post_box' | 'atm' | 'vending_machine' | 'waste_basket' | 'recycling' | 'street_lamp'
  | 'fire_hydrant' | 'emergency_phone' | 'elevator' | 'clock' | 'flagpole' | 'mast' | 'tower'
  | 'parking' | 'parking_entrance'
  // open spaces (kind refined by name: "... Plaza" => plaza, "... Court" => court, "... Quad" => quad, "... Garden" => garden)
  | 'garden' | 'park' | 'plaza' | 'court' | 'quad' | 'playground'
  // sports
  | 'pitch' | 'pool' | 'track' | 'stadium' | 'sports_venue' | 'bleachers'
  // linear features (carry `line`)
  | 'gate' | 'stairs' | 'bridge' | 'wall' | 'fence' | 'hedge' | 'bollard'
  | 'other';
export interface Poi {
  id: string;                  // "node/1", "way/2", "relation/3" (OSM id) or "synthetic/<slug>" (documented override)
  kind: PoiKind;
  sub?: string;                // raw OSM value refining the kind: shop=clothes => "clothes", amenity=bank => "bank", water => "pond"
  name?: string;
  zone: ZoneId;
  pos: XZ;                     // node position / ring centroid / midpoint along the line
  ring?: XZ[];                 // outline for area features
  line?: XZ[];                 // stairs, walls, fences, hedges, bridges, streams. Stairs with tags.incline === "up" run bottom -> top
  buildingId?: string;         // Building.id (never a building:part) when the POI is inside / is that building
  tags?: Record<string, string>; // whitelisted OSM tags (artist_name, artwork_type, material, start_date, cuisine, sport,
                               // step_count, incline, height, ele, wikipedia, wikidata, operator, opening_hours, level, ...); absent when empty
  mergedFrom?: string[];       // all OSM way ids merged into this POI (e.g. the flights + landings of Janss Steps)
  landmark?: boolean;          // well-known spot (table LANDMARKS in tools/src/pois-lib.ts)
  approximate?: boolean;       // only on synthetic overrides whose position is not taken from OSM geometry
}
export interface PoiFile { generatedAt: string; attribution: string; pois: Poi[]; } // pois sorted by id (type, then number)

// Published data files (served by the client): world/ucla.json, world/rosebowl.json (Zone),
// world/classrooms.json (ClassroomFile), world/dorms.json (DormFile), world/facts.json (FactFile),
// world/pois.json (PoiFile), photos/*.webp

// ---------------- network protocol (JSON text frames over WebSocket, path /ws) ----------------
export interface PlayerState {
  id: string; name: string; color: string;
  zone: ZoneId;
  interior: string | null;   // Building.id when inside a building, else null
  room: string | null;       // Classroom.id when inside a classroom
  p: [number, number, number];
  yaw: number;
  anim: 'idle' | 'walk' | 'run' | 'bus';
}
export interface GameState {
  round: number;
  targetClassroomId: string | null;   // "Class Rush": everybody races to this classroom
  endsAt: number;                     // epoch ms
  scores: Record<string, number>;     // playerId -> points
  lastWinner?: string;
}
export type C2S =
  | { t: 'join'; name: string; color: string }
  | { t: 'state'; zone: ZoneId; interior: string | null; room: string | null; p: [number, number, number]; yaw: number; anim: PlayerState['anim'] }
  | { t: 'chat'; text: string }
  | { t: 'claim'; classroomId: string }   // "I am in the target classroom"
  | { t: 'ping'; ts: number };
export type S2C =
  | { t: 'welcome'; id: string; players: PlayerState[]; game: GameState; serverTime: number }
  | { t: 'joined'; player: PlayerState }
  | { t: 'left'; id: string }
  | { t: 'snap'; players: PlayerState[] }             // ~10 Hz, all players
  | { t: 'chat'; id: string; name: string; text: string; ts: number }
  | { t: 'game'; game: GameState; event?: 'round-start' | 'round-won' | 'round-timeout' }
  | { t: 'pong'; ts: number; serverTime: number }
  | { t: 'error'; message: string };

export const SERVER_PORT = 8787;
export const WS_PATH = '/ws';
