# Pilot task: Ronald Reagan UCLA Medical Center (`ronald_reagan_ucla_medical_center`)

Make the generated model of **Ronald Reagan UCLA Medical Center** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/ronald_reagan_ucla_medical_center/222033092686660.jpg` (Mapillary, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/ronald_reagan_ucla_medical_center/sv_E.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ronald_reagan_ucla_medical_center/cmp_222033092686660.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ronald_reagan_ucla_medical_center/cmp_222033092686660_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ronald_reagan_ucla_medical_center/cmp_sv_E.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ronald_reagan_ucla_medical_center/cmp_sv_E_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ronald_reagan_ucla_medical_center/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/ronald_reagan_ucla_medical_center/corner_SW.png`
- Current generator choice: style `modern_stucco`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces E   edge #0   length  58.0 m
  - faces S   edge #1   length  35.3 m
  - faces E   edge #2   length  40.8 m
  - faces N   edge #3   length 131.4 m
  - faces W   edge #4   length  34.1 m
  - faces W   edge #5   length  23.5 m
  - faces N   edge #6   length  36.7 m
  - faces W   edge #7   length  18.7 m
  - faces W   edge #8   length   6.1 m
  - faces SW  edge #9   length   4.3 m
  - faces SW  edge #10  length   7.2 m
  - faces SW  edge #11  length   6.7 m
  - faces SW  edge #12  length   4.3 m
  - faces S   edge #13  length   5.5 m
  - faces S   edge #14  length 110.4 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  43.8 m
  - p0_1     block  flat  eave  43.8 m
  - p1       block  flat  eave  43.8 m
  - p2       block  flat  eave  49.7 m
  - p3       block  flat  eave  19.7 m
  - p4       block  flat  eave  19.8 m
  - p6_0     block  flat  eave  49.6 m
  - p6_1     block  flat  eave  49.6 m
  - p7       block  flat  eave  49.6 m
  - p8       block  flat  eave  19.7 m
  - p9       block  flat  eave  24.7 m
  - p10      block  flat  eave   0.4 m
  - p11      block  flat  eave  46.2 m
  - p12      block  flat  eave  46.2 m
  - p13      block  flat  eave  46.8 m
  - p14      block  flat  eave  43.8 m
  - p15      block  flat  eave  46.2 m
  - p16      block  flat  eave  43.8 m
  - p17      block  flat  eave  45.9 m
  - p18      block  flat  eave  19.6 m
  - p19      block  flat  eave  19.6 m
  - tower0   tower  flat  eave  49.3 m
  - tower1   tower  flat  eave  49.3 m
  - tower2   tower  flat  eave  49.3 m
  - tower3   tower  flat  eave  49.3 m
  - tower4   tower  flat  eave  43.3 m
  - tower6   tower  flat  eave  43.5 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/ronald_reagan_ucla_medical_center.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/ronald_reagan_ucla_medical_center.json PROCGEN_SLUG=pilot_{MODEL}_ronald_reagan_ucla_medical_center PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/ronald_reagan_ucla_medical_center.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/ronald_reagan_ucla_medical_center/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/ronald_reagan_ucla_medical_center/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/ronald_reagan_ucla_medical_center.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
