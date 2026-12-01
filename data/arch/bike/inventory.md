# UCLA bike facilities: inventory, prop kit, placement

Generated data: `osm_bike.json` (OSM extract), `inventory.json` (per feature + counts),
`client/public/world/bike.json` (placement), all by `tools/blender/buildings/_bike_placement.py`.
Sources and facts from UCLA pages: `notes.json`.

## OSM inventory (116 features, all inside the ucla.json bounds)

| category (OSM) | features | with capacity | capacity tagged | covered | placed |
|---|---:|---:|---:|---:|---:|
| bicycle_parking=stands | 49 | 47 | 1065 | 0 | 49 |
| bicycle_parking=stands, covered=yes | 5 | 5 | 72 | 5 | 4 |
| bicycle_parking (no type) | 27 | 3 | 28 | 0 | 27 |
| bicycle_parking (no type), covered=yes | 2 | 2 | 30 | 2 | 1 |
| bicycle_parking=lockers | 6 | 5 | 36 | 0 | 5 |
| bicycle_parking=rack | 2 | 1 | 20 | 0 | 2 |
| bicycle_parking=wall_loops | 1 | 1 | 26 | 0 | 1 |
| bicycle_parking=safe_loops | 1 | 1 | 8 | 0 | 1 |
| **bicycle_parking total** (89 nodes + 4 areas) | **93** | 65 | **1285** | **7** | 90 |
| bicycle_repair_station | 8 | - | - | - | 8 |
| bicycle_rental, Metro Bike Share | 6 | 6 | 96 docks | 0 | 6 |
| bicycle_rental, Bruin Bike Share / Bike Share Connect | 2 | 0 | - | - | 0 |
| escooter_rental | 1 | - | - | - | 1 |
| shop=bicycle (UCLA Bike Shop; Sunryde) | 2 | - | - | - | 0 |
| bike counters (monitoring:bicycle) | 2 | - | - | - | 0 |
| office with bike services (UCLA Transportation) | 1 | - | - | - | 0 |
| motorcycle_parking (area) | 1 | - | - | - | 0 |

- Tagged OSM bike parking capacity (1,285 spaces at 65 of 93 features) is well below what UCLA
  reports: "over 3,500 free bike parking spaces, plus BikeLink lockers and Bikeep racks"
  (Newsroom, Nov 2023); "more than 3,000 spaces" (UCLA Magazine, 2019). OSM is incomplete; 28
  features have no capacity (the placement uses defaults, below).
- Lockers: five BikeLink banks (Powell Library 8, Schoenberg 8, School of Medicine 8, Parking
  Structure 7: 6, Parking Structure 5 Level 1: 6), matching "a smart bike locker system ... at five
  strategic campus locations" (2019), plus one untagged locker node inside Parking Structure 2.
- Secure rooms / cages: none mapped in OSM (no `bicycle_parking=building/shed`); UCLA pages mention
  lockers and Bikeep smart racks only. Bikeep racks are not distinguished in OSM.
- Bike-share: Metro Bike Share stations (OSM: Weyburn 12, Glendon 10, Broxton & Weyburn 16, Gateway
  Plaza 19, an unnamed 19 and an unnamed 20). The two Bruin Bike Share / Bike Share Connect nodes are
  leftovers of the 2017 smart-bike system (130 bikes, 18 hubs) that Metro Bike Share has since joined
  on campus (Newsroom 2023); they are inventoried, not placed (current status not verified).
- **UCLA Bike Shop**: "located at the northwest corner of the John Wooden Center" (Newsroom 2025,
  2026). OSM: `node/2467158070` (shop=bicycle, also rental and DIY) inside the building way
  "Wooden West" (way/422876656) in ucla.json. It is a shop inside an existing building, not a
  distinct mapped structure, so there is no frontage model. A repair station (`node/10717937030`)
  stands at the same building and is placed just outside its wall.
- Not placed as indoor: the covered stands inside the School of Dentistry footprint (20) and the
  locker + covered parking nodes deep inside Parking 2 (4 + unknown).

## Prop kit (`client/public/models/props/bike/*.glb`)

Authored at the origin, base at y = 0, footprint centred, access side +Y (Blender north = game -z).
Plain colour materials + a 512 px AO map; Draco-compressed.

| model | spec | triangles | GLB | what |
|---|---|---:|---:|---|
| rack_u | bike_rack_u.py | 324 | 10.9 KB | inverted-U, galvanised, 2 bikes |
| rack_wave | bike_rack_wave.py | 908 | 23.9 KB | 5-loop wave, 2.6 m, 5 bikes |
| rack_two_tier | bike_rack_two_tier.py | 376 | 20.6 KB | 1.9 m two-tier section, 8 bikes |
| shelter | bike_shelter.py | 196 | 14.4 KB | 6 x 2.8 m cantilever, metal roof |
| lockers | bike_lockers.py | 280 | 16.7 KB | bank of 4 lockers |
| repair_stand | bike_repair_stand.py | 332 | 22.0 KB | blue post, hanging arms, tools, floor pump |
| share_dock | bike_share_dock.py | 1494 | 45.6 KB | 6 docks, 4 docked share bikes |
| share_kiosk | bike_share_kiosk.py | 78 | 11.6 KB | kiosk pillar + solar panel |
| scooter_corral | bike_scooter_corral.py | 1146 | 38.9 KB | painted box + 3 e-scooters |
| bicycle_red / _blue | bike_bicycle_*.py | 724 | 28.8 KB | parked 700c bike |
| bicycle_black | bike_bicycle_black.py | 788 | 30.6 KB | same, with fenders |

The spoke discs (`ucla_bk_spokes`) are alpha-blended (glTF BLEND, 0.28).

## bike.json and what the game must do

`models` maps a model name to its URL; each of the 105 `items` is one OSM feature with `id`, `type`,
`capacity` (+ `capacityEstimated`), `covered`, `pos` [x, z], `heading`, `pathBearing`, `pathDist`,
`units`, `bikes`, `osmTags`, optional `shift` / `arrangement` / `droppedUnits` /
`movedOutOfBuilding`, and `parts`: `[model, x, z, heading]` for every instance (racks, shelters,
kiosks, parked bikes). The game should:

1. Load the 12 GLBs once (Draco loader) and draw each model as an InstancedMesh (one per model and
   primitive), from all `parts` of all items.
2. Per instance: position (x, terrainHeightAt(x, z), z) and `rotation.y = -heading * PI / 180`
   (heading = compass bearing the prop's +Y / access side faces). They are free-standing scenery,
   not landmarks: no manifests, no colliders required (optionally small box colliders for racks).
3. Material `ucla_bk_spokes` needs `transparent` + `depthWrite = false` (already alpha BLEND in the
   GLB). Bikes are scenery only.

Summary (current build): items rack_u 77, repair_stand 8, share_dock 6, shelter 5, lockers 5,
rack_wave 3, scooter_corral 1. Instances: rack_u 658, rack_wave 10, shelter 8, lockers 10,
repair_stand 8, share_dock 19, share_kiosk 6, scooter_corral 1, bicycles 528 (red 171, blue 195,
black 162). Placed capacity 1,511 (includes defaults for features without capacity).

### Placement rules
- stands / no type / safe_loops -> rack_u (2 bikes per rack); covered=yes -> shelter(s) (6 racks =
  12 bikes per 6 m shelter) with rack_u under them; rack / wall_loops -> rack_wave (5 per rack);
  two-tier -> rack_two_tier (8; none mapped yet); lockers -> lockers (4 per bank); repair station ->
  repair_stand; Metro Bike Share -> share_dock sections (6 docks) + one share_kiosk; escooter_rental
  -> scooter_corral.
- units = ceil(capacity / per-unit); missing capacity -> stands 4, lockers 4, docks 12, rack 10;
  an area without capacity -> racks along its longest edge (1 m pitch), rows across its width.
- Units stand in rows along local X (rack_u 1.0 m, wave 3.2 m, lockers 3.1 m, docks 4.5 m apart; at
  most 12 / 4 / 4 / 4 per row); extra rows stack away from the path, 3.0 m apart. The OSM point is
  the block centre.
- heading: +Y faces the nearest point of the nearest ucla.json path or road (40 m search), so rows
  run along the walk. A block overlapping that path is pushed back (<= 4 m, `shift`; 32 items).
- If units fall inside a building footprint: try rows twice / half as long, then the block turned
  90 / 270 / 180 degrees; keep the arrangement with fewest units inside; drop units still inside
  (`droppedUnits`); a covered row that runs into a building keeps only its racks (the building's
  overhang is the cover). A point inside a footprint is moved out if within 2.5 m of the wall,
  otherwise treated as indoor and not placed.
- Parked bikes: each slot of rack_u / rack_wave (incl. under shelters) is occupied when
  sha1(feature id, unit, slot) < 0.40; colour from the same hash. At a U-rack the +X-side bike faces
  +Y and the -X-side bike faces -Y (so neighbours' bars do not clash), 0.22 m off the hoop.

## Not verified
- Rack types and exact counts on the ground (OSM only; no site photos used); the colour of UCLA's
  repair stands; whether Bruin Bike Share still runs; whether Bikeep smart racks are among the
  mapped stands; positions/headings of rows (derived from the nearest path, not surveyed).
- transportation.ucla.edu, recreation.ucla.edu and bikelink.org could not be reached from here.
