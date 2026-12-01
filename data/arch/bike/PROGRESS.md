# Bike facilities — progress log (resume here)

Owner session: bike scenery (inventory, prop kit, placement). Files owned:
data/arch/bike/*, tools/blender/buildings/_bikekit.py, _bike_placement.py, _bike_review.py,
_bike_export.sh, tools/blender/buildings/bike_*.py, client/public/models/props/bike/*,
client/public/world/bike.json

## Done
- [x] OSM extraction (osm_bike.json, 116 features) + inventory.json / inventory.md / notes.json
- [x] web research: newsroom.ucla.edu (6 articles); transportation/recreation/bikelink unreachable
- [x] props (12 GLBs): rack_u, rack_wave, rack_two_tier, shelter, lockers, repair_stand,
      share_dock, share_kiosk, scooter_corral, bicycle_red/blue/black — all <= 1.5k tris, Draco, AO 512
- [x] review rounds: per-prop fit/cam renders; _bike_review.py demo scene (round 2: share-dock bikes
      moved to the access side, two-tier hoops -> chocks, galvanised lightened, frame tubes thickened);
      real placements via BIKE_REVIEW_AT=x,z,r (round 3)
- [x] placement script + client/public/world/bike.json (105 items)
- [x] npx vitest run client/tests/landmarks.test.ts: 10/10 pass (no prop manifests left)

## Rebuild
  python3 tools/blender/buildings/_bike_placement.py [--extract]
  ARCH=<barch wrapper> tools/blender/buildings/_bike_export.sh rack_u ...   (from repo root)
