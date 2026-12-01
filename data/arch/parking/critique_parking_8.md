# Critique: Parking Structure 8 (way/422876617)

One round, independent critic. Blender XY (X east, Y north, m); game frame x = X, z = -Y. Model z is
relative to the base (game y -7.18). Current model: 13,442 tris, 62 solids, bridge soffit 3.98 m
(parking_report.json), so about 11.5k triangles are left under the 25k cap.

## Evidence gathered

- **OSM (data/raw/osm/t*.osm):**
  - **Spaulding Field** way/184625939 is tagged `layer=1`, `surface=artificial_turf`, bbox X -315.4..-211.2,
    Y -262.0..-134.9. Its south edge sits exactly on the south edge of the tunnel at Y -262, so the
    field's southern ~28 m lies **on the tunnel lid**.
  - Field light masts (`man_made=mast`, `tower:type=lighting`): node/13672141994 at (-213.4, -229.2)
    and node/13672141995 at (-319.3, -230.8).
  - Footways on the lid (no layer, so at grade) run north to south over both portals:
    - way/44631329: (-342,-224) to (-329,-234) to (-329,-259) to (-326,-262), ending at entrance
      node/566568719 (`entrance=yes level=1`, at -325.9,-262.2) on the west stair tower.
    - way/956996140: (-207,-235) to (-171,-237) at the east portal, by entrance node/566568752
      (-206.5,-261.3, level=1) on the east tower.
  - **Strathmore Building** way/422876644 (X -122.6..-104.2, Y -332.5..-265.6) has the same LA County
    bld_id (4363001903) and address (501-555 Westwood Plaza) as Parking 8. UCLA Transportation
    (node/2611960521, 555 Westwood Plaza, unit 100) is inside it.
  - Roof circulation is mapped:
    - Paired `highway=stop` nodes on a north-south aisle at X ≈ -239, at Y -277.4, -296.6, -314.8 and
      -334 (nodes 13672142005..14).
    - Zebra crossings (13722369539..58) at X -204 and X -324.5 on the same four Y lines, in line with
      the two stair towers (X ≈ -201 and -331).
    - Bent-mast lamps at (-196.3,-324.2), (-232.1,-324.4) and (-273.8,-287.3).
- **Photo:** commons `File:Spaulding_Field.jpg` (2020-02-02), saved to
  data/raw/arch/parking_8/spaulding_field_2020.jpg. It looks west across the **east portal** with
  Wasserman/Spaulding to the right. It shows:
  - a solid beige board-formed concrete headwall over a **dark, enclosed tunnel mouth**, with a
    yellow **"14'-0"" clearance sign** (4.27 m);
  - a pedestrian walkway on the lid behind a **black steel picket railing** with a wavy blue art panel;
  - a tall **red-brick wall** behind the walkway;
  - the field's net fence and light mast just north;
  - a concrete ramp walkway with brick planters in the foreground.
- **Terrain (ucla.terrain, game y):**
  - Tunnel road: -7.0 to -8.2.
  - Field at the west and east ends: -1.6 (X -328/-310/-205, Y ≤ -222).
  - Mid-span the LiDAR ground sags under the south end of the field: X -280..-220, Y -234..-210 is
    -6.3..-3.3. The lid there was not ground-classified.
  - Lid top in the model: 5.2 - 7.18 = -1.98, which matches the field.
- **LiDAR massing:**
  - parking_8.json part z = 15.34 m (max 17.6) at bbox X -126.4..-122.9, Y -282.9..-271.4, at the
    NE corner beside the Strathmore Building.
  - Part z = 8.9 m at bbox X -355.9..-338.4, Y -342.4..-338.9 on the south edge.
  - roof_cover is 0.987.
  - strathmore_building.json: roof 19.6 to 21.0 m, a separate 21 m block.
- **Renders:**
  - `cam_-365,-249,2>…` and `cam_-250,-215,12>…` show the underpass as a thin grey asphalt slab on a
    row of columns, **open along the whole north side**, floating about 4 m above the lawn on the
    field side.
  - `aerial.png` shows the lid as a bare grey rectangle in front of the structure.

## The five biggest differences, ranked

### 1. The Strathmore Place underpass is an open carport; in reality it is an enclosed tunnel under Spaulding Field
**Evidence:**
- OSM: field `layer=1` over Y -262..-135, and `tunnel=yes` on both carriageways and the sidewalk.
- The photo shows a solid portal headwall and a dark tunnel mouth.
- Render `cam_-365,-249` shows daylight and a colonnade along the whole north side.

Anyone who has driven Strathmore knows it as a short dark tunnel with concrete portals, not a deck on
stilts.

**Fix** (in `_parking.py` `bridge()` or a `tunnel()` variant, called from parking_8.py):
- **North wall:** replace the north column row (`col_rows` entry -235.2) with a continuous
  cast-in-place retaining wall, X -331.2..-200.6, Y -234.6..-234.0. Run it from road level
  (`min(0, ground)-0.5`) to the lid top 5.2.
  - It is clear of every corridor: the sidewalk corridor ends at Y -238.25.
  - Give it a solid. It is a wall beside the street, not in it.
- **South side:** keep the south column row (-259.6) only where the two PS8 driveways enter (X -299.6
  and -226.7, each ±4 m). Close the rest with the same wall in the lower level's spandrel material,
  or as a darker recessed plane (the PS8 level-0 face seen through the tunnel).
- **Portal headwalls** at X -331.2 and X -200.6:
  - Beige board-formed concrete fascia 0.4 m thick, from soffit 3.98 up to lid top +1.07, across
    Y -262..-234 (no solid, because it spans the street).
  - A thin 1.2 × 0.6 m yellow diamond "14'-0"" clearance plate centred over the eastbound lanes at
    soffit -0.1 on each face.
- **Soffit:** make the underside dark (AO_SOFFIT already, but darken `pcon` there to ~0.35). Add 2
  rows of small emissive strip lights every 9.5 m along Y -241 and -251.
- **Clearance:** the girder depth 0.9 m gives a 3.98 m soffit. The 4.27 m sign is a posted minimum,
  so use `depth=0.6` to get a 4.28 m soffit.

Triangles: about +300.

### 2. The lid top is grey asphalt. In reality it is the turf end of Spaulding Field, with walkways, railings, masts and net. A 4 m gap opens onto the field
**Evidence:**
- Same OSM facts as above, plus the lid footways way/44631329 (X ≈ -329) and way/956996140 (X ≈ -207)
  that lead to the level-1 tower entrances.
- Masts at (-213.4,-229.2) and (-319.3,-230.8).
- The photo shows the picket railing, people on the lid walkway, and the brick wall.
- Render `cam_-250,-215` shows the slab edge on stilts with lawn 4 m below.

**Fix:**
- **Lid surface:**
  - Lid top material: `deck_top` becomes an artificial-turf green (about 0.16, 0.36, 0.14, rough 0.9)
    for X -315.4..-211.2.
  - Use concrete paving for the two portal strips: X -331.2..-315.4 (west walkway, footway at
    X -329) and X -211.2..-200.6 (east walkway).
  - Along the south lid edge Y -262..-261.4 (in front of the PS8 north face), run a 1.8 m paved
    walkway strip X -331..-201.
- **Railings:** black steel picket railings, 1.07 m (a post + top rail + bottom rail box set, pickets
  as an alpha texture on a quad), along both portal edges X -331.2 and -200.6 over Y -262..-234.
  No solids, because they span the street.
- **Field side:**
  - Two light masts, octagonal 0.5 m tube, about 24 m tall, at (-213.4,-229.2) and (-319.3,-230.8).
    Give each a 0.6 m solid footprint at lid/field level. Check that they are outside the corridors:
    the nearest corridor edge is Y -238.25.
  - A 6 m net fence on posts along Y -234.3 for X -315..-211, as alpha-mapped mesh.
- **Gap:** close the sag between the lid and the field. Continue the turf as an apron slab at -1.98,
  X -315..-211, from Y -234 north to Y -214, with a vertical turf-coloured skirt down to the terrain
  on its north and side edges. This hides the LiDAR trough.

Also flag it to the terrain/landuse owner: Spaulding Field (`layer=1`) should be a platform at about
-1.8 down to Y -234. The game terrain dips to -6 there because the lid and field fill were not
ground-classified.

Triangles: about +600 (masts 16-gon, fence 2 quads per bay).

### 3. The NE corner tower at the Strathmore Building junction is missing
**Evidence:**
- LiDAR part at 15.3 m (max 17.6 m) in bbox X -126.4..-122.9, Y -282.9..-271.4. It is 5 to 6 m
  above the 10.0 m east roof and a coherent 42 m² plateau.
- The Strathmore Building (OSM way/422876644, 21 m, same parcel and bld_id, UCLA Transportation
  office) adjoins at X -122.6.

My inference (not seen in a photo) is that this is the elevator/stair core that links the garage
decks to the Strathmore Building and its Westwood Plaza frontage. It is the garage's main pedestrian
exit toward the campus core. The model has only the two north bump-out cores, and the east end reads
as an open deck edge butting into a 21 m blank wall.

**Fix:**
- Add a third core `[(-126.4,-282.9), (-122.6,-282.9), (-122.6,-271.4), (-126.4,-271.4)]` with its
  top at 15.3 m. It is clear of every corridor. Give it a glazed elevator-lobby face on the south and
  west sides at each level (`pk_glass` band 2.4 m).
- Clip the east zone `(-159, -115, …)` to X ≤ -122.6 so no deck geometry overlaps the Strathmore
  footprint (X ≥ -122.6).
- Also consider a 3rd minor element: a low stair/landing for the 8.9 m south-edge part,
  `[(-355.9,-342.4), (-338.4,-342.4), (-338.4,-338.9), (-355.9,-338.9)]` at 8.9 m. This is a guess:
  it could be an exterior stair to the roof from the south lane.

Triangles: about +200.

### 4. The roof markings and walking routes do not follow the mapped layout, and the open ramp slot in the east roof is doubtful
**Evidence:**
- **Mapped roof aisles:** OSM maps a two-way north-south aisle at X ≈ -239 with paired stop bars at
  Y -277.4, -296.6, -314.8 and -334. East-west aisles cross it on those four lines.
- **Crosswalks:** zebra crosswalks at X -204 and X -324.5 on each line, in line with the two stair
  towers. These are the pedestrian desire lines from the stalls to the stairs.
- **Model:** the aerial shows stalls and one long open ramp slot (`ramp_bay` 54.6 m × about 6 m,
  roughly 330 m²) cut through the east roof. LiDAR roof_cover 0.987 leaves only about 240 m² of the
  18.6k m² footprint uncovered, so a slot that size is not supported. The internal ramps are more
  likely covered (split-level link ramps, which the model already has at X -252..-236 and
  -165..-153).

**Fix:**
- **Ramp slot:** set the generator's ramp bay to be covered on the top level (roof slab continues
  over it) for parking_8, or move it under the 7.1/9.0 split. Keep the existing `links`.
- **Roof markings** (decals only, no solids):
  - White stop bars and "STOP" text quads at the 8 mapped stop nodes.
  - Ladder/zebra crosswalks (3 m wide, 6 to 7 m long, north-south) at X -204 and X -324.5 on
    Y -277, -296.6, -315 and -334.
  - Keep stall striping out of the X -242..-236 aisle.

Triangles: about +150.

### 5. Material and colour: everything is one uniform beige `pcon`. The surroundings are UCLA red brick and board-formed concrete, and the stair towers are blank stucco boxes
**Evidence:**
- **From the photo:** at the portal, the lid walkway is backed by a tall red-brick wall with brick
  planters, and the headwall is board-formed concrete with tie holes.
- **Guess (no photo of the PS8 facade itself was found on reachable sources):** the north face
  toward Strathmore and the two north bump-out towers are brick-clad like the field enclosure and the
  Strathmore Building. The deck spandrels are precast with a slightly warmer, darker tone than the
  current near-white.
- **Renders:** the towers appear as stucco cubes with a single black door slot (`cam_-215,-225`).
  The long facades read paper-white under golden hour (`street_N`).

**Fix:**
- Use the generator's existing brick option (the `_parking.py` header documents
  "brick with cast-stone coping"):
  - For the two north cores (X -339.8..-323.8 and -208.9..-194.2, Y -271.5..-261.2).
  - For the north lid parapet / brick wall: 2.4 m high, 0.35 m thick, along Y -261.4 for
    X -331..-201, behind the walkway strip from item 2. It is outside every corridor (the
    eastbound corridor ends at Y -257.1). Give it a solid.
- On each tower, open the north face at lid level (z 5.2) with a 3 m glazed or open stair bay facing
  the walkway. This is where OSM's level-1 entrances (-325.9,-262.2) and (-206.5,-261.3) are.
- Darken `pcon` albedo from about 0.76 to about 0.62 and add a slight warm tint.

Triangles: about +100.

## Not changed / fine as is
- Split-level roof heights 7.1 / 9.0 / 10.0 m match the LiDAR.
- The footprint and its 9 entrance positions match OSM.
- Corridors for both carriageways, the sidewalk and both driveways are respected. None of the fixes
  above put a solid in them: the north wall is at Y ≥ -234.6, the brick wall at Y -261.4, and
  railings and portal fascias carry no solids.
- Estimated total after all fixes is about 15k triangles, under the 25k cap.
