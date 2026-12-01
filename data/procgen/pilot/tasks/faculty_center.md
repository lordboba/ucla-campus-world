# Pilot task: Faculty Center (`faculty_center`)

Make the generated model of **Faculty Center** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/faculty_center/205106364526896.jpg` (Mapillary, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/faculty_center/cmp_205106364526896.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/faculty_center/cmp_205106364526896_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/faculty_center/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/faculty_center/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces E   edge #0   length  11.8 m
  - faces E   edge #2   length   4.9 m
  - faces S   edge #3   length   7.7 m
  - faces E   edge #4   length   4.9 m
  - faces S   edge #5   length   5.8 m
  - faces E   edge #6   length  10.3 m
  - faces N   edge #7   length   5.8 m
  - faces S   edge #9   length   4.0 m
  - faces E   edge #10  length  18.4 m
  - faces N   edge #11  length   6.7 m
  - faces E   edge #12  length  44.6 m
  - faces N   edge #13  length  11.6 m
  - faces N   edge #15  length   4.8 m
  - faces N   edge #17  length  14.1 m
  - faces W   edge #18  length  23.5 m
  - faces W   edge #20  length  18.7 m
  - faces N   edge #21  length   9.7 m
  - faces W   edge #22  length  16.8 m
  - faces S   edge #23  length   6.5 m
  - faces W   edge #24  length  16.5 m
  - faces N   edge #25  length   4.0 m
  - faces W   edge #26  length   8.6 m
  - faces S   edge #27  length   4.0 m
  - faces W   edge #30  length   6.4 m
  - faces W   edge #32  length   4.2 m
  - faces S   edge #33  length  20.0 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  hip   eave   3.8 m
  - p0_1     block  hip   eave   3.8 m
  - p0_2     block  hip   eave   3.8 m
  - p0_3     block  hip   eave   3.8 m
  - p1       block  flat  eave   5.3 m
  - p2       block  flat  eave   5.4 m
  - p3       block  flat  eave   5.0 m
  - p4       block  flat  eave   4.8 m
  - p5       block  flat  eave   4.9 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/faculty_center.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/faculty_center.json PROCGEN_SLUG=pilot_{MODEL}_faculty_center PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/faculty_center.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/faculty_center/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/faculty_center/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/faculty_center.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
