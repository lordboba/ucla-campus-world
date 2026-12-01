# UCLA Campus World verification map

This directory is the maintained source for verifying what a player can do in UCLA Campus World. Read this index before driving the game, then use the matching feature file as the recipe. Every recipe is driven with `bin/drive <run-id> <journey>` from the skill (see `../SKILL.md`).

## Baseline preconditions

- A run launched with `bin/launch <run-id>` (private port, private build of the working tree, `WEATHER=off`). `bin/doctor <run-id>` exits 0.
- A fresh browser context per journey: empty `localStorage`, so first-launch state (no quests, no stamps, graphics preset from the URL `?q=phone&aa=0&res=0.75`).
- The player spawns in the UCLA zone at Bruin Plaza by the Bruin Bear (HUD reads `UCLA · JD Morgan Center`).
- Never drive the user's own server on :8787 or any instance this run did not start.

## Driving conventions

- Act with the keyboard (`t.press`, `t.hold`), the mouse and DOM controls. Read with `__game.getState()`, the DOM and read-only `__game` lists. Never act with `__game` travel shortcuts (list in `../SKILL.md`).
- Get near a place with the map (M → `#dir-search` → pick → `t.mapTeleport`), then finish on foot.
- Prefer element ids, `data-*` attributes and ARIA roles from the source over coordinates. The map canvas is the one place coordinates are computed, from the map's own transform.
- Wait on state (`t.waitFor`) rather than fixed sleeps: software WebGL is slow and uneven.

## Proof and skip reporting

- Capture the action and the resulting state: a screenshot before (prompt / panel visible) and after, plus the state fields that changed.
- Every journey writes `transcript.log`, numbered screenshots and `result.json` to `client/.shots/verify/<run-id>/<journey>/`, ending with a `no console errors` check.
- Look at the screenshots: a black canvas with correct state is a rendering failure.
- Report an entry point you did not drive as not verified, with the reason. Do not count a different entry point as covering it.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the player-visible behaviour, then exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with Playwright (bin/drive)` (starting with `Preconditions:`, then labelled bullets pairing an action, the exact harness call and the observable result), and `Gotchas`.

## Features

- [Start and join](./start-and-join.md): start screen, Play, connecting to the server, the minimal HUD. Journey `join`.
- [Map and directory](./map-directory.md): M map, search buildings / classrooms / places, waypoint, map teleport. Journey `map-directory`.
- [Enter a building](./enter-building.md): door prompt, E to enter, interior HUD, leaving. Journey `enter-building`.
- [Bus travel](./bus-travel.md): bus stop prompt, destination picker, ride to the Rose Bowl and back. Journey `bus-travel`.
- [Quest board](./quest-board.md): J board, start a quest, tracker chip, abandon. Journey `quest-board`.

Not yet mapped (candidates for the next pass): Class Rush (R), classrooms and the photo viewer (F floor, P), the mini Bruin Bear (C), the Eight Clap and emote wheel (8, hold T), the Esc menu and graphics settings, multiplayer presence with two browsers, touch controls on a phone viewport.
