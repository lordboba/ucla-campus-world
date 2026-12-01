# Pilot task: Ackerman Union (`ackerman_union`)

Make the generated model of **Ackerman Union** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/ackerman_union/221842052722214.jpg` (Mapillary, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/ackerman_union/sv_W.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/ackerman_union/user_plaza_N.jpg` (photo from the user, no pose: reference only)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ackerman_union/cmp_221842052722214.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ackerman_union/cmp_221842052722214_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ackerman_union/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ackerman_union/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ackerman_union/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ackerman_union/corner_SW.png`
- Current generator choice: style `modern_stucco`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces E   edge #0   length  13.2 m
  - faces N   edge #1   length   7.9 m
  - faces E   edge #2   length   7.6 m
  - faces N   edge #3   length   5.1 m
  - faces E   edge #4   length   8.0 m
  - faces E   edge #6   length   9.8 m
  - faces N   edge #7   length   4.3 m
  - faces N   edge #9   length  26.2 m
  - faces W   edge #10  length  10.1 m
  - faces NW  edge #13  length  12.2 m
  - faces N   edge #16  length   9.4 m
  - faces W   edge #19  length   9.2 m
  - faces W   edge #21  length  14.7 m
  - faces W   edge #23  length  25.5 m
  - faces W   edge #25  length   6.6 m
  - faces S   edge #26  length  18.7 m
  - faces W   edge #27  length  33.6 m
  - faces S   edge #30  length   8.3 m
  - faces E   edge #31  length  11.7 m
  - faces S   edge #32  length  45.0 m
  - faces E   edge #33  length   8.3 m
  - faces E   edge #35  length  55.5 m
  - faces N   edge #36  length   4.2 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  23.1 m
  - p0_1     block  flat  eave  23.1 m
  - p0_2     block  flat  eave  23.1 m
  - p0_3     block  flat  eave  23.1 m
  - p1       block  flat  eave   9.1 m
  - p2       block  flat  eave  13.0 m
  - p3       block  flat  eave  12.8 m
  - p4_0     block  flat  eave  13.6 m
  - p4_1     block  flat  eave  13.6 m
  - p5       block  hip   eave  12.3 m
  - p6       block  flat  eave  12.8 m
  - p8_0     block  hip   eave   8.7 m
  - p8_1     block  hip   eave   8.7 m
  - p9       block  flat  eave  24.3 m
  - p10      block  flat  eave  11.6 m
  - tower0   tower  flat  eave  22.8 m
  - tower1   tower  flat  eave  22.7 m
  - tower2   tower  flat  eave  26.7 m
  - tower3   tower  flat  eave  26.7 m
  - tower4   tower  flat  eave  13.2 m
  - tower5   tower  flat  eave  22.8 m
  - tower6   tower  pyramid eave  13.2 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/ackerman_union.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/ackerman_union.json PROCGEN_SLUG=pilot_{MODEL}_ackerman_union PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/ackerman_union.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/ackerman_union/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/ackerman_union/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/ackerman_union.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
