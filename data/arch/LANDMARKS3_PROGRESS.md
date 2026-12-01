# feature/blender-landmarks-3 progress log (resume notes)

Owner request: "Luskin Conference Center, parking structures, and bike centers also need work too."
Assets: luskin_conference_center; parking generator tools/blender/buildings/_parking.py + one spec per structure;
bike prop kit + client/public/world/bike.json.

## Resume after a container restart
1. `apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends blender python3-numpy && npm run setup`
2. OSM raw data: data/raw/osm/t1..t9.osm (gitignored) = api.openstreetmap.org/api/0.6/map over the 3x3 tiles of
   the ucla.json bounds (lon -118.4560..-118.4370, lat 34.0600..34.0790); parsed inventory -> data/raw/osm/inventory.json.
3. Helpers (scratchpad, recreate if lost): barch = arch with a 2-slot flock semaphore; wget2s = 1 req / 2 s fetch; gitlock = flock'd git.

## Status
- [x] luskin_conference_center DONE: critique fixed in c116f30 (33,185 tris, 1.49 MB, check ok)
- [x] parking: 7 structures exported; P8 critique fixed (a297a23); all re-exported with the new precast colour
- [x] bike kit + bike.json done (5a1fc5b)
- [x] critiques done: Luskin, Parking 8
- [x] npm test + build green; batch reports sent to coordinator + integration sessions
