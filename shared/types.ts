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

// Published data files (served by the client): world/ucla.json, world/rosebowl.json (Zone),
// world/classrooms.json (ClassroomFile), photos/*.webp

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
