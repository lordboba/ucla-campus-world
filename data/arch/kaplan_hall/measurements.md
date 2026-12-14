# Kaplan Hall (Renee and David Kaplan Hall, formerly the Humanities Building): measurements

OSM `way/422876575`, OSM height 20 m. Built in 1929 (Allison & Allison), renovated in 2017. It speaks the same campus Romanesque
but a different dialect from Powell and Haines: **flat roof behind a crenellated parapet** (no tile roofs),
a **cream-stone crenellated entrance tower** in the middle of the east front, a smaller crenellated tower at the
NE corner of the north front, two tiers of giant arches on the east, and much more carved stone (inscription panels,
spandrel reliefs, a corbelled balcony).
Game coordinates: x = east, z = south (north is −z), metres. The kit's Blender XY is (x, −z).

## Sources
- 8 compare frames in `refs/` (poses in `refs/poses.json`) and 6 level measurement frames in `measure/`, made with
  a local Street View capture tool (the capture tools were removed from the repository). The east frames date from 2021 to 2025 (after the renovation). The north frames are a mix of 2011 and 2021.
- West and south: every pano is blocked by large trees (`NW_corner`, `E_south`). Those elevations are
  **inferred** (low confidence).
- **Grade:** the east front stands about 3.7 m above Charles E. Young Dr: a 20-riser brick stair runs up to the entrance and
  the basement shows above grade. The north front's grade (Dickson Plaza lawn) is about 2.1 m above the plaza walk. Ground-floor
  sills sit 2.1 m above grade on both fronts, so a single building grade works. The game ground is flat, so the
  east stair will be shortened (see below). Heights are above building grade, ±0.3 m.

## Footprint (counter-clockwise, from `arch footprint "Kaplan Hall"`)
| # | from (x, z) → to (x, z) | faces | length | what it is |
|---|---|---|---|---|
| 0–7 | (262.6, −14.6) … (274.9, −14.9) | S | 0.3–6.5 | SE corner: small jogs (service door / stair, entrances at z −13.6…−14.6) |
| 8 | (274.9, −14.9) → (274.7, −51.1) | E | 36.2 | **east front, south half** |
| 9,10 | (274.7, −51.1) → (275.2, −51.4) → (274.7, −60.6) | SE, E | 0.6, 9.2 | **entrance tower** (projects ≈ 0.5 m), entrance at z −56.2 |
| 11 | (274.7, −60.6) → (274.5, −99.5) | E | 38.9 | **east front, north half** |
| 12,13 | (274.5, −99.5) → (268.2, −99.5) → (268.2, −99.9) | N, E | 6.3, 0.4 | north front, east end (set back 0.4 m) |
| 14 | (268.2, −99.9) → (234.6, −99.8) | N | 33.6 | **north front on Dickson Plaza**. NE tower at x 261–268, entrance at x 265 |
| 15 | (234.6, −99.8) → (234.6, −92.4) | W | 7.4 | west side, north end |
| 16–18 | (234.6, −92.4) → (231.8, −92.4) → (231.7, −84.8) → (234.5, −84.8) | N, W, S | 2.8, 7.6, 2.8 | projecting bay on the west (stair) |
| 19 | (234.5, −84.8) → (234.4, −79.4) | W | 5.4 | |
| 20–22 | (234.4, −79.4) → (251.5, −79.3) → (251.5, −74.1) → (237.5, −74.2) | S, W, N | 17.1, 5.2, 14.0 | **light-well slot** cut into the west side (an open court, 5.2 m wide and 17 m deep) |
| 23 | (237.5, −74.2) → (237.4, −59.3) | W | 14.9 | west side |
| 24–28 | (237.4, −59.3) … (237.6, −55.0) | N…S | 1.2–2.3 | **rounded/polygonal bay** (west entrance at z −53.2…−60.3) |
| 29 | (237.6, −55.0) → (237.7, −33.5) | W | 21.5 | west side |
| 30,31 | (237.7, −33.5) → (235.4, −33.5) → (235.5, −2.7) | N, W | 2.3, 30.8 | west side, south wing (steps out 2.3 m) |
| 32 | (235.5, −2.7) → (258.8, −2.7) | S | 23.3 | **south front** |
| 33,34 | (258.8, −2.7) → (258.7, −14.6) → (262.6, −14.6) | E, S | 11.9, 3.9 | SE wing inner corner |

Roof: **flat** everywhere, behind a parapet. The entrance tower and NE tower rise above it.

## Registers (above grade): east front, from M_E (level, 20.6 m away) and E_center
| register | z (m) | notes |
|---|---|---|
| basement, cream stone with windows | 0 – 1.9 | basement windows ≈ 0.4–1.1 |
| ground-floor windows, rect | 2.1 – 4.6 | stone-banded wall (cream stone with **pink** brick courses) |
| carved spandrel panel band (reliefs under the arched pairs) | 4.75 – 6.3 | **NEW** |
| lower tier of giant arches | crown 9.7 | arched pair (bifora) with colonnette, medallion at ≈ 9.0 |
| lower arched windows | 6.3 – 8.45 | |
| stone string course | 10.7 | |
| upper tier of giant arches | crown 14.8 | arched pairs 10.9 – 12.9, carved band in the tympanum |
| frieze: zig-zag / chevron band + small arched corbels | 15.7 – 17.0 | **NEW** zig-zag |
| parapet, brick with stone coping | 17.0 – 17.6 | |
| **merlons** (crenellation) | 17.6 – 18.25 | ≈ 1.6 m merlons, ≈ 0.6 m crenels (12 across 20 m) |
| **entrance tower** (cream stone, pink courses) | to 19.3 (crenel) / 20.3 (merlon top); the south turret strip reaches 21.3 | corbel-arch band ≈ 17.4 – 18.5 |
| east portal | arch crown 9.9, door head 3.8 (landing) | deep stone archivolt with carved band, inscription panel ≈ 4.8–6.3, triple arched window (6.5–8.6) under the arch, two heraldic shields, lamps either side |
| tower upper stage | triple arched window (10.8–12.9) under an arch (crown ≈ 14.5) with banded voussoirs; flat window strips at the tower edges | |

North front (from M_N, 10 m away, and N_far): ground rect pairs 2.1 – 4.2, carved panel band 4.2 – 5.6,
arched pairs 5.9 – 7.8 with colonnettes running the full height from the base to the springing (≈ 7.5), giant arch crown
9.4 with medallion 8.7, course 10.2, **top floor rect pairs** 10.5 – 12.0, frieze, parapet top ≈ 17.0 (plain coping on the
main wall, merlons on the NE tower only).
NE tower: x 261–268, merlon top ≈ 18.3. North entrance door 0–3.3 with a stair; **a corbelled stone balcony** at 4.7–6.9 over the
door; arched window over it with a **chequered stone/brick tympanum**.

## Bays and rhythm
- **East front:** giant-arch bays about 5.0 m apart. #8 has 7 bays (about 1 m end margins); the tower is 9.2 m (one bay);
  #11 has 8 bays. Each bay has 1 rect window pair at the ground floor, a carved panel pair, an arched pair under the lower giant arch,
  and an arched pair under the upper giant arch.
- **Entrance tower (#10):** symmetrical. Portal in the centre with landing and stair. Small paired arched window either side
  at 6.5–8.6, a lattice (diamond grille) window panel on the north side, crenellated top.
- **North front (#14):** NE tower (7 m) plus 5 giant-arch bays of about 4.9 m to the west.
- **West / south / court walls:** inferred as brick with stone courses, rect windows in pairs about every 4 m, the same frieze and
  crenellated parapet.

## Opening types
rect windows (paired, steel); arched pairs with colonnettes (bifora); triple arched window (triforium); round-arched
portal with deep archivolt; lattice grille panel; basement windows; north doorway with balcony.

## Elements, mapped to the kit / Powell vocabulary
| element | kit / Powell | status |
|---|---|---|
| stone string courses | `Course` | match |
| arched windows with voussoirs | `Win(kind='arch', hood=True)` | match |
| rect windows with sills | `Win(kind='rect', sill=True)` | match |
| medallions | `Medallions` | match |
| banded wall (here cream stone with pink courses, the inverse of Powell's brick with stone courses) | `banded` material | **NEW material variant** (`stone_banded`) |
| flat roof | `flat_roof` | match |
| parapet with stone coping | `Parapet` | match |
| **crenellated parapet (merlons and crenels)** | none | **NEW** |
| **square crenellated tower rising from the facade** (no cap, no belvedere) | `square_tower` has a cap and slab | **NEW** variant (crenellated top) |
| **two tiers of giant arches**, each over a bifora with colonnette | none (same as Haines) | **NEW** (shared with Haines) |
| **full-height colonnettes** running up the giant-arch bays | `column` | partial (place by hand) |
| **carved spandrel panels / inscription panel** | `Ornament` (a flat band) | **NEW** (relief panels) |
| **zig-zag / chevron frieze** | none | **NEW** (shared with Haines) |
| **deep stone archivolt portal** (stepped orders) | Powell's portal is hand-written | **NEW** (reusable portal) |
| triple arched window (triforium) | Powell's `trip` windows + columns | match (hand-placed) |
| **corbelled stone balcony** | none | **NEW** |
| **chequered tympanum** | none | **NEW** (texture-level, low priority) |
| **lattice / diamond grille panel** | none | **NEW** (low priority) |
| **light-well slot / rounded bay on the west** | footprint handles it; `wrap` covers the edges | match via `wrap` |
| grand entrance stair with handrails | `stair` | match (shortened: flat game ground) |
