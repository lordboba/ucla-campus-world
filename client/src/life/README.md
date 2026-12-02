# Campus life (client/src/life)

Role / schedule NPCs all over the UCLA exterior, overheard chatter by academic area, and club easter eggs.
Built on top of the ambient module (client/src/ambient) through its public pieces only: the walk graph
(`ambientService(ctx).life('ucla').walk`), the bus timetable (`AmbientLife.nextArrival`), the figure geometry and
rig shader (`buildFigureGeometry`, `makeFigureMaterial`), `hash01` / `yawOf` / `smoothstep` and `rainAmount`.
Nothing in client/src/ambient is modified; the ambient random walkers keep running underneath.

## Files
| file | what |
|---|---|
| `areas.ts` | academic area of a building: registrar code table (classrooms.json codes) -> name keywords -> OSM kind |
| `schedule.ts` | LA clock, class-change waves (MWF on the hour / TR 75-minute blocks), meal peaks, population curves, quarter weeks (2026-27) |
| `places.ts` | anchors from data: doors (+ area, teaching), dorms / dining (dorms.json), cafes, benches, tables, lawns, stops, courts, track, plazas, Bruin Walk, named spots |
| `crowd.ts` | deterministic crowd: trip streams + seat slots + tours, census (0.5 s) near the player, per-frame pose, local dodge / glance / wave |
| `view.ts` | 3 draw calls: figures (ambient rig), merged props, blob shadows |
| `chatter.ts`, `bubbles.ts` | line selection + rate limiting (pure), DOM bubbles / captions |
| `clubs.ts`, `clubsView.ts` | club data, booth placement, members, hidden extras, RC flight |
| `feature.ts` | wiring (registered in app/index.ts after `ambient`) |
| `mascots.ts` | Joe Bruin and Josie Bruin: stops read from the data (Bruin Bear / Bruin Plaza, Royce Quad, Pauley north plaza by the Wooden statue, Rose Bowl sideline), walk-graph routes, the tour on the shared clock, scheduled acts |
| `mascotView.ts` | a mascot = the player avatar rig dressed in its costume GLB (`tools/blender/characters/bruin_mascots.py`); emote poses via `social/rig.ts` |
| `data/lines/*.ts` | the original line bank (stem / arts / life) + schema |
| `RESEARCH.md` | what was verified, with sources; what was not |

## Determinism
Every NPC is a function of (seed 1919, the zone / POI / classroom / dorm data, epoch seconds from `game.net.serverNow()`):
streams emit a trip per cycle when `hash(seed, stream, cycle) < rate(hour)`; the route is an A* on the walk graph
(deterministic); the position is `(t - t0) * speed` along it. Seats are occupied in hashed time windows. Two clients
with the same clock see the same people in the same places (tests/life/crowd.test.ts). Local-only: dodging the
player, the keep-apart nudge, glancing, waving back, chatter lines. A cold path cache delays far trips by a census or
two after a teleport (a bigger A* budget is used then).

## Joe and Josie Bruin
Wired by `app/features/mascots.ts` (after `campusLife`). Same determinism: position and scheduled act are functions of
the stop data, the walk graph and `serverNow()`, so every client sees them in the same place. Local only: turning to
a nearby player, the greeting bubble, the E reaction (wave, high five, 8-clap; the 8-clap also starts the player's),
the photo-mode pose. Lines: `data/lines/mascots.ts`. Minimap and full map draw a paw marker for each. Test hook:
`window.__game.mascots`. Tests: `tests/life/mascots.test.ts`; journeys `bruin-mascots` and `bruin-mascots-rosebowl` of
the verify skill. Rose Bowl: `roseBowlStop()` takes the student section as (u, v) in the stadium frame; until the
stadium data has one they stand on the west sideline at midfield.

## Merge notes
* Existing files touched: `client/src/app/index.ts` (import + one FEATURES line after `ambient`). That's all.
* New test hooks: `window.__game.life` (stats, sample, setClockForTest, clubs, stickers, chatter, say, bubbles, bench).
* New service: `ctx.services.get('campusLife')` -> `{ stats(), crowd() }`.
* localStorage keys: `ucw.life.chatter` ('on' / 'off'), `ucw.life.stickers`.
* HUD: one button "Chatter: on/off" in the HUD row (narrow screens: the "..." menu). There is no settings-menu API
  to add a toggle without editing menu/settings.ts, so it lives on the HUD row; move it into Settings when merging if preferred.
* Club stickers: facts/almanac has no API to register a new stamp category, so stickers are kept here (toasts show
  progress). A 'club' StampCategory in shared/quests/stamps.ts would let them join the Almanac.
* Interiors: NPCs are outdoors only (the Hill dorm interiors expose no cheap hook for crowds here; ambient's
  `populateRoom()` exists for that).

## Adding a club
Append one entry to `CLUBS` in `clubs.ts` (see its doc comment: id, name, booth slot, colour, lines, member spot/prop,
hidden extra). The booth, member, sticker and extra follow automatically; tests/life/clubs.test.ts checks placement.

## Measured cost (SOFTWARE WebGL / swiftshader in headless Chromium, 800x500, res 0.6 — relative numbers only)
Weekday, Bruin Walk 9:54 (class change, booths up) and the Hill 18:12 (dinner); feature on vs `__game.life.setEnabledForTest(false)`.
| preset | spot | NPCs drawn | draw calls on / off | frame ms on / off | census ms (2 Hz) | pose ms / frame |
|---|---|---|---|---|---|---|
| phone | Bruin Walk | 18 | 239 / 215 | 8.5 / 7.7 | 0.9 | 0.06 |
| phone | Hill | 18 | 154 / 151 | 6.7 / 6.7 | 0.6 | 0.05 |
| laptop | Bruin Walk | 60 | 469 / 444 | 13.5 / 11.7 | 1.1 | 0.21 |
| laptop | Hill | 60 | 227 / 224 | 10.5 / 8.9 | 0.6 | 0.13 |
| desktop | Bruin Walk | 109 | 735 / 689 | 28.3 / 19.1 | 3.7 | 0.68 |
| desktop | Hill | 120 | 393 / 387 | 21.2 / 12.1 | 1.9 | 0.49 |
The crowd itself is 3 draw calls; the rest near Bruin Walk is the three club booths (6 meshes each) and, on desktop, shadow
passes. Under software rasterisation the frame-time delta is dominated by drawing up to 120 figures (desktop).
JS heap: within +-15 MB noise between on and off.
Simulation CPU (in-browser `bench`, uncapped radius 400 m at Bruin Walk): 0 simulated -> 0.1 ms census; ~350 -> 1.3 ms census /
0.3 ms pose; ~950 -> ~5-6 ms census / 0.9 ms pose; ~1300 -> ~5.5 ms / 1.6 ms. Node (tests/life/crowd.test.ts): 0 / 372 / 1055 / 1502
simulated -> 0.06 / 0.65 / 3.2 / 4.1 ms census. Off-screen NPCs are pure data (hash per stream cycle, no objects).
