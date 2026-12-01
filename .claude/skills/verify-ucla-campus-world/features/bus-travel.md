# Bus travel

Every campus bus stop has a "Take the bus" prompt. E calls the bus and opens a destination picker (other zones first, then stops); choosing the Rose Bowl rides there and drops the player at the Game Day Shuttle stop, from which E rides back to the stop they boarded at.

## Sub-features

- `bus-prompt` standing at a stop focuses `Take the bus — <stop name>`.
- `bus-picker` E opens `#bus-picker` (role dialog, "Choose a bus destination") with search, arrow keys, Enter.
- `bus-ride-zone` riding to another zone (Rose Bowl, Jackie Robinson Stadium) loads it and lands the player on the ground at its shuttle stop.
- `bus-return` E at the shuttle stop rides back to campus.
- `bus-ride-stop` riding between campus stops (not driven yet).

## How to get to it (user POV)

- Walk to a bus stop, press **E**, type or arrow to a destination, press **Enter** (or click a row). Any key skips the ride animation.
- From the Rose Bowl: **E** at any shuttle sign, or **Menu › Back to campus** (not driven).

## Driving it with Playwright (bin/drive)

Preconditions:

- Joined in the UCLA zone. The nearest stop with routes is read from `__game.busStops()` (read-only; at spawn: `Westwood Plaza & Strathmore (UCLA Gateway Plaza)`).

- **Reach the stop.** `t.press('KeyM')`, then `t.mapTeleport(stop.pos[0], stop.pos[1])`. `getState().focus.kind === 'busStop'`; shot `1-at-stop.png`.
- **Open picker.** `t.press('KeyE')`. `#bus-picker` visible; first rows are zones `rosebowl`, `jrs`.
- **Choose.** `t.page.keyboard.type('Rose Bowl')`. `#bus-list` text contains `Rose Bowl`; shot `2-picker.png`.
- **Ride.** `t.press('Enter')`. Within 120 s `zone === 'rosebowl'` and `bus.riding === false`; `position.y` within 0.6 m of `__game.groundAt(x, z)`; `#hud-info` reads `Rose Bowl`; shot `3-rose-bowl.png` shows the arrival notice and the shuttle stop prompt.
- **Return.** `t.press('KeyE')`, type `UCLA`, Enter if the picker opens. `zone === 'ucla'`; shot `4-back-at-ucla.png`.
- **Proof.** `bin/drive <run-id> bus-travel`.

## Gotchas

- Bus stops are not in the M directory; use `__game.busStops()` to find one and `t.mapTeleport` to get there.
- Stops without routes (e.g. `Bus stop (Wallis Annenberg Stadium)`) are still stops; the journey picks the first with routes to match what players use.
- `__game.rideBus` / `rideToStop` skip the stop, the prompt and the picker: never use them as proof.
- The Rose Bowl zone loads ~20 MB of models; on a cold cache the ride can take over a minute.
