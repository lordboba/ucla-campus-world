# Pilot task: Wendy and Leonard Goldberg Medical Building (`wendy_and_leonard_goldberg_medical_building`)

Make the generated model of **Wendy and Leonard Goldberg Medical Building** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/wendy_and_leonard_goldberg_medical_building/227612805398309.jpg` (Mapillary, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/wendy_and_leonard_goldberg_medical_building/sv_N.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/wendy_and_leonard_goldberg_medical_building/sv_S.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wendy_and_leonard_goldberg_medical_building/cmp_227612805398309.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wendy_and_leonard_goldberg_medical_building/cmp_227612805398309_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wendy_and_leonard_goldberg_medical_building/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wendy_and_leonard_goldberg_medical_building/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wendy_and_leonard_goldberg_medical_building/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wendy_and_leonard_goldberg_medical_building/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wendy_and_leonard_goldberg_medical_building/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wendy_and_leonard_goldberg_medical_building/corner_SW.png`
- Current generator choice: style `modern_stucco`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces N   edge #0   length  24.1 m
  - faces W   edge #1   length  12.0 m
  - faces N   edge #2   length   5.7 m
  - faces W   edge #3   length  32.9 m
  - faces N   edge #4   length   5.8 m
  - faces W   edge #5   length  10.1 m
  - faces S   edge #6   length  38.2 m
  - faces E   edge #7   length  10.2 m
  - faces N   edge #8   length   9.8 m
  - faces E   edge #9   length  14.3 m
  - faces S   edge #10  length   4.0 m
  - faces S   edge #15  length  26.0 m
  - faces E   edge #16  length  30.6 m
  - faces N   edge #17  length  28.6 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  flat  eave  13.9 m
  - p1       block  flat  eave   9.8 m
  - tower0   tower  flat  eave  13.7 m
  - tower1   tower  pyramid eave  18.4 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/wendy_and_leonard_goldberg_medical_building.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/wendy_and_leonard_goldberg_medical_building.json PROCGEN_SLUG=pilot_{MODEL}_wendy_and_leonard_goldberg_medical_building PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/wendy_and_leonard_goldberg_medical_building.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/wendy_and_leonard_goldberg_medical_building/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/wendy_and_leonard_goldberg_medical_building/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/wendy_and_leonard_goldberg_medical_building.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
