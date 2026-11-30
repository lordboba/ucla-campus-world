# Pilot task: Courtside (`courtside`)

Make the generated model of **Courtside** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/courtside/sv_SE.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/courtside/cmp_sv_SE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/courtside/cmp_sv_SE_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/courtside/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/courtside/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces SE  edge #0   length   9.1 m
  - faces SE  edge #2   length   4.4 m
  - faces SE  edge #6   length   4.2 m
  - faces SE  edge #10  length   6.8 m
  - faces SE  edge #14  length   4.4 m
  - faces SE  edge #18  length   4.5 m
  - faces SE  edge #20  length   9.1 m
  - faces NE  edge #23  length   4.7 m
  - faces NE  edge #27  length   4.5 m
  - faces NE  edge #31  length   4.7 m
  - faces NE  edge #40  length   4.7 m
  - faces NE  edge #44  length   4.6 m
  - faces NE  edge #52  length   4.7 m
  - faces NE  edge #56  length   4.5 m
  - faces NE  edge #60  length   4.7 m
  - faces NW  edge #63  length   9.3 m
  - faces NW  edge #65  length   4.5 m
  - faces NW  edge #69  length   4.5 m
  - faces NW  edge #73  length   5.8 m
  - faces NW  edge #77  length   4.6 m
  - faces NW  edge #81  length   4.5 m
  - faces NW  edge #83  length   9.0 m
  - faces SW  edge #86  length   4.8 m
  - faces SW  edge #90  length   4.3 m
  - faces SW  edge #94  length   4.6 m
  - faces SW  edge #102 length   4.4 m
  - faces SW  edge #106 length   4.3 m
  - faces SW  edge #113 length   4.5 m
  - faces SW  edge #117 length   4.3 m
  - faces SW  edge #121 length   4.8 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  hip   eave  12.3 m
  - p1_0     block  hip   eave  12.0 m
  - p1_1     block  hip   eave  12.0 m
  - p2       block  flat  eave  13.7 m
  - p3       block  flat  eave  12.9 m
  - p4       block  flat  eave  10.9 m
  - p5       block  flat  eave  14.7 m
  - p6       block  flat  eave  13.0 m
  - p7       block  flat  eave  14.7 m
  - p8       block  flat  eave  14.7 m
  - p9       block  flat  eave  14.7 m
  - p10_0    block  flat  eave  13.5 m
  - p10_1    block  flat  eave  13.5 m
  - p11      block  flat  eave  10.2 m
  - p12      block  flat  eave  14.9 m
  - p13_0    block  hip   eave  12.3 m
  - p13_1    block  hip   eave  12.3 m
  - p13_2    block  hip   eave  12.3 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/courtside.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/courtside.json PROCGEN_SLUG=pilot_{MODEL}_courtside PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/courtside.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/courtside/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/courtside/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/courtside.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
