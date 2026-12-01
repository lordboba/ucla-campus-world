# Pilot task: Murphy Hall (`murphy_hall`)

Make the generated model of **Murphy Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/murphy_hall/sv_N.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/murphy_hall/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/murphy_hall/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/murphy_hall/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/murphy_hall/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #0   length  17.1 m
  - faces W   edge #2   length   4.0 m
  - faces N   edge #3   length   9.0 m
  - faces N   edge #5   length  52.6 m
  - faces N   edge #7   length   8.4 m
  - faces E   edge #8   length  16.7 m
  - faces N   edge #9   length   5.1 m
  - faces E   edge #10  length   4.3 m
  - faces N   edge #11  length  28.4 m
  - faces W   edge #12  length  18.4 m
  - faces S   edge #13  length   4.7 m
  - faces W   edge #14  length   5.1 m
  - faces S   edge #15  length   5.8 m
  - faces W   edge #16  length  35.5 m
  - faces W   edge #18  length  16.0 m
  - faces S   edge #19  length  25.4 m
  - faces E   edge #20  length  27.4 m
  - faces S   edge #21  length  10.3 m
  - faces E   edge #22  length   5.3 m
  - faces S   edge #23  length  11.4 m
  - faces E   edge #24  length   6.0 m
  - faces S   edge #25  length  29.2 m
  - faces W   edge #26  length   6.4 m
  - faces S   edge #27  length  11.4 m
  - faces S   edge #29  length  10.6 m
  - faces W   edge #30  length  10.8 m
  - faces S   edge #31  length  23.8 m
  - faces E   edge #32  length  34.0 m
  - faces S   edge #33  length   9.2 m
  - faces E   edge #34  length  17.3 m
  - faces N   edge #35  length  35.6 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  hip   eave  16.6 m
  - p0_1     block  hip   eave  16.6 m
  - p0_2     block  hip   eave  16.6 m
  - p0_3     block  hip   eave  16.6 m
  - p1       block  hip   eave  14.9 m
  - p2       block  flat  eave  14.0 m
  - p3       block  hip   eave  12.1 m
  - p5       block  flat  eave  12.8 m
  - p6       block  flat  eave  15.2 m
  - p7_0     block  hip   eave  16.3 m
  - p7_1     block  hip   eave  16.3 m
  - p8       block  flat  eave   3.2 m
  - p9       block  flat  eave  16.9 m
  - p10      block  flat  eave   3.7 m
  - p11      block  flat  eave  17.0 m
  - p12_0    block  hip   eave  11.6 m
  - p12_1    block  hip   eave  11.6 m
  - p13      block  flat  eave  20.3 m
  - p14      block  flat  eave   7.8 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/murphy_hall.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/murphy_hall.json PROCGEN_SLUG=pilot_{MODEL}_murphy_hall PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/murphy_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/murphy_hall/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/murphy_hall/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/murphy_hall.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
