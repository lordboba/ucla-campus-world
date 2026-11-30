# Pilot task: Orthopaedic Hospital Research Center (`orthopaedic_hospital_research_center`)

Make the generated model of **Orthopaedic Hospital Research Center** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/orthopaedic_hospital_research_center/sv_S.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/orthopaedic_hospital_research_center/sv_SE.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/orthopaedic_hospital_research_center/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/orthopaedic_hospital_research_center/cmp_sv_SE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/orthopaedic_hospital_research_center/cmp_sv_SE_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/orthopaedic_hospital_research_center/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/orthopaedic_hospital_research_center/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/orthopaedic_hospital_research_center/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces W   edge #0   length   5.7 m
  - faces S   edge #8   length   9.8 m
  - faces S   edge #9   length   4.7 m
  - faces SW  edge #11  length   4.2 m
  - faces W   edge #13  length   6.2 m
  - faces W   edge #14  length  10.3 m
  - faces E   edge #16  length   5.9 m
  - faces W   edge #18  length   8.5 m
  - faces S   edge #19  length  20.1 m
  - faces S   edge #21  length   9.0 m
  - faces S   edge #23  length   5.0 m
  - faces S   edge #24  length   9.5 m
  - faces S   edge #25  length  14.6 m
  - faces SE  edge #26  length   8.8 m
  - faces SE  edge #27  length   5.8 m
  - faces SE  edge #28  length   9.7 m
  - faces SE  edge #32  length   8.9 m
  - faces E   edge #33  length   9.6 m
  - faces N   edge #34  length  12.5 m
  - faces N   edge #36  length  45.0 m
  - faces N   edge #38  length   8.8 m
  - faces N   edge #40  length  32.7 m
  - faces N   edge #42  length  15.7 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  20.2 m
  - p0_1     block  flat  eave  20.2 m
  - p0_2     block  flat  eave  20.2 m
  - p0_3     block  flat  eave  20.2 m
  - p0_4     block  flat  eave  20.2 m
  - p1       block  flat  eave  24.0 m
  - p2       block  flat  eave  25.8 m
  - p3       block  flat  eave  28.8 m
  - p4       block  flat  eave   5.4 m
  - p5       block  flat  eave  20.0 m
  - p6       block  flat  eave  27.6 m
  - tower0   tower  flat  eave  28.8 m
  - tower1   tower  flat  eave  28.8 m
  - tower2   tower  flat  eave  23.9 m
  - tower3   tower  flat  eave  23.9 m
  - tower4   tower  flat  eave  25.7 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/orthopaedic_hospital_research_center.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/orthopaedic_hospital_research_center.json PROCGEN_SLUG=pilot_{MODEL}_orthopaedic_hospital_research_center PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/orthopaedic_hospital_research_center.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/orthopaedic_hospital_research_center/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/orthopaedic_hospital_research_center/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/orthopaedic_hospital_research_center.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
