# Parking structures: resume log

Owner session: parking generator (tools/blender/buildings/_parking.py + parking_*.py specs, data/arch/parking/*).

## Findings so far
- Raw OSM parsed to scratch pickle (scratchpad/pk/osm.pkl, from data/raw/osm/t*.osm).
- LiDAR roof heights per structure: data/procgen/massing/parking_*.json (parts z = roof above ground median = terrain base).
  OSM/LA-County `height` of P8 (21.8), P2 (27.1), P9 (33.5) is light poles / CNSI, not the decks.
- Strathmore Place tunnel (way/24783494 WB, way/495918958 EB, sidewalk way/810515187, all tunnel=yes layer=-1)
  runs x -331.2..-200.6, game z 238..257, just north of Parking 8 (way/422876617, footprint z 261..344).
- Parking 7 is under the Intramural Field (Commons photo "7 PARKING", OSM node 566556395); Parking 4 under Wilson Plaza
  (UCLA Newsroom 2014-08-11). Parking 5 outline (way/30724960) is the Anderson School complex (wikidata Q123456335).
- way/422876529 = probably Parking Structure 18 (Le Conte, between Doris Stein and Geffen; Newsroom).
- transportation.ucla.edu: blocked (curl 000).

## Status
- [x] inventory.json (merge_inventory.py) / inventory_osm.json (build_inventory.py) / refs/notes.json
- [x] _parking.py generator (3 rounds on P8 + P2)
- [x] exported + draco + check_assets ok: parking_1, 2, 3, 8, 9, dd, rc
- Not modelled (reasons in inventory.json): Parking E, way/422876529 (PS 18?), Westwood Village garages, P32, Courtside, P5, P4/P7 (underground), pavilions.
- Export command: scratchpad exp.sh -> barch build ... --export --ao-size 2048 --ao-samples 48; node tools/blender/draco_glb.cjs; python3 tools/blender/check_assets.py <slugs>
- Known game issue: footprint colliders use ucla.json heights (P8 21.8, P2 27.1, P9 33.5, P1 21.3, P3 14.6, DD 10, RC 8)
  which are above the real LiDAR roofs, so the roof walk records only work once those heights are lowered to the roof heights.
- Critique round (data/arch/parking/critique_parking_8.md) applied to parking_8: enclosed tunnel (Garage.tunnel), turf lid,
  NE core, covered ramp slot, roof markings, warmer pcon (generator default; other GLBs not re-exported). check_assets ok.
