# client — UCLA Campus World engine

Vite + TypeScript + three.js (bundled from npm, no CDN, all textures procedural).

    npm install
    npm run dev      # http://localhost:5173, proxies /ws to ws://localhost:8787
    npm run build    # tsc --noEmit && vite build  → dist/ (served by server/ as well)
    npm test         # vitest: pure logic (geometry, collision, interpolation, projection, interaction)
    npm run preview  # serve dist/ on 127.0.0.1:4173 (also proxies /ws)

Headless checks (need the globally installed Playwright; not part of `npm test`):

    NODE_PATH=/opt/node-tools/node_modules node e2e/smoke.cjs        # preview server on :4173
    NODE_PATH=/opt/node-tools/node_modules node e2e/multiplayer.cjs  # game server on :8787
    NODE_PATH=/opt/node-tools/node_modules node e2e/extras.cjs       # fixture fallback, touch, dev server
    NODE_PATH=/opt/node-tools/node_modules node e2e/shots.cjs        # review screenshots → .shots/

URL options: `?aa=0` (no MSAA), `?res=<pixel ratio>` (fixed resolution, disables adaptive resolution).

## Conventions

* Coordinates are those of `shared/types.ts`: x east, z south, y up, metres, per zone.
* **Yaw** (`PlayerState.yaw`, `state.yaw`, `player.camYaw`) is three.js `rotation.y`: 0 faces north (−z),
  +π/2 faces west. Compass bearing = −yaw. Avatars are modelled facing −z.
* Data: `world/<zone>.json` (Zone), `world/classrooms.json` (ClassroomFile) fetched relative to the page.
  `src/dev/fixtures.ts` is used only when a zone file cannot be fetched.

## Layout

| dir | what |
| --- | --- |
| `src/core/` | `events.ts` typed event bus + event map, `state.ts` shared mutable state, `loop.ts`, `sceneManager.ts` (GameScene interface), `game.ts` (wiring), `math.ts` (pure 2D helpers), `quality.ts` (adaptive resolution) |
| `src/world/` | `exteriorScene.ts` (one per zone), `buildings.ts` (merged extrusions per 256 m chunk), `ground.ts` (ground/areas/roads/paths), `props.ts` (trees, bus shelters, doors), `sky.ts`, `labels.ts`, `collision.ts` (Collider + CollisionGrid), `loader.ts` |
| `src/player/` | `controller.ts` (movement + orbit camera), `avatar.ts`, `input.ts`, `interaction.ts` |
| `src/net/` | `client.ts` (protocol, reconnect, 12 Hz state), `remotePlayers.ts`, `interp.ts` (snapshot buffer) |
| `src/ui/` | start screen, HUD, chat, minimap, full map, touch controls; `host.ts` is the only thing UI needs from the game |

## Extending (interiors, classrooms, bus travel, game modes)

Everything hangs off the `Game` instance (`window.__game.game`):

* **Entering buildings / using bus stops** — listen on the bus and mark the event handled:

      game.bus.on('interact', (ev) => {
        if (ev.target.kind === 'entrance') {            // data: EntranceData (world/exteriorScene.ts)
          const { building, door } = ev.target.data as EntranceData;
          ev.handled = true;                            // suppresses the default "doors are locked" toast
          ...
        }                                               // kind 'busStop' → data: BusStopData
      });

  Which buildings get an "Enter" prompt is decided by `ExteriorOptions.isEnterable` (default: has a name or code).
* **Interior scenes** — implement `GameScene` (`core/sceneManager.ts`): own `THREE.Scene`, a `Collider`
  (reuse `CollisionGrid`: add walls as thin polygons), `enter/exit/update`. Then
  `game.scenes.register(scene); game.scenes.switchTo(scene.id)`, set `game.state.interior` / `state.room`
  (they are sent to the server and drive remote-player visibility and the minimap), and place the player with
  `game.player.teleport(x, z, scene.collider, floorY)` (`player.groundY` is the floor height).
  The avatar and remote avatars are "carried" into the active scene automatically.
  Go back outside with `game.setZone(zone, { x, z })`.
* **Own interactables** — `game.interactions.add({ id, kind, x, z, radius (≤ 8), prompt, owner, data })`,
  remove with `removeByOwner(sceneId)` in `exit()`.
* **Per-frame logic** — `game.addSystem((dt) => ...)`. **Freeze the player** (bus ride): `game.player.canMove = false`,
  avatar anim `'bus'` is a seated pose (`Avatar.update(dt, 'bus', 0)`).
* **Game state from the server** — `game.state.game` + bus event `net:game`; claim with `game.net.claim(classroomId)`;
  server clock via `game.net.serverNow()`.
* **UI** — append widgets to `game.ui.root`; block gameplay input while a modal is open with
  `game.blockInput('my-modal', true)`; toasts via `bus.emit('ui:toast', { text })`; waypoints via `game.setWaypoint(...)`.
* **Classrooms** — `loadClassrooms()` in `world/loader.ts` (cached).

## Test handle

`window.__game`: `ready` (promise), `getState()`, `start(name?, color?)`, `teleport(x, z)`, `setZone(id)`,
`look(yaw, pitch?, dist?)`, `interact()`, `setWaypoint(x, z, label?)`, and `game`.
