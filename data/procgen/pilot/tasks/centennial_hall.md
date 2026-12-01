# Pilot task: Centennial Hall (`centennial_hall`)

Make the generated model of **Centennial Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/centennial_hall/sv_N.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/centennial_hall/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/centennial_hall/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/centennial_hall/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/centennial_hall/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #1   length   5.7 m
  - faces S   edge #2   length  53.9 m
  - faces E   edge #3   length   4.7 m
  - faces S   edge #4   length   6.7 m
  - faces E   edge #5   length   8.5 m
  - faces S   edge #6   length  33.5 m
  - faces E   edge #7   length   5.6 m
  - faces E   edge #9   length   9.2 m
  - faces N   edge #10  length  60.7 m
  - faces W   edge #11  length   8.5 m
  - faces S   edge #12  length   4.4 m
  - faces N   edge #14  length  43.3 m
  - faces W   edge #15  length   8.8 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  21.3 m
  - p0_1     block  flat  eave  21.3 m
  - p0_2     block  flat  eave  21.3 m
  - p0_3     block  flat  eave  21.3 m
  - p0_4     block  flat  eave  21.3 m
  - p1       block  flat  eave  24.2 m
  - p2       block  hip   eave  25.9 m
  - tower0   tower  flat  eave  26.3 m
  - tower1   tower  flat  eave  21.0 m
  - tower2   tower  flat  eave  29.6 m
  - tower3   tower  pyramid eave  24.8 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/centennial_hall.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/centennial_hall.json PROCGEN_SLUG=pilot_{MODEL}_centennial_hall PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/centennial_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/centennial_hall/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/centennial_hall/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/centennial_hall.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
