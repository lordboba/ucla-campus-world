# Pilot task: Rieber Hall (`rieber_hall`)

Make the generated model of **Rieber Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/rieber_hall/994751917039814.jpg` (Mapillary, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/rieber_hall/cmp_994751917039814.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/rieber_hall/cmp_994751917039814_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/rieber_hall/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/rieber_hall/corner_SW.png`
- Current generator choice: style `modern_stucco`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #0   length  13.3 m
  - faces N   edge #1   length  11.3 m
  - faces W   edge #2   length  26.5 m
  - faces S   edge #3   length  10.3 m
  - faces W   edge #4   length  20.6 m
  - faces N   edge #5   length   4.4 m
  - faces W   edge #6   length  12.4 m
  - faces N   edge #7   length  13.8 m
  - faces W   edge #8   length  18.0 m
  - faces S   edge #9   length   4.7 m
  - faces W   edge #10  length  19.1 m
  - faces S   edge #11  length  61.0 m
  - faces E   edge #12  length  24.0 m
  - faces N   edge #13  length   4.6 m
  - faces E   edge #14  length  13.7 m
  - faces N   edge #15  length  25.7 m
  - faces E   edge #16  length  12.6 m
  - faces E   edge #18  length  20.5 m
  - faces S   edge #19  length   5.0 m
  - faces E   edge #20  length  26.7 m
  - faces N   edge #21  length   5.0 m
  - faces E   edge #22  length  13.4 m
  - faces N   edge #23  length  17.7 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave   5.3 m
  - p0_1     block  flat  eave   5.3 m
  - p0_2     block  flat  eave   5.3 m
  - p0_3     block  flat  eave   5.3 m
  - p1       block  flat  eave  26.5 m
  - p2       block  flat  eave  26.5 m
  - p3       block  flat  eave   5.3 m
  - p4       block  flat  eave   4.5 m
  - p6       block  flat  eave   5.3 m
  - p8       block  hip   eave   8.4 m
  - tower0   tower  flat  eave  26.4 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/rieber_hall.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/rieber_hall.json PROCGEN_SLUG=pilot_{MODEL}_rieber_hall PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/rieber_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/rieber_hall/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/rieber_hall/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/rieber_hall.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
