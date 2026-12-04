---
name: verify-ucla-campus-world
description: Launch and drive the UCLA Campus World browser game (Three.js client + Node WebSocket server) the way a player does, in headless Chromium with Playwright, and capture screenshots, a transcript and result.json as proof. Use it to prove a gameplay, UI, map, door, bus, quest or multiplayer change works in the real game, not only in vitest.
---

# Verify UCLA Campus World

The game is a browser page served by `server/` (Node + `ws`, run with `tsx`). The server also serves a built client and the WebSocket at `/ws`. A player uses the keyboard, the mouse and DOM panels. This skill builds the **working tree** into a private dir, starts a **private server on a free port**, and drives it with Playwright on software WebGL (swiftshader).

All helpers live in `.claude/skills/verify-ucla-campus-world/bin/`. Run them from the repo root. Below, `V=.claude/skills/verify-ucla-campus-world`.

## Isolation: read this first

- The user often has their own server on **:8787** and their own `client/dist`. Never stop it, never drive it, never rebuild `client/dist`. `bin/launch` picks a free port and builds into `$TMPDIR/ucw-verify/<run-id>/dist` (passed to the server as `CLIENT_DIST`), so several runs can coexist.
- The server keeps no files on disk. Players, rooms and Class Rush live in memory per process. The client keeps settings, the stamp book and cosmetics in `localStorage`. Every journey opens a fresh browser context, so each run starts from first-launch state.
- `WEATHER=off` is the default, so a run sends nothing to api.weather.gov and the sky is clear. Pass `WEATHER=on bin/launch` only when weather is what you are verifying.

## Setup (once per machine)

```sh
$V/bin/setup      # npm install in server/ client/ tools/ if missing; Playwright + Chromium into $V/.tools (gitignored)
```

The e2e scripts in `client/e2e/*.cjs` expect `NODE_PATH=/opt/node-tools/node_modules`, which does not exist on a Mac. `bin/drive` points `NODE_PATH` at `$V/.tools/node_modules` instead. To run one of the repo's own e2e scripts against a run, use `BASE=<url> NODE_PATH=$V/.tools/node_modules node client/e2e/smoke.cjs`.

## Launch

```sh
$V/bin/launch [run-id]     # default id: <timestamp>-<pid>
# -> RUN=<id>  BASE=http://127.0.0.1:<port>  EVIDENCE=client/.shots/verify/<id>
```

- The launcher runs `vite build --outDir $TMPDIR/ucw-verify/<id>/dist` on the working tree, uncommitted edits included (about 10 to 90 s). Use `SKIP_BUILD=1` to reuse that run's existing build after a server-only change.
- It then starts `node --import tsx src/index.ts` from `server/`, detached in its own session, so the server outlives the shell that started it. It records the pid in `<run>/server.pid` and the port in `<run>/port`. The server log is `<run>/server.log`.
- **Ready** means the log line `UCLA Campus World server on http://localhost:<port>` has appeared, `/healthz` answers, `/` serves `<title>UCLA Campus World</title>`, and `/world/ucla.json` is served. The launcher waits for all four, for up to 30 s. In-browser readiness (assets loaded, Play enabled) is `await window.__game.ready`. The harness's `join()` waits on it.
- The build fails if `client/` does not compile. Read `<run>/build.log`.

## Doctor

```sh
$V/bin/doctor <run-id>     # read-only; exit 0 = worth driving
```

Doctor checks that the pid is alive, that this pid owns the port, `/healthz`, the game page, that `/ws` answers 426, that the build commit equals HEAD (if HEAD moved, relaunch), and that Playwright is installed. Run it first whenever anything looks off: a refused connection, a stale UI, or a journey failing at `open`.

## Drive

```sh
$V/bin/drive <run-id> <journey>          # journeys/<journey>.cjs; HEADED=1 shows the browser
$V/bin/drive <run-id> enter-building     # QUERY="Royce Hall" overrides the building for map-directory / enter-building
```

| Journey | Feature file | Typical time |
|---|---|---|
| `join` | [start-and-join](features/start-and-join.md) | 40 s |
| `map-directory` | [map-directory](features/map-directory.md) | 60 s |
| `enter-building` | [enter-building](features/enter-building.md) | 90 s |
| `bus-travel` | [bus-travel](features/bus-travel.md) | 2 min |
| `quest-board` | [quest-board](features/quest-board.md) | 60 s |
| `bruin-bear` | the Bruin Bear landmark: model loaded, on its plinth, fur normal map (no feature file) | 60 s |
| `bruin-mascots` | Joe and Josie Bruin at Bruin Plaza: map markers, greeting, E wave / high five / 8-clap (tour clock shifted by `__game.mascots.setTourForTest`) | 2 min |
| `bruin-mascots-rosebowl` | Joe and Josie on the Rose Bowl field: bus ride there, then the `teleport` shortcut onto the field, E wave | 3 min |
| `squirrel-fight` | walk up to a campus squirrel, E, Feed or Fight chooser; a loss, an Esc walk-away and a win (BruinBucks, record), then the beaten squirrel sulks and Feed still works | 6-10 min |

To write a new journey, copy one in `journeys/` and use `lib/harness.cjs`.

- `journey(async (t) => { ... })` wraps the journey. A crash still writes `result.json` and a `crash.png`.
- `t.join(name)` fills `#player-name` and clicks `#play`.
- `t.focusGame()` clicks the canvas so that keys reach the game.
- `t.press('KeyE')` taps a key. `t.hold('KeyW', ms)` holds one.
- `t.mapTeleport(x, z)` needs the M map to be open. It drags the map until that point is centred, then Shift+clicks it.
- `t.state()` returns `window.__game.getState()`: `zone`, `position`, `interior`, `room`, `nearBuilding`, `focus {kind, prompt}`, `waypoint`, `net.status`, `bus`, and `counts`.
- `t.visible(sel)`, `t.waitFor(fn, ms)`, `t.check(name, ok, detail)` and `t.shot(name)` round out the helpers.

Stable handles, all taken from the source:

- **Start screen:** `#player-name`, `#play`, `.swatch[data-color]`.
- **HUD:** `#hud-info` (the location line), `#menu-toggle`, `#prompt` (the "E ..." prompt), `.minimap`, `.gp-guide` (the waypoint bar).
- **Map (M):** `#fullmap` (hidden when closed), `#dir-search`, `#dir-list .gp-dir-item.building|classroom|place[data-id]`, `.gp-dir-tab[data-filter]`, `#map-clear`, `#map-close`, and the canvas `#fullmap canvas`.
- **Bus picker:** `#bus-picker[role=dialog]`, `#bus-search`, `#bus-list[role=listbox]`, `#bus-picker-close`, `#bus-picker-map`.
- **Quests (J):** `.qs-panel`, `.qs-panel [data-fk="card-<quest-id>"]` (Start / Opt in), `[data-fk="close"]`, `.qs-tracker`.
- **Focus kinds in `getState().focus.kind`:** `entrance` (a building door, prompt `Enter <name>`), `int:exit`, `busStop`, `bearStop`.

### What counts as acting like a player

**Act** through keyboard, mouse and DOM controls only. **Read** through `getState()`, the DOM, and read-only lists such as `__game.busStops()` and `__game.groundAt()`.

Do **not** act through the `__game` travel shortcuts: `enterBuilding`, `enterRoom`, `teleport`, `setZone`, `rideBus`, `goTo`, `setWaypoint`, `quests.start`, `look`, or `start` (that last one skips the Play button). The repo's own `client/e2e/*.cjs` scripts use them freely. They are fine for regression sweeps, but they are not proof that a player can do the thing.

The one bridge is `t.mapTeleport`. It reads the map's private transform (`__game.game.ui.fullmap.t`) to work out where to click, and the click itself is a real Shift+click, which is the game's own teleport. Use it for "get me near X". Do the last metres on foot with W A S D.

## Evidence

Evidence goes to `client/.shots/verify/<run-id>/<journey>/`. That path is gitignored, and cleanup never removes it.

- `transcript.log` has every action (press, hold, click, map drag) and every check with a timestamp.
- Numbered `*.png` screenshots show the state **before and after** each key action.
- `result.json` holds the checks, the console errors, and `getState()` at the end.

Proof standards:

- Drive the real user path as above. A green `result.json` from shortcuts is not proof.
- Capture the action and the resulting state. For a door, that means `1-at-door.png` with the prompt and `2-inside.png` with the interior HUD, plus `interior`/`scene` in state.
- Check the side effects a player relies on, not just pixels. Did the zone change? Is the player on the ground (`position.y` against `groundAt`)? Is the waypoint set, `net.status === 'online'`, and is there zero console error? Every journey ends with a `no console errors` check.
- For multiplayer claims, open a second browser context against the same `BASE` and observe the other player from it. One client proves nothing about relay. The repo's `client/e2e/full.cjs` shows the two-page pattern.
- Look at the screenshots. Software WebGL can render a black canvas while state looks fine.

## Cleanup

```sh
$V/bin/cleanup <run-id>    # stop this run's server (only its recorded pid, only if it is our tsx server), delete $TMPDIR/ucw-verify/<id>
$V/bin/cleanup --all       # every run under $TMPDIR/ucw-verify
```

Cleanup keeps `client/.shots/verify/<run-id>/`. Never `pkill node`, `pkill tsx` or `kill` anything by port: the user's own server is a `node ... tsx ... src/index.ts` process too. Run cleanup after a failed attempt as well. Journeys close their own browser, even on a crash.

## Gotchas

- Software WebGL runs at 5 to 15 fps. Movement is time-based, so `hold('KeyW', 500)` covers a few metres. Poll state with `waitFor` instead of sleeping for a fixed time.
- `t.focusGame()` clicks the middle of the canvas. If a panel is open there, the click lands on the panel instead. Close panels (Esc) first.
- Typing into `#dir-search` or `#bus-search` does not move the player, because those fields stop key propagation. But a key pressed while a text field has focus is typed into it instead of reaching the game. Blur first, with `t.focusGame()`.
- A map Shift+click within 30 m of a named building teleports to that building's viewpoint, not to the exact point.
- Bus stops are not in the directory. Find one with `__game.busStops()` (read-only) and get there with `t.mapTeleport`.
- Your private server can die partway through a journey. The sign is a burst of `ERR_CONNECTION_REFUSED` and `WebSocket ... failed` errors in `result.json`, and `bin/doctor` then reports the pid gone. The usual cause is another agent or a person working in the same checkout who stops game servers by name. That happened twice while this skill was being written. It is not a game bug. Relaunch, then rerun the journey. If it keeps happening, find out who is running in the checkout.
- The "no console errors" check ignores GL driver, GPU-stall and AudioContext noise from headless Chromium (see `IGNORE` in `lib/harness.cjs`). Do not widen that filter to make a journey pass.
