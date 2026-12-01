# Pilot task: Easton Softball Stadium (`easton_softball_stadium`)

Make the generated model of **Easton Softball Stadium** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/easton_softball_stadium/sv_SW.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/easton_softball_stadium/sv_SE.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/easton_softball_stadium/cmp_sv_SE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/easton_softball_stadium/cmp_sv_SE_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/easton_softball_stadium/cmp_sv_SW.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/easton_softball_stadium/cmp_sv_SW_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/easton_softball_stadium/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/easton_softball_stadium/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces SE  edge #0   length   6.4 m
  - faces SW  edge #1   length  17.4 m
  - faces S   edge #2   length  27.8 m
  - faces SE  edge #3   length  33.9 m
  - faces E   edge #5   length  24.9 m
  - faces NE  edge #6   length  15.4 m
  - faces NE  edge #7   length   8.0 m
  - faces NE  edge #8   length   8.3 m
  - faces N   edge #9   length   9.6 m
  - faces N   edge #10  length  14.4 m
  - faces N   edge #11  length   5.5 m
  - faces N   edge #12  length   4.9 m
  - faces NW  edge #13  length  11.3 m
  - faces NW  edge #14  length   7.7 m
  - faces NW  edge #15  length   8.1 m
  - faces NW  edge #16  length   9.7 m
  - faces NW  edge #17  length  11.7 m
  - faces W   edge #18  length  19.1 m
  - faces SW  edge #19  length  26.7 m
  - faces SW  edge #20  length  16.0 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  flat  eave   2.1 m
  - p1       block  hip   eave   8.1 m
  - p2       block  flat  eave   4.0 m
  - p3       block  hip   eave   4.4 m
  - p4       block  flat  eave   5.2 m
  - tower0   tower  pyramid eave   6.9 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/easton_softball_stadium.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/easton_softball_stadium.json PROCGEN_SLUG=pilot_{MODEL}_easton_softball_stadium PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/easton_softball_stadium.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/easton_softball_stadium/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/easton_softball_stadium/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/easton_softball_stadium.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
