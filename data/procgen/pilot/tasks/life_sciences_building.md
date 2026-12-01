# Pilot task: Life Sciences Building (`life_sciences_building`)

Make the generated model of **Life Sciences Building** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/life_sciences_building/sv_S.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/life_sciences_building/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/life_sciences_building/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/life_sciences_building/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/life_sciences_building/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #1   length   9.9 m
  - faces S   edge #2   length   8.0 m
  - faces E   edge #6   length   9.6 m
  - faces E   edge #10  length  29.4 m
  - faces S   edge #11  length  27.0 m
  - faces S   edge #13  length   9.8 m
  - faces E   edge #14  length   8.1 m
  - faces N   edge #15  length   4.2 m
  - faces E   edge #16  length   7.3 m
  - faces N   edge #17  length  82.8 m
  - faces E   edge #18  length  19.2 m
  - faces N   edge #19  length  18.6 m
  - faces W   edge #20  length  13.4 m
  - faces N   edge #21  length   9.1 m
  - faces W   edge #22  length   4.1 m
  - faces E   edge #24  length   4.7 m
  - faces N   edge #25  length  16.4 m
  - faces W   edge #26  length  27.9 m
  - faces S   edge #27  length  16.6 m
  - faces E   edge #28  length   7.5 m
  - faces W   edge #30  length   4.7 m
  - faces S   edge #31  length  38.8 m
  - faces S   edge #33  length  22.0 m
  - faces W   edge #34  length  16.7 m
  - faces W   edge #35  length  13.1 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  hip   eave  22.6 m
  - p0_1     block  hip   eave  22.6 m
  - p0_2     block  hip   eave  22.6 m
  - p0_3     block  hip   eave  22.6 m
  - p0_4     block  hip   eave  22.6 m
  - p1       block  hip   eave  22.8 m
  - p2_0     block  hip   eave  24.3 m
  - p2_1     block  hip   eave  24.3 m
  - p2_2     block  hip   eave  24.3 m
  - p2_3     block  hip   eave  24.3 m
  - p3_0     block  flat  eave  25.9 m
  - p3_1     block  flat  eave  25.9 m
  - p4_0     block  hip   eave  22.7 m
  - p4_1     block  hip   eave  22.7 m
  - tower0   tower  flat  eave  27.9 m
  - tower1   tower  flat  eave  26.8 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/life_sciences_building.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/life_sciences_building.json PROCGEN_SLUG=pilot_{MODEL}_life_sciences_building PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/life_sciences_building.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/life_sciences_building/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/life_sciences_building/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/life_sciences_building.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
