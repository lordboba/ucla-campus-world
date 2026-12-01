# UCLA outdoor hard surfaces: paving and stairs

This is the research behind the floor library (`client/public/textures/floors/`), the placement map
(`client/public/world/ucla.floors.json`) and the stairs file (`client/public/world/ucla.stairs.json`).

Labels used below:
- **Sourced:** a document says it.
- **Inferred:** read from a photo or drawing, or estimated.

No Google Street View, Google Maps or Google Earth imagery was used. Two pages of the Landscape Plan
contain Google imagery (p. 84, segment 3, top photo; p. 93 aerial), and they were left out.

## 0. The campus hardscape standard (sourced)

UCLA publishes its own hardscape standard, so most modern campus walks follow a spec rather than
anyone's guess. Two documents cover it:

- **UCLA Architectural Guidelines, May 2023, pp. 1.01–1.03.** It is in
  `03_ARCHITECTURAL_STANDARDS_AND_GUIDELINES.zip` on the
  [UCLA Campus Standards page](https://www.capitalprograms.ucla.edu/Contracts/UCLACampusStandards).
- **Hardscape standard details HSK-01 to HSK-16 and landscape details LSK.** They are dated 2002, with
  revisions to 2010, and are in `04_EQUIP_FURN_HARDS_IRRIG_AND_LANDS_STANDARDS.zip`. They are indexed
  in the [Campus Standards Matrix (Jan 2022)](https://www.capitalprograms.ucla.edu/file/pdf/UCLA_Campus_Standards_Matrix_JAN_2022.pdf).
- Both are © The Regents. They are used here for reference only and are not copied into the repo.

The note on HSK-02, 03 and 08–12 reads:

> "Brick/conc. paving is UCLA Blend 'Norman' brick set on edge, ruffle texture typ. Scored
> poured-in-place conc (Miami Buff by Davis Color) broom finish."

### Brick (Guidelines p. 1.01)

- **Product:** the "UCLA 4-Color Blend" by Pacific Clay Products.
- **Mix:** Imperial Peach 40 %, #190 24 %, Rose Tan 20 % and #590 Light 16 %, with #590 Dark as the accent.
- **Texture:** ruffle on all exposed faces.
- **Size:** Norman, 11½ × 3½ × 2³⁄₁₆ in.
- **Walls:** the same blend is specified for building walls, laid in running bond with a 4 in offset.
  The mortar is Spec Mix #437 Type S, with slightly concave tooled joints. So the campus walls and the
  paving use the same brick.

### Concrete (p. 1.02)

- Davis Colors "Miami Buff" integral colour with a broom finish.
- A light exposed-aggregate finish uses Grace Top-Cast sand-blast-grade retarder.

### Paving types (p. 1.03)

1. Single band with small medallions, laid as a header course. Brick lies flat, framing precast
   concrete pavers, as on the walk north of Marion Anderson Hall.
2. Single band with small medallions, laid as a rowlock course. Brick is set on edge in broom-finished
   scored concrete, as on the walk east of the Luskin Center.
3. Double bands with large medallions, laid as rowlock courses. Example: the stepped walk north of
   Engineering V and VI.

### Geometry from the details

- **Bands (HSK-02, HSK-03):** 12 in wide to the joint centrelines. Each band is one row of 11½ in
  bricks set on edge and laid across the band, with ¼ in joints.
- **Small medallion (HSK-02):** 12 × 12 in, at each band crossing. Four mitred pieces ("Pacific Clay
  UCLA Blend #160") surround an Imperial Peach centre.
- **Large medallion (HSK-03):** 24 × 24 in, built of concentric mitred frames around an 8 in Imperial
  Peach paver. It is used where double bands cross.
- **"Brick banding example: North of Royce" (HSK-11):** fields 7′-4″ between bands, split into equal
  halves (3′-8″). Other fields are 5′-4″ (halves of 2′-8″). Edges have double bands.
- **"Radial" (HSK-12):** 8′-4″ panels with score lines every 1′-8″, and brick bench walls with precast caps.
- **Joints (HSK-08 to HSK-10):** ½ in control joints with self-levelling sealant between brick and
  concrete. The brick is 3½ in deep on a 2 in setting bed over a 6 in slab.
- **Ramps (HSK-01):** swirl finish on sloped concrete, broom finish on flat concrete, and ¾ in grooves
  at the top.
- **Curbs:**
  - HSK-15: 6 in face, steel-trowelled sides, broom-finished top.
  - HSK-05: integral curb and gutter, 5 in face, 18 in gutter, "not colored".
  - HSK-04: rolled curb, 1′-5½″, used where banded paving meets asphalt.
- **Decomposed granite (LSK-11):** 6 in of polymer-stabilised DG, crowned ¼ in per foot, with a 2×6
  redwood-colour composite edge.
- **Asphalt paths (LSK-14/15)** and **Grasscrete (HSK-07)** also have details.
- **Tactile warning domes (p. 5.03):** yellow on new work; terracotta or grey where matching existing.

### Colours

All of these are inferred and approximate (sRGB). They were sampled from printed swatch photos.

| Unit | Swatch colour |
|---|---|
| Imperial Peach | #CA6F54 |
| #190 | #9E7D6F |
| Rose Tan | #C6846F |
| #590 Light | #B36B52 |
| Weighted blend | ≈ #BB7660 |

- Weathered paving brick in the sun reads about #A86A55 to #9E7B71.
- Miami Buff concrete in the sun reads about #D2C5A8 to #E8E0D4.
- 1929-era brick, such as Janss Steps and the Royce arcade, reads darker: about #8E5A48 and #8A5444.

## 1. Places

### Bruin Walk

- **History (sourced):** the walk was asphalt until 1983. It was rebuilt with "interlocking stone
  pavers, steps, handicapped-accessible ramps" and reopened in June 1984
  ([UCLA Magazine, 2013](https://newsroom.ucla.edu/magazine/bruin-walk)).
- **Segments (sourced):** the [Landscape Plan 2022](https://www.capitalprograms.ucla.edu/file/pdf/UCLA_Landscape_Plan_220902.pdf),
  pp. 83–84, maps the walk in segments.
  - **Segment 1** (west, toward the Hill): "43 feet wide concrete walk with retaining walls and
    guardrails on both sides", at about 9 % slope.
  - **Segments 2–3** (Pauley to Bruin Plaza): "Bricks", described as special paving.
- **Pauley segment (inferred):** buff concrete panels with scored joints, crossed by single and
  multi-row brick bands, with medallions at the crossings. This matches standard types 2 and 3. Photos:
  [PauleyPavilionExterior.jpg](https://commons.wikimedia.org/wiki/File:PauleyPavilionExterior.jpg)
  (CC BY-SA 3.0) and the plan's non-Google photos.

### Royce Quad, Dickson Court, and the walks around Royce and Powell

- **The quad itself (sourced):** Royce Quad is lawn
  ([Daily Bruin](https://dailybruin.com/2016/01/25/the-quad-explained-does-ucla-even-have-one/)).
  Dickson Court is the pair of sunken lawns either side of the arroyo bridge road.
- **The walks (sourced):** HSK-11 is titled "North of Royce", so the walks are Miami Buff broom
  concrete in 7′-4″ and 5′-4″ fields, with 12 in rowlock bands, double bands at the edges, and small
  medallions.
- **Powell front walk (inferred):** pale concrete squares in a grid of single bands
  ([photo, public domain](https://commons.wikimedia.org/wiki/File:Powell_Library,_UCLA_(front_view).jpg)).
- **Royce arcade floor (inferred):** red-brown brick in herringbone with light grey mortar, and buff
  cast-stone thresholds ([CC BY 2.0](https://commons.wikimedia.org/wiki/File:Royce_Hall,_exterior_walkway.jpg)).
- **Dickson bridge road (inferred):** grey asphalt or concrete with low curbs
  ([CC BY-SA 3.0](https://commons.wikimedia.org/wiki/File:Dickson_Plaza_facing_west.jpg)).
- **In the NAIP 2024 aerial:** the band grid can be seen at 0.5 m on the plaza at the top of Janss
  Steps and on the quad walks.

### Janss Steps paving and Wilson Plaza

- **Janss landings and the walk at the base (inferred):** buff concrete rectangles of about 2:1, framed
  by 12 in bands laid across. Each crossing has a small mitred medallion with a dark centre, which
  matches HSK-02. Raised buff cast-stone curbs edge the walk
  ([Janss_Steps.jpg](https://commons.wikimedia.org/wiki/File:Janss_Steps.jpg), CC BY 2.0).
- **Wilson Plaza (inferred):** the east–west axis walk is buff panels of about 5 × 3 ft in single and
  double bands, and a circular node has brick rings
  ([UCLA-Wilson_Plaza.jpg](https://commons.wikimedia.org/wiki/File:UCLA-Wilson_Plaza.jpg), CC BY-SA 2.0).

### Bruin Plaza and the Ackerman frontage

- **Sourced:** the bear statue was installed in 1984 ([UCLA 100](https://100.ucla.edu/timeline/the-bruin-statue-is-installed)).
  The Landscape Plan maps the plaza as "Bricks".
- **Inferred:** dark red/maroon unit pavers, consistent with the 1984 "interlocking stone pavers",
  in fields divided by broad buff concrete bands in a radial/diagonal layout
  ([Ackerman_Union,_UCLA_Store.jpg](https://commons.wikimedia.org/wiki/File:Ackerman_Union,_UCLA_Store.jpg),
  CC BY 3.0, 2006).
- **NAIP 2024:** the aerial shows the same star of maroon fields inside buff bands, so the layout
  still exists. The placement map reproduces it at 0.5 m.
- **Uncertain:** the paver bond. Herringbone is assumed.

### Kerckhoff and Ackerman

- **Kerckhoff (inferred):** the lawn-side walk is plain grey concrete
  ([Kerckhoff_Hall.JPG](https://commons.wikimedia.org/wiki/File:Kerckhoff_Hall.JPG), CC BY-SA 3.0).
- **Kerckhoff Coffee patio:** no source was found. The map gives it what the aerial shows.

### Court of Sciences

- **North (sourced):** "massive paving area" (Landscape Plan pp. 91–92).
  - **Inferred from the p. 91 photo:** large rectangular slabs of about 2–4 ft in random ashlar,
    mixed grey, buff and mauve (average about #C7BCB7). They may be sandstone or coloured concrete;
    the material is **unconfirmed**.
- **South:** the Student Center (Safdie Rabines with landLAB, 2012), with sunken dining terraces
  ([landLAB](https://land-lab.com/?p=1257)). No paving spec was found.

### Murphy Sculpture Garden (Ralph Cornell, 1967)

- **Sourced:** "a formal plaza paved in brick" and "an informal sloping lawn cut with curving,
  textured pathways" ([UCLA Magazine](https://newsroom.ucla.edu/magazine/franklin-d-murphy-sculpture-garden-history)).
  TCLF adds "linear concrete pathways and raised terraces" ([TCLF](https://tclf.org/landscapes/franklin-d-murphy-sculpture-garden)).
- **Inferred:** the paths are textured concrete, not DG, and are mapped as exposed aggregate. The
  entry walls are flashed red brick ([CC BY-SA 4.0](https://commons.wikimedia.org/wiki/File:2019_UCLA_Murphy_Sculpture_Garden.jpg),
  [CC0](https://commons.wikimedia.org/wiki/File:Murphy_Sculpture_Garden.jpg)).
- **Planned (sourced, p. 161):** pervious pavers near the coral trees.

### The Hill

- **Sourced:** "Spaces are dominated by paving" and there are "many stairs and ramps" (pp. 58, 60).
- **Sproul Landing and Cove (inferred):** buff concrete ramps and walks with scored grids, brick
  planter walls with precast caps, and a red unit-paved court
  ([CC BY-SA 4.0](https://commons.wikimedia.org/wiki/File:Sproul_Hall_and_Sproul_Landing,_from_Sproul_Cove,_UCLA_(2015).jpg)).
- **Covel Commons plaza (inferred, p. 58 photo):** buff concrete with brick bands and checker accents.
- **De Neve Plaza:** no spec was found; the Hill pattern is assumed.

### Sidewalks, roads and parking

- **Corridors (sourced, pp. 59–60):** campus corridors are "concrete, brick, and other decorative
  paving"; multimodal corridors are "dominated by asphalt".
- **Curbs (sourced):** see HSK-04/05/15 above.
- **Street sidewalks (inferred):** plain grey concrete, scored in about 5 ft squares with tooled joints.
  The LA City S-440 plans could not be read for dimensions.
- **Roads (sourced):** Westwood Plaza was resurfaced and repainted in FY2020–21
  ([adminvc](https://adminvc.ucla.edu/westwood-plaza-receives-much-needed-upgrades)). A "ladder"
  high-visibility crosswalk has been added at Westholme / Charles E. Young Dr E, plus optical speed
  bars on Charles E. Young Dr W and De Neve Dr
  ([UCLA Newsroom](https://newsroom.ucla.edu/stories/ucla-pedestrian-improvements-campus-access)).
  The plan's "special paving at key intersections" is a recommendation and mostly not built.
- **Road details (inferred):**
  - Asphalt: aged about #6E6C68, fresh about #3A3A3A.
  - Crosswalks: white continental/ladder bars.
  - Lane lines: white, with yellow centrelines on two-way roads.
  - Fire curbs: painted red.

  Markings are **not** part of this library. They need decals or geometry.

### Fountains

- **Inverted Fountain (inferred):** rim coped in red brick set on edge, a basin of cobbles, and grey
  concrete around it ([CC BY 2.0](https://commons.wikimedia.org/wiki/File:Inverted_Fountain,_UCLA.jpg)).
- **Shapiro Fountain:** sits at the top of Janss Steps (p. 93). It lies inside the banded core in the map.

## 2. Stairs

- **Janss Steps:**
  - **Sourced:** 87 steps, "33 in the first set, then two sets of 27", on "the red bricks"
    ([UCLA Newsroom](https://newsroom.ucla.edu/stories/i-survived-the-12-staircases-of-249720)).
    Built 1928–29 to George Kelham's design. There is no ADA route (p. 93).
  - **Inferred** from [CC BY 2.0](https://commons.wikimedia.org/wiki/File:Janss_Steps,_UCLA.jpg),
    [CC BY 2.0](https://commons.wikimedia.org/wiki/File:View_looking_down_Janss_Steps_towards_soccer_field,_UCLA.jpg)
    and [CC BY-SA 3.0](https://commons.wikimedia.org/wiki/File:Walking_Down_the_Steps.jpg):
    - Treads, risers and nosings are all brick, with no concrete or stone nosing.
    - Cheek walls are sloped buff cast stone (about #D9CBA5) with pedestals at the landings.
    - Landings are banded concrete.
    - No rails are visible.
  - **Lidar fit (this repo):** risers 0.137–0.140 m and runs 0.43–0.44 m, which matches the "too deep
    to take two at a time" description
    ([Admissions blog](https://blog.admissions.ucla.edu/2011/08/31/the-stairs-at-ucla-and-why-the-ones-they-call-the-awkward-steps-are-the-only-ones-that-feel-right)).
    Flights are 7–9.6 m wide.
- **Powell Library entry (inferred):** brick steps, brick cheek blocks with cast-stone caps, and metal
  rails at both sides plus an intermediate rail. The lidar gives 1.42 m of rise (about 10 risers)
  against about 6–7 in the photo.
- **Royce arcade (inferred):** short cast-stone steps.
- **Covel Commons "Awkward Steps":**
  - **Sourced:** "the length of each step necessitates a lunging gait"
    ([UCLA Magazine](https://newsroom.ucla.edu/magazine/campus-steps-stairs-the-hill-residence-halls)).
  - **OSM:** step_count = 46 (23 + 23).
  - **Inferred:** concrete, with steel pipe rails at the sides and centre, and smooth buff plaster
    cheek walls.
- **Engineering V/VI stepped walk (sourced, photo):** buff concrete with double bands, brick
  cheek/planter walls with precast caps, and black pipe rails in several lanes.
- **Sproul Landing (inferred):** concrete stairs, pipe rails at the sides and centre, and brick
  planter cheek walls.
- **Bruin Walk (sourced):** the 1984 rebuild added steps and ramps. The broad concrete flights with
  metal rails are inferred.
- **Kerckhoff (inferred):** concrete steps down the lawn slope, with low concrete cheeks.
- **"Death Stairs" (the Hill):** 60 steep steps (sourced). The location and material are not confirmed.
- **Handrails:**
  - **Sourced (p. 5.05):** round tube, 1.5–1.9 in outside diameter. Site metal colour is "UCLA CEY
    Brown" (Dunn-Edwards).
  - **Inferred:** rails look dark bronze or black in photos.
- **Code:** California exterior stairs have 4–7 in risers and treads of at least 11 in.
- **Rise used for OSM-only flights:** 0.14 m. This is the median of the 18 OSM flights tagged with
  step_count.

How the stairs file is made is in `tools/floors/README.md` (Stairs).

## 3. What this means for the library

| Surface | Material id | Where |
|---|---|---|
| Miami Buff concrete + 12 in rowlock bands + medallions, 8′-4″ module | `concrete_banded` | Royce/Powell walks, Janss landings and top plaza, Wilson axis, Bruin Walk (Pauley), Eng V/VI |
| Same with a 6′-4″ module | `concrete_banded_small` | Hill (Covel, Sproul, De Neve) |
| Miami Buff broom concrete, 5 ft scoring | `concrete_walk` | Default campus walk |
| Grey broom concrete, 5 ft scoring | `concrete_sidewalk` | Street sidewalks, uncoloured walks |
| Plain light concrete, 6 ft saw-cut | `concrete_plaza` | Bruin Walk west (43 ft), large plain areas |
| UCLA Blend Norman flat, running bond | `brick_running` | Brick plazas and courts, Sculpture Garden brick plaza |
| UCLA Blend Norman on edge | `brick_rowlock` | Bands and edging laid as geometry |
| 1929 brick, running bond | `brick_historic` | Janss treads and risers, Powell steps |
| 1929 brick, herringbone | `brick_herringbone` | Royce arcade |
| Maroon interlocking pavers, herringbone | `paver_maroon` | Bruin Plaza, Ackerman |
| Precast concrete pavers 12 × 12 in | `concrete_paver` | Paving type 1 (no place mapped yet) |
| Random ashlar slabs | `stone_ashlar` | Court of Sciences north |
| Exposed aggregate | `exposed_aggregate` | Sculpture Garden paths |
| Stabilised DG | `decomposed_granite` | Unpaved OSM paths that look tan |
| Asphalt | `asphalt_road`, `asphalt_parking` | Roads; lots and service yards |
| Stair parts | `stair_tread_concrete`, `stair_riser_concrete`, `stair_nosing_concrete`, `cast_stone`, `wall_brick`, `wall_concrete` | Stairs, cheek walls |

## Sources

**UCLA documents** (© Regents, used for reference):
- [Landscape Plan 2022](https://www.capitalprograms.ucla.edu/file/pdf/UCLA_Landscape_Plan_220902.pdf)
- [Campus Standards](https://www.capitalprograms.ucla.edu/Contracts/UCLACampusStandards)
- [Standards Matrix](https://www.capitalprograms.ucla.edu/file/pdf/UCLA_Campus_Standards_Matrix_JAN_2022.pdf)

**Articles:** linked in place above.

**Wikimedia Commons images** (licences as listed on each file page):

| File | Licence | Date |
|---|---|---|
| Janss_Steps.jpg | CC BY 2.0 | 2006 |
| Janss_Steps,_UCLA.jpg | CC BY 2.0 | 2004 |
| View looking down Janss Steps… | CC BY 2.0 | 2006 |
| Walking_Down_the_Steps.jpg | CC BY-SA 3.0 | 2012 |
| UCLA-Wilson_Plaza.jpg | CC BY-SA 2.0 | 2006 |
| Dickson_Plaza_facing_west.jpg | CC BY-SA 3.0 | 2005 |
| Inverted_Fountain,_UCLA.jpg | CC BY 2.0 | 2004 |
| Royce_Hall,_exterior_walkway.jpg | CC BY 2.0 | 2006 |
| Powell Library front view | Public domain | 2007 |
| Kerckhoff_Hall.JPG | CC BY-SA 3.0 | 2011 |
| Ackerman_Union,_UCLA_Store.jpg | CC BY 3.0 | 2006 |
| Sproul Landing 2015 | CC BY-SA 4.0 | 2015 |
| 2019_UCLA_Murphy_Sculpture_Garden.jpg | CC BY-SA 4.0 | 2019 |
| Murphy_Sculpture_Garden.jpg | CC0 | 2020 |
| PauleyPavilionExterior.jpg | CC BY-SA 3.0 | 2008 |

None of the images are copied into the repo.

**Data:**
- USGS NAIP 2024 (public domain).
- USGS 3DEP lidar CA_LosAngeles_B23, 2023 (public domain).
- © OpenStreetMap contributors (ODbL).
