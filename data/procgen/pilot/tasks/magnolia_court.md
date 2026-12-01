# Pilot task: Magnolia Court (`magnolia_court`)

Make the generated model of **Magnolia Court** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/magnolia_court/sv_SE.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/magnolia_court/cmp_sv_SE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/magnolia_court/cmp_sv_SE_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/magnolia_court/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/magnolia_court/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces NE  edge #0   length  22.9 m
  - faces NW  edge #13  length   4.0 m
  - faces NW  edge #15  length  10.0 m
  - faces NW  edge #29  length   6.8 m
  - faces NW  edge #33  length   7.2 m
  - faces SW  edge #34  length   4.4 m
  - faces SW  edge #38  length   4.5 m
  - faces SE  edge #39  length   5.9 m
  - faces NW  edge #41  length   7.2 m
  - faces SW  edge #42  length   6.3 m
  - faces SW  edge #44  length   7.2 m
  - faces SE  edge #47  length   7.2 m
  - faces SW  edge #48  length   9.2 m
  - faces SE  edge #49  length   7.5 m
  - faces NE  edge #50  length  12.3 m
  - faces SE  edge #57  length   4.4 m
  - faces SE  edge #63  length   5.4 m
  - faces NE  edge #64  length   4.4 m
  - faces SW  edge #66  length   7.2 m
  - faces SW  edge #68  length   7.5 m
  - faces SW  edge #72  length   9.4 m
  - faces SW  edge #74  length   5.6 m
  - faces NW  edge #85  length   7.0 m
  - faces NE  edge #86  length   4.4 m
  - faces NW  edge #89  length   7.0 m
  - faces NE  edge #94  length   6.8 m
  - faces NW  edge #101 length   4.3 m
  - faces SW  edge #102 length   4.3 m
  - faces SW  edge #106 length  10.5 m
  - faces SE  edge #107 length  12.5 m
  - faces SE  edge #109 length   9.4 m
  - faces SE  edge #111 length   4.3 m
  - faces SE  edge #113 length  11.2 m
  - faces SE  edge #117 length   5.1 m
  - faces SE  edge #119 length   4.2 m
  - faces SE  edge #121 length   4.3 m
  - faces NE  edge #122 length   4.2 m
  - faces NE  edge #124 length  17.8 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  hip   eave  13.5 m
  - p0_1     block  hip   eave  13.5 m
  - p0_2     block  hip   eave  13.5 m
  - p0_3     block  hip   eave  13.5 m
  - p1       block  hip   eave   4.2 m
  - p2       block  hip   eave   7.9 m
  - p3       block  flat  eave  14.7 m
  - p4       block  hip   eave   8.3 m
  - p5       block  hip   eave   5.4 m
  - p6       block  hip   eave   7.8 m
  - p7       block  hip   eave  10.9 m
  - p8       block  flat  eave  14.6 m
  - p9       block  flat  eave  14.7 m
  - p10      block  gable eave  10.7 m
  - p11      block  flat  eave  14.6 m
  - p13      block  flat  eave   8.8 m
  - p14      block  flat  eave  11.7 m
  - p15      block  hip   eave   8.1 m
  - tower0   tower  flat  eave  10.6 m
  - tower1   tower  pyramid eave  13.7 m
  - tower2   tower  flat  eave  16.7 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/magnolia_court.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/magnolia_court.json PROCGEN_SLUG=pilot_{MODEL}_magnolia_court PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/magnolia_court.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/magnolia_court/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/magnolia_court/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/magnolia_court.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
