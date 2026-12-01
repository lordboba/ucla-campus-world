# Pilot task: Kerckhoff Hall (`kerckhoff_hall`)

Make the generated model of **Kerckhoff Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/kerckhoff_hall/sv_S.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/kerckhoff_hall/sv_E.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/kerckhoff_hall/sv_N.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/kerckhoff_hall/cmp_sv_E.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/kerckhoff_hall/cmp_sv_E_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/kerckhoff_hall/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/kerckhoff_hall/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/kerckhoff_hall/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/kerckhoff_hall/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/kerckhoff_hall/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/kerckhoff_hall/corner_SW.png`
- Current generator choice: style `collegiate_gothic`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #3   length   4.2 m
  - faces W   edge #9   length  20.9 m
  - faces S   edge #10  length  12.3 m
  - faces S   edge #12  length   9.4 m
  - faces S   edge #28  length   4.6 m
  - faces E   edge #31  length   4.2 m
  - faces E   edge #33  length   4.7 m
  - faces N   edge #37  length   6.0 m
  - faces E   edge #40  length   4.3 m
  - faces N   edge #41  length   4.3 m
  - faces E   edge #42  length  15.5 m
  - faces S   edge #43  length  17.5 m
  - faces E   edge #48  length   5.6 m
  - faces E   edge #50  length   4.0 m
  - faces N   edge #51  length   5.3 m
  - faces N   edge #55  length   5.1 m
  - faces N   edge #59  length   5.5 m
  - faces N   edge #67  length   9.6 m
  - faces W   edge #70  length   5.8 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  13.1 m
  - p0_1     block  flat  eave  13.1 m
  - p1       block  flat  eave   8.3 m
  - p2       block  flat  eave   4.3 m
  - p3       block  flat  eave  11.9 m
  - p4       block  flat  eave  16.9 m
  - p5       block  flat  eave  15.3 m
  - p6       block  hip   eave   7.8 m
  - p7       block  hip   eave   8.8 m
  - tower0   tower  pyramid eave  15.6 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/kerckhoff_hall.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/kerckhoff_hall.json PROCGEN_SLUG=pilot_{MODEL}_kerckhoff_hall PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/kerckhoff_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/kerckhoff_hall/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/kerckhoff_hall/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/kerckhoff_hall.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
