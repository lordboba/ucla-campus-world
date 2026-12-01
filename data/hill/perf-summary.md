# Hill life — performance before / after

All browser numbers are software WebGL (SwiftShader, headless Chromium, 640x400, pixel ratio 1), so frame times are
noisy, especially when another browser shares the CPU; renderer.info counts and node timings are deterministic.
Raw data: perf-baseline.json (before, de50fe6), perf-after-realism.json, perf-chunk-before/after.json, perf-dining.json.
Re-run: `npx vite-node scripts/dorm-gen-bench.ts` and `node e2e/hill-perf.cjs --serve` / `node e2e/dining-perf.cjs --serve` (client/).

| What | Before | After | Change that did it |
|---|---|---|---|
| buildDormFloor, phone, per floor (node, mean / p90) | 65.7 / 111.8 ms | 17.2 / 21.4 ms | merged furniture baked into preallocated typed arrays |
| buildDormFloor, laptop, per floor (mean / p90) | 29.4 / 39.4 ms | 19.9 / 26.2 ms | same |
| generateDormBuilding, all 55 buildings (sum of mins) | 505 ms | 616 ms | realism: 168k -> 257k items (furniture placer 2x faster, byte-identical) |
| Phone corridor (dykstra), draw calls / triangles drawn | 20 / 89k | 24 / 54k | realism (fewer, truer pieces) + merged furniture split in 14 m x-bands (frustum culling) |
| Phone lobby (dykstra), triangles drawn | 85k | 31k | same |
| Phone corridor frame (dykstra, mean) | 41 ms | 41 ms (no contention) / 74 vs 76 ms in the A/B under CPU contention | -- |
| Enter a dorm, sync part (dykstra, cold) | 191 ms | 103-163 ms | -- (noise; the exterior on integration is 3x heavier, which dominates "until frames") |
| Dorm enter/leave x12, geometries / textures | -- | flat after the first visit (525/141 dykstra, 450/80 hitch) | disposal on exit |
| Dining venue (phone): calls / triangles / frame | n/a (no venues) | 6 / 9.5k-33k / 17-19 ms | new module |
| Dining enter until 2 frames | n/a | 290-420 ms (+350 ms once for the lazy chunk) | lazy chunk, 58 KB |
| Dining x30 enter/leave (via Rieber Hall foyer) | n/a | +0 geometries, +0 textures, +0.6 MB heap | disposal on exit |

Not done (measured, judged not worth it):
- Code-splitting the dorm module: 78 KB min / 28.5 KB gzip of a 2.39 MB main chunk (3.3 %), and it needs the
  integration file client/src/interior/dormProvider.ts to become async. Dining IS split (58 KB chunk).
- Lazy furnishing per floor: whole-building generation is 10 ms median / 20 ms p90 and cached per building.
