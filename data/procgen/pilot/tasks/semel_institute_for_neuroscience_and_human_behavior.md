# Pilot task: Semel Institute for Neuroscience and Human Behavior (`semel_institute_for_neuroscience_and_human_behavior`)

Make the generated model of **Semel Institute for Neuroscience and Human Behavior** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/semel_institute_for_neuroscience_and_human_behavior/sv_W.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/semel_institute_for_neuroscience_and_human_behavior/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/semel_institute_for_neuroscience_and_human_behavior/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/semel_institute_for_neuroscience_and_human_behavior/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/semel_institute_for_neuroscience_and_human_behavior/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces E   edge #0   length   5.3 m
  - faces N   edge #1   length  14.7 m
  - faces W   edge #2   length  14.8 m
  - faces N   edge #3   length  35.6 m
  - faces W   edge #8   length   8.4 m
  - faces W   edge #12  length   8.0 m
  - faces W   edge #16  length  29.6 m
  - faces S   edge #17  length  48.1 m
  - faces E   edge #18  length  23.7 m
  - faces S   edge #19  length  13.8 m
  - faces E   edge #20  length  11.5 m
  - faces S   edge #21  length   8.0 m
  - faces E   edge #22  length  14.3 m
  - faces N   edge #23  length  17.6 m
  - faces E   edge #24  length  10.4 m
  - faces N   edge #25  length   4.7 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave   3.1 m
  - p0_1     block  flat  eave   3.1 m
  - p0_2     block  flat  eave   3.1 m
  - p0_3     block  flat  eave   3.1 m
  - p0_4     block  flat  eave   3.1 m
  - p0_5     block  flat  eave   3.1 m
  - p1       block  flat  eave  45.0 m
  - p2       block  flat  eave  46.3 m
  - p3       block  flat  eave   6.5 m
  - p4       block  flat  eave  45.0 m
  - p5       block  flat  eave   7.3 m
  - p6       block  flat  eave  41.4 m
  - p7       block  flat  eave  41.3 m
  - p8       block  flat  eave  -1.1 m
  - p9       block  flat  eave  38.7 m
  - tower0   tower  flat  eave  50.4 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/semel_institute_for_neuroscience_and_human_behavior.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/semel_institute_for_neuroscience_and_human_behavior.json PROCGEN_SLUG=pilot_{MODEL}_semel_institute_for_neuroscience_and_human_behavior PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/semel_institute_for_neuroscience_and_human_behavior.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/semel_institute_for_neuroscience_and_human_behavior/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/semel_institute_for_neuroscience_and_human_behavior/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/semel_institute_for_neuroscience_and_human_behavior.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
