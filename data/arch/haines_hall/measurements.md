# Haines Hall: measurements

OSM `way/422876570`, OSM height 21.3 m (that's the gable apex). The building dates from 1929 (Allison & Allison) and is Lombard Romanesque like Powell.
Game coordinates: x = east, z = south (north is −z), metres. The kit's Blender XY is (x, −z).

## Sources
- Street View, reprojected to exact poses with a local capture tool (the capture tools were removed from the repository) (pano metadata gives lat/lon and the
  pano's own heading, tilt and roll). There are 13 compare frames in `refs/` (poses in `refs/poses.json`) and 7 level
  (pitch 0) measurement frames in `measure/`. Pano dates run 2011–2024.
- Heights come from metric measurement on those frames. A level frame plus the OSM wall line gives (u, z) for any pixel.
  Eye height is 2.7 m above the walk, calibrated on pedestrians (head/feet rows). **Building grade is
  about 1.15 m above the east walk and about 1.2 m above the Dickson Plaza walk** (lawns and hedges rise to the plinth).
  All heights below are above building grade. Expect ±0.3 m.

## Footprint (`client/public/world/ucla.json`), counter-clockwise from the kit's `arch footprint`
E-plan: a north–south spine (x 251–271) with full-width south and north wings that project 2.8–3.3 m past
the spine on the east and run 16 m west. A one-storey block with a porch sits in the middle of the west side.

| # | from (x, z) → to (x, z) | faces | length | what it is |
|---|---|---|---|---|
| 0 | (273.9, −165.9) → (274.0, −183.8) | E | 17.9 | **S wing east gable end** |
| 1 | (274.0, −183.8) → (271.2, −183.8) | N | 2.8 | return of the S wing |
| 2 | (271.2, −183.8) → (270.9, −233.2) | E | 49.4 | **main east front (spine)**, entrance at z −208.4 |
| 3 | (270.9, −233.2) → (274.2, −233.3) | S | 3.3 | return of the N wing |
| 4 | (274.2, −233.3) → (274.1, −250.9) | E | 17.6 | **N wing east gable end** |
| 5,6 | (274.1, −250.9) → (270.9, −250.9) → (270.9, −253.9) | N, E | 3.2, 3.0 | NE corner notch (exterior basement stair) |
| 7 | (270.9, −253.9) → (238.7, −253.7) | N | 32.2 | **north front**: two-storey loggia |
| 8,9 | (238.7, −253.7) → (238.7, −250.9) → (235.4, −250.8) | W, N | 2.8, 3.3 | NW corner notch |
| 10 | (235.4, −250.8) → (235.5, −233.0) | W | 17.8 | **N wing west gable end** |
| 11 | (235.5, −233.0) → (251.3, −233.1) | S | 15.8 | N wing, south side (court) |
| 12 | (251.3, −233.1) → (251.3, −217.8) | W | 15.3 | spine, west wall (north court) |
| 13,14 | (251.3, −217.8) → (248.9, −217.8) → (248.9, −219.1) | N, E | 2.4, 1.3 | jog |
| 15 | (248.9, −219.1) → (233.6, −219.0) | N | 15.3 | west block, north side |
| 16 | (233.6, −219.0) → (230.9, −213.9) | NW | 5.8 | porch, chamfered side |
| 17 | (230.9, −213.9) → (227.7, −213.8) | N | 3.2 | porch return |
| 18 | (227.7, −213.8) → (227.8, −202.5) | W | 11.3 | **west porch: three arches** |
| 19 | (227.8, −202.5) → (231.0, −202.6) | S | 3.2 | porch return |
| 20 | (231.0, −202.6) → (233.6, −197.4) | SW | 5.8 | porch, chamfered side |
| 21 | (233.6, −197.4) → (249.0, −197.4) | S | 15.4 | west block, south side |
| 22,23 | (249.0, −197.4) → (249.0, −205.4) → (251.3, −205.4) | E, S | 8.0, 2.3 | jog |
| 24 | (251.3, −205.4) → (251.4, −183.6) | W | 21.8 | spine, west wall (south court) |
| 25 | (251.4, −183.6) → (235.0, −183.6) | N | 16.4 | S wing, north side (court) |
| 26 | (235.0, −183.6) → (235.1, −165.8) | W | 17.8 | **S wing west gable end** |
| 27 | (235.1, −165.8) → (273.9, −165.9) | S | 38.8 | **south front on Dickson Plaza**, entrance near x 259.4 |

Roofs: S wing and N wing have **east–west ridges** (gables at #0/#26 and #4/#10). The spine has a north–south
ridge between them. The central west block (x 228–251, z −197…−219) is **one storey with a flat roof**.
Mission tile throughout.

## Registers (heights above grade)
Measured on the spine's east front (M_E_mid) and the S wing (M_S_west, SE_corner, M_E_south). The two
agree within 0.2 m, so one elevation serves the whole three-storey block.

| register | z (m) | notes |
|---|---|---|
| plinth, cream stone, rusticated | 0 – 1.9 | basement windows ≈ 0.5–1.5. On the N side the ground falls about 1.5 m and the basement shows |
| diamond panel band (stone lozenges in brick) | 2.1 – 2.8 | under each ground-floor window |
| **banded zone** (brick with cream stone courses about every 0.45 m) | 1.9 – 6.6 | stronger and taller banding than Powell's |
| ground-floor windows, rect, paired | 2.95 – 4.75 | stone sill and lintel |
| **giant relieving arches** (banded voussoirs), each over 2 bays | spring ≈ 5.7, crown 8.8 (bays), 10.55 (entrance) | spanning the 2nd floor |
| 2nd-floor windows, arched, in pairs under each giant arch (bifora) | 6.6 – 8.6 | colonnette between, **medallion** in the tympanum at ≈ 8.9 |
| corbelled string course | ≈ 11.1 | |
| top-floor windows | 11.3 – 13.7 arched (wings) / 11.35 – 13.15 rect triplets (spine) | |
| arched corbel table | 14.2 – 15.2 | like Powell's |
| frieze: zig-zag + diamond brick band | 15.2 – 15.6 | |
| stone cornice top / eave | 15.8 / ≈ 15.9 | |
| gable apex (wing ends) | ≈ 20.1 (photo) / 21.3 (OSM) | pitch ≈ 0.45 (24°) |
| rose window (oculus with tracery) in gables | centre ≈ 16.3, r ≈ 0.7 | |
| raking corbel arches along the gables | | as on Powell's gables |
| west porch block | parapet top 6.3, frieze 5.2 – 6.2, arches crown 4.3, spring 3.0 | 3 arches on 2 columns with cushion capitals, stone quoins at the piers |
| east entrance | landing ≈ 0.9 (5 risers), door head 5.15, pediment top 7.95 | stone aedicule (pilasters + pediment) inside a giant arch with banded voussoirs, crown 10.55, medallion 8.9 |

## Bays and rhythm
- **East front, spine (#2, 49.4 m):** 11 bays of about 4.5 m. The centre bay is the entrance (aedicule + giant arch + medallion,
  with small paired windows either side above the door). Other bays: paired rect ground windows; a giant arch over each bay with paired
  arched windows; top floor rect windows (triplet at the centre bay, single/paired elsewhere).
- **Wing east gable ends (#0, #4, ≈ 17.8 m):** 3 bays. Ground: rect windows. 2nd floor: 2 giant arches with arched pairs.
  Top: 3 arched windows. Gable: rose window and raking corbel table. The N one has a deep ground-floor loggia with a column.
- **South front (#27, 38.8 m):** 7 giant-arch bays (≈ 5.2 m), each with 2 rect ground windows, 2 arched 2nd-floor windows
  and 2 arched top windows. The entrance sits under the 5th arch from the west (u ≈ 24.3 m): a stone-framed doorway with carved
  jambs, 5 steps and cheek walls.
- **West gable ends (#26, #10, 17.8 m):** 4 bays: rect ground, arched 2nd floor in giant arches, arched top floor, rose window.
- **North front (#7, 32.2 m):** 6 bays. **Two-storey recessed loggia**: banded piers with columns at the ground floor and arched
  openings with iron balcony rails on the 2nd floor. Top floor has small arched windows. The basement is exposed (stone, windows).
- **Court walls (#11, #12, #15, #21, #24, #25):** plain brick with the same courses and cornice, and simple rect windows.
- **West porch (#18, 11.3 m):** 3 round arches (≈ 2.4 m span) on 2 columns, end piers with stone quoins, recessed doors,
  zig-zag frieze, flat stone-coped parapet. Chamfered sides (#16, #20) carry the same frieze.

## Opening types
rect sash windows with stone sill and lintel; arched windows with brick and stone voussoirs; arched pairs (bifora) under a
giant relieving arch; rect triplets; basement windows; rose window; stone-framed doors (aedicule E, carved frame S);
porch arches; loggia openings with balcony railings.

## Elements, mapped to the kit / Powell vocabulary
| element | kit / Powell | status |
|---|---|---|
| banded brick + stone base | `Wall(..., 'banded')` | match, but taller (to 6.6 m) and the banding runs through the window zone |
| rusticated stone plinth | `Wall(..., 'stone')` + `corner_pier`-style rustication | partial |
| stone string course | `Course` | match |
| arched windows with alternating voussoirs | `Win(kind='arch', hood=True)` | match |
| rect windows with sills | `Win(kind='rect', sill=True)` | match |
| arched corbel table + stone cornice | `Cornice` | match |
| medallions | `Medallions` (Powell's stars) | match (round medallion instead of a star) |
| gable end with raking corbels | `Gable` | match |
| rose window | `Oculus` + Powell's tracery code | match |
| tile gable roofs | `gable_roof` | match. Junctions between the wing and spine ridges need valleys (kit update) |
| corner piers | `corner_pier` | match (wing corners) |
| **giant relieving arch over 2 bays, with bifora + tympanum medallion** | none | **NEW** |
| **diamond / lozenge stone panel band under windows** | `Ornament` is a flat terracotta band | **NEW** (as relief) |
| **zig-zag + diamond brick frieze** under the cornice | none | **NEW** |
| **two-storey recessed loggia with balcony railings** (north front) | none (Powell has no loggia) | **NEW** |
| **one-storey arched porch on columns with cushion capitals** (west) | `colonnade` (close) | **NEW** as a composite (porch block + arches + frieze + coping) |
| **classical door aedicule** (pilasters + pediment) inside a giant arch | Powell's portal is hand-written in the spec | **NEW** (reusable entrance) |
| **carved stone door frame** (south) | none | **NEW** |
| flat roof + stone-coped parapet (west block) | `flat_roof` + `Parapet` | match |
| entrance steps with cheek walls | `stair` | match |
| hedges and lawns | `hedge` | match |
