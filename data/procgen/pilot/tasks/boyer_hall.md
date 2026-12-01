# Pilot task: Boyer Hall (`boyer_hall`)

Make the generated model of **Boyer Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/boyer_hall/sv_S.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/boyer_hall/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/boyer_hall/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/boyer_hall/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/boyer_hall/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces N   edge #9   length   5.5 m
  - faces N   edge #15  length   4.5 m
  - faces N   edge #17  length   5.1 m
  - faces W   edge #22  length   6.8 m
  - faces W   edge #30  length   6.8 m
  - faces S   edge #35  length   5.2 m
  - faces S   edge #47  length   4.6 m
  - faces N   edge #51  length   4.9 m
  - faces W   edge #56  length   6.8 m
  - faces S   edge #61  length   9.5 m
  - faces S   edge #67  length   5.5 m
  - faces S   edge #70  length   5.9 m
  - faces E   edge #75  length   6.7 m
  - faces N   edge #82  length   6.1 m
  - faces E   edge #97  length   6.4 m
  - faces E   edge #105 length   6.5 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  32.5 m
  - p0_1     block  flat  eave  32.5 m
  - p0_2     block  flat  eave  32.5 m
  - p0_3     block  flat  eave  32.5 m
  - p1       block  flat  eave  27.6 m
  - p2_0     block  flat  eave  27.6 m
  - p2_1     block  flat  eave  27.6 m
  - p3       block  flat  eave  27.6 m
  - p4       block  flat  eave  35.9 m
  - p5       block  flat  eave  35.9 m
  - p6       block  flat  eave  35.9 m
  - p7       block  flat  eave  35.9 m
  - p8       block  flat  eave  28.1 m
  - tower0   tower  pyramid eave  33.0 m
  - tower1   tower  flat  eave  35.3 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/boyer_hall.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/boyer_hall.json PROCGEN_SLUG=pilot_{MODEL}_boyer_hall PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/boyer_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/boyer_hall/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/boyer_hall/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/boyer_hall.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
