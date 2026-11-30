# UCLA Campus World

A browser multiplayer 3D game that maps the whole UCLA campus: every building from OpenStreetMap can be
entered, every classroom published by the UCLA Registrar is a walk-in room, and the Rose Bowl in Pasadena
is one bus ride away (board at any campus bus stop).

* **1,454** building outlines in the UCLA zone (1,437 enterable: each has a door that can be walked up to), 642 roads, 2,291 paths, 63 bus stops
* **1,096** classrooms in 90 registrar building codes, every one placed in a building with a floor and a door
  (1,095 on campus, 1 at the off-campus Clark Library); 190 with a real photo and equipment list, 726 with a
  published capacity
* a second zone, **Rose Bowl**, with the stadium modelled as a walkable bowl (tiers, field, tunnels, scoreboard)
* multiplayer over WebSocket: avatars, chat, and the optional **Class Rush** race to a random classroom

> **Interiors are procedural approximations, not real floor plans.** Real floor plans are not public. Lobbies,
> corridors, stairs and the position of every door are generated deterministically from the building id, the
> size of its footprint, its number of levels and its classroom list. Room numbers, floors (derived from the
> room number), capacities, room types, equipment lists and photos are real published data. Room shapes and
> seat layouts are generated from the capacity. The game says so in the lobby notice, a toast and the menu.

## Run

Needs Node 22.

    npm run setup     # npm install in tools/, server/ and client/ (three independent packages)
    npm run build     # type-check + bundle the client into client/dist
    npm start         # game server on http://localhost:8787 (serves client/dist and the WebSocket at /ws)

Open http://localhost:8787 in two tabs or on two machines to see multiplayer. `PORT` and `HOST` override
the listen address. For development: `npm run dev:server` and `npm run dev:client` (Vite on :5173, `/ws` proxied).
Without a reachable server the game still works single-player, including an offline Class Rush.

**Real time, real weather.** The sky always shows the real Los Angeles time (sun and moon from the clock,
synchronised with the server) and the real weather: the server polls the US National Weather Service
(`api.weather.gov`, public domain, no key) every 10 minutes per zone and sends it to all players; the HUD shows
the LA clock and the current conditions. There is no in-game control for either. Server environment:

    WEATHER=off             # no live fetching (clients see clear skies); the unit tests never touch the network
    WEATHER_REFRESH_MIN=10  # poll interval in minutes
    NODE_USE_ENV_PROXY=1    # needed when the host reaches the internet through an HTTP(S) proxy (Node's fetch
                            # ignores HTTPS_PROXY otherwise) — e.g. `NODE_USE_ENV_PROXY=1 npm start`
    CLIENT_DIST=/some/dir   # serve another client build than client/dist

If the API cannot be reached the game keeps running with a clear-sky fallback and retries with backoff.

**Graphics presets.** `Menu › Settings › Graphics` switches between Low (phone), Medium (laptop) and High
(desktop) and exposes the individual features (resolution, shadows, post-processing, draw distance ...); the
choice is saved. First start picks a preset from the device. URL overrides: `?q=phone|laptop|desktop`,
`?res=<pixel ratio>`, `?aa=0`, `?shadows=0`, `?post=0`, `?draw=<metres>`, `?perf=1` (performance overlay).

    npm test          # server (36) + tools (31) + client (110) unit tests, then check:interiors (below)
    npm --prefix client run e2e               # two-browser Playwright walkthrough against :8787 (see below)
    npm --prefix client run check:interiors   # generates every interior; checks every classroom has a door and every
                                              # enterable building a door that can be reached and focused on foot

## Controls

| Key | Action |
| --- | --- |
| W A S D / arrows | Move |
| Mouse (click the view first) | Look; wheel zooms |
| Shift | Sprint |
| Space | Jump |
| E | Interact: building doors, room doors, elevator, stairs, bus stops |
| M | Full map with the searchable directory of all buildings and classrooms; pick one to set a waypoint |
| F | Floor selector (inside a building) |
| P | Photo and info viewer (inside a classroom) |
| R | Join / leave Class Rush |
| Tab (hold) | Scoreboard |
| Enter | Chat |
| F3 | FPS counter |
| Esc | Menu (controls help, settings: mouse sensitivity, draw distance, graphics quality); always frees the mouse |

Touch devices get an on-screen stick, look-by-drag and Run / Jump / Map / Use buttons.

**Bus and Rose Bowl.** Stand at any campus bus stop; a bus pulls up periodically. Press E to board (or to
call the bus and board when it arrives). After a short ride you arrive at the Rose Bowl; the stop next to
the stadium takes you back to the stop you boarded at.

**Class Rush.** Opt in with R or from the menu. The server picks a classroom; a banner shows building, room
and countdown, and a waypoint (3D beacon, compass, distance, then "go to floor N, room X" indoors) leads
there. Entering the room claims it automatically: first player 100 points, later arrivals 25.

## Data sources and licences

| Data | Source | Licence / terms |
| --- | --- | --- |
| Buildings, roads, paths, areas, trees, bus stops, routes | OpenStreetMap public API (api.openstreetmap.org) | © OpenStreetMap contributors, Open Database License (ODbL) 1.0. Attribution is shown in game. |
| Classroom inventory, building list, Schedule of Classes room grid | registrar.ucla.edu, sa.ucla.edu (public pages) | © The Regents of the University of California. Not covered by this repository's licence. |
| Classroom capacity, type, equipment and photos | dts.ucla.edu classroom pages (public pages) | © The Regents of the University of California. Not covered by this repository's licence. |
| Terrain elevation | U.S. Geological Survey, 3D Elevation Program (3DEP) | Public domain (U.S. Government work). |
| Live weather | U.S. National Weather Service (api.weather.gov) | Public domain (U.S. Government work). The game always shows real Los Angeles time and weather. |
| Residence hall / university apartment data and photos | housing.ucla.edu (public pages) | © The Regents of the University of California. Not covered by this repository's licence; permission / licensing must be confirmed by the project owner. |
| Fun facts (Bruin Almanac) | written for this game; every fact links to its source | Independently verified against the linked sources; campus legends are labelled as legends. |
| Interiors, room layouts, bus ride scenery, Rose Bowl model | generated by this project | Procedural approximations, not real floor plans or surveys. |
| Tunnel network | generated by this project (plus the few passages mapped in OpenStreetMap) | An imaginative approximation: the real UCLA utility tunnel layout is not published. |

The code is MIT licensed (see `LICENSE`). **The licence does not cover the data files or photos** in
`client/public/world/` and `client/public/photos/`: map data stays under ODbL, classroom data and photos stay
© UC Regents. **Nothing in this repository documents a permission from UCLA to redistribute the classroom data or
the 190 photos; confirm that you may before publishing or deploying them** (or delete `client/public/photos/` and
rerun the pipeline with `--no-photos`). This project is not affiliated with or endorsed by UCLA or the Rose Bowl
Operating Company.

## Regenerating the data

    npm run data      # = npm --prefix tools run build:all  (osm, then classrooms)

* `npm --prefix tools run osm` downloads the two zones from the OSM API in small tiles and writes
  `client/public/world/ucla.json`, `client/public/world/rosebowl.json` and `data/buildings-index.json`.
  A door is only emitted where the game can use it: the spot 1.2 m in front of it (and the exit spot at 1.8 m)
  must be clear of every outline. Unnamed outlines are named after department nodes inside them, and names of
  `building:part`s and street addresses go into the index as aliases.
* `npm --prefix tools run classrooms` crawls the registrar and DTS pages, converts photos to WebP and writes
  `client/public/world/classrooms.json` and `client/public/photos/`. `classrooms:match` only redoes the
  classroom-to-building matching. Both also write `Building.code` (the registrar code with the most rooms)
  into `ucla.json`, so run them after `osm`.

The tools identify as `campus-map-builder/0.1`, stay under about 2 requests per second and cache every raw
response in `data/raw/` (git-ignored), so reruns do not refetch. Delete `data/raw/` to refetch. The scripts
set `NODE_USE_ENV_PROXY=1` so Node's fetch honours an HTTPS proxy.

## Architecture

    shared/types.ts   data-file and network contracts (Zone, Building, Classroom, PlayerState, C2S / S2C)
    tools/            Node data pipeline (OSM -> Zone JSON, registrar/DTS -> classrooms + photos)
    server/           Node + ws: static files from client/dist, /ws protocol, 10 Hz snapshots, chat, Class Rush
    client/           Vite + TypeScript + three.js (bundled from npm, no CDN, procedural textures)

Client modules (`client/src`):

| dir | what |
| --- | --- |
| `core/` | event bus, shared state, main loop, scene manager, `game.ts` wiring (renderer, perf, sky, terrain following) |
| `world/` | exterior scene per zone on real terrain: LOD ground + draped roads/paths, seated building extrusions, props, labels, collision grid |
| `terrain/`, `sky/`, `perf/` | USGS 3DEP heightfield (LOD mesh, drape, building seats); real-time sky + weather rendering; quality presets, post chain, dynamic resolution, frame stats |
| `app/` | integration seam: `AppContext` + one `features/<name>.ts` per feature module (perf, terrain, sky, ...) |
| `player/`, `net/` | controller + orbit camera, input, interactions; WebSocket client, remote avatars, interpolation |
| `data/campus.ts` | joins classrooms with buildings; builds the directory |
| `interior/`, `classroom/` | deterministic interior plans, corridor and room scenes, floor picker, photo viewer |
| `bus/`, `rosebowl/` | bus schedule, kerb path, ride scene, zone travel; parametric stadium model and height field |
| `game/`, `menu/`, `ui/` | waypoints and guidance, Class Rush (online and offline), menu and settings, HUD, map, touch |

`client/src/main.ts` wires the slices and exposes `window.__game` (state snapshot plus helpers such as
`enterRoom(id)`, `setFloor(n)`, `rideBus()`, `goTo(id)`) for the Playwright walkthrough in `client/e2e/full.cjs`.
The player is always in exactly one scene: `exterior:<zone>`, `interior:<Building.id>`, `room:<Classroom.id>`
or the bus ride. `PlayerState.zone / interior / room` and the height (storey) decide which remote players
are drawn.

## Known limitations

* Interiors and room layouts are generated, not surveyed (see above). Stairs are an E interaction, not a
  walkable flight. Each room has one door.
* No classroom is hosted by a stand-in building any more. CLARK B10 is in the William Andrews Clark Memorial
  Library, which is off campus (West Adams): the data places it in `ClassroomFile.offCampus` (real OSM footprint,
  `offCampusId`, no `osmBuildingId`) and the client generates that building's interior like any other. There is
  no street to walk there — pick **"Off-campus: William Andrews Clark Memorial Library — Visit Clark Library (off
  campus)"** in the map directory (M); leaving the building puts you back where you were. It is never picked as
  a Class Rush target. CARNESL is placed in the Sproul Hall footprint that also covers Carnesale Commons, and
  CNSI in its own outline (a documented row in `data/building-overrides.json` drops the OSM
  `building:min_level=7` that made it an elevated block without a door).
* **Dorms** (`world/dorms.json`): the 55 buildings of the 47 on-map residences open a dorm interior generated
  from the published housing type and room types (resident rooms, lobby, lounges, baths, dining halls, an info
  plaque) — procedural, not real floor plans. Dorm buildings that also host registrar classrooms keep them
  behind a "Classroom wing" door. The 7 residences outside the map are directory entries with an info card only.
* **Tunnels**: UCLA's real steam / utility tunnel layout is not published. The explorable tunnel level is an
  **imaginative approximation made for exploration, not the real UCLA tunnel layout**; only the mapped
  pedestrian / road underpasses are real (© OpenStreetMap contributors). Every way down (hatch doors on the
  lowest floor of 55 buildings, sign posts at 24 outdoor stairs / hatches / underpass portals) and a notice at
  every entrance underground say so.
* **Boelter Hall 3420** is an original reconstruction of the 1969 lab for the game, not a survey of the room;
  its plaque shows facts verified against their sources (`world/facts.json`).
* Some matches follow OpenStreetMap rather than campus usage: ANDERSON rooms are in the outline under the
  "Marion Anderson Hall" building part, which OSM names "Parking 5"; GEOLOGY, SLICHTR and MOL SCI share one
  unnamed OSM outline that the pipeline names "Geology / Molecular Sciences / Slichter Hall" after the department
  nodes inside it; BIO SCI is the building OSM calls "Orthopaedic Hospital Research Center"; 700 WWP is matched
  by street address (Rosenfeld Hall). The registrar codes OHRC and KORN are merged into BIO SCI and ENTRPNR
  (same physical rooms listed twice), as HUMANTS is into KAPLAN; FRANZ 8581 and PRITZKER 8581 are one room
  (FRANZ floors 6-8 are the tower OSM calls Pritzker Hall).
* Only the 190 general assignment classrooms have a published photo (mostly 320x240) and equipment list.
  Capacity is published for 726 rooms (the Schedule of Classes room pages add 536 departmental rooms); the other
  370 show "capacity not published" and get a stable generated seat count.
* Floors are derived from room numbers. Few UCLA buildings carry `building:levels` in OSM; for the rest the
  storey count is estimated from the height tag (4.0 m per level), corrected by documented rows in
  `data/building-overrides.json` (Royce Hall and Powell Library: 3 levels) and raised to the highest floor in
  the registrar room list; rooms on A/B/C levels give the building `basementLevels`. Interiors always add the
  floors their classrooms need; buildings without classrooms get at most 8 storeys. 13 tagged heights below 2 m
  (LA County import artefacts such as "Parking E" 0.4 m) are replaced by the default for the building kind.
* 17 outlines are drawn but cannot be entered: 14 `building:part` volumes (3 of them named) and 3 outlines
  that lie completely inside another building (a grandstand, a tent and one tower) so no wall has a walkable
  doorstep; these 3 have an empty `entrances` list.
* Only 160 doors are real OSM entrance nodes (20 more were dropped because they open into a neighbouring
  outline); the other 1,365 are placed by the pipeline on the wall whose doorstep is walkable and nearest to a
  footpath.
* The Rose Bowl zone has no real bus stop next to the stadium in OSM; the game adds a clearly labelled
  synthetic shuttle stop. The UCLA to Rose Bowl bus is a game device, not a real route. The stadium is a
  parametric model fitted to the OSM outline, not a survey.
* Frame rate was only measured with software WebGL in CI-like conditions; it has not been profiled on a
  range of real GPUs or phones. Emotes are not implemented.
* The server keeps everything in memory, has no accounts and **trusts client-reported positions**. A Class Rush
  claim needs the last reported state to be in the target room and its building, at least 3 s into the round,
  and zone/interior changes (which are exempt from the 60 m/s speed check) are limited to one per second; a
  modified client can still claim without walking. There is no Origin check.
* Snapshots carry the full roster of all zones to every player (10 Hz while anything moves, 1 Hz keep-alive
  otherwise), so bandwidth grows with the square of the player count; the default cap is 100 players
  (`MAX_PLAYERS`). Sockets that do not join within 10 s are closed and one address may hold 16 connections
  (`MAX_CONN_PER_IP`; raise it behind a reverse proxy or a NAT, where all players share one address).
* `PlayerState.room` carries the Classroom.id in classrooms and the generated door key (for example
  `relation/6287582#2:3`) in generic rooms, so that every room is its own space for other players.

## Deploying

The repository ships a `Dockerfile` that builds the client and runs the game server, which serves both the game and the `/ws` multiplayer endpoint on one port (`PORT`, default 8787):

```bash
docker build -t ucla-campus-world .
```

```bash
docker run -p 8787:8787 ucla-campus-world
```

Any host that runs a container and supports WebSockets will work. Behind a reverse proxy, raise `MAX_CONN_PER_IP`, since all players share the proxy's address. `.github/workflows/ci.yml` runs the tests and the build on every push to `main` and on pull requests.
