# UCLA floors: hard-surface materials, where they go, and the outdoor stairs

This folder builds three things for the game:

| Output | What it is | Built by |
|---|---|---|
| `client/public/textures/floors/` | 22 seamless PBR tiles + `manifest.json` (~14 MB) | `textures.py` |
| `client/public/world/ucla.floors.json` + `.webp` | 0.5 m material + angle map of every paved area | `placement.py` |
| `client/public/world/ucla.stairs.json` | 240 outdoor stairs (353 flights) fitted to the lidar | `stairs.py` |

What UCLA actually uses, and the sources for it, are in `data/floors/RESEARCH.md`. Review sheets are
in `data/floors/review/`:
- `materials_sheet.jpg`: every material as a 4 × 4 m swatch plus a 40 m strip, under the game sun.
- `places_sheet.jpg`: eight places top-down at 2.5 cm/px, aerial against laid materials.

The scripts need Python 3.10+ with numpy, scipy, pillow (with webp), and laspy[lazrs] + pyproj for
the stairs grid, plus Blender 4.x for the review renders.

```sh
python tools/floors/textures.py                       # all materials (~40 s); or list ids
python tools/floors/textures.py --check               # seam scores recorded at build time
PROCGEN_DATA=<data/procgen> python tools/floors/placement.py [--debug DIR]
python tools/floors/stairs_dtm.py --laz <3DEP tiles> --out <cache>/dtm05.npz
PROCGEN_DATA=<data/procgen> python tools/floors/stairs.py --dtm <cache>/dtm05.npz [--review DIR]
python tools/floors/review.py                         # Blender renders + both sheets (~1 min)
```

`PROCGEN_DATA` is the `data/procgen` folder that `tools/blender/procgen` makes. It holds
`ortho/naip_2024.npy` + `.json`, `ortho/ground_intensity.npy` and `campus_dsm.npz`. These are large
and stay out of git; the procedural-campus-test checkout has them.

## Materials (`textures.py`, `texlib.py`)

Every map is periodic by construction, so the tiles have no seams:
- **Noise** is white noise filtered in the Fourier domain.
- **Unit pavers** come from a lattice (the bond's repeat vectors). The tile is a whole number of
  repeats, which `texlib.check_period` verifies; running bond, herringbone, stack and random ashlar
  (greedy packing on a wrapping grid) are all built this way.
- **Stones and grit** are placed in the tile and rasterised with wrap-around.
- **Blurs and derivatives** wrap.

Each material function returns:
- linear albedo;
- height in real metres, from which the normal map and cavity AO are derived;
- roughness.

`textures.py` records a seam score per material in the manifest: the difference across the wrap
edge divided by the largest interior line difference. A score ≤ 1 means the edge looks like any
joint; > 1.3 counts as a seam. All 22 materials score ≤ 1.19. The score is measured on the raw arrays
because lossy webp's 4:2:0 chroma blurs interior joints more than edge ones.

**Repetition and moiré:** `review.py`'s 40 m grazing strip is the check. Low-frequency mottling is
kept small on purpose, so a repeat is hard to see and the aerial supplies the large-scale variation.

### Files and conventions (also in `manifest.json` → `conventions`)

- **Files:** `<id>_albedo.webp` (sRGB), `_normal.webp`, `_rough.webp`, `_ao.webp` (all linear data).
- **Tile:** `tile` is metres per repeat, square; uv = world metres / tile. Pattern sizes are real:
  - bricks are 4 in or Norman modules;
  - the banded tile is exactly one 8 ft 4 in band module;
  - concrete tiles are 2 × 2 scored panels.
- **Normals:** tangent space, OpenGL / three.js convention: +X = +u, +Y = +v = image up (three.js
  flips Y on upload).
- **Encoding:** normals are lossy webp q90, about 4–5° mean error, a quarter the size of lossless.
- **Roughness:** stored in all channels; three.js reads G. AO is read from R.
- **Colour:** albedo carries the material's own colour and pattern. To match the aerial, tint by
  `albedo * aerialLinear / meanAlbedoLinear`. The pattern comes from the tile, the overall colour
  from the aerial. `preview_place.py` does exactly this, blurring the aerial over ~2 m.
- **Direction:**
  - Broom streaks on `concrete_walk`/`_sidewalk` run along u, so lay v along the walk (the placement
    angle does that).
  - Stair nosing grooves run along u.
  - On walls, image up = up the wall.

### Material list

Mean albedo is linear RGB.

| id | tile (m) | px | mean albedo (lin) | rough | for |
|---|---|---|---|---|---|
| concrete_banded | 2.540 | 1536 | 0.435 0.335 0.227 | 0.87 | the UCLA standard walk: Miami Buff concrete, 12 in rowlock brick bands, mitred medallions |
| concrete_banded_small | 1.930 | 1024 | 0.433 0.325 0.221 | 0.87 | same with 5 ft 4 in fields (Hill) |
| concrete_walk | 3.048 | 1024 | 0.476 0.400 0.270 | 0.89 | Miami Buff broom concrete, 5 ft scoring (campus default) |
| concrete_sidewalk | 3.048 | 1024 | 0.390 0.370 0.332 | 0.89 | grey uncoloured sidewalk |
| concrete_plaza | 3.658 | 1024 | 0.437 0.405 0.350 | 0.90 | plain light concrete, 6 ft saw-cut |
| concrete_paver | 2.438 | 1024 | 0.474 0.409 0.290 | 0.86 | precast 12 × 12 in pavers |
| exposed_aggregate | 1.524 | 1024 | 0.313 0.281 0.232 | 0.84 | pebble concrete (Sculpture Garden paths) |
| stone_ashlar | 3.658 | 1024 | 0.465 0.405 0.353 | 0.80 | random ashlar slabs (Court of Sciences north) |
| brick_running | 1.829 | 1024 | 0.346 0.144 0.100 | 0.83 | UCLA Blend Norman brick, running bond |
| brick_rowlock | 0.914 | 512 | 0.349 0.154 0.111 | 0.84 | bands and edging as geometry |
| brick_historic | 2.032 | 1024 | 0.240 0.118 0.084 | 0.84 | 1929 brick (Janss treads, Powell steps) |
| brick_herringbone | 2.032 | 1024 | 0.249 0.124 0.089 | 0.84 | 1929 brick herringbone (Royce arcade) |
| paver_maroon | 2.032 | 1024 | 0.200 0.086 0.077 | 0.86 | Bruin Plaza / Ackerman pavers |
| decomposed_granite | 2.000 | 1024 | 0.458 0.335 0.202 | 0.96 | stabilised DG |
| asphalt_road | 2.000 | 1024 | 0.104 0.100 0.091 | 0.91 | roads |
| asphalt_parking | 2.000 | 1024 | 0.138 0.130 0.117 | 0.92 | lots, service yards |
| stair_tread_concrete | 1.000 | 512 | 0.485 0.407 0.275 | 0.88 | concrete treads |
| stair_riser_concrete | 1.000 | 512 | 0.445 0.376 0.258 | 0.72 | concrete risers, curb faces |
| stair_nosing_concrete | 0.500 | 256 | 0.090 0.084 0.075 | 0.95 | abrasive nosing strip |
| cast_stone | 1.000 | 512 | 0.539 0.457 0.290 | 0.86 | cheek walls, caps (Janss) |
| wall_concrete | 2.438 | 1024 | 0.413 0.367 0.272 | 0.80 | concrete cheek and retaining walls |
| wall_brick | 1.829 | 1024 | 0.361 0.177 0.129 | 0.84 | UCLA Blend wall brick, 1/3 bond |

`manifest.json` holds the exact current values, including unit and joint sizes.

## Placement (`placement.py`, `features.py`, `places.json`)

### Output

`ucla.floors.webp` is a lossless RGB image on the NAIP grid: the ground image's rectangle
(x0 −1209, z0 −987, 1956 × 2304 m) in **0.5 m** cells, 3912 × 4608, with row 0 at z0. A 1 m grid would
lose Bruin Plaza's 1–1.5 m bands.

| Channel | Contents |
|---|---|
| R | Index into `legend` in `ucla.floors.json`; 0 = not a hard surface |
| G | Pattern angle θ = G / 256 × 180° |
| B | Unused |

The texture coordinates for a cell are:

```
u = ( x cos θ − z sin θ) / tile
v = (−x sin θ − z cos θ) / tile
```

This lays the texture's v axis along the walk or road. `preview_place.py` is the reference
implementation, including the tangent frame for the normal map.

### How each cell is decided

1. **Hard surface.** A cell counts as paved when any of these holds:
   - The lidar shows open ground (DSM − DTM < 2 m), NAIP NDVI is below 0.12, and the cell either
     has paving-like lidar intensity (< 50.5k) or is bright in the photo. Dry lawn is dark (lum ~113)
     with high intensity (~54k).
   - It lies inside an OSM road, path, parking or plaza buffer and is not clearly vegetated.
   - It is under canopy, has intensity < 47k, and is within 3 m of other paving.

   Some cells are never paved, and some only conditionally:
   - Never: buildings, water, pitches, tracks and sand.
   - Only along OSM ways or inside a named place: OSM grass areas, such as the Intramural Field and
     the golf course. The Court of Sciences is mapped as grass, which is why named places override.
   - Specks smaller than 4 m² are dropped.
2. **Colour class** on sunlit cells, from NAIP hue with rg = (R−G)/sum and gb = (G−B)/sum:

   | Class | Test |
   |---|---|
   | red (brick, maroon pavers) | rg > 0.028 and rg > gb |
   | buff (Miami Buff) | rg + gb > 0.04 and gb > 0.02 |
   | asphalt | neutral, lum < 140, lidar intensity < 40k (asphalt ~35k, concrete 45–49k) |
   | dg | tan, on an OSM `path`/`track` |
   | grey | everything else |

   A 3 × 3 majority filter follows. Shaded cells take the nearest class within 6 m. Failing that,
   they become grey near streets and buff elsewhere.
3. **Default materials.**
   - red → `brick_running`
   - buff → `concrete_walk`
   - grey → `concrete_sidewalk`, or `concrete_plaza` where the paving is over ~10 m wide
   - dg → `decomposed_granite`
   - asphalt → `asphalt_road` within OSM roads (+2 m), otherwise `asphalt_parking`
4. **Named places.** `places.json` remaps classes inside a box or OSM area, with the source and
   confidence for each. For example, the core campus gets buff → `concrete_banded` and
   red → `brick_historic`, and Bruin Plaza gets red → `paver_maroon`.
5. **Angle.**
   - On walks and roads up to 5 m wide: the direction of the nearest OSM segment within 6 m.
   - Elsewhere: the nearest building edge, so plazas keep the campus grid instead of turning with
     every crossing path.

### Coverage

The paved area in the 1956 × 2304 m rectangle is about 1.20 km². That includes:
- 0.35 km² of roads;
- 0.13 km² of parking and service asphalt;
- 0.28 km² of buff and 0.32 km² of grey concrete walks.

Paving that couldn't be identified gets the default for its colour class. A few kinds of cell are
missed:
- Paving under dense canopy away from OSM ways.
- Narrow walks in deep building shadow, where OSM is missing or narrower than the walk.
- Roofed areas (arcades, loggias), which are inside building footprints.

## Stairs (`stairs.py`, `stairs_dtm.py`)

`ucla.stairs.json` lists every outdoor flight we could find, in the game frame (x east, z south;
y = NAVD88 elevation − h0, h0 = 118.68, the same as the terrain). The inputs are:
- OSM `highway=steps` (`ucla.json`, plus the tags in `data/floors/osm_steps_tags.json`, ODbL);
- a 0.5 m bare-earth grid from the USGS 3DEP 2023 lidar ground returns (`stairs_dtm.py`);
- NAIP 2024 NDVI, to tell paving from vegetation;
- the 1 m lidar surface model, to find low walls.

### Method

1. **Chaining.** OSM steps ways are joined into stairs through shared ends and through connecting
   footways of 22 m or less. OSM draws Janss Steps as steps–walk–steps–walk–steps. Groups that branch
   stay separate.
2. **Profiles.** Each stair is sampled every 0.25 m along its line, averaging ±0.5 m sideways, and
   extended 4 m past both ends.
   - Runs steeper than a 0.2 slope are flights.
   - The bottom and top of each flight come from a walk / flight / walk piecewise-linear fit with
     free breakpoints.
   - Jumps steeper than 45° are walls and are ignored.
3. **Landings.** The gaps between flights are landings, with their own rise and grade. A landing that
   rises 0.3 m or more at a grade over 4 % gets `possibleSteps` (31 landings). The lidar can't tell a
   sloped landing from widely spaced steps.
4. **Step counts.**
   - Count = round(rise / 0.14 m), riser = rise / count, run = length / (count − 1).
   - The 0.14 m riser is the median of 18 OSM flights tagged with `step_count` (interquartile range
     0.131–0.150 m).
   - The lidar can't resolve single steps: it has about 6 ground points per m². A staircase fit on
     the raw points at Janss Steps found no periodic signal.
   - Where an OSM `step_count` is consistent with the measured rise, or `RESEARCH.md` gives counts
     (the `PLACES` table in `stairs.py`), those counts are used instead.
5. **Width and position.** Measured from cross-sections every 0.5 m. The stair is the band whose
   slope along the flight is at least half the flight's, that isn't vegetation and isn't inside a
   building. The flight is shifted sideways onto that band.
6. **Sides** (left/right walking up). The ground 0.9 m outside the band is compared with the stair:

   | Finding | `sides` value |
   |---|---|
   | Higher | `retaining` |
   | Lower | `drop` |
   | A building footprint | `building` |
   | A 0.3–1.5 m non-vegetation object | `wall` |
   | Otherwise | `none` |

   `cheekWalls` is the set of sides that are `retaining` or `wall`.
7. **Rails.** From OSM `handrail` or `RESEARCH.md`. Otherwise both sides are inferred (California
   code requires them for 2+ risers), with `intermediate: "likely"` on flights wider than 6 m.
8. **Two heights at every end.**
   - `bottomY`/`topY` come from the 0.5 m lidar grid.
   - `terrainBottomY`/`terrainTopY` come from the game's 3 m terrain, which the generated stair has
     to meet.
   - The median difference is 0.14 m. 51 stairs differ by more than 0.75 m (smoothing on steep
     ground, building pads, decks), and each has a note.

### Counts

- 295 OSM ways were chained into 263 stairs.
- **Kept:** 240 stairs, 353 flights, 3,133 steps. Confidence is high for 145, medium for 11 and low
  for 84.
- **Dropped:** 23, listed with reasons in `dropped` (13 show no rise in the lidar, 10 are indoors).
- **Candidates:** 17 lidar-only detections sit in `candidates`, not `stairs`. They are mostly road-cut
  banks and lot edges.

### Uncertainties

- 56 stairs have lidar cover below 30 % (under roofs or canopy, on decks). Their heights are
  interpolated and they are marked `low`.
- Some flights come out with runs under 0.25 m or over 1.2 m. These are flagged; a wall merged into
  the flight, or flights the lidar merged together, can cause them.
- Materials are sourced for Janss Steps only; the rest are inferred or default.
- `materials.landing` is null (use the floor map) except at Janss.
- Ids (`st001`…) change between runs, so use the `osm` way ids as the stable key.
