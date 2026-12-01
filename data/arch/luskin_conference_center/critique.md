# Luskin Conference Center: architecture critique

Spec reviewed: `tools/blender/buildings/luskin_conference_center.py`. Compared against the existing renders in `tools/blender/.out/luskin_conference_center/`, plus two new ones taken from the bus stop photo position: `cam_-104,-180,1.7>-150,-200,13@55.png` and `cam_-104,-200,1.7>-150,-180,13@55.png`.

Coordinates are Blender XY (X east, Y north, metres). Heights are model z, with 0 at the building base (game y -1.97).

## New evidence found in this review

- **UCLA Newsroom, Sept 2025, "UCLA is prioritizing pedestrians…"**. Photo `Luskin+Benches_R9A9714.png` (s3.amazonaws.com/cms.ipressroom.com/173/files/20258/). Caption: "three benches placed in front of the Luskin Conference Center Long Beach Transit/BruinBus stop". OSM places the stop and its benches at about (-115.3, -185…-190), on the Westwood Plaza side. So this photo shows the **east elevation seen from Westwood Plaza**. It is the only post-2016 photo that shows the upper floors and the roofline, and it is the main basis for findings 1–4. Downloaded copy (study only): `/tmp/claude-0/-home-user-ucla-campus-world/0b289f7b-fbf5-5758-9eba-a5393760cc6b/scratchpad/dl/benches.png`
- **Wikimedia Commons, `File:Spaulding_Field.jpg` (2020-02-02).** Taken at the building's south-west corner. It shows the Strathmore Place underpass (14'-0" clearance sign), a sloping walk with a concrete parapet, a brick planter with a herringbone cap, and the brick wall of the building at the right edge.
- **UCLA Magazine (Jan 2017):** "The center transit island has a broken curb to allow water into the swale". This confirms the planted transit island and the arrival drive in front of the building.
- **OSM, already in the notes:**
  - The arrival loop drive is way 495920257, plus ways 884947474–477 linking it to the garage entrances.
  - The south garage drive is way 965493686.
- **Lidar terrain** (`client/public/world/ucla.terrain.*`): along the south face the ground is 2–5 m below the building base.

---

## 1. Height distribution: the real building steps 2 / 4 / 7 storeys; the model is one uniform 7-storey U

**What the model does.** Every hotel wing goes up to the same 27.2 m parapet, all the way to the street ends of both arms (x = -133.5 and -134). Only two heights exist anywhere: 11.6 m (podium) and 27.2 m. From Westwood Plaza you see two 7-storey brick end walls flanking the forecourt (`street_E.png`, `corner_NE.png`).

**What the photo shows** (bench photo, zoomed):
- **There are three height tiers.**
  - A 2-storey buff ashlar entry pavilion: ashlar with three-course brick bands and big dark-framed glazing.
  - A **4-storey brick wing** with its own thin overhanging eave. It has a flat metal canopy over an arcade at its base, the same canopy and stone piers as in the UCLA Magazine photo `mag_ext.jpg`.
  - Behind and above both, the **7-storey hotel block**.
- The 4-storey wing stands **in front of** the 7-storey block, on the Westwood Plaza side. The model has no 4-storey element anywhere.

**Supporting arithmetic** (an estimate, not a measurement):
- The model's 7-storey U is about 175 m of 17.5 m-deep, double-loaded wing (north 65.8 m + west about 51 m + south about 58 m).
- At about 4 m per room per side, minus about 20 % for cores and corners, that is about 70 rooms per floor. Over five guest floors that gives about **350 rooms, against the published 254**.
- Cutting the tall wings back to x ≤ -150 leaves about 142 m, which gives about 285 rooms. That is much closer.

**Fix:**
- Cut both hotel arms at **x = -150.0**. East of that line, make each arm a separate part called `wing_low`:
  - North: x -150.0…-133.5, y -161.6…-144.4, including the -133.5/-131.2 jog down to y -153.1.
  - South: x -150.0…-134.0, y -231.3…-213.0.
- `wing_low` height and storeys:
  - Ground floor 0–5.4. Level 2 5.4–10.45. Two brick floors 10.45–16.65.
  - Roof slab 16.65–17.0, projecting **1.0 m** on all free sides, with a dark bronze fascia (about #3d3a36) and a light soffit.
- Keep the 27.2 m hotel only for x ≤ -150.
- Make the hotel faces at x = -150 full brick facades, not party walls. They are visible above `wing_low`.

**Uncertainty:**
- **Confidence:** the 4-storey eaved wing is clear in the photo. Medium confidence that it is the **south** arm's east end. Applying the same treatment to the north arm is by symmetry: low–medium confidence.
- **Position of the tall block:** in the photo, the 7-storey face rises close behind the ashlar pavilion, and its windows look larger than those of the 4-storey wing. That hints the tall mass sits nearer the lobby than the model's west wing at x = -182, 34 m back across a podium courtyard.
- **Courtyard roof terrace:** it is an inference in the notes, not documented. Check it against an aerial view before investing in its planting.

## 2. Hotel facade: wrong window type and rhythm, and horizontal stone bands that are not there

**What the model does** (`upper_floors()`):
- Each 4.2 m bay has **two small windows**, 1.15 × 1.75 m, with flush stone reveals.
- Every floor has **two continuous cast-stone string courses**: one at the floor line (f…f+0.16) and one at sill level (f+0.82…f+0.97).
- The whole hotel ground floor is ashlar on every face.
- The result reads as a striped, 1920s warehouse-like slab with 12 horizontal lines up the facade (`street_N.png`, `corner_SW.png`).

**What the photo shows** (bench photo, east face; agrees with `mag_ext.jpg`):
- **One window per room bay** (pitch about 3.6–4.2 m). Glass is about **1.35 m wide × 2.1 m tall**, with clear blue-grey glass and light curtains.
- Each window sits in a **heavy cast-stone frame**: about 0.25 m wide all round, outer size about 1.9 × 2.7 m, projecting about 0.08 m, with a projecting stone sill.
- Some bays stack the windows in a **continuous vertical stone frame** with stone spandrels. Narrow **vertical stone pilaster strips**, about 0.6 m wide, appear between bay groups and at the corners.
- No bold horizontal stone bands run across the tall block. The horizontal lines are thin projecting or contrasting **brick** courses.
- The 4-storey wing has thin 1-course light bands, about 3 per floor. The overall reading is **vertical**.
- At street level under the canopy the wall is brick with stone piers. It is not ashlar.

**Fix:**
- Delete the two `Course` bands per floor in `upper_floors()`. Keep a single stone course only at the top of level 2 (10.45) and at the eave.
- Change the brick texture to add a projecting or recessed band every 6 courses (about 0.4 m). On `wing_low`, add a light single-course band every 1.0 m.
- Per bay (bay = 4.0), use one `Win(1.35, f+0.65, f+2.75, kind='rect', rmat='caststone', d=0.2, sill=True, mullions=False)` plus a 0.25 m stone frame projecting 0.08 m. Use `geom.box` frames if `Win` cannot project them.
- Every third or fourth bay, make a vertical stone strip 0.6 m wide, floor 3 to the eave. Also run stone spandrel panels (1.9 m wide) between stacked windows in those bays.
- Hotel ground floor on the north, west and south faces: brick, with a 0.9 m cast-stone base course. Keep ashlar only on the forecourt pavilion (podium part).
- Lobby glazing: in the photo these are large panes, 3–4 per opening, in dark frames. Set `mullions` to a 3–4-light division with no transoms. Do not use the dense muntin grid now visible in the cam renders.

## 3. Roofline: a light attic storey under a deep overhanging flat roof, not brick to a stone cornice and parapet

**What the model does:**
- Brick runs up to 25.95 m.
- Then a 0.4 m stone cornice projecting 0.32 m.
- Then a 0.85 m brick parapet with stone coping.
- Three grey penthouse boxes stand on the roof (generic guesses).

**What the photo shows** (bench photo, top edge, very clear):
- The **top storey of the 7-storey block is a different material**: light grey vertically ribbed metal panels about 2 m wide, alternating with **wider windows** (about 1.8 × 2.1 m). Brick stops at a stone coping line below this attic. The attic is flush with the brick face or set back up to about 0.5 m.
- Above the attic sits a **thin flat roof with a deep overhang**: about **1.5 m**, with a light soffit and a thin dark fascia.
- The 4-storey wing has the same eave, at about 1.0 m.
- No parapet or cornice is visible. Rooftop plant is not visible from the street.

**Fix:**
- Floor 7 (22.85–25.95): replace brick with a `metal_panel_light` material (about sRGB #c9c6bd, fine vertical ribs at 0.15 m). Use one 1.8 × 2.1 m window per bay. Keep the brick corner piers.
- Put a 0.15 m stone coping course at 22.85.
- Replace `Course(TOP, PAR[0])` and `Parapet(...)` with a roof slab from 25.95 to 26.35 that projects **1.5 m** past every outer and courtyard face:
  - fascia: dark bronze, 0.3 m;
  - soffit: light (#d8d4cc).
- Set the penthouses back at least 6 m from every eave edge and keep them at or below 3 m tall, so they stay hidden from street level as in the photo.

## 4. The Westwood Plaza arrival frontage is missing: loop drive, transit island, brick planter wall, cypress row, canopies

**What the model does:**
- Nothing east of the forecourt mouth (x = -125.4), apart from two 2.4 m canopy stubs.
- From Westwood Plaza (`street_E.png`) the building sits on bare ground.

**What the real site has:**
- **OSM:** a one-way **arrival loop**. It enters from Westwood Plaza at (-105.0, -169.5), passes (-117.5, -172.5), (-122.8, -175.7), (-124.9, -183.1), (-124.7, -193.5), (-122.4, -199.4) and (-120.4, -210.0), and exits at (-104.8, -203.9). Spurs run to the garage entrances at (-129.4, -147.7) and (-129.1, -226.0). A taxi stand is at (-112.0, -154.3).
- **UCLA Magazine:** a planted **transit island** with a swale.
- **Bench photo:**
  - Along the sidewalk behind the bus stop there is a continuous **brick planter / retaining wall** about 1.3 m high with a cast-stone coping. Behind it is a raised bed with olive trees and low yellow-green shrubs.
  - **Italian cypresses** (*Cupressus sempervirens* 'Stricta'), about 11–13 m tall and very narrow, stand every 4–5 m in front of the wall.
  - Three teak benches sit between the cypresses.
- **`mag_ext.jpg` and the bench photo:** at the base of the eaved wing there is a **long, thin, flat dark metal canopy** at about 4.5 m over an arcade with stone piers. This matches the covered footways in OSM at the east end of each arm.

**Fix (all in the site group `G`):**
- **Loop drive:** a 6.0 m asphalt strip along the OSM centreline above, at terrain height.
- **Brick planter wall:** 0.45 m thick, 1.3 m above the sidewalk, along x = -116.6 from y -174 to -201 (bent to follow the drive at both ends). Give it a 0.1 m cast-stone coping projecting 0.05 m. Put a raised planting bed (top +1.1 m) between the wall and the drive.
- **Cypresses:** 7 at x = -115.9, y = -175.5, -180.0, -184.0, -191.0, -195.5, -200.0. Each is a lathe column, radius 0.75 m at 2 m tapering to 0 at 12 m.
- **Benches:** 3 at x = -115.3, y ≈ -185.0, -187.6, -190.2.
- **Canopies:** replace the canopy stubs with canopies 4.0 m deep (x -125.6 → -121.6 north, -125.2 → -121.2 south), 0.25 m thick at z = 4.6. Run them along the full arm-end width. Carry them on 0.8 m-square cast-stone piers at about 4.4 m centres along x = -125.4.

## 5. The south (Strathmore Place) side ignores a 2–5 m drop: the garage door floats about 4 m above its drive, and the plinth leaves gaps

**What the model does:**
- The base is at game -1.97 everywhere.
- The plinth skirt reaches only z = -2.2 (game -4.17).
- The south garage portal (6.5 × 3.6 m at x ≈ -171.7) has its sill at z = 0.02.
- A second dark opening at x ≈ -159.4 has no OSM support.

**Evidence:**
- **Lidar ground 2 m south of the south face (y = -233.5):**

  | x | -200 | -192 | -176 | -168 | -152 | -136 |
  |---|---|---|---|---|---|---|
  | ground (game y) | -7.05 | -5.41 | -4.06 | -6.15 | -4.90 | -3.83 |

- The garage drive (OSM way 965493686) runs west along y = -233.7 from Strathmore Place (-130, -245), at about -3.8, down to the parking entrance node (-171.7, -233.7), at about **-6.15**.
- **The real garage door is therefore about 4.2 m below the model's ground floor, at the foot of an exposed lower storey.** The Commons Spaulding Field photo shows the south-west corner sitting on a sloped walk and steps (OSM ways 956996140–142) beside the Strathmore underpass.
- In the model, the garage opening hangs in the air above the drive. Up to about 3 m of void shows under the skirt at the south-west corner.

**Fix:**
- **Skirt depth:** for each footprint edge, extend the skirt down to `min(terrain sampled 0.5–3 m outside the edge) − 0.3`. On the south face that means down to z ≈ -5.4 at x -200, -4.5 around x -168, and -2.2 east of x -140.
- **South lower storey:** clad it as an exposed lower level. Use ashlar with brick bands from the drive grade up to z = 0, with a cast-stone water table at z = 0.
- **Garage portal:** move it to sill z = **-4.2** (game -6.15) at x = -171.7. Make it 6.5 m wide with 3.6 m clearance, in a 0.4 m cast-stone surround, and slope the drive surface down into it.
- **Second opening:** delete the 3.6 m opening at x ≈ -159.4, or re-justify it.
- **South-east portal** (-129.1, -226.0): set its sill to about z = -0.9, from the lidar.
- **South-west corner walk:** add the stepped walk with a concrete parapet at y ≈ -234.6 to -237.3, from x -207 to -166.5.

---

## Smaller issues (not in the top five)

- **Brick colour:** the renders read darker and redder than the photo. The real brick is a lighter salmon-orange with strong variation and pale mortar. Raise the brick tones about 8–10 % in value.
- **Name wall:** the incised "MEYER & RENEE / LUSKIN / CONFERENCE / CENTER" lettering on the north gate wall (y > -187.45) is not modelled. It is the building's best-known close-up feature (`luskin_ready.jpg`).
- **Plateia restaurant:** OSM puts the restaurant node at (-142.1, -156.1) in the north arm. The 13 m strip between the north face (y = -144.4) and the cycleway (y = -131.3) is plausibly its outdoor terrace, but no photo confirms this. Leave it unmodelled until there is evidence.
- **Build warnings:** "roof passes through hotel edge … over podium" (edges 8–12). The hotel's inner walls over the podium are clipped against a roof 0.66 m lower than their tops. This will go away when the parapet is replaced by the eave slab (finding 3).

## Evidence status summary

| # | Finding | Basis | Confidence |
|---|---|---|---|
| 1 | Stepped 2/4/7 massing, east arm ends at 4 storeys | Bench photo; room-count arithmetic | Tiers: high. Which wings: medium / low |
| 2 | One window per bay in heavy stone frames; vertical reading; no double stone bands per floor | Bench photo; `mag_ext.jpg` | High |
| 3 | Light ribbed attic storey and 1.5 m flat eave in place of a brick parapet | Bench photo | High |
| 4 | Loop drive, transit island, brick planter wall, cypresses, long canopies | OSM; UCLA Magazine text; bench photo; `mag_ext.jpg` | High (layout from OSM; wall and cypresses from photo) |
| 5 | South side ground 2–5 m lower; garage door about 4 m too high; plinth gaps | Lidar; OSM; Commons photo | High |
