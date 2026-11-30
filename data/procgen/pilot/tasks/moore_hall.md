# Pilot task: Moore Hall (`moore_hall`)

Make the generated model of **Moore Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/moore_hall/2798564140404802.jpg` (Mapillary, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/moore_hall/sv_N.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/moore_hall/sv_S.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/moore_hall/cmp_2798564140404802.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/moore_hall/cmp_2798564140404802_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/moore_hall/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/moore_hall/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/moore_hall/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/moore_hall/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/moore_hall/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/moore_hall/corner_SW.png`
- Current generator choice: style `collegiate_gothic`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces N   edge #0   length  18.0 m
  - faces W   edge #1   length   5.7 m
  - faces N   edge #2   length  22.8 m
  - faces W   edge #3   length   5.5 m
  - faces W   edge #5   length   7.0 m
  - faces W   edge #7   length   5.5 m
  - faces S   edge #8   length  22.8 m
  - faces W   edge #9   length  26.6 m
  - faces N   edge #10  length  23.3 m
  - faces W   edge #11  length   5.5 m
  - faces W   edge #13  length   6.7 m
  - faces W   edge #15  length   5.4 m
  - faces S   edge #16  length  23.0 m
  - faces W   edge #17  length   5.9 m
  - faces S   edge #18  length  18.3 m
  - faces E   edge #19  length  29.4 m
  - faces E   edge #21  length   8.0 m
  - faces E   edge #22  length   7.4 m
  - faces E   edge #24  length  29.3 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  hip   eave  16.2 m
  - p1_0     block  hip   eave  16.0 m
  - p1_1     block  hip   eave  16.0 m
  - p1_2     block  hip   eave  16.0 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/moore_hall.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/moore_hall.json PROCGEN_SLUG=pilot_{MODEL}_moore_hall PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/moore_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/moore_hall/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/moore_hall/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/moore_hall.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
