# Pilot task: Luskin Conference Center (`luskin_conference_center`)

Make the generated model of **Luskin Conference Center** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/luskin_conference_center/sv_S.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/luskin_conference_center/sv_E.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/luskin_conference_center/cmp_sv_E.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/luskin_conference_center/cmp_sv_E_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/luskin_conference_center/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/luskin_conference_center/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/luskin_conference_center/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/luskin_conference_center/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces S   edge #0   length   5.0 m
  - faces W   edge #1   length   9.4 m
  - faces W   edge #3   length  10.6 m
  - faces S   edge #4   length  38.9 m
  - faces S   edge #6   length  19.5 m
  - faces E   edge #7   length   4.1 m
  - faces E   edge #9   length   4.8 m
  - faces E   edge #11  length   8.1 m
  - faces S   edge #12  length   5.6 m
  - faces E   edge #13  length   7.6 m
  - faces N   edge #14  length  22.2 m
  - faces E   edge #15  length  15.9 m
  - faces S   edge #16  length   4.1 m
  - faces E   edge #17  length   4.1 m
  - faces N   edge #18  length   4.0 m
  - faces E   edge #19  length  15.8 m
  - faces S   edge #20  length  21.8 m
  - faces E   edge #21  length   7.9 m
  - faces N   edge #22  length   5.6 m
  - faces E   edge #23  length   8.5 m
  - faces E   edge #25  length   8.7 m
  - faces N   edge #26  length  65.8 m
  - faces W   edge #27  length  66.7 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0       block  flat  eave  25.5 m
  - p1_0     block  flat  eave  10.7 m
  - p1_1     block  flat  eave  10.7 m
  - p2       block  flat  eave  19.4 m
  - p3       block  flat  eave  19.4 m
  - p4       block  flat  eave  16.5 m
  - p5       block  flat  eave  16.4 m
  - p6       block  flat  eave  10.2 m
  - p7       block  flat  eave  28.6 m
  - p8       block  flat  eave  28.6 m
  - p9       block  hip   eave   3.7 m
  - p10      block  flat  eave   4.7 m
  - p11      block  flat  eave   4.7 m
  - tower0   tower  flat  eave  16.0 m
  - tower1   tower  flat  eave  13.6 m
  - tower2   tower  flat  eave  19.0 m
  - tower3   tower  flat  eave  16.1 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/luskin_conference_center.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/luskin_conference_center.json PROCGEN_SLUG=pilot_{MODEL}_luskin_conference_center PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/luskin_conference_center.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/luskin_conference_center/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/luskin_conference_center/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/luskin_conference_center.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
