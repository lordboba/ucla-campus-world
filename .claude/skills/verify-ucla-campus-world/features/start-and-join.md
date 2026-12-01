# Start and join

The player opens the game page, sees the start screen with a name field and colour swatches, clicks Play and lands in the UCLA zone by the Bruin Bear with a minimal HUD, connected to the multiplayer server.

## Sub-features

- `join-start-screen` shows the name field, colour swatches and the Play button once assets load.
- `join-play` starts the game from the Play button with the typed name.
- `join-online` connects to the server's WebSocket (`/ws`) and shows the player online.
- `join-hud` shows only the location line, the Menu button and the minimap.

## How to get to it (user POV)

- Open the server URL in a browser, type a name, optionally pick a colour, click **Play**.
- Press Enter in the name field (not driven yet).

## Driving it with Playwright (bin/drive)

Preconditions:

- `bin/doctor <run-id>` exits 0.

- **Start screen.** Open the page and wait for assets. `t.page.evaluate(() => window.__game.ready)`; `t.visible('#player-name')`, `t.visible('#play')`. Both are visible; shot `1-start-screen.png`.
- **Play.** Type a name and click Play. `t.join('Verifier')` (fills `#player-name`, clicks `#play`). `getState().started === true`.
- **Online.** Wait for the socket. `t.waitFor(async () => (await t.state()).net.status === 'online')`. Status `online` and a `playerId`.
- **World loaded.** `getState().zone === 'ucla'` and `counts.buildings > 1000`.
- **HUD.** `t.visible('#hud-info') && t.visible('#menu-toggle')`; shot `2-in-game.png` shows `UCLA · JD Morgan Center`, Menu, minimap.
- **Proof.** `bin/drive <run-id> join` → `client/.shots/verify/<run-id>/join/`.

## Gotchas

- `window.__game.start(name, color)` skips the start screen: it is not the Play path.
- Without a reachable server the game still starts single-player (`net.status` stays not `online`). That is a failure for this journey, not a pass.
- The first `__game.ready` takes 10–20 s on software WebGL; do not shorten the 60 s wait.
