# Pilot task: Wallis Annenberg Stadium (`wallis_annenberg_stadium`)

Make the generated model of **Wallis Annenberg Stadium** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/wallis_annenberg_stadium/sv_W.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/wallis_annenberg_stadium/sv_E.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/wallis_annenberg_stadium/sv_N.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wallis_annenberg_stadium/cmp_sv_E.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wallis_annenberg_stadium/cmp_sv_E_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wallis_annenberg_stadium/cmp_sv_N.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wallis_annenberg_stadium/cmp_sv_N_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wallis_annenberg_stadium/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wallis_annenberg_stadium/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wallis_annenberg_stadium/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/wallis_annenberg_stadium/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #1   length  27.7 m
  - faces S   edge #2   length  97.4 m
  - faces E   edge #3   length   9.2 m
  - faces E   edge #5   length  12.0 m
  - faces E   edge #7   length  41.4 m
  - faces E   edge #9   length  12.4 m
  - faces E   edge #11  length  22.4 m
  - faces N   edge #12  length   5.0 m
  - faces E   edge #13  length  24.1 m
  - faces N   edge #14  length   5.2 m
  - faces E   edge #15  length   4.7 m
  - faces N   edge #16  length   4.6 m
  - faces E   edge #17  length   4.0 m
  - faces N   edge #18  length  12.8 m
  - faces N   edge #20  length  45.9 m
  - faces N   edge #22  length  13.5 m
  - faces N   edge #24  length  15.1 m
  - faces W   edge #25  length 101.6 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  flat  eave   0.8 m
  - p1       block  hip   eave   2.9 m
  - p2       block  hip   eave   5.9 m
  - p3       block  hip   eave   5.9 m
  - p4       block  flat  eave   1.0 m
  - tower0   tower  pyramid eave   5.9 m
  - tower1   tower  pyramid eave   4.6 m
  - tower2   tower  flat  eave   7.2 m
  - tower3   tower  pyramid eave   8.4 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/wallis_annenberg_stadium.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/wallis_annenberg_stadium.json PROCGEN_SLUG=pilot_{MODEL}_wallis_annenberg_stadium PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/wallis_annenberg_stadium.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/wallis_annenberg_stadium/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/wallis_annenberg_stadium/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/wallis_annenberg_stadium.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
