# Pilot task: Institute for Pure and Applied Mathematics (`institute_for_pure_and_applied_mathematics`)

Make the generated model of **Institute for Pure and Applied Mathematics** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/institute_for_pure_and_applied_mathematics/sv_W.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/institute_for_pure_and_applied_mathematics/sv_N.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/institute_for_pure_and_applied_mathematics/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/institute_for_pure_and_applied_mathematics/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/institute_for_pure_and_applied_mathematics/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/institute_for_pure_and_applied_mathematics/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/institute_for_pure_and_applied_mathematics/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/institute_for_pure_and_applied_mathematics/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces E   edge #0   length  17.0 m
  - faces N   edge #1   length  18.7 m
  - faces W   edge #2   length  26.7 m
  - faces S   edge #3   length   6.2 m
  - faces W   edge #4   length  25.4 m
  - faces S   edge #5   length  24.5 m
  - faces E   edge #6   length   9.9 m
  - faces S   edge #7   length  12.3 m
  - faces E   edge #8   length  25.3 m
  - faces N   edge #9   length  24.4 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  flat  eave   3.7 m
  - p1_0     block  flat  eave   7.8 m
  - p1_1     block  flat  eave   7.8 m
  - p2       block  flat  eave   3.7 m
  - p3       block  hip   eave   3.3 m
  - p4       block  flat  eave  10.9 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/institute_for_pure_and_applied_mathematics.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/institute_for_pure_and_applied_mathematics.json PROCGEN_SLUG=pilot_{MODEL}_institute_for_pure_and_applied_mathematics PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/institute_for_pure_and_applied_mathematics.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/institute_for_pure_and_applied_mathematics/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/institute_for_pure_and_applied_mathematics/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/institute_for_pure_and_applied_mathematics.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
