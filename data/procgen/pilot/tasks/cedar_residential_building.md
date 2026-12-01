# Pilot task: Cedar Residential Building (`cedar_residential_building`)

Make the generated model of **Cedar Residential Building** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/cedar_residential_building/sv_W.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/cedar_residential_building/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/cedar_residential_building/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/cedar_residential_building/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/cedar_residential_building/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces SW  edge #1   length  15.5 m
  - faces SW  edge #3   length   8.3 m
  - faces SW  edge #5   length  19.6 m
  - faces S   edge #9   length   8.0 m
  - faces S   edge #13  length   4.2 m
  - faces E   edge #14  length   6.9 m
  - faces E   edge #18  length   6.2 m
  - faces N   edge #19  length   8.6 m
  - faces NE  edge #20  length  12.1 m
  - faces NE  edge #22  length  12.4 m
  - faces NE  edge #23  length   4.1 m
  - faces NE  edge #25  length  15.6 m
  - faces N   edge #29  length   4.2 m
  - faces W   edge #30  length   5.4 m
  - faces W   edge #31  length  10.1 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  hip   eave  16.6 m
  - p0_1     block  hip   eave  16.6 m
  - p0_2     block  hip   eave  16.6 m
  - p0_3     block  hip   eave  16.6 m
  - p1       block  flat  eave  18.0 m
  - p2_0     block  hip   eave  16.4 m
  - p2_1     block  hip   eave  16.4 m
  - p3_0     block  hip   eave  16.3 m
  - p3_1     block  hip   eave  16.3 m
  - p4_0     block  flat  eave  19.5 m
  - p4_1     block  flat  eave  19.5 m
  - p5       block  hip   eave  19.4 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/cedar_residential_building.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/cedar_residential_building.json PROCGEN_SLUG=pilot_{MODEL}_cedar_residential_building PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/cedar_residential_building.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/cedar_residential_building/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/cedar_residential_building/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/cedar_residential_building.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
