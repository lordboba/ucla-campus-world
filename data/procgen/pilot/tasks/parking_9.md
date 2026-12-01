# Pilot task: Parking 9 (`parking_9`)

Make the generated model of **Parking 9** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/parking_9/311967903612296.jpg` (Mapillary, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/parking_9/sv_N.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/parking_9/sv_N_2.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_9/cmp_311967903612296.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_9/cmp_311967903612296_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_9/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_9/cmp_sv_N_2.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_9/cmp_sv_N_2_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_9/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_9/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_9/corner_SW.png`
- Current generator choice: style `modern_concrete`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces N   edge #0   length  46.3 m
  - faces E   edge #1   length  18.4 m
  - faces N   edge #2   length  58.1 m
  - faces E   edge #3   length   5.5 m
  - faces N   edge #4   length  38.9 m
  - faces W   edge #5   length   5.7 m
  - faces N   edge #6   length  17.5 m
  - faces N   edge #8   length   7.4 m
  - faces W   edge #9   length   8.2 m
  - faces W   edge #11  length  52.5 m
  - faces S   edge #12  length  99.9 m
  - faces W   edge #13  length   6.7 m
  - faces S   edge #14  length   9.1 m
  - faces E   edge #15  length   4.1 m
  - faces N   edge #16  length   6.5 m
  - faces S   edge #18  length  68.4 m
  - faces E   edge #19  length  39.6 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  12.3 m
  - p0_1     block  flat  eave  12.3 m
  - p0_2     block  flat  eave  12.3 m
  - p0_3     block  flat  eave  12.3 m
  - p1       block  flat  eave   9.8 m
  - p2       block  flat  eave  31.3 m
  - p3       block  flat  eave  14.1 m
  - p4       block  hip   eave  13.8 m
  - p5       block  flat  eave  33.3 m
  - p6_0     block  flat  eave  26.8 m
  - p6_1     block  flat  eave  26.8 m
  - p6_2     block  flat  eave  26.8 m
  - p7       block  flat  eave  11.5 m
  - p8       block  flat  eave  11.5 m
  - p9       block  flat  eave  30.6 m
  - p10      block  hip   eave  14.2 m
  - p11      block  flat  eave  14.3 m
  - p12      block  flat  eave  11.5 m
  - p13      block  flat  eave  11.5 m
  - tower0   tower  pyramid eave  22.4 m
  - tower1   tower  pyramid eave  31.1 m
  - tower2   tower  flat  eave  15.1 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/parking_9.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/parking_9.json PROCGEN_SLUG=pilot_{MODEL}_parking_9 PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/parking_9.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/parking_9/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/parking_9/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/parking_9.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
