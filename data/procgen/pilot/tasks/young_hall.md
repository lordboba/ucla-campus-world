# Pilot task: Young Hall (`young_hall`)

Make the generated model of **Young Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/young_hall/sv_W.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/young_hall/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/young_hall/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/young_hall/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/young_hall/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #0   length  50.7 m
  - faces S   edge #1   length  33.1 m
  - faces W   edge #2   length  11.4 m
  - faces S   edge #3   length  10.0 m
  - faces W   edge #4   length  33.1 m
  - faces S   edge #5   length  21.2 m
  - faces E   edge #6   length  44.7 m
  - faces S   edge #7   length  61.7 m
  - faces E   edge #8   length  21.1 m
  - faces N   edge #9   length  54.6 m
  - faces E   edge #10  length   4.5 m
  - faces N   edge #11  length   6.6 m
  - faces E   edge #12  length  26.7 m
  - faces S   edge #13  length   8.1 m
  - faces E   edge #14  length   5.5 m
  - faces N   edge #15  length   8.2 m
  - faces E   edge #16  length   8.1 m
  - faces S   edge #17  length   6.4 m
  - faces E   edge #18  length   5.3 m
  - faces N   edge #19  length  33.6 m
  - faces W   edge #20  length  49.9 m
  - faces N   edge #21  length  23.4 m
  - faces E   edge #22  length  31.8 m
  - faces N   edge #23  length  15.9 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  18.8 m
  - p0_1     block  flat  eave  18.8 m
  - p0_2     block  flat  eave  18.8 m
  - p0_3     block  flat  eave  18.8 m
  - p1       block  flat  eave  15.3 m
  - p2_0     block  hip   eave  23.4 m
  - p2_1     block  hip   eave  23.4 m
  - p2_2     block  hip   eave  23.4 m
  - p3       block  flat  eave  15.2 m
  - p4       block  flat  eave  25.8 m
  - p5       block  flat  eave  10.9 m
  - p6_0     block  flat  eave  16.0 m
  - p6_1     block  flat  eave  16.0 m
  - p6_2     block  flat  eave  16.0 m
  - p6_3     block  flat  eave  16.0 m
  - p7_0     block  hip   eave  15.8 m
  - p7_1     block  hip   eave  15.8 m
  - p7_2     block  hip   eave  15.8 m
  - p9       block  flat  eave   3.0 m
  - tower0   tower  flat  eave  26.9 m
  - tower1   tower  flat  eave  26.6 m
  - tower2   tower  pyramid eave  23.3 m
  - tower3   tower  flat  eave  26.9 m
  - tower4   tower  flat  eave  26.8 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/young_hall.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/young_hall.json PROCGEN_SLUG=pilot_{MODEL}_young_hall PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/young_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/young_hall/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/young_hall/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/young_hall.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
