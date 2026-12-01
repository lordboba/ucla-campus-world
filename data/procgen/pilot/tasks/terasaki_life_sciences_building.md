# Pilot task: Terasaki Life Sciences Building (`terasaki_life_sciences_building`)

Make the generated model of **Terasaki Life Sciences Building** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/terasaki_life_sciences_building/295892225359734.jpg` (Mapillary, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/terasaki_life_sciences_building/173044298024583.jpg` (Mapillary, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/terasaki_life_sciences_building/cmp_173044298024583.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/terasaki_life_sciences_building/cmp_173044298024583_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/terasaki_life_sciences_building/cmp_295892225359734.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/terasaki_life_sciences_building/cmp_295892225359734_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/terasaki_life_sciences_building/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/terasaki_life_sciences_building/corner_SW.png`
- Current generator choice: style `modern_brick`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces SW  edge #4   length  11.4 m
  - faces SW  edge #6   length   6.7 m
  - faces NW  edge #9   length   8.0 m
  - faces SW  edge #10  length  10.8 m
  - faces SW  edge #12  length   6.2 m
  - faces SE  edge #15  length   8.0 m
  - faces SE  edge #21  length   7.4 m
  - faces NE  edge #22  length   7.0 m
  - faces SE  edge #23  length  22.4 m
  - faces S   edge #26  length   5.4 m
  - faces S   edge #30  length   5.6 m
  - faces E   edge #31  length   9.1 m
  - faces E   edge #33  length   5.2 m
  - faces S   edge #34  length   4.5 m
  - faces S   edge #36  length  37.6 m
  - faces E   edge #37  length   9.5 m
  - faces E   edge #45  length   8.3 m
  - faces E   edge #51  length   8.1 m
  - faces N   edge #52  length  49.9 m
  - faces N   edge #54  length   7.3 m
  - faces W   edge #55  length  10.4 m
  - faces W   edge #57  length  18.2 m
  - faces N   edge #58  length   4.4 m
  - faces E   edge #61  length   6.4 m
  - faces N   edge #63  length  12.3 m
  - faces NW  edge #66  length  44.3 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  flat  eave  23.0 m
  - p1_0     block  flat  eave  25.8 m
  - p1_1     block  flat  eave  25.8 m
  - p2_0     block  hip   eave  25.4 m
  - p2_1     block  hip   eave  25.4 m
  - p3       block  flat  eave  25.6 m
  - tower0   tower  flat  eave  29.8 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/terasaki_life_sciences_building.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/terasaki_life_sciences_building.json PROCGEN_SLUG=pilot_{MODEL}_terasaki_life_sciences_building PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/terasaki_life_sciences_building.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/terasaki_life_sciences_building/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/terasaki_life_sciences_building/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/terasaki_life_sciences_building.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
