# Pilot task: Edwin W. Pauley Pavilion (`edwin_w_pauley_pavilion`)

Make the generated model of **Edwin W. Pauley Pavilion** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/edwin_w_pauley_pavilion/356061917114536.jpg` (Mapillary, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/edwin_w_pauley_pavilion/sv_N.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/edwin_w_pauley_pavilion/cmp_356061917114536.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/edwin_w_pauley_pavilion/cmp_356061917114536_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/edwin_w_pauley_pavilion/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/edwin_w_pauley_pavilion/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/edwin_w_pauley_pavilion/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/edwin_w_pauley_pavilion/corner_SW.png`
- Current generator choice: style `glass_curtain`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces N   edge #0   length  47.6 m
  - faces N   edge #2   length  28.8 m
  - faces N   edge #4   length  38.8 m
  - faces W   edge #5   length  10.8 m
  - faces N   edge #6   length   7.5 m
  - faces W   edge #7   length  91.2 m
  - faces S   edge #8   length   8.0 m
  - faces S   edge #10  length  92.1 m
  - faces S   edge #11  length  23.5 m
  - faces S   edge #12  length   4.9 m
  - faces E   edge #13  length  37.2 m
  - faces E   edge #14  length  68.1 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  17.6 m
  - p0_1     block  flat  eave  17.6 m
  - p0_2     block  flat  eave  17.6 m
  - p1       block  flat  eave  11.5 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/edwin_w_pauley_pavilion.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/edwin_w_pauley_pavilion.json PROCGEN_SLUG=pilot_{MODEL}_edwin_w_pauley_pavilion PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/edwin_w_pauley_pavilion.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/edwin_w_pauley_pavilion/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/edwin_w_pauley_pavilion/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/edwin_w_pauley_pavilion.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
