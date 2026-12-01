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
- [ ] inventory.json / notes.json
- [ ] _parking.py generator
- [ ] specs + builds + exports
