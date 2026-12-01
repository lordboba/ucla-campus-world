# Pilot task: Center for Health Sciences (`center_for_health_sciences`)

Make the generated model of **Center for Health Sciences** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/center_for_health_sciences/sv_N.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/center_for_health_sciences/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/center_for_health_sciences/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/center_for_health_sciences/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/center_for_health_sciences/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces E   edge #0   length  58.7 m
  - faces S   edge #1   length  18.0 m
  - faces E   edge #2   length  33.8 m
  - faces N   edge #3   length  39.3 m
  - faces E   edge #4   length  14.3 m
  - faces N   edge #5   length  62.9 m
  - faces W   edge #6   length   9.3 m
  - faces W   edge #8   length  37.7 m
  - faces N   edge #9   length  73.3 m
  - faces W   edge #14  length  11.0 m
  - faces S   edge #15  length  21.8 m
  - faces W   edge #16  length  42.2 m
  - faces N   edge #17  length  25.0 m
  - faces W   edge #18  length   7.2 m
  - faces W   edge #20  length   9.5 m
  - faces S   edge #21  length  22.5 m
  - faces W   edge #22  length  16.1 m
  - faces W   edge #24  length   6.0 m
  - faces S   edge #25  length  18.2 m
  - faces E   edge #26  length  13.8 m
  - faces S   edge #27  length   9.2 m
  - faces W   edge #28  length  15.1 m
  - faces S   edge #29  length  24.5 m
  - faces E   edge #30  length  14.5 m
  - faces S   edge #31  length   7.1 m
  - faces W   edge #32  length  13.0 m
  - faces S   edge #35  length  14.8 m
  - faces E   edge #36  length  21.9 m
  - faces S   edge #37  length  42.9 m
  - faces W   edge #38  length  36.9 m
  - faces S   edge #39  length  15.8 m
  - faces E   edge #40  length  37.1 m
  - faces S   edge #41  length   9.1 m
  - faces S   edge #43  length  19.4 m
  - faces E   edge #44  length  15.8 m
  - faces N   edge #45  length  30.0 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  30.2 m
  - p0_1     block  flat  eave  30.2 m
  - p0_2     block  flat  eave  30.2 m
  - p0_3     block  flat  eave  30.2 m
  - p0_4     block  flat  eave  30.2 m
  - p0_5     block  flat  eave  30.2 m
  - p0_6     block  flat  eave  30.2 m
  - p1       block  flat  eave  46.9 m
  - p2       block  flat  eave   5.5 m
  - p3       block  flat  eave  30.6 m
  - p4       block  flat  eave   5.7 m
  - p5       block  flat  eave   4.1 m
  - p6       block  flat  eave  30.1 m
  - p7       block  flat  eave  34.7 m
  - p8       block  flat  eave  26.2 m
  - p9       block  flat  eave  38.4 m
  - p10      block  flat  eave  14.3 m
  - p11      block  flat  eave  28.5 m
  - p12_0    block  flat  eave   6.6 m
  - p12_1    block  flat  eave   6.6 m
  - p13      block  flat  eave   9.4 m
  - p14      block  flat  eave  34.4 m
  - p15      block  flat  eave  30.1 m
  - p16      block  flat  eave  35.4 m
  - p17      block  flat  eave  33.7 m
  - p18      block  flat  eave  33.7 m
  - p19      block  flat  eave  37.4 m
  - p20      block  flat  eave  30.0 m
  - p21      block  flat  eave  30.1 m
  - p22      block  flat  eave   3.7 m
  - p24      block  flat  eave  35.4 m
  - p25      block  flat  eave   3.7 m
  - p26      block  flat  eave  10.1 m
  - p27      block  flat  eave   7.9 m
  - tower0   tower  pyramid eave  29.8 m
  - tower1   tower  flat  eave  34.8 m
  - tower2   tower  flat  eave  19.5 m
  - tower3   tower  flat  eave  35.2 m
  - tower4   tower  flat  eave  36.0 m
  - tower5   tower  flat  eave  29.9 m
  - tower6   tower  flat  eave  38.2 m
  - tower7   tower  flat  eave  38.1 m
  - tower8   tower  flat  eave  38.2 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/center_for_health_sciences.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/center_for_health_sciences.json PROCGEN_SLUG=pilot_{MODEL}_center_for_health_sciences PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/center_for_health_sciences.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/center_for_health_sciences/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/center_for_health_sciences/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/center_for_health_sciences.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
