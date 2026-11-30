# Pilot task: California Nanosystems Institute (`california_nanosystems_institute`)

Make the generated model of **California Nanosystems Institute** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/california_nanosystems_institute/sv_W.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/california_nanosystems_institute/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/california_nanosystems_institute/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/california_nanosystems_institute/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/california_nanosystems_institute/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces E   edge #1   length   4.9 m
  - faces S   edge #2   length  19.3 m
  - faces W   edge #3   length   5.0 m
  - faces S   edge #4   length  32.6 m
  - faces E   edge #5   length   5.0 m
  - faces S   edge #6   length  19.2 m
  - faces W   edge #7   length   5.0 m
  - faces S   edge #8   length   4.2 m
  - faces E   edge #9   length   6.4 m
  - faces E   edge #11  length  58.7 m
  - faces E   edge #13  length   6.4 m
  - faces N   edge #14  length   4.5 m
  - faces W   edge #15  length   5.5 m
  - faces N   edge #16  length  18.9 m
  - faces E   edge #17  length   5.3 m
  - faces N   edge #18  length  33.2 m
  - faces W   edge #19  length   5.7 m
  - faces N   edge #20  length  18.4 m
  - faces E   edge #21  length   5.8 m
  - faces N   edge #22  length   4.8 m
  - faces W   edge #23  length   6.4 m
  - faces W   edge #25  length  64.9 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  19.6 m
  - p0_1     block  flat  eave  19.6 m
  - p0_2     block  flat  eave  19.6 m
  - p0_3     block  flat  eave  19.6 m
  - p0_4     block  flat  eave  19.6 m
  - p1       block  flat  eave  19.5 m
  - p2       block  hip   eave  21.8 m
  - p3       block  flat  eave  21.8 m
  - p5       block  flat  eave  15.1 m
  - p6       block  flat  eave  15.0 m
  - p7       block  flat  eave  -0.2 m
  - p8       block  flat  eave  -0.2 m
  - p9       block  flat  eave  15.1 m
  - p10      block  flat  eave  15.2 m
  - p11      block  flat  eave  18.9 m
  - p12      block  flat  eave  -0.2 m
  - p13      block  flat  eave  -0.2 m
  - tower0   tower  flat  eave  24.2 m
  - tower1   tower  flat  eave  22.1 m
  - tower2   tower  pyramid eave  10.1 m
  - tower3   tower  flat  eave  22.0 m
  - tower4   tower  flat  eave  24.3 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/california_nanosystems_institute.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/california_nanosystems_institute.json PROCGEN_SLUG=pilot_{MODEL}_california_nanosystems_institute PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/california_nanosystems_institute.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/california_nanosystems_institute/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/california_nanosystems_institute/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/california_nanosystems_institute.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
