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
- [x] luskin_conference_center built+exported (78fdee2); critique running -> data/arch/luskin_conference_center/critique.md, then fixes
- [~] _parking.py generator + specs (agent running; log data/arch/parking/PROGRESS.md)
- [x] bike kit + bike.json done (5a1fc5b)
- [ ] critiques: Luskin + ONE parking structure only (owner policy 05:26: one round, 5 diffs, fixed; max 3 build rounds per asset; run tools/blender/check_assets.py after every export)
- [ ] npm test / build, report to coordinator session_01DKpsxenDWJrj6qFTaynaF8 AND integration session session_01DKpsxdSvczpWcweAeBAPja (branch integration)
