# Pilot task: John Wooden Center (`john_wooden_center`)

Make the generated model of **John Wooden Center** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/john_wooden_center/sv_N.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/john_wooden_center/sv_S.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/john_wooden_center/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/john_wooden_center/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/john_wooden_center/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/john_wooden_center/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/john_wooden_center/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/john_wooden_center/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #1   length   7.5 m
  - faces S   edge #2   length  18.9 m
  - faces W   edge #3   length  14.3 m
  - faces N   edge #4   length  18.9 m
  - faces W   edge #6   length  19.6 m
  - faces S   edge #7   length   6.8 m
  - faces S   edge #8   length  29.0 m
  - faces S   edge #10  length  46.3 m
  - faces SE  edge #11  length  19.1 m
  - faces NE  edge #12  length   7.4 m
  - faces SE  edge #13  length   7.9 m
  - faces NE  edge #14  length   8.9 m
  - faces E   edge #15  length  50.1 m
  - faces E   edge #17  length   4.2 m
  - faces N   edge #26  length  75.9 m
  - faces W   edge #28  length  58.2 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  13.2 m
  - p0_1     block  flat  eave  13.2 m
  - p0_2     block  flat  eave  13.2 m
  - p0_3     block  flat  eave  13.2 m
  - p0_4     block  flat  eave  13.2 m
  - p0_5     block  flat  eave  13.2 m
  - p0_6     block  flat  eave  13.2 m
  - p0_7     block  flat  eave  13.2 m
  - p1       block  flat  eave  11.5 m
  - p2       block  flat  eave  12.5 m
  - p3       block  flat  eave   9.9 m
  - p4       block  flat  eave  10.0 m
  - p5       block  hip   eave   5.9 m
  - p6       block  flat  eave   9.7 m
  - p7       block  flat  eave  10.4 m
  - p8_0     block  hip   eave  11.0 m
  - p8_1     block  hip   eave  11.0 m
  - p9_0     block  flat  eave  10.4 m
  - p9_1     block  flat  eave  10.4 m
  - p10      block  flat  eave  11.5 m
  - tower0   tower  flat  eave   9.7 m
  - tower1   tower  flat  eave  11.3 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/john_wooden_center.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/john_wooden_center.json PROCGEN_SLUG=pilot_{MODEL}_john_wooden_center PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/john_wooden_center.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/john_wooden_center/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/john_wooden_center/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/john_wooden_center.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
