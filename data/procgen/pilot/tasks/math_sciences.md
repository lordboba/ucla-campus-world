# Pilot task: Math Sciences (`math_sciences`)

Make the generated model of **Math Sciences** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/math_sciences/1732058393661253.jpg` (Mapillary, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/math_sciences/cmp_1732058393661253.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/math_sciences/cmp_1732058393661253_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/math_sciences/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/math_sciences/corner_SW.png`
- Current generator choice: style `modern_brick`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces E   edge #0   length   6.9 m
  - faces S   edge #1   length  18.1 m
  - faces E   edge #2   length  10.0 m
  - faces N   edge #3   length  18.8 m
  - faces S   edge #5   length  33.8 m
  - faces E   edge #6   length   5.2 m
  - faces S   edge #7   length   4.6 m
  - faces W   edge #10  length  22.5 m
  - faces S   edge #11  length  16.7 m
  - faces E   edge #12  length  22.6 m
  - faces S   edge #15  length  44.3 m
  - faces E   edge #16  length  19.4 m
  - faces N   edge #17  length  44.4 m
  - faces E   edge #18  length   9.4 m
  - faces N   edge #19  length  14.4 m
  - faces W   edge #20  length   9.5 m
  - faces N   edge #25  length  22.6 m
  - faces E   edge #26  length  14.7 m
  - faces N   edge #27  length  29.3 m
  - faces W   edge #28  length  14.7 m
  - faces N   edge #29  length   7.7 m
  - faces W   edge #30  length   6.7 m
  - faces W   edge #32  length   6.9 m
  - faces N   edge #33  length   6.3 m
  - faces W   edge #34  length   7.0 m
  - faces S   edge #35  length   9.3 m
  - faces W   edge #36  length  23.8 m
  - faces S   edge #37  length  26.2 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  20.2 m
  - p0_1     block  flat  eave  20.2 m
  - p1       block  flat  eave  15.9 m
  - p2       block  flat  eave   6.7 m
  - p3       block  flat  eave  16.0 m
  - p4       block  flat  eave  23.4 m
  - p5       block  flat  eave  23.1 m
  - p6       block  flat  eave   7.8 m
  - p7       block  flat  eave   3.8 m
  - p8       block  flat  eave  19.3 m
  - p9       block  flat  eave  23.1 m
  - tower1   tower  flat  eave  24.1 m
  - tower2   tower  flat  eave  24.1 m
  - tower3   tower  flat  eave  24.1 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/math_sciences.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/math_sciences.json PROCGEN_SLUG=pilot_{MODEL}_math_sciences PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/math_sciences.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/math_sciences/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/math_sciences/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/math_sciences.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
