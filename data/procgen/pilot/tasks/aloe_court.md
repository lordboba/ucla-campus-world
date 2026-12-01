# Pilot task: Aloe Court (`aloe_court`)

Make the generated model of **Aloe Court** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/aloe_court/sv_SE.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/aloe_court/cmp_sv_SE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/aloe_court/cmp_sv_SE_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/aloe_court/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/aloe_court/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces SE  edge #0   length  12.8 m
  - faces SE  edge #2   length   9.4 m
  - faces SE  edge #6   length  11.3 m
  - faces SE  edge #10  length   5.0 m
  - faces SE  edge #12  length   4.3 m
  - faces SE  edge #14  length   4.3 m
  - faces NE  edge #15  length   4.2 m
  - faces NE  edge #17  length  18.0 m
  - faces NE  edge #18  length  13.2 m
  - faces NE  edge #22  length   6.1 m
  - faces NW  edge #35  length   4.1 m
  - faces NW  edge #37  length   9.9 m
  - faces NW  edge #51  length  10.1 m
  - faces NE  edge #52  length   4.3 m
  - faces NW  edge #53  length   4.4 m
  - faces NW  edge #59  length   7.8 m
  - faces SW  edge #60  length  12.7 m
  - faces SE  edge #61  length   5.4 m
  - faces SE  edge #65  length  12.0 m
  - faces NW  edge #69  length   9.0 m
  - faces SW  edge #70  length   7.5 m
  - faces SW  edge #74  length  12.4 m
  - faces SW  edge #78  length   5.6 m
  - faces NW  edge #79  length   4.5 m
  - faces SW  edge #80  length   4.1 m
  - faces SW  edge #84  length  10.6 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  hip   eave  16.0 m
  - p0_1     block  hip   eave  16.0 m
  - p0_2     block  hip   eave  16.0 m
  - p0_3     block  hip   eave  16.0 m
  - p0_4     block  hip   eave  16.0 m
  - p0_5     block  hip   eave  16.0 m
  - p1       block  flat  eave   5.3 m
  - p2       block  hip   eave  15.9 m
  - p3       block  hip   eave   6.6 m
  - p4       block  flat  eave  17.0 m
  - p5       block  hip   eave   9.6 m
  - p6       block  hip   eave   6.9 m
  - p7       block  flat  eave  11.2 m
  - p8       block  hip   eave   4.5 m
  - p9       block  hip   eave  13.4 m
  - p10      block  flat  eave  13.7 m
  - p11      block  hip   eave   7.6 m
  - p12      block  flat  eave  17.1 m
  - p13      block  hip   eave   6.5 m
  - p14      block  flat  eave  16.6 m
  - p15      block  flat  eave  17.2 m
  - p17      block  flat  eave  17.1 m
  - p18      block  gable eave  10.6 m
  - p20      block  flat  eave  14.2 m
  - tower0   tower  pyramid eave  13.0 m
  - tower1   tower  flat  eave  13.3 m
  - tower2   tower  pyramid eave  17.3 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/aloe_court.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/aloe_court.json PROCGEN_SLUG=pilot_{MODEL}_aloe_court PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/aloe_court.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/aloe_court/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/aloe_court/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/aloe_court.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
