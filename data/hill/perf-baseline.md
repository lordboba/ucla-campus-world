# Dorm interior performance baseline

Commit measured: `de50fe6b66c460b8458c8e4bf5b36178576dbc12` (feature/hill-life, HEAD "hill-life: progress log"), 2026-12-01.
Browser numbers: **software WebGL (SwiftShader)**, headless Chromium 158.0.8127.36, viewport 640x400, pixel ratio 1, `?q=<preset>&aa=0&res=1`. Full data: perf-baseline.json.

## CPU (node, `client/scripts/dorm-gen-bench.ts`)

generateDormBuilding, 55 buildings of 47 in-zone dorms (footprint hints as in game, min of 5):

| metric | value |
|---|---|
| all buildings (sum of per-building min) | 487.55 ms (one full pass: min 522.88, median 653.58 ms) |
| per building median / p90 / max | 7.634 / 16.349 / 38.419 ms (max: gayley-heights (way/1100753653)) |
| totals | 331 floors, 19060 rooms, 6540 units, 167242 furniture, 19064 doors |
| max in one building | 17 floors, 1202 rooms, 10714 furniture |

buildDormFloor (headless three.js, every floor of every building; no canvas atlas, no GPU):

| preset | floors | total ms | per floor mean / median / p90 / max ms | draw calls mean / max | triangles mean / max |
|---|---|---|---|---|---|
| phone | 331 | 23955 | 72.4 / 68.6 / 119.3 / 187.1 | 4 / 4 | 80718 / 104814 |
| laptop | 331 | 10478 | 31.7 / 28.1 / 41.3 / 133.3 | 12.7 / 22 | 84042 / 109202 |

Phone builds are ~2.5x slower than laptop (one merged furniture mesh instead of instancing).

## Browser (`client/e2e/hill-perf.cjs`) — software WebGL (SwiftShader)

### phone preset (shadows 0, post false); page load 10860 ms

Outdoors at spawn: frame 119.0 ms mean (8.4 fps), 188 calls, 115278 tris; baseline heap 46.9 MB, 388 geometries / 65 textures / 41 programs.

| metric | dykstra-hall | rieber-terrace | hitch-suites |
|---|---|---|---|
| floors / rooms on floor 1 | 10 / 42 | 9 / 46 | 3 / 47 |
| enter: sync / to 2 frames ms | 191 / 566 (cold) | 129 / 464 | 86 / 376 |
| re-enter: sync / to 2 frames ms | 113 / 520 | 106 / 435 | 60 / 399 |
| lobby: calls / tris | 4 / 84986 | 4 / 62532 | 4 / 69970 |
| lobby frame mean / p95 ms | 33.2 / 40.2 | 27.3 / 32.3 | 29.1 / 33.6 |
| corridor (floor 2): calls / tris | 20 / 88988 | 20 / 92142 | 21 / 87092 |
| corridor frame mean / p95 ms | 41.0 / 49.2 | 39.2 / 48.3 | 43.1 / 53.1 |
| walk floor 2 (rooms visited): frame mean / p95 ms | (16) 37.2 / 50.9 | (16) 33.1 / 48.8 | (16) 34.4 / 47.9 |
| enterRoom other floor: sync / to 2 frames ms (mean) | 81 / 246 | 55 / 200 | 49 / 198 |
| floor change (setFloor): sync / to 2 frames ms (mean, max) | 61 / 225 (250) | 56 / 208 (236) | 54 / 202 (202) |
| heap inside after GC MB | 50.5 | 53 | 52.3 |
| geometries / textures / programs inside | 458 / 88 / 52 | 494 / 106 / 50 | 505 / 112 / 51 |

30 enter/leave cycles of dykstra-hall (round trip 710 ms mean): vs baseline before the first dorm: heap +4.4 MB, geometries +134, textures +70, programs +8; vs just before the cycles (after the 3 dorms were visited): heap +0.4 MB, geometries +10, textures +8, programs +0.

### laptop preset (shadows 1, post true); page load 26051 ms

Outdoors at spawn: frame 563.6 ms mean (1.8 fps), 367 calls, 571786 tris; baseline heap 55.9 MB, 587 geometries / 85 textures / 69 programs.

| metric | dykstra-hall | rieber-terrace | hitch-suites |
|---|---|---|---|
| floors / rooms on floor 1 | 10 / 42 | 9 / 46 | 3 / 47 |
| enter: sync / to 2 frames ms | 110 / 1118 (cold) | 102 / 1246 | 68 / 1766 |
| re-enter: sync / to 2 frames ms | 42 / 1592 | 85 / 1474 | 66 / 1420 |
| lobby: calls / tris | 27 / 88008 | 22 / 53732 | 23 / 73470 |
| lobby frame mean / p95 ms | 78.4 / 97.8 | 68.4 / 75.0 | 74.4 / 95.3 |
| corridor (floor 2): calls / tris | 43 / 91998 | 44 / 96058 | 45 / 90736 |
| corridor frame mean / p95 ms | 111.5 / 125.4 | 97.6 / 106.6 | 99.6 / 120.6 |
| walk floor 2 (rooms visited): frame mean / p95 ms | (16) 93.1 / 114.1 | (16) 90.3 / 114.6 | (16) 96.7 / 131.7 |
| enterRoom other floor: sync / to 2 frames ms (mean) | 30 / 292 | 29 / 274 | 41 / 290 |
| floor change (setFloor): sync / to 2 frames ms (mean, max) | 22 / 276 (319) | 21 / 268 (284) | 15 / 265 (265) |
| heap inside after GC MB | 60.3 | 63 | 62.2 |
| geometries / textures / programs inside | 805 / 121 / 88 | 874 / 132 / 86 | 876 / 138 / 88 |

30 enter/leave cycles of dykstra-hall (round trip 2438 ms mean): vs baseline before the first dorm: heap +5.1 MB, geometries +302, textures +92, programs +18; vs just before the cycles (after the 3 dorms were visited): heap +0.6 MB, geometries +16, textures +24, programs +4.

## Bundle (client/dist, vite build)

| chunk | bytes | gzip | brotli | initial | dorms code |
|---|---|---|---|---|---|
| assets/index-YBuOMJgy.js | 2390440 | 801550 | 650725 | yes | yes |
| assets/rose_bowl-DmEezc9M.js | 1106248 | 144841 | 98531 |  |  |
| assets/index-sSCC-W62.css | 32430 | 7060 | 6320 | yes |  |
| assets/fixtures-CbLOUf97.js | 1903 | 1049 | 922 |  |  |

Initial JS: 2390440 B (801550 B gzip). The dorms module is in the main entry chunk (assets/index-YBuOMJgy.js), not code-split.

## Noise

Repeat phone run (same build): corridor frame mean dykstra-hall 37.7 ms (run 1: 41.0), rieber-terrace 40.8 ms (run 1: 39.2), hitch-suites 55.8 ms (run 1: 43.1); enter dykstra-hall 493 ms (run 1: 566), rieber-terrace 467 ms (run 1: 464), hitch-suites 356 ms (run 1: 376). Counters and the cycle deltas were identical.

## Re-run

```
cd client && npx vite-node scripts/dorm-gen-bench.ts --json > /tmp/dorm-gen-bench.json
cd client && npm run build && NODE_PATH=/opt/node-tools/node_modules node e2e/hill-perf.cjs --serve --port=8797 --label <x> --out ../data/hill/perf-run.json
```
Options: `--presets=phone,laptop --dorms=a,b,c --cycles=30 --viewport=640x400 --res=1 --stand=3000 --walk=16 --quick`; without `--serve` it uses an already running server at BASE (default http://127.0.0.1:8787). Laptop preset run takes ~4 min, phone ~1.5 min.
