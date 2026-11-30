# Pilot task: School of Law (`school_of_law`)

Make the generated model of **School of Law** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/school_of_law/sv_S.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/school_of_law/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/school_of_law/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/school_of_law/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/school_of_law/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #0   length   4.6 m
  - faces N   edge #1   length   6.0 m
  - faces W   edge #2   length   7.3 m
  - faces N   edge #3   length   4.8 m
  - faces W   edge #4   length  19.1 m
  - faces S   edge #5   length  13.0 m
  - faces E   edge #6   length  12.3 m
  - faces S   edge #7   length  30.5 m
  - faces W   edge #8   length  41.5 m
  - faces N   edge #9   length   9.3 m
  - faces W   edge #10  length  34.2 m
  - faces S   edge #11  length  26.9 m
  - faces E   edge #12  length   5.6 m
  - faces S   edge #13  length  27.0 m
  - faces W   edge #14  length  17.5 m
  - faces N   edge #15  length   4.0 m
  - faces W   edge #16  length   6.1 m
  - faces S   edge #17  length  31.6 m
  - faces S   edge #21  length   9.0 m
  - faces E   edge #22  length   8.8 m
  - faces E   edge #26  length   6.7 m
  - faces N   edge #27  length   6.0 m
  - faces E   edge #28  length   7.7 m
  - faces E   edge #30  length  12.2 m
  - faces E   edge #31  length   7.9 m
  - faces N   edge #32  length   5.2 m
  - faces E   edge #33  length   6.8 m
  - faces E   edge #35  length  23.6 m
  - faces N   edge #36  length   6.2 m
  - faces E   edge #37  length  19.6 m
  - faces N   edge #38  length  15.7 m
  - faces E   edge #39  length   4.6 m
  - faces S   edge #40  length   4.4 m
  - faces E   edge #41  length  14.1 m
  - faces N   edge #42  length  47.7 m
  - faces N   edge #46  length  33.9 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  hip   eave  12.6 m
  - p0_1     block  hip   eave  12.6 m
  - p0_2     block  hip   eave  12.6 m
  - p0_3     block  hip   eave  12.6 m
  - p0_4     block  hip   eave  12.6 m
  - p0_5     block  hip   eave  12.6 m
  - p0_6     block  hip   eave  12.6 m
  - p0_7     block  hip   eave  12.6 m
  - p1       block  flat  eave   9.6 m
  - p2_0     block  flat  eave  13.2 m
  - p2_1     block  flat  eave  13.2 m
  - p2_2     block  flat  eave  13.2 m
  - p2_3     block  flat  eave  13.2 m
  - p3       block  flat  eave  17.4 m
  - p4       block  flat  eave   7.7 m
  - p6       block  flat  eave   7.7 m
  - p7       block  flat  eave   7.7 m
  - p8       block  flat  eave   9.0 m
  - p9       block  hip   eave  10.0 m
  - p10      block  flat  eave   5.0 m
  - p11      block  hip   eave   5.8 m
  - p12_0    block  hip   eave   9.8 m
  - p12_1    block  hip   eave   9.8 m
  - p12_2    block  hip   eave   9.8 m
  - tower0   tower  flat  eave  13.7 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/school_of_law.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/school_of_law.json PROCGEN_SLUG=pilot_{MODEL}_school_of_law PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/school_of_law.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/school_of_law/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/school_of_law/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/school_of_law.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
