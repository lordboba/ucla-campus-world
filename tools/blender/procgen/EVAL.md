# Does the game look like UCLA? (review rubric)

Each sheet is **[real | game]**:
- `*__sv_*` / Mapillary ids: a real street-level photo (left) and the game rendered from the same
  camera (right).
- `tile_*`: the 2024 NAIP aerial (left) and the game straight down (right), 160 m square, north up.

Score each sheet **0-100 = how closely the game matches the real place**, as the sum of:

| part | points | what to judge |
|---|---|---|
| layout | 35 | positions, sizes and shapes of buildings, roads, walks, plazas, lawns, trees, stairs |
| ground | 25 | walks/plazas/lawns/beds: crisp straight edges where real ones are straight, right widths, right materials (concrete, brick, asphalt, lawn, mulch), no blobs, fuzz or stray patches |
| buildings | 25 | massing, height, roof shape, wall material and colour, windows, entrances |
| overall | 15 | would someone who knows UCLA recognise this exact spot |

Anchors: 90+ = nearly the same in layout and materials; 80 = clearly the same place, minor
differences; 60 = recognisable but with clear errors; 40 = rough likeness; 20 = barely.

Ignore: sun direction, time of day, shadows' direction, sky, weather, people, cars, photo blur,
exact tree species, the game's stylised look (low-poly trees, simple windows) as long as the
shapes and materials are right. If the real photo is blocked (a truck, a hedge), judge what is
visible and say so.

For every sheet list the concrete problems you see, each with:
- `category`: one of `paths`, `paving`, `lawn`, `planting`, `ground-other`, `terrain`, `stairs`,
  `buildings`, `trees`, `roads`, `water`, `other`
- `where`: where in the image / which building or walk
- `problem`: what is wrong, specifically ("walk is 2x too narrow", "brick patches inside concrete
  walk", "lawn edge wavy where the real one is straight", "building is grey, real one is red brick")
- `fix`: a short hint
- `severity`: 3 = dominates the view, 2 = clearly visible, 1 = minor
