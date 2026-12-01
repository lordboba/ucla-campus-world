# Pilot task: Neuroscience Research Building (`neuroscience_research_building`)

Make the generated model of **Neuroscience Research Building** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/neuroscience_research_building/sv_W.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/neuroscience_research_building/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/neuroscience_research_building/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/neuroscience_research_building/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/neuroscience_research_building/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces S   edge #0   length  12.1 m
  - faces W   edge #5   length   4.9 m
  - faces S   edge #6   length   5.0 m
  - faces E   edge #7   length  12.0 m
  - faces E   edge #8   length   5.7 m
  - faces SE  edge #9   length   6.3 m
  - faces SE  edge #10  length   8.2 m
  - faces SE  edge #11  length  12.1 m
  - faces E   edge #13  length   4.3 m
  - faces S   edge #14  length  17.7 m
  - faces S   edge #16  length   4.2 m
  - faces E   edge #17  length  15.5 m
  - faces SE  edge #19  length   5.3 m
  - faces N   edge #20  length  10.8 m
  - faces N   edge #24  length  51.7 m
  - faces W   edge #25  length  62.1 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  flat  eave  32.9 m
  - p2_0     block  flat  eave  25.3 m
  - p2_1     block  flat  eave  25.3 m
  - p2_2     block  flat  eave  25.3 m
  - p3       block  flat  eave  25.4 m
  - p4       block  flat  eave  25.2 m
  - p5       block  hip   eave  30.1 m
  - p6       block  flat  eave  33.1 m
  - p7       block  flat  eave  29.3 m
  - p8_0     block  flat  eave  27.6 m
  - p8_1     block  flat  eave  27.6 m
  - p9       block  flat  eave  29.4 m
  - tower0   tower  flat  eave  24.6 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/neuroscience_research_building.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/neuroscience_research_building.json PROCGEN_SLUG=pilot_{MODEL}_neuroscience_research_building PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/neuroscience_research_building.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/neuroscience_research_building/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/neuroscience_research_building/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/neuroscience_research_building.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
