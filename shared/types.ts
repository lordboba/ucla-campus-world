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
  levels: number;        // >= 1
  centroid: XZ;
  entrances: XZ[];       // points on the footprint edge (OSM entrance nodes, or synthesized: at least one)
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
  floor: number;         // derived from the room number (basement letters/0xx => 0 or -1); best effort
  capacity?: number;
  type?: string;         // Classroom / Auditorium / Seminar / Lab ...
  features: string[];
  photos: string[];      // URLs relative to the client root, e.g. "photos/BOELTER-3400-1.webp"
  sourceUrl?: string;
  generalAssignment: boolean;
  osmBuildingId?: string; // Building.id in zone 'ucla' when matched
}
export interface ClassroomFile { generatedAt: string; sources: string[]; classrooms: Classroom[]; }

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

// Published data files (served by the client): world/ucla.json, world/rosebowl.json (Zone),
// world/classrooms.json (ClassroomFile), world/dorms.json (DormFile), world/facts.json (FactFile), photos/*.webp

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
