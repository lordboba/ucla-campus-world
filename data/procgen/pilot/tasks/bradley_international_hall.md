# Pilot task: Bradley International Hall (`bradley_international_hall`)

Make the generated model of **Bradley International Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/bradley_international_hall/sv_N.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/bradley_international_hall/sv_N_2.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/bradley_international_hall/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/bradley_international_hall/cmp_sv_N_2.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/bradley_international_hall/cmp_sv_N_2_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/bradley_international_hall/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/bradley_international_hall/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/bradley_international_hall/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces S   edge #13  length  10.5 m
  - faces E   edge #14  length   6.3 m
  - faces S   edge #15  length  11.8 m
  - faces E   edge #18  length  29.6 m
  - faces E   edge #20  length  19.8 m
  - faces E   edge #22  length   8.3 m
  - faces N   edge #23  length  36.9 m
  - faces W   edge #24  length   8.1 m
  - faces W   edge #26  length  22.4 m
  - faces W   edge #28  length  11.0 m
  - faces S   edge #29  length   7.5 m
  - faces N   edge #33  length  41.7 m
  - faces W   edge #34  length   8.2 m
  - faces N   edge #35  length   5.6 m
  - faces N   edge #37  length   4.3 m
  - faces W   edge #38  length   8.3 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  13.0 m
  - p0_1     block  flat  eave  13.0 m
  - p1       block  flat  eave   2.9 m
  - p2       block  flat  eave   6.5 m
  - p3       block  flat  eave   6.5 m
  - p4       block  flat  eave  10.3 m
  - p5       block  hip   eave   6.1 m
  - p6       block  flat  eave  15.4 m
  - p7       block  flat  eave  14.5 m
  - tower0   tower  pyramid eave   7.2 m
  - tower1   tower  flat  eave   9.9 m
  - tower2   tower  flat  eave  15.1 m
  - tower3   tower  flat  eave  16.9 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/bradley_international_hall.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/bradley_international_hall.json PROCGEN_SLUG=pilot_{MODEL}_bradley_international_hall PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/bradley_international_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/bradley_international_hall/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/bradley_international_hall/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/bradley_international_hall.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
