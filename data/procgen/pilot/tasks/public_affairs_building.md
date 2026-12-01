# Pilot task: Public Affairs Building (`public_affairs_building`)

Make the generated model of **Public Affairs Building** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/public_affairs_building/142692417820431.jpg` (Mapillary, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/public_affairs_building/sv_S.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/public_affairs_building/cmp_142692417820431.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/public_affairs_building/cmp_142692417820431_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/public_affairs_building/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/public_affairs_building/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/public_affairs_building/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/public_affairs_building/corner_SW.png`
- Current generator choice: style `modern_concrete`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces N   edge #0   length  10.7 m
  - faces E   edge #1   length   8.4 m
  - faces N   edge #2   length  10.1 m
  - faces W   edge #3   length   8.5 m
  - faces N   edge #4   length  10.5 m
  - faces W   edge #5   length  32.9 m
  - faces N   edge #6   length   7.7 m
  - faces W   edge #7   length  15.3 m
  - faces S   edge #8   length   7.8 m
  - faces W   edge #9   length  26.6 m
  - faces N   edge #16  length  12.9 m
  - faces W   edge #17  length  38.6 m
  - faces S   edge #18  length  13.4 m
  - faces S   edge #20  length   6.8 m
  - faces S   edge #22  length  25.6 m
  - faces E   edge #23  length  25.4 m
  - faces S   edge #24  length   6.4 m
  - faces E   edge #25  length  13.4 m
  - faces N   edge #26  length  19.6 m
  - faces E   edge #27  length   4.2 m
  - faces S   edge #32  length   6.9 m
  - faces E   edge #34  length  74.9 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  flat  eave  25.2 m
  - p1       block  flat  eave   9.1 m
  - p2       block  flat  eave   5.8 m
  - p3       block  flat  eave  11.6 m
  - p4       block  flat  eave  17.1 m
  - tower0   tower  flat  eave  25.6 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/public_affairs_building.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/public_affairs_building.json PROCGEN_SLUG=pilot_{MODEL}_public_affairs_building PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/public_affairs_building.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/public_affairs_building/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/public_affairs_building/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/public_affairs_building.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
