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
| `data/lines/*.ts` | the original line bank (stem / arts / life) + schema |
| `RESEARCH.md` | what was verified, with sources; what was not |

## Determinism
Every NPC is a function of (seed 1919, the zone / POI / classroom / dorm data, epoch seconds from `game.net.serverNow()`):
streams emit a trip per cycle when `hash(seed, stream, cycle) < rate(hour)`; the route is an A* on the walk graph
(deterministic); the position is `(t - t0) * speed` along it. Seats are occupied in hashed time windows. Two clients
with the same clock see the same people in the same places (tests/life/crowd.test.ts). Local-only: dodging the
player, the keep-apart nudge, glancing, waving back, chatter lines. A cold path cache delays far trips by a census or
two after a teleport (a bigger A* budget is used then).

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
