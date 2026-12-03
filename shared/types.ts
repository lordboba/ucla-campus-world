// Shared contracts between tools (data pipeline), server and client.
// Coordinates: local metres per zone. x = east, z = south (so north is -z), y = up.
// Convert with: x = (lon - origin.lon) * cos(origin.lat) * 111320 ; z = -(lat - origin.lat) * 110540.

export type ZoneId = 'ucla' | 'rosebowl' | 'jrs'; // jrs = Jackie Robinson Stadium (UCLA baseball), a small zone reached by bus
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
  entrances: XZ[];       // points on the footprint edge whose doorstep is walkable (OSM entrance nodes, or one synthesized
                         // door). Empty for kind 'part' (also a named part such as "Marion Anderson Hall": its rooms are
                         // placed in the outline around it) and for the rare outline enclosed by other buildings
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
  softBounds?: { minX?: number; maxX?: number; minZ?: number; maxZ?: number }; // soft world boundary inside `bounds` (only the
                         // listed sides): beyond this the client gently turns players back; buildings beyond are context only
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
  osmBuildingId?: string; // Building.id in zone 'ucla' (on-campus rooms); always an ENTERABLE building: kind != 'part',
                         // >= 1 entrance, minHeight <= 1 (and hosting a classroom makes it important: clause (a) of
                         // shared/importance.ts, the rule behind the client's isEnterable) - the server only uses rooms that have one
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
  occupancyScope?: 'bedroom' | 'unit'; // what `occupancy` counts: one bedroom (halls, plazas, suites) or the whole apartment
  bath: DormBath;
  bathSharedByRooms?: number;  // bath === 'shared': how many rooms share one bathroom as published (2 adjoining rooms, 5-room single pods)
  layout: 'room' | 'suite' | 'apartment';
  bedrooms?: number;           // suites/apartments
  livingRoom?: boolean;
  kitchen?: boolean;
  loftedBeds?: boolean;        // bunked/lofted beds published for this type
  dimensionsFt?: { width: number; length: number }; // only when published
  areaSqFt?: number;           // only when published
  areaSqFtRange?: [number, number]; // only when published as a range ("approximately 880-940 square feet")
  notes?: string;              // provenance / caveats for this room type
  unverified?: boolean;        // true when occupancy/layout is NOT published for this building and the entry is a placeholder
  floorPlans: string[];        // URLs relative to the client root (downloaded published plans), may be empty
  photos: string[];            // URLs relative to the client root, e.g. "photos/dorms/dykstra-classic-triple-1.webp"
  sourceUrl: string;
}
export interface Dorm {
  id: string;                  // slug, e.g. "dykstra-hall"
  name: string;                // as published
  shortName?: string;          // everyday name, e.g. "Canyon Point" for "Sunset Village - Canyon Point (A)"
  complex?: string;            // e.g. "De Neve", "Sunset Village", "Rieber"
  housingType: DormHousingType;
  population: 'undergraduate' | 'graduate' | 'family' | 'mixed';
  onHill: boolean;             // on "the Hill" (northwest residential area) vs other university housing
  roomTypes: DormRoomType[];   // >= 1, only types actually offered in this building per UCLA Housing
  floors: number;              // residential floors (>= 1)
  floorsSource: 'ucla-housing' | 'ucla' | 'wikipedia' | 'osm' | 'estimate';
  floorsNote?: string;         // how the floor count was obtained (always set for 'estimate')
  dining: string[];            // dining halls / restaurants located in this building
  diningNearby?: string[];     // restaurants of the same complex that are NOT in this building (commons buildings), "Name (where)"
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
  locationApproximate?: boolean; // true when lat/lon is interpolated from the published address rather than a mapped building
  locationNote?: string;
  osmMatch?: { method: string; confidence: 'high' | 'medium' | 'low' }; // how osmBuildingIds were established
  floorPlans?: string[];       // building-level published floor plans, relative to client root
  notes?: string;
}
export interface DormFile { generatedAt: string; sources: string[]; dorms: Dorm[]; }

// ---------------- fun facts (world/facts.json) ----------------
// Every fact has a source URL on an allow-listed host and passed an independent verification pass.
// Built by tools/src/facts.ts from data/facts/verified/*.json; places and facts are sorted by id, every place has >= 1 fact.
export interface FactPlace {
  id: string;                  // Building.id ("way/1"), or "place/<slug>" for non-building spots (statues, steps, fountains),
                               // for a single room of a building ("place/boelter-3420") and for housing outside the zone
                               // ("place/off-campus-<Dorm.id>": the marker stands at the zone's bus stop, name ends in "(off campus)")
  name: string;
  zone: ZoneId;
  pos: XZ;                     // where the marker goes, always inside Zone.bounds: for a building its entrance pushed ~2 m
                               // outside the footprint, otherwise the spot itself (OSM position)
  buildingId?: string;         // Building.id when the place is (in) a building; always set (= id) when id is a Building.id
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

// ---------------- underground (world/tunnels.json) ----------------
// An explorable tunnel level under zone 'ucla'. UCLA's real steam/utility tunnel layout is not published, so
// everything with source 'procedural' is an IMAGINATIVE APPROXIMATION generated by tools/src/tunnels.ts (rectilinear
// trunks under the main campus axes + laterals to named buildings) and NOT the real layout. Only source 'osm'
// segments, `passages` and `culverts` are real mapped geometry (© OpenStreetMap contributors).
// The graph (nodes + segments) is connected; procedural segments are axis-aligned and only meet at nodes.
export interface TunnelNode {
  id: string;            // "tn001"...
  pos: XZ;               // zone-local metres
  y: number;             // floor level in metres, negative = below grade (0 = daylight portal of a real underpass).
                         // The floor of a segment interpolates linearly between its two end nodes.
  kind: 'junction' | 'access' | 'chamber' | 'deadend';
  buildingId?: string;   // Building.id (world/ucla.json) above / served by this node
  label?: string;        // signage, e.g. "↑ Boelter Hall", "Bruin Walk Trunk / Royce Hall lateral"
  accessKind?: 'basement-door' | 'hatch' | 'stair' | 'portal'; // kind 'access' only: basement-door = into `buildingId`
                         // (pos is just inside its footprint); hatch / stair = outdoor way up; portal = open end of an OSM underpass
  surfacePos?: XZ;       // kind 'access': where the access comes up at grade
  size?: [number, number, number]; // kind 'chamber': room width, length, height in metres (centred on pos)
  osmNodeId?: string;    // "node/123" when the node is a real OSM node (ends of source 'osm' segments)
}
export interface TunnelSegment {
  id: string;            // "ts001"... (procedural) or "ts/osm/way/123" (real)
  a: string; b: string;  // TunnelNode ids; points[0] is a's pos, the last point is b's pos
  points: XZ[];          // polyline incl. both endpoints
  length: number;        // metres
  width: number; height: number; // clear cross-section in metres
  source: 'osm' | 'procedural';
  osmId?: string;        // "way/123" (source 'osm')
  layer?: number;        // OSM layer tag (source 'osm')
  kind: 'utility' | 'pedestrian' | 'underpass' | 'service'; // utility = procedural trunk / lateral; service = procedural spur or
                         // link, or a real service-road tunnel; pedestrian / underpass = real foot / road tunnel
  role?: 'trunk' | 'lateral' | 'spur' | 'link'; // procedural only: link = imagined connection to a real OSM tunnel
  name?: string;         // OSM name, or the descriptive (fictional) trunk / lateral name
}
// Real at-grade passages through buildings (OSM tunnel=building_passage / covered=building_passage). They are
// surface breezeways, not underground, so they are NOT part of the tunnel graph; listed for covered-walkway rendering.
export interface TunnelPassage { osmId: string; name?: string; highway: string; width: number; points: XZ[]; }
// Real underground watercourses (OSM waterway=* + tunnel=yes|culvert), clipped to the zone. Not walkable, not in the graph.
export interface TunnelCulvert { osmId: string; name?: string; waterway: string; y: number; points: XZ[]; }
export interface TunnelStamp { id: string; nodeId: string; name: string; note: string; } // collectible spot; names are descriptive / fictional
export interface TunnelFile {
  generatedAt: string;
  zone: ZoneId;
  disclaimer: string;    // states plainly that procedural segments are an imaginative approximation, not the real UCLA tunnel layout
  attribution: string;   // OSM attribution for the source 'osm' parts
  nodes: TunnelNode[];
  segments: TunnelSegment[];
  passages: TunnelPassage[];
  culverts: TunnelCulvert[];
  stamps: TunnelStamp[];
}

// ---------------- terrain (world/terrain-<zone>.json + world/terrain-<zone>.bin) ----------------
// Real bare-earth ground heights from the USGS 3D Elevation Program (public domain), resampled by tools/src/terrain.ts
// onto a grid that is regular in zone-local METRES. Sample it with shared/terrain.ts (decodeTerrain -> Heightfield).
// Heights are stored at grid NODES: node (col, row) is at x = originX + col*cellSize, z = originZ + row*cellSize;
// the binary is cols*rows little-endian uint16, row-major, rows north -> south (z increasing), cols west -> east.
//   game y (metres, up) = minY + sample * scale          real elevation (metres) = game y + baseElevation
// baseElevation is the terrain elevation at Zone.spawn, so the spawn point is at y = 0 and the old flat-world
// assumptions hold near it. The grid covers Zone.bounds plus a margin; Heightfield.heightAt clamps outside it.
export interface TerrainMeta {
  zone: ZoneId;
  originX: number; originZ: number; // zone-local metres of node (0, 0) = north-west corner of the grid
  cellSize: number;      // metres between neighbouring nodes (same in x and z)
  cols: number; rows: number;
  minY: number;          // game-space y of sample value 0 (= lowest elevation in the grid - baseElevation)
  maxY: number;          // game-space y of the highest node
  scale: number;         // metres per sample unit (0.01 => 1 cm steps)
  encoding: 'u16le';
  file: string;          // URL relative to the client root, e.g. "world/terrain-ucla.bin"
  baseElevation: number; // metres above the vertical datum subtracted from every elevation (elevation at Zone.spawn)
  verticalDatum: string; // "NAVD 88"
  source: string;        // service URL + dataset the raster came from
  attribution: string;   // "Elevation: USGS 3D Elevation Program (3DEP), public domain"
}
// Where to seat each building on the terrain, precomputed from the zone file the terrain was generated against.
export interface BuildingGround {
  y: number;             // game y of the LOWEST terrain point under the footprint (outer ring vertices, points every
                         // <= cellSize along its edges, and the centroid): put the ground floor here or a little above
  yMax: number;          // game y of the HIGHEST such point (>= y): yMax - y is the plinth / skirt height needed
}
export interface TerrainFile {
  generatedAt: string;
  meta: TerrainMeta;
  buildingGround: Record<string, BuildingGround>; // one entry per Building.id in world/<zone>.json
}

// ---------------- exterior stairs (world/stairs.json) ----------------
// Every OSM highway=steps way of each zone, written by tools/src/stairs.ts from the cached raw OSM. `tags` holds
// ONLY what OSM records (whitelisted stair keys, values verbatim) — nothing is defaulted here. The client turns each
// way into a StairSpec (client/src/stairs/spec.ts), where documented defaults are applied and marked as defaulted.
export interface StairWay {
  id: string;                  // "way/123"
  zone: ZoneId;
  line: XZ[];                  // as drawn in OSM (first node first; incline=up means first -> last climbs), clipped to Zone.bounds, 0.1 m
  length: number;              // metres along `line`
  name?: string;
  tags: Record<string, string>; // OSM tags of the way kept verbatim: handrail, handrail:left|right|center|centre, step_count, width,
                               // incline, ramp, ramp:*, surface, tactile_paving, conveying, covered, level, layer, indoor, tunnel,
                               // bridge, lit, wheelchair, material, step:* (may be {})
  buildingId?: string;         // Building.id (never a part) whose footprint holds most of the line: an in-building / porch stair
  connects: [number, number];  // how many other highway ways (paths, roads, other steps) share the first / last node
  chain?: string;              // id of the first way of a run of steps ways joined end to end (flights + mapped landings), when > 1 way
}
export interface StairFile {
  generatedAt: string;
  attribution: string;
  coverage: Record<string, Record<string, number>>; // per zone: how many steps ways carry each tag key (+ "total")
  stairs: StairWay[];          // sorted by id
}

// ---------------- courtyards (world/courtyards.json) ----------------
// Built by tools/src/courtyards.ts from the zone file (Building.holes), the cached raw OSM (features inside, building
// passages, footways) and data/courtyard-overrides.json (open courts between outlines; courts OSM lacks). The client
// (client/src/courtyards) applies `cut` rings and `doors` to the in-memory zone at load and draws the ground treatment.
export type CourtyardGround = 'paving' | 'lawn';
export interface CourtyardFeature {
  osmId: string;               // "way/1" / "node/2" / "relation/3"
  kind: 'lawn' | 'paving' | 'planter' | 'fountain' | 'water' | 'seating';
  ring?: XZ[];                 // area features, clipped to nothing (may extend past the court)
  pos?: XZ;                    // point features
}
export interface CourtyardPlant { pos: XZ; species: string; common: string; tree: boolean; note: string } // UCLA campus-plants DB pin (+-10-30 m)
export interface Courtyard {
  id: string;
  zone: ZoneId;
  name?: string;
  kind: 'hole' | 'enclosed' | 'cut'; // hole = inner ring of an OSM building (Building.holes); enclosed = open ground between
                               // separate outlines; cut = court inside a single outline without an inner ring (override)
  buildingIds: string[];       // the building the hole / cut belongs to, or the outlines around an enclosed court
  ring: XZ[];                  // counter-clockwise, zone-local metres
  area: number;                // m2
  ground: CourtyardGround;     // what covers most of it: lawn when OSM lawn features cover > 50 %, else paving
  groundDefaulted: boolean;    // true when no OSM feature says what the ground is (paving assumed)
  groundApproximate?: string;  // set when an override asks for the ground to be drawn anyway (an approximation): the reason
  features: CourtyardFeature[];
  plants: CourtyardPlant[];
  passages: { osmId: string; outer: XZ; inner: XZ; buildingId: string }[]; // OSM building passages from outside into the court
  openPaths: string[];         // OSM footways reaching the court at grade without crossing a building (open courts)
  doors: { buildingId: string; pos: XZ }[]; // synthesized entrances appended to Building.entrances so the court can be
                               // reached from (and left into) the building's interior; only for courts with no passage / open path
  source: string;
  approximate?: boolean;       // the ring is not traced from OSM geometry
}
export interface CourtyardFile {
  generatedAt: string;
  attribution: string;
  courtyards: Courtyard[];     // sorted by id
}

// ---------------- passages (world/passages.json) ----------------
// Walk-through openings: OSM building passages (tunnel|covered=building_passage), covered walks inside building
// outlines (covered=arcade|colonnade|yes), and street-level underpasses under structures (override, e.g. Strathmore
// Place under Parking Structure 8). Built by tools/src/passages.ts; the client (client/src/passages) replaces each
// affected building's mass by `forms` (rendering AND collision) and draws portals + lights.
export interface PassagePiece { ring: XZ[]; holes?: XZ[][]; minHeight?: number; height?: number } // minHeight > 0: the mass above an opening; height: a lower top (the fill under a raised passage floor)
export interface PassageForm { buildingId: string; pieces: PassagePiece[] } // replaces Building footprint/holes/minHeight
/**
 * One cut through one building. `floor` (absolute game y at the centre line's first / last point, linear between) is
 * set when the passage runs ABOVE the lidar ground inside the outline (the ground under a building sags towards its
 * base: Geology's passage is at plaza level 5 m above it): the client walks and draws that floor, extended by `apron`
 * metres beyond each mouth over any dip, and the opening's soffit is floor + clearance.
 */
export interface PassageStrip { ring: XZ[]; centre: XZ[]; floor?: [number, number]; apron?: [number, number] }
export interface PassageMouth { pos: XZ; out: XZ; buildingId: string } // where the way crosses the outline; out = unit vector out of the building
export interface Passage {
  id: string;                  // first OSM way id, or "override/<slug>"
  zone: ZoneId;
  kind: 'passage' | 'arcade' | 'underpass';
  osmIds: string[];
  name?: string;
  highway: string;             // highway=* of the way
  buildingIds: string[];       // buildings cut (or the structure over an underpass)
  line: XZ[];                  // centre line of the opening
  width: number; widthSource: 'osm' | 'lanes' | 'default' | 'override';
  clearance: number; clearanceSource: 'osm' | 'default' | 'override'; // metres above the building's base
  mouths: PassageMouth[];
  strips?: PassageStrip[];     // the cut footprints (opening width) and their centre lines, inside the buildings (+1 m)
  modelled?: string[];         // buildings drawn by a landmark model: only their collision is opened
  approximate?: boolean;
  source: string;
}
export interface PassageFile {
  generatedAt: string;
  attribution: string;
  passages: Passage[];
  forms: PassageForm[];
  extraBuildings: Building[];  // synthetic structure parts (underpass decks), kind 'part', id "synthetic/<slug>"
  restoredWays: { target: 'roads' | 'paths'; line: Polyline }[]; // street-level ways the zone pipeline dropped (tunnel/layer<0)
  onStructure: string[];       // OSM bridge ways lying on an underpass deck (layer > 0): not to be rebuilt at street level by the POI layer
}

// ---------------- street furniture (world/street-furniture.json) ----------------
// Traffic control from OSM, built by tools/src/traffic.ts: signalised intersections (clusters of highway=traffic_signals
// nodes with the road approaches meeting there), crossings (highway=crossing nodes with their road's direction), stop
// and give-way signs. Bearings are unit vectors in zone x/z. Tags are kept verbatim; the client (client/src/traffic)
// places poles / heads / stripes / signs and runs the deterministic signal cycle.
export interface SignalApproach { dir: XZ; roadWidth: number; roadId: string; name?: string; inbound: boolean } // dir: from the centre outwards along the road; inbound: vehicles can drive towards the centre
export interface SignalIntersection { id: string; zone: ZoneId; center: XZ; nodes: string[]; approaches: SignalApproach[] }
export interface StreetCrossing { id: string; zone: ZoneId; pos: XZ; roadDir: XZ; roadWidth: number; roadId: string; tags: Record<string, string>; intersectionId?: string }
export interface StreetSign { id: string; zone: ZoneId; kind: 'stop' | 'give_way'; pos: XZ; faces: XZ[]; roadWidth: number; tags: Record<string, string> } // faces: directions the sign face looks (towards the drivers it addresses)
export interface StreetFurnitureFile {
  generatedAt: string;
  attribution: string;
  coverage: Record<string, Record<string, number>>; // per zone: counts of the OSM tags
  intersections: SignalIntersection[];
  crossings: StreetCrossing[];
  signs: StreetSign[];
}

// Published data files (served by the client): world/ucla.json, world/rosebowl.json, world/jrs.json (Zone),
// world/classrooms.json (ClassroomFile), world/dorms.json (DormFile), world/facts.json (FactFile),
// world/pois.json (PoiFile), world/tunnels.json (TunnelFile), photos/*.webp,
// world/terrain-ucla.json, world/terrain-rosebowl.json, world/terrain-jrs.json (TerrainFile) + the .bin height grids they name,
// world/stairs.json (StairFile, tools/src/stairs.ts), world/courtyards.json (CourtyardFile, tools/src/courtyards.ts),
// world/passages.json (PassageFile, tools/src/passages.ts), world/street-furniture.json (StreetFurnitureFile, tools/src/traffic.ts),
// world/jrs-site.json (home plate + field orientation of Jackie Robinson Stadium, written by tools/src/jrs-site.ts)

import type { S2CWeather, TraversalAnim } from './protocol-ext.ts';
import type { C2SQuest, S2CQuest } from './quests/protocol.ts';
import type { C2SSocial, S2CSocial } from './social.ts';
import type { C2SMini, S2CMini } from './minigames.ts';

// ---------------- network protocol (JSON text frames over WebSocket, path /ws) ----------------
/**
 * Live status ids a client adds to PlayerState.cos on top of its equipped quest rewards (client/src/mount/remoteSync.ts):
 * wearing the Banana Man costume (plain or the Golden Banana Suit) and riding a scooter in 40 m/s HYPER mode (underglow).
 * The server allows these beyond the 5 quest-cosmetic slots (server/src/validation.ts).
 */
export const STATUS_COS_IDS = ['banana-suit', 'banana-gold', 'hyper-glow'] as const;
export type StatusCosId = (typeof STATUS_COS_IDS)[number];

export interface PlayerState {
  id: string; name: string; color: string;
  zone: ZoneId;
  interior: string | null;   // Building.id when inside a building, else null
  room: string | null;       // Classroom.id when inside a classroom
  p: [number, number, number];
  yaw: number;
  anim: 'idle' | 'walk' | 'run' | 'bus' | TraversalAnim;
  /** Grapple anchor in zone coordinates while a line is attached (traversal), else null/absent. */
  g?: [number, number, number] | null;
  /**
   * Equipped cosmetic reward ids (shared/quests/catalog.ts COSMETIC_REWARDS; at most 5: title, trail, accessory, line colour,
   * stamp page), plus at most STATUS_COS_IDS.length live status ids on top (Banana Man costume, HYPER underglow). Display only.
   */
  cos?: string[];
  /** Riding the mini Bruin Bear: 1 + variant (shared/mount.ts); absent = on foot. Outdoors only, display only. */
  m?: number;
}
/**
 * One player's entry in a 'moves' frame: only what changes while walking. name / color come from welcome / joined,
 * cos from welcome / joined / look, zone from the frame. An absent field is null / off.
 */
export interface PlayerMove {
  id: string;
  p: [number, number, number];
  yaw: number;
  anim: PlayerState['anim'];
  /** PlayerState.interior (absent = outdoors). */
  i?: string;
  /** PlayerState.room (absent = not in a room). */
  r?: string;
  g?: [number, number, number];
  m?: number;
}
export interface GameState {
  round: number;
  targetClassroomId: string | null;   // "Class Rush": everybody races to this classroom
  endsAt: number;                     // epoch ms
  scores: Record<string, number>;     // playerId -> points
  lastWinner?: string;
}
export type C2S =
  | { t: 'join'; name: string; color: string; /** anonymous per-browser id for the play statistics (server/src/stats); never shown to anyone */ vid?: string }
  | { t: 'state'; zone: ZoneId; interior: string | null; room: string | null; p: [number, number, number]; yaw: number; anim: PlayerState['anim']; g?: [number, number, number] | null; cos?: string[]; /** riding the bear (shared/mount.ts) */ m?: number; /** this frame reports an explicit teleport (map teleport): rate limited by the server, not eligible for quest / time-trial credit */ tp?: 1 }
  | { t: 'claim'; classroomId: string }   // "I am in the target classroom"
  | { t: 'ping'; ts: number }
  | C2SQuest                              // opt-in quests / multiplayer activities (shared/quests/protocol.ts)
  | C2SSocial                             // emotes, quick-chat pings, appearance, sitting (shared/social.ts)
  | C2SMini;                              // minigame leaderboards + ghosts (shared/minigames.ts)
export type S2C =
  | { t: 'welcome'; id: string; players: PlayerState[]; game: GameState; serverTime: number }
  | { t: 'joined'; player: PlayerState }
  | { t: 'left'; id: string }
  // Movement of the players in the RECEIVER's zone, only what changed since this receiver last got it: every tick
  // (10 Hz) for players within NET_NEAR_M in the receiver's interior and room, at most every NET_FAR_MS for the rest.
  // `gone`: players no longer in the receiver's zone (moved away, or the receiver did).
  | { t: 'moves'; zone: ZoneId; players: PlayerMove[]; gone?: string[] }
  | { t: 'look'; id: string; cos?: string[] }        // a player's equipped cosmetics changed (everybody, any zone)
  | { t: 'roster'; players: { id: string; zone: ZoneId }[] } // everybody's zone, sent when somebody changes zone (joins carry zones in welcome / joined)
  | { t: 'game'; game: GameState; event?: 'round-start' | 'round-won' | 'round-timeout' }
  | { t: 'pong'; ts: number; serverTime: number }
  | { t: 'error'; message: string }
  | S2CWeather                            // live weather, on join and on change (shared/protocol-ext.ts)
  | S2CQuest                              // opt-in quests / multiplayer activities (shared/quests/protocol.ts)
  | S2CSocial                             // emotes, quick-chat pings, appearance, sitting (shared/social.ts)
  | S2CMini;                              // minigame leaderboards + ghosts (shared/minigames.ts)

export const SERVER_PORT = 8787;
export const WS_PATH = '/ws';
/** 'moves' interest radius (m, horizontal): within it, in the same interior and room, movement goes out every tick. */
export const NET_NEAR_M = 150;
/** Everybody else in the zone (far away, another building or room) is sent at most this often. */
export const NET_FAR_MS = 1000;
/** True when b's movement reaches a at the full tick rate (same zone assumed: 'moves' frames are per zone). */
export function netNear(a: Pick<PlayerState, 'interior' | 'room' | 'p'>, b: Pick<PlayerState, 'interior' | 'room' | 'p'>): boolean {
  if ((a.interior ?? null) !== (b.interior ?? null) || (a.room ?? null) !== (b.room ?? null)) return false;
  const dx = a.p[0] - b.p[0], dz = a.p[2] - b.p[2];
  return dx * dx + dz * dz <= NET_NEAR_M * NET_NEAR_M;
}
