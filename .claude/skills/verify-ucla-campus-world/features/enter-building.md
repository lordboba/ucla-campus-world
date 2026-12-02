# Enter a building

157 important buildings have doors. Walking up to one shows an "E Enter <building>" prompt; E loads the procedural or hand-authored interior with its own HUD (building, floor, Floors and Exit building buttons). E at the exit prompt, or the Exit building button, returns the player outside by the door.

## Sub-features

- `door-prompt` the door prompt appears when the player faces a door within reach.
- `door-enter` E enters: interior scene, HUD location `UCLA · <building> · <floor>`, notice that interiors are approximations.
- `door-exit` E at the exit prompt (or the Exit building button) leaves, back on the ground near the door.
- `door-floors` F / Floors button changes floor (not driven yet).

## How to get to it (user POV)

- Walk to a building door (W A S D) and press **E**; on touch tap **Use**.
- Inside: **E** at the exit, or the **Exit building** button in the interior banner.

## Driving it with Playwright (bin/drive)

Preconditions:

- Joined; the target is an enterable building (Powell Library by default). Get there with M → `#dir-search` → pick → `t.mapTeleport(wp.x, wp.z)`; `nearBuilding` equals the building name.

- **Approach.** Walk forward until the door is focused. `t.hold('KeyW', 500)` in a loop. `getState().focus` is `{kind: 'entrance', prompt: 'Enter Powell Library'}` and `#prompt` is visible; shot `1-at-door.png`.
- **Enter.** `t.press('KeyE')`. `getState().interior === 'way/422876626'`, `scene === 'interior:way/422876626'`, `#hud-info` contains `Powell Library`; shot `2-inside.png` shows the interior banner and the approximation notice.
- **Exit.** The exit prompt is focused on arrival (`focus.kind === 'int:exit'`, prompt `Exit to Dickson Plaza`). `t.press('KeyE')`. `interior === null`, player near the building; shot `3-outside.png`.
- **Proof.** `bin/drive <run-id> enter-building` (`QUERY="Royce Hall"` for another building with a door).

## Gotchas

- Only buildings that `shared/importance.ts` marks important have doors; an "Exterior" building in the directory has no prompt — that is correct, not a failure.
- The map teleport faces the building from its viewpoint; walking straight ahead reaches the door for Powell. Other buildings may need turning (mouse look) — if the loop ends without `focus.kind === 'entrance'`, the journey fails; do not switch to `__game.enterBuilding`.
- Entering triggers a fact card (e.g. "HISTORY") over the right side; it does not block E.
