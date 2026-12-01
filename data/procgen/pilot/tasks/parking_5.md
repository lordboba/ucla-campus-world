# Pilot task: Parking 5 (`parking_5`)

Make the generated model of **Parking 5** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/parking_5/sv_E.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/parking_5/sv_E_2.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/parking_5/sv_W.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_5/cmp_sv_E.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_5/cmp_sv_E_2.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_5/cmp_sv_E_2_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_5/cmp_sv_E_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_5/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_5/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_5/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/parking_5/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces S   edge #0   length  41.5 m
  - faces E   edge #1   length  65.0 m
  - faces E   edge #2   length  12.4 m
  - faces E   edge #4   length  70.8 m
  - faces N   edge #5   length   4.9 m
  - faces E   edge #6   length   5.2 m
  - faces N   edge #7   length  25.9 m
  - faces W   edge #8   length  63.4 m
  - faces N   edge #9   length  18.6 m
  - faces W   edge #10  length  14.3 m
  - faces W   edge #11  length  36.6 m
  - faces S   edge #12  length  18.1 m
  - faces W   edge #13  length  14.6 m
  - faces W   edge #14  length   8.0 m
  - faces W   edge #15  length   9.7 m
  - faces NW  edge #16  length  10.7 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave   7.9 m
  - p0_1     block  flat  eave   7.9 m
  - p0_2     block  flat  eave   7.9 m
  - p0_3     block  flat  eave   7.9 m
  - p0_4     block  flat  eave   7.9 m
  - p1       block  flat  eave  19.6 m
  - p2       block  flat  eave  11.9 m
  - p3       block  hip   eave   7.2 m
  - p4       block  flat  eave  23.8 m
  - tower0   tower  flat  eave   7.1 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/parking_5.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/parking_5.json PROCGEN_SLUG=pilot_{MODEL}_parking_5 PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/parking_5.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/parking_5/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/parking_5/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/parking_5.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
