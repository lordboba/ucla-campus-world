# Pilot task: Geffen Hall (`geffen_hall_12978307`)

Make the generated model of **Geffen Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/geffen_hall_12978307/sv_N.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/geffen_hall_12978307/sv_S.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/geffen_hall_12978307/sv_E.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/geffen_hall_12978307/cmp_sv_E.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/geffen_hall_12978307/cmp_sv_E_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/geffen_hall_12978307/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/geffen_hall_12978307/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/geffen_hall_12978307/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/geffen_hall_12978307/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/geffen_hall_12978307/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/geffen_hall_12978307/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #0   length  17.0 m
  - faces W   edge #2   length  22.1 m
  - faces N   edge #3   length  16.8 m
  - faces N   edge #5   length   4.4 m
  - faces W   edge #6   length   5.1 m
  - faces W   edge #8   length   6.4 m
  - faces S   edge #9   length  19.1 m
  - faces E   edge #10  length   4.7 m
  - faces S   edge #11  length  12.3 m
  - faces E   edge #12  length  10.0 m
  - faces S   edge #15  length  10.9 m
  - faces E   edge #16  length  11.0 m
  - faces E   edge #18  length   5.0 m
  - faces S   edge #21  length   4.2 m
  - faces E   edge #22  length  10.8 m
  - faces E   edge #24  length   5.3 m
  - faces N   edge #25  length  19.0 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  hip   eave  19.9 m
  - p0_1     block  hip   eave  19.9 m
  - p1       block  flat  eave  12.8 m
  - p2       block  flat  eave  17.6 m
  - p3       block  flat  eave  16.7 m
  - tower0   tower  pyramid eave  17.6 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/geffen_hall_12978307.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/geffen_hall_12978307.json PROCGEN_SLUG=pilot_{MODEL}_geffen_hall_12978307 PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/geffen_hall_12978307.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/geffen_hall_12978307/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/geffen_hall_12978307/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/geffen_hall_12978307.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
