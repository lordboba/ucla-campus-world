# Pilot task: Covel Commons (Sunset Village) (`covel_commons_sunset_village`)

Make the generated model of **Covel Commons (Sunset Village)** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/covel_commons_sunset_village/sv_N.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/covel_commons_sunset_village/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/covel_commons_sunset_village/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/covel_commons_sunset_village/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/covel_commons_sunset_village/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #0   length  12.8 m
  - faces W   edge #2   length   7.1 m
  - faces W   edge #3   length   4.7 m
  - faces W   edge #8   length   9.9 m
  - faces S   edge #9   length   9.7 m
  - faces S   edge #10  length   9.0 m
  - faces S   edge #12  length   9.1 m
  - faces S   edge #14  length  35.3 m
  - faces S   edge #16  length   4.9 m
  - faces S   edge #17  length   5.3 m
  - faces SE  edge #18  length   6.7 m
  - faces SE  edge #19  length   5.2 m
  - faces E   edge #20  length   6.8 m
  - faces E   edge #21  length   8.2 m
  - faces SE  edge #25  length   7.2 m
  - faces NE  edge #26  length   7.0 m
  - faces NW  edge #27  length   7.9 m
  - faces N   edge #34  length  35.1 m
  - faces N   edge #36  length   9.1 m
  - faces N   edge #38  length  16.6 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  22.1 m
  - p0_1     block  flat  eave  22.1 m
  - p0_2     block  flat  eave  22.1 m
  - p0_3     block  flat  eave  22.1 m
  - p0_4     block  flat  eave  22.1 m
  - p0_5     block  flat  eave  22.1 m
  - p0_6     block  flat  eave  22.1 m
  - p0_7     block  flat  eave  22.1 m
  - p0_8     block  flat  eave  22.1 m
  - p0_9     block  flat  eave  22.1 m
  - p1       block  hip   eave  14.6 m
  - p2_0     block  flat  eave  19.1 m
  - p2_1     block  flat  eave  19.1 m
  - p3       block  flat  eave  19.1 m
  - p4       block  hip   eave   4.1 m
  - p5       block  hip   eave  14.7 m
  - p6       block  flat  eave  11.4 m
  - p7       block  hip   eave  14.6 m
  - p8       block  hip   eave  17.1 m
  - p9       block  hip   eave  21.1 m
  - p10      block  flat  eave  18.8 m
  - p12      block  flat  eave  16.4 m
  - tower0   tower  flat  eave  21.4 m
  - tower1   tower  flat  eave  21.1 m
  - tower2   tower  flat  eave   5.3 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/covel_commons_sunset_village.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/covel_commons_sunset_village.json PROCGEN_SLUG=pilot_{MODEL}_covel_commons_sunset_village PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/covel_commons_sunset_village.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/covel_commons_sunset_village/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/covel_commons_sunset_village/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/covel_commons_sunset_village.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
