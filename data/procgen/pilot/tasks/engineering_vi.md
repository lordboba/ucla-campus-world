# Pilot task: Engineering VI (`engineering_vi`)

Make the generated model of **Engineering VI** look like the real building, by filling in ONE form file.
Read `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/engineering_vi/sv_W.jpg` (Street View, posed: compare renders use it)
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/photos/engineering_vi/sv_S.jpg` (Street View, posed: compare renders use it)
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/engineering_vi/cmp_sv_S.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/engineering_vi/cmp_sv_S_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/engineering_vi/cmp_sv_W.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/engineering_vi/cmp_sv_W_render.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/engineering_vi/corner_NE.png`
  - `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/before/engineering_vi/corner_SW.png`
- Current generator choice: style `guessed by the generator`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
  - faces N   edge #0   length  11.7 m
  - faces W   edge #3   length  33.5 m
  - faces S   edge #6   length   5.4 m
  - faces S   edge #8   length   8.8 m
  - faces S   edge #13  length  36.2 m
  - faces E   edge #14  length  13.2 m
  - faces E   edge #15  length  13.3 m
  - faces N   edge #16  length  21.9 m
  - faces E   edge #17  length  11.7 m
  - faces N   edge #18  length  14.2 m
  - faces E   edge #19  length   4.3 m
  - faces S   edge #20  length  10.5 m
  - faces E   edge #21  length   4.1 m
  - faces S   edge #22  length  17.8 m
  - faces S   edge #24  length   6.5 m
  - faces E   edge #25  length   5.2 m
  - faces E   edge #27  length   6.8 m
  - faces E   edge #29  length   7.5 m
  - faces N   edge #30  length  42.1 m
  - faces N   edge #32  length   6.0 m
  - faces W   edge #35  length  21.8 m
  - faces S   edge #36  length   6.4 m
  - faces W   edge #39  length   4.8 m
Parts (lidar massing; eave = wall-top height above ground, m):
  - p0_0     block  flat  eave  25.3 m
  - p0_1     block  flat  eave  25.3 m
  - p0_2     block  flat  eave  25.3 m
  - p2       block  flat  eave  25.0 m
  - p3       block  flat  eave  11.1 m
  - p4       block  flat  eave  25.0 m
  - p5       block  flat  eave  28.9 m
  - p6       block  flat  eave  31.1 m
  - p7       block  flat  eave  31.1 m
  - p8       block  flat  eave  28.3 m
  - p9       block  flat  eave  29.6 m
  - p10      block  flat  eave  28.2 m
  - p11      block  flat  eave  28.8 m
  - tower0   tower  flat  eave  26.9 m

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/engineering_vi.json` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test && PROCGEN=data/procgen/params/engineering_vi.json PROCGEN_SLUG=pilot_{MODEL}_engineering_vi PROCGEN_OVERRIDES=/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/engineering_vi.json tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/engineering_vi/poses.json --views corner:NE,corner:SW --res 1024x768 --out /Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/engineering_vi/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `/Users/aravind/Projects/uclasimulator/ucla-campus-world/.claude/worktrees/procedural-campus-test/data/procgen/pilot/{MODEL}/engineering_vi.json`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
