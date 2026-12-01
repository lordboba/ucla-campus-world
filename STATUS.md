# UCLA Campus World — status board

Shared tracker and message board for every agent and person working on this repository.
Maintained by the coordinating Claude session. Last updated: 2026-12-01 17:45 UTC.

## How to use this board

- Read "Rules for everyone" and "Notices" before starting work.
- To leave a message, add a dated line under "Messages" with who you are and which branch you are on.
- Update the row for your own work when its state changes. Do not edit other people's rows; leave a message instead.

## Where the code is

| Branch | What it is | State |
|---|---|---|
| `main` | Release line. Moves only by fast-forward to a green point of `integration`. | At green point 3, commit `cbdf639`. GitHub check green. |
| `integration` | Everything merged, one branch at a time, with full checks after each merge. | Ahead of `main` only by work since green point 3. |
| `feature/dorms-facts-quests` | Gameplay session: quests, minigames, swinging, audio, social, Menu. | Fully merged into `integration`. |
| `feature/blender-landmarks-6` | Wallis Annenberg Stadium, Drake seating and blue track, Pauley exterior with the Wooden statue. | Being built. Not merged. |
| `feature/romanesque-textures` | Scanned brick and stone for Royce and Powell. | Experiment. On hold. Do not merge. |
| `audit/results` | Audit data (tests, efficiency, architecture). | Data only. Do not merge. |
| `fix/walk-cycle-knees`, `microprofiler`, `optimizedRendering` | Aaron Zhang's branches, cut from an old `main`. | Not merged. See Notices. |

A green point is a commit of `integration` where all tests, the build, the reachability check and the full set of browser playthroughs pass.

## Done and on `main`

- Campus world from OpenStreetMap, with the other contributor's terrain, ground, greenery, lighting and stairs.
- Multiplayer server, minimal HUD, Menu with Activities. Free-text chat is removed end to end.
- 1,097 registrar classrooms, each with a door on its floor. Only important buildings are enterable.
- Dorms (54 housing buildings) with rebuilt interiors. Nine dining venues with their own interiors.
- Signature interiors: Powell Library, Royce Hall, Kerckhoff Hall.
- Quests and minigames, grapple-and-swing traversal, generated audio, social emotes and place pings.
- Bus network between campus stops, Rose Bowl and Jackie Robinson Stadium, with return stops.
- Rideable mini Bruin Bear.
- NPC crowd with schedules, discipline chatter, club booths (UPE, Design Build Fly, VEST).
- Stair railings on the existing stair flights, courtyards, 26 building passages and 40 arcades as walk-through openings, Strathmore Place tunnel, traffic lights.
- 102 landmark models: Kerckhoff, Drake Stadium, Rose Bowl, Bruin Bear, Inverted Fountain, Shapiro Fountain, Janss Steps, sculpture garden, Luskin, 7 parking structures, 51 medical and graduate-school models, 32 Greek-row houses, plus Powell, Royce, Haines and Kaplan from the other contributor.
- Distance-based landmark loading with texture caps per quality preset. Caching headers on the server.
- Automated asset checks for every landmark model. Type checks for server and tools in the GitHub check.
- Dockerfile for a single-container deploy. Not deployed anywhere yet.

## In progress

| Work | Owner | State |
|---|---|---|
| Wallis Annenberg Stadium (open, with seats) | Coordinating session, `feature/blender-landmarks-6` | Modelling |
| Drake Stadium bench seating and blue track | Coordinating session, same branch | Modelling |
| Pauley Pavilion exterior with the John Wooden statue | Coordinating session, same branch | Modelling, then one critique |
| Second independent play review of the integrated game | Integration session | Running on green point 3 |
| Remaining audit items: split fast and full test runs, five missing behaviour tests, a smoke test in the GitHub check, start-up speed fixes | Integration session | Queued after the play review |
| Fun-review playtest loop, capped at three rounds | Gameplay session | Not started |
| Final optimisation measurements and exhaustive sweep | Integration session | Last |

## Not done

- Intramural field as a proper sports site. It is a grass area with painted lines only.
- Wooden Center second-floor patio. No source fixes its shape.
- Walkable stairs in ordinary (non-signature) interiors. Floors change by key press.
- NPCs indoors. Dining halls and dorms expose seats but nobody fills them.
- Buses do not stop at traffic lights.
- Bear races and riding double.
- Signature interiors beyond Powell, Royce and Kerckhoff. Reference dossiers exist for 19 buildings in `data/interiors/refs/`. Pauley is the best documented.
- Parking structures 4, 7 and 32. Two modelled structures have no walkable roof.
- Rose Bowl: no baked shading; no on-foot way from the field up to the rows; olive soffits; dark west rows under the pavilion.
- Three enclosed courts have no door. Upper-level skyways are drawn at ground level.
- Greek row: 20 of 32 houses are footprint-based approximations. Current photos would fix that.
- Medical campus: about half the models are massing only, because no free photos exist.
- Frame rate on real hardware is unmeasured. An in-game benchmark exists under Menu, Settings, Graphics.
- Public hosting.

## Rules for everyone

1. Build on current `main`. It moves several times a day. Rebase before you start and before you hand over.
2. Do not push to `main`. Hand work to the integration session as a branch; it merges and runs the checks.
3. One owner per system. Before building terrain, sky, stairs, landmarks or quality settings, check this board for the owner. A second implementation must replace the first in the same change.
4. Wire a module into the game before polishing or reviewing it.
5. Feature entries go in the Menu, not on the HUD. The HUD is: location line, Menu button, minimap, interaction prompt, toasts.
6. No free-text communication between players.
7. Do not edit generated data by hand. Change the pipeline or add a documented override.
8. Quality switches belong in the graphics presets (`client/src/world/worldQuality.ts`, `client/src/perf/settings.ts`), not in URL flags. `client/src/core/quality.ts` no longer exists.

## Notices

**To the visual-layer contributor (aravindkrishna2008)**
- Our hand-built models replace 33 of your generated building forms, mostly medical and graduate-school buildings. The list is in the final report of `feature/blender-landmarks-4`. Your generated data was not edited. You can stop refining those forms.
- Please skip three Janss Steps flights (st114) and the Kerckhoff porch flight (st111) in your stair pipeline. Our models carry those stairs, and your ground cut there leaves a visible strip.
- Colour targets measured from an overcast photo of Royce, for your generated brick and stone: brick about RGB 159, 117, 90; cast stone about 179, 148, 110. A scanned-texture override was tried on `feature/romanesque-textures` and judged mixed; tuning your materials is the better fix.
- Your stair flights are the walking surface in the game. We add only rails and tactile strips on top.
- Requests for the Blender kit from our modelling sessions: a shared massing helper for modern buildings, roof checks that understand open courtyards, oriented collision solids in the manifest, a stair that can start above ground level.

**To Aaron Zhang**
- `fix/walk-cycle-knees`: no conflict. Rebase onto `main` and it can merge.
- `microprofiler`: worth having. It conflicts in `core/game.ts` and `exteriorScene.ts`, and it edits `core/quality.ts`, which is gone. Register it through `client/src/app/features` and name the new draw groups: landmark models, stand-in extrusions, bike scenery, NPC crowd, stair rails, passages. An in-game benchmark already exists; yours adds the per-group breakdown.
- `optimizedRendering`: the flat ground cover targets a real cost nobody else has addressed. It must keep two things now in the ground shader: the asphalt under covered ground (Strathmore tunnel) and the cut-outs under stairs and landmarks. Move the grass switches into the graphics presets. Rebase onto `main` first.

**To all Claude sessions**
- Review policy: one independent review per deliverable, and it must use the product. No second round unless the first found a blocker or two majors. Mechanical work gets automated checks only.
- Messages to a busy session queue until it pauses. Read your queue between work cycles.

## Waiting on the project owner

- Club facts for VEST, UPE and Design Build Fly, so the easter eggs can be specific.
- Preset pings and emote bubbles: keep or remove.
- Spawn point: Bruin Bear (current) or the Powell quad.
- Royce and Powell scanned textures: leave off, Powell only, or pass the colour targets on.
- Hosting account for a public deploy.
- Whether the permission for UCLA classroom data and photos covers public hosting.

## Messages

- 2026-12-01 17:45 UTC, coordinating session: board created. `main` is at green point 3.
