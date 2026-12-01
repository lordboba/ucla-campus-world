# Royce Hall: measurements

OSM `way/422876632`, 67-vertex footprint, OSM height 35.6 m. Game coordinates: **x = east,
z = south** (north is −z), metres; Blender/`ucla_arch` uses Y = −z. Heights are metres above the
Royce Quad walk (Street View ground altitude 137.8 m, which is game y = 0). The north-west service
yard is about 10 m lower (panos at 127–129 m).

## How these were measured
- 22 official Google Street View panoramas (Royce Quad, the walks along the south, east and north
  sides, the west service road), stitched to 6656×3328 equirect in the preview browser
  (`tools/blender/refs_tool/sv_browser.js`), then cut into posed pinhole frames
  (`refs/*.jpg`, `refs/poses.json`) by `tools/blender/refs_tool/sv_frame.py`.
- Heights and bay positions come from **metric rectifications** (`sv_frame.py ortho`): the pano
  is reprojected onto a known vertical plane (an OSM wall line), which gives an elevation image
  with a 1 m grid. Features off that plane are scaled by D/(D+δ). Rectifying two panos at
  different distances onto candidate planes and finding where they agree gives the setback δ.
  This is how the wing's upper wall was located 5.6 m behind the loggia.
- The camera roll from the photometa had to be applied with the opposite sign to the
  pitch. After the fix the two tower tops agree to 0.2 m in the on-axis pano.
- Massing behind the front (roofs) comes from the top-down satellite view
  (`refs/aerial_topdown_satellite.png`, ≈4.33 px/m, south at the bottom).
- Precision: ±0.2 m for heights on the rectified plane from the 30 m on-axis pano, and ±0.5 m for
  anything triangulated (setbacks) or seen through trees. Rear heights are estimates (marked ~).

## Footprint (`client/public/world/ucla.json`)
The ring is counter-clockwise in (x, z), with the outside to the right of each edge. These numbers follow
`ucla.json` order; `arch footprint` numbers the same edges in Blender XY order (kit #k = this table's #(65−k) for k ≤ 65; #66 is #66 in both, reversed). "Faces" is
the outward normal (0° = north).

| # | from (x, z) | to (x, z) | length m | faces | what it is |
|---|---|---|---|---|---|
| 0 | (212.8, -221.5) | (195.4, -221.3) | 17.4 | S (179°) | south face of east annex end (step) |
| 1 | (195.4, -221.3) | (195.4, -220.7) | 0.6 | E (90°) |  |
| 2 | (195.4, -220.7) | (194.8, -220.7) | 0.6 | S (180°) |  |
| 3 | (194.8, -220.7) | (195.1, -182.6) | 38.1 | E (90°) | east face of auditorium block (inner, behind the east wing) |
| 4 | (195.1, -182.6) | (205.9, -182.7) | 10.8 | N (359°) | north face of east front-wing end |
| 5 | (205.9, -182.7) | (205.9, -181.6) | 1.1 | E (90°) |  |
| 6 | (205.9, -181.6) | (208.8, -180.5) | 3.1 | N (21°) | NE quarter of east end turret |
| 7 | (208.8, -180.5) | (210.4, -178.1) | 2.9 | NE (56°) | east end turret (round, r≈2.5) |
| 8 | (210.4, -178.1) | (210.3, -175.8) | 2.3 | E (92°) | east end turret |
| 9 | (210.3, -175.8) | (209.2, -173.8) | 2.3 | SE (119°) | east end turret |
| 10 | (209.2, -173.8) | (207.6, -172.7) | 1.9 | SE (145°) | east end turret |
| 11 | (207.6, -172.7) | (205.5, -172.4) | 2.1 | S (172°) | east end turret |
| 12 | (205.5, -172.4) | (205.5, -165.9) | 6.5 | E (90°) | east end of front wing (loggia end bay) |
| 13 | (205.5, -165.9) | (183.8, -165.9) | 21.7 | S (180°) | **east wing loggia front** |
| 14 | (183.8, -165.9) | (183.8, -164.1) | 1.8 | E (90°) | east tower side return |
| 15 | (183.8, -164.1) | (151.5, -164.1) | 32.3 | S (180°) | **towers + entrance block front** (tower W x151.5–160.7, centre 160.7–174.2, tower E 174.2–183.8) |
| 16 | (151.5, -164.1) | (151.5, -165.9) | 1.8 | W (270°) | west tower side return |
| 17 | (151.5, -165.9) | (129.8, -165.8) | 21.7 | S (180°) | **west wing loggia front** |
| 18 | (129.8, -165.8) | (129.8, -172) | 6.2 | W (270°) | west end of front wing (loggia end bay) |
| 19 | (129.8, -172) | (128.3, -172.1) | 1.5 | S (184°) | west end turret |
| 20 | (128.3, -172.1) | (126.4, -173.1) | 2.1 | SW (208°) | west end turret |
| 21 | (126.4, -173.1) | (125.2, -174.5) | 1.8 | SW (229°) | west end turret |
| 22 | (125.2, -174.5) | (124.7, -176.4) | 2.0 | W (255°) | west end turret |
| 23 | (124.7, -176.4) | (125, -178.2) | 1.8 | W (279°) | west end turret |
| 24 | (125, -178.2) | (126, -179.8) | 1.9 | NW (302°) | west end turret |
| 25 | (126, -179.8) | (127.3, -180.8) | 1.6 | NW (322°) | west end turret |
| 26 | (127.3, -180.8) | (129.5, -181.3) | 2.3 | N (347°) | west end turret |
| 27 | (129.5, -181.3) | (129.5, -186.8) | 5.5 | W (270°) | west face, step |
| 28 | (129.5, -186.8) | (123.9, -186.8) | 5.6 | S (180°) | step |
| 29 | (123.9, -186.8) | (123.9, -192.3) | 5.5 | W (270°) | west face, step |
| 30 | (123.9, -192.3) | (121.1, -192.2) | 2.8 | S (178°) | step |
| 31 | (121.1, -192.2) | (121.1, -215.6) | 23.4 | W (270°) | **west face of auditorium block** (over the lower service yard) |
| 32 | (121.1, -215.6) | (123.8, -215.6) | 2.7 | N (0°) | step |
| 33 | (123.8, -215.6) | (123.8, -221.7) | 6.1 | W (270°) | west face |
| 34 | (123.8, -221.7) | (126.8, -221.7) | 3.0 | N (0°) | step |
| 35 | (126.8, -221.7) | (126.8, -228.2) | 6.5 | W (270°) | west face |
| 36 | (126.8, -228.2) | (125.5, -228.4) | 1.3 | S (189°) | NW stair turret (round, brick, stone bands) |
| 37 | (125.5, -228.4) | (124, -229.5) | 1.9 | SW (216°) | NW stair turret |
| 38 | (124, -229.5) | (123.2, -230.9) | 1.6 | SW (240°) | NW stair turret |
| 39 | (123.2, -230.9) | (123.2, -232.6) | 1.7 | W (270°) | NW stair turret |
| 40 | (123.2, -232.6) | (124.7, -234.7) | 2.6 | NW (306°) | NW stair turret |
| 41 | (124.7, -234.7) | (126.7, -235.1) | 2.0 | N (349°) | NW stair turret |
| 42 | (126.7, -235.1) | (126.7, -237.3) | 2.2 | W (270°) | west face |
| 43 | (126.7, -237.3) | (148.8, -238) | 22.1 | N (358°) | **north (rear) face, west half** |
| 44 | (148.8, -238) | (149.2, -239.4) | 1.5 | W (286°) | N stair turret (domed lantern) |
| 45 | (149.2, -239.4) | (150.1, -240.3) | 1.3 | NW (315°) | N stair turret |
| 46 | (150.1, -240.3) | (152.4, -241.1) | 2.4 | N (341°) | N stair turret |
| 47 | (152.4, -241.1) | (154.5, -240.5) | 2.2 | N (16°) | N stair turret |
| 48 | (154.5, -240.5) | (155.9, -238.1) | 2.8 | NE (60°) | N stair turret |
| 49 | (155.9, -238.1) | (156.5, -238.1) | 0.6 | N (0°) | step |
| 50 | (156.5, -238.1) | (156.4, -245.7) | 7.6 | W (269°) | rear bay, west side |
| 51 | (156.4, -245.7) | (176.7, -245.6) | 20.3 | N (0°) | **rear bay (stage end), north face** |
| 52 | (176.7, -245.6) | (176.5, -239.8) | 5.8 | E (92°) | rear bay, east side |
| 53 | (176.5, -239.8) | (177.6, -240.8) | 1.5 | NW (318°) | N stair turret (east) |
| 54 | (177.6, -240.8) | (180, -240.9) | 2.4 | N (358°) | N stair turret (east) |
| 55 | (180, -240.9) | (181.8, -239.7) | 2.2 | NE (34°) | N stair turret (east) |
| 56 | (181.8, -239.7) | (182.4, -237.8) | 2.0 | E (72°) | N stair turret (east) |
| 57 | (182.4, -237.8) | (201.2, -237.8) | 18.8 | N (0°) | **north face, east half** |
| 58 | (201.2, -237.8) | (201.2, -253.9) | 16.1 | W (270°) | west face of east annex |
| 59 | (201.2, -253.9) | (203.8, -253.9) | 2.6 | N (0°) | step |
| 60 | (203.8, -253.9) | (204.6, -256.1) | 2.3 | W (290°) | NE turret (round, blind-arcade top) |
| 61 | (204.6, -256.1) | (205.9, -256.9) | 1.5 | NW (328°) | NE turret |
| 62 | (205.9, -256.9) | (207.4, -257) | 1.5 | N (356°) | NE turret |
| 63 | (207.4, -257) | (209.7, -255.6) | 2.7 | NE (31°) | NE turret |
| 64 | (209.7, -255.6) | (210.1, -253.9) | 1.7 | E (77°) | NE turret |
| 65 | (210.1, -253.9) | (212.4, -254) | 2.3 | N (358°) | north face of east annex |
| 66 | (212.4, -254) | (212.8, -221.5) | 32.5 | E (89°) | **east face of east annex** (bifora windows) |

### Massing read from the footprint and satellite
| block | extent (game) | roof |
|---|---|---|
| **Front wing**: two loggia wings and the tower/entrance group | x 129.8–205.5, z −164.1…−182.6 | tile, ridges E–W over the wings; the entrance block has a N–S gable between the towers (z −164.1…−174.5) |
| **Twin towers** | W x 151.5–160.7, E x 174.2–183.8, front z −164.1, ~9.2 m square (to z ≈ −173.3) | low tile pyramid |
| **Loggia** (one storey, projecting) | front z −165.9, back = upper-wall plane z ≈ −171.5 | flat terrace (stone coping) |
| **End turrets** (round) | W centre ≈ (127.4, −176.6) r ≈ 2.7; E centre ≈ (207.7, −177.1) r ≈ 2.7 | flat / low cone, ~16.5 |
| **Auditorium** | x ≈ 143.6–195.5, z −182.6…−225; high centre x ≈ 154.7–183.9 | **flat** (grey membrane, skylights). Centre ~23, side strips ~18 |
| **Rear (stage) block** | z ≈ −222…−245.7, x 126.7–201.2 | tile hips, eave ~14 |
| **Stair turrets** (round, brick with stone bands, rectangular windows) | NW (123–127, −228…−235), N-W (150–156, −238…−241), N-E (176.5–182.4, −238…−241) | domed lantern on the N-W one, top ~21 |
| **East annex** | x 195.4–212.8, z −221.5…−254 | tile hip, eave 9.7 |
| **NE turret** (round, blind-arcade top) | centre ≈ (207, −255), r ≈ 3 | flat, ~12.5 |

## Heights per register

### South front: towers (plane z = −164.1)
| register | v (m) |
|---|---|
| banded base (alternating stone / brick courses, the kit's `tower` banding) | 0 – 6.5 |
| shaft: brick, stone corner lesenes and quoins, slit windows (0.35 × 1.1) | 6.5 – 32.4 |
| arched corbel tables (stage divisions) | 9.4, 15.2, 20.3, 25.0 (each ~0.6 tall, 7 arches per face) |
| belfry: **W tower 3 lights/face** (0.8 w), **E tower 2 lights/face** (1.0 w, stone surrounds) | 26.2 – 29.4 |
| top corbel table + cornice | 31.2 – 32.9 |
| tile pyramid roof, apex (+finial to the OSM 35.6) | 32.9 → ~35.0 (35.6) |

### South front: entrance block (x 160.7–174.2, between the towers)
| register | v (m) |
|---|---|
| steps, x ≈ 158–177, foot z ≈ −160.0, 7 risers × 0.17 | 0 – 1.2 |
| triple portal: 3 open round arches, w 3.7, centres x 162.45 / 167.6 / 172.75 (pitch 5.15), deep vestibule with doors | 1.2 – 7.8 (springing 5.95) |
| stone frontispiece (cream), paired colonnettes in the jambs | 0 – 10.6 |
| inscription band "JOSIAH ROYCE HALL" | 8.3 – 9.0 |
| arched corbel table + balustrade course (upper loggia sill) | 9.4 – 10.6 |
| upper loggia: 3 open arches, sides w 3.7 crown 16.3, **middle w 3.9 crown 18.3**; paired colonnettes; alternating brick/stone voussoirs | 10.6 – 18.3 |
| gable: eave line (raking start) | 18.9 |
| gable apex (raking arched corbel table, stone coping; ≈20°) | 21.9 |

### South front: loggia wings (front plane z = −165.9)
| register | v (m) |
|---|---|
| stylobate (stone) | 0 – 1.0 |
| columns (single, slender, cushion capitals), r ≈ 0.16 | 1.0 – 3.3 |
| arches: opening 1.25, pitch 1.5, **3 per bay** between square stone piers (~1.0 w); bay ≈ 5.4; 4 bays per wing | spring 3.4, crown 4.4 |
| arched corbel table | 4.6 – 5.0 |
| stone frieze bands, coping (flat terrace roof behind) | 5.0 – 6.6 |
| end bay at each outer end: square stone pavilion ~3.5 m, one larger arch on the end face | 0 – 6.6 |

### Wings: upper wall (plane z ≈ −171.5, 5.6 m behind the loggia front)
| register | v (m) |
|---|---|
| small paired rectangular windows (0.5 × 0.7, 2 per bay) | 7.2 – 7.9 |
| terracotta diaper/checker band, then a stone string course | 8.4 – 9.4 |
| tall round-arched windows, w 1.3, 4 per wing on the loggia bay axes (pitch ≈ 5.3) | sill 10.0, crown 13.6 |
| brick relieving arch around each window (w 2.4) | crown 14.2 |
| small corbel cornice, eave | 16.3 |
| tile roof (ridge E–W, ≈25°), wing depth to z −182.6 | ridge ~18.8 |
| stone pinnacles at the outer corners | to ~17.5 |

### East annex (edge 66, x = 212.8, z −254…−221.5)
| register | v (m) |
|---|---|
| stone/banded lower storey, rectangular windows | 0 – 5.0 |
| bifora windows (2 lights 0.55 w, central colonnette) under brick relieving arches (w 2.4), **6 bays, pitch 4.8** | sill 5.9, crown 9.0 |
| corbel cornice, eave | 9.7 |
| tile hip roof | ridge ~13 |

### Rear and sides (estimates, seen through trees)
- Auditorium side walls: brick, plain, a few tall arched windows; flat roof with a parapet: centre ~23, side strips ~18.
- Rear block: brick, arcaded upper storey (round arches ~1.5 w) under tile hips, eave ~14.
- Stair turrets: banded brick cylinders, rectangular windows stacked, a domed lantern on the N-W turret (~21).
- The north-west service yard (ground −10) has a 1990s banded wall with port-hole windows and louvres
  under a concrete parapet. This is outside the landmark's quad-level ground. I'll model it as
  plain banded wall running down to the yard if the game ground there allows.

## Bay counts and rhythm
| facade | rhythm |
|---|---|
| S loggia wings (each) | end pavilion · 4 × [pier · 3 arches] · pier (bay 5.4) |
| S upper wings (each) | 4 tall arched windows on the loggia bay axes; mezzanine pairs below |
| S towers | 1 bay; belfry W = 3 lights, E = 2 lights; slit windows on the axis |
| S entrance block | 3 arches below (equal), 3 above (middle taller), gable |
| E annex | 6 bifora bays at 4.8 |
| W, N | irregular (stair turrets, service bays) |

## Opening types
- Open round arch on columns (loggia arcade): opening 1.25, deep (the loggia is 5.6 deep).
- Large open portal arch: 3.7–3.9 wide, deep vestibule, doors at the back wall.
- Tall round-arched glazed window with mullions, in a brick relieving arch.
- Small rectangular mezzanine windows (pairs).
- Belfry lights: narrow round-arched openings, dark, in 2s or 3s with colonnettes.
- Bifora: two arched lights, central colonnette, relieving arch.
- Slit windows (towers), lattice openings (turrets), rectangular turret windows.

## Element list (vs Powell's vocabulary)
| element | Powell / kit equivalent | status |
|---|---|---|
| banded stone/brick base, tower banding | `banded`, `tower` materials (rustication courses) | ✓ |
| stone string courses | `Course` | ✓ |
| arched corbel table + cornice | `Cornice`, `corbel_strip` | ✓ |
| raking corbel table on gable | `Gable` | ✓ |
| tall round-arched windows with voussoir hood + sill | `Win(kind='arch', hood, sill)` | ✓ |
| tile gable/hip roofs | `gable_roof` / `hip_roof` | ✓ |
| terracotta ornament band, inscription band | `Ornament` | ✓ (texture) |
| small rectangular windows | `Win(kind='rect')` | ✓ |
| square towers with tile pyramid roof | `square_tower`, `pyramid_roof` | ✓ (shaft) |
| steps, hedges, paving, lamps | `stair`, `hedge`, `paving`, `lamp` | ✓ |
| flat roofs with parapet (auditorium) | `flat_roof`, `Parapet` | ✓ |
| colonnettes in jambs and between lights | `column` | ✓ |
| **tower stages**: several arched corbel tables up a shaft, corner lesenes | — | **NEW** |
| **belfry lights in 2s/3s with colonnettes** (bifora/trifora), the two towers differ | — | **NEW** |
| **projecting one-storey loggia**: grouped columns between piers, deep, flat terrace roof, back wall with doors | `colonnade` carries an arcade, but no depth, piers or terrace | **NEW** (partial) |
| **deep open portal arcade / upper open loggia** (3 big arches, middle taller, vestibule behind) | Powell's portal is one projecting frame | **NEW** |
| **brick relieving arch** (blind arch around a window, larger than the hood) | `hood` is the voussoir ring only | **NEW** (minor) |
| **round stair turrets** (banded cylinders, stacked windows, blind-arcade top, domed lantern) | `polygon_stage` is octagonal | **NEW** |
| **blind arcade** (arches with colonnettes as relief, not openings) | — | **NEW** |
| **bifora window** with relieving arch | — | **NEW** |
| stone pinnacles at wing corners | `finial` | ✓ (approx.) |
| two different-level grounds (quad vs service yard −10 m) | kit assumes flat ground at 0 | **NEW** (site) |
