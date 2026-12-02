# Map and directory

The M key opens a full-screen campus map with a searchable directory of every building, registrar classroom and place. Picking an entry sets a waypoint (beacon, guide bar with distance), and clicking the map with Shift (or double-clicking it) teleports the player there.

## Sub-features

- `map-open` opens and closes the map (M, Close button, Esc).
- `map-search` filters the directory by name or code; tabs All / Buildings / Classrooms / Places.
- `map-pick` picks an entry: waypoint set, map centres on it, guide bar appears.
- `map-teleport` Shift+click or double-click on the map moves the player (to a building's viewpoint when near a named building).
- `map-clear` the Clear waypoint button removes the waypoint.

## How to get to it (user POV)

- Press **M** in game. On touch devices tap **Map** (`#touch-map`, not driven).
- In the directory, type in "Search buildings & classrooms…", click a row.
- On the map canvas, Shift+click or double-click a point.

## Driving it with Playwright (bin/drive)

Preconditions:

- Joined via the start screen (`t.join`), map closed, canvas focused (`t.focusGame()`).

- **Open.** Press M. `t.press('KeyM')`. `#fullmap` and `#dir-search` are visible.
- **Search.** `t.page.fill('#dir-search', 'Powell Library')`. First `#dir-list .gp-dir-item.building` reads `BLDG | Powell Library | POWELL · 10 classrooms`; shot `1-directory-search.png`.
- **Pick.** `t.page.click('#dir-list .gp-dir-item.building')`. `getState().waypoint.buildingId === 'way/422876626'` with label `Powell Library`; `#map-clear` and `.gp-guide` visible; shot `2-waypoint-set.png`.
- **Teleport.** `t.mapTeleport(wp.x, wp.z)`. Map closes, player moved more than 50 m, `nearBuilding === 'Powell Library'`; shot `3-after-teleport.png`.
- **Proof.** `bin/drive <run-id> map-directory` (`QUERY="Royce Hall"` to change the building).

## Gotchas

- Picking a row does not close the map; only a teleport or M / Close / Esc does.
- A Shift+click within 30 m of a named building lands at the building's viewpoint, not on the clicked point: assert `nearBuilding`, not exact coordinates.
- Bus stops are not directory entries.
- Keys typed into `#dir-search` never reach the game (propagation stopped); Esc in the field first clears the text, a second Esc closes the map.
- `Clear waypoint`, double-click teleport and the touch Map button are not driven by the journey yet.
