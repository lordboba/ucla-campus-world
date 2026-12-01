# Pilot task: Hershey Hall (`hershey_hall`)

Make the generated model of **Hershey Hall** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/hershey_hall/416215989831849.jpg` (Mapillary, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/hershey_hall/sv_SE.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/hershey_hall/cmp_416215989831849.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/hershey_hall/cmp_416215989831849_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/hershey_hall/cmp_sv_SE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/hershey_hall/cmp_sv_SE_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/hershey_hall/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/hershey_hall/corner_SW.png`
- Current generator choice: style `romanesque`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces SE  edge #0   length   9.6 m
  - faces SE  edge #2   length   4.0 m
  - faces SE  edge #4   length  19.0 m
  - faces SW  edge #5   length   6.3 m
  - faces SE  edge #6   length  11.4 m
  - faces NE  edge #7   length   6.6 m
  - faces SE  edge #8   length  31.9 m
  - faces NE  edge #9   length  12.1 m
  - faces NE  edge #11  length   4.0 m
  - faces NW  edge #12  length  20.8 m
  - faces NE  edge #13  length  12.7 m
  - faces SE  edge #14  length  11.9 m
  - faces NE  edge #15  length  12.2 m
  - faces NW  edge #16  length  13.6 m
  - faces NW  edge #18  length  26.0 m
  - faces NW  edge #20  length   7.2 m
  - faces NW  edge #22  length  11.3 m
  - faces SW  edge #23  length  11.9 m
  - faces SE  edge #24  length   7.2 m
  - faces SW  edge #25  length  13.5 m
  - faces NW  edge #26  length  15.3 m
  - faces SW  edge #27  length  12.0 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave   9.2 m
  - p0_1     block  flat  eave   9.2 m
  - p0_2     block  flat  eave   9.2 m
  - p0_3     block  flat  eave   9.2 m
  - p1       block  hip   eave   7.7 m
  - p2       block  hip   eave  10.8 m
  - p4       block  flat  eave   0.7 m
  - p5       block  flat  eave   5.0 m
  - p6       block  hip   eave   4.1 m
  - p7_0     block  hip   eave   4.3 m
  - p7_1     block  hip   eave   4.3 m
  - p8       block  hip   eave   4.5 m
  - p11      block  flat  eave  22.8 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/hershey_hall.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/hershey_hall.json PROCGEN_SLUG=pilot_{MODEL}_hershey_hall PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/hershey_hall.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/hershey_hall/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/hershey_hall/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/hershey_hall.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
