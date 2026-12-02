# UCLA Campus World

A browser multiplayer 3D game that maps the whole UCLA campus: every building from OpenStreetMap stands
there, the ones with a fleshed-out interior can be entered, every classroom published by the UCLA Registrar is
placed in its building, and the Rose Bowl in Pasadena is one bus ride away (board at any campus bus stop).

* **1,454** building outlines in the UCLA zone, **60 of them enterable** (64 doors that can be walked up to): the
  three signature interiors, the dorm buildings and the two dining commons. The other 1,394 are solid,
  exterior-only buildings without a door prompt (see "Which buildings can be entered" below); 642 roads,
  2,291 paths, 63 bus stops
* **1,096** classrooms in 90 registrar building codes, every one placed in its building (1,095 on campus, 1 at the
  off-campus Clark Library); 56 of them, in Royce, Powell and the dorm classroom wings, can be walked into and are
  what Class Rush, the classroom quests and the classroom stamps use; 190 with a real photo and equipment list,
  726 with a published capacity
* a second zone, **Rose Bowl**, with the stadium as a walkable model (77 rows in 24 sections, field, 28 gate
  tunnels, perimeter fence), and a third, **Jackie Robinson Stadium**
* **103 landmark models** built in Blender for this project (Powell, Royce, Kerckhoff, Drake Stadium, the Luskin
  Conference Center, seven parking structures, the medical, engineering, arts and Anderson buildings, 32 Greek-row
  houses, the Bruin Bear, the Inverted Fountain, Janss Steps, Shapiro Fountain, the sculpture garden). They load by
  distance; a far building is its plain extruded outline. How close each one is to the real building is recorded
  per model under `data/arch/<slug>/` — many are honest massing only, without a photo reference
* **hand-authored interiors** of Powell Library, Royce Hall and Kerckhoff Hall with walkable stairs; Hill dorms and
  nine dining venues; walk-through passages, courtyards, outdoor stairs with rails, traffic lights, bike racks
* a campus crowd (NPCs on class and meal schedules, overheard chatter, club booths) and a rideable mini Bruin Bear
* multiplayer over WebSocket: avatars and the optional **Class Rush** race to a random walk-in classroom

### Which buildings can be entered

Only places with a fleshed-out interior can be opened; nothing gets a door to a generated generic space. One pure
function decides — `buildingImportance(building, ctx)` in `shared/importance.ts` — and the doors, the "Enter"
prompts, the interiors, the map directory, the stamp books, Class Rush, the quests, the data checks and the server
all use it. A building is enterable when it has a usable door in the data and one of the reasons in
`FLESHED_OUT_REASONS`:

| Reason | Zone UCLA |
|---|---|
| has a signature interior (Powell, Royce, Kerckhoff) | 3 |
| is a housing building of `dorms.json` (built dorm interiors) | 55 |
| is the own building of a dining venue of `dining.json` (De Neve, Covel Commons) | 2 |
| is a stadium-zone venue whose model is the place (`VENUE_BUILDINGS`: Rose Bowl, Jackie Robinson Stadium) | (other zones) |

60 buildings in total. The rule still records the other reasons a building matters (it hosts classrooms, is a
landmark model, has a tunnel basement door or a minigame, is a public campus building) for the reports, but they no
longer give it a door. Classrooms in other buildings stay in the directory and on the map, but have no indoor room
to reach; a tunnel basement door into such a building works as a surface exit; the off-campus Clark Library has no
visit. In the Rose Bowl and Jackie Robinson Stadium zones only the stadium is enterable. Named
exterior-only buildings stay in the map directory with an "Exterior" badge: picking one sets a plain waypoint to it.
`window.__game.sweep.importantBuildings()` / `exteriorOnlyBuildings()` list both sets with their reasons.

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
(`api.weather.gov`, public domain, no key) every 60 minutes per zone and sends it to all players; the Esc menu shows
the LA clock and the current conditions. There is no in-game control for either. Server environment:

    WEATHER=off             # no live fetching (clients see clear skies); the unit tests never touch the network
    WEATHER_REFRESH_MIN=60  # poll interval in minutes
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
| J | Quest board (all quests are optional; also "Quest Board" in the Esc menu and the notice boards in the world) |
| 8 | Perform the UCLA Eight Clap. On touchscreens, tap **8-Clap**. |
| T (hold) | Open the emote wheel. The Eight Clap is also available here. |
| Tab (hold) | Scoreboard |
| Esc | Menu (controls help, settings: mouse sensitivity, draw distance, graphics quality); always frees the mouse |
| ` (Backquote) | Microprofiler: what each group of the scene (grass, trees, terrain, landmarks, shadow pass ...) costs to draw, split into CPU and GPU. 1-9 open a group, 0 back, Shift+` pause; `?prof` opens it on load |

Touch devices get an on-screen stick, look-by-drag and Run / Jump / Map / Use / 8-Clap buttons.

**Lead an Eight Clap.** Look for fans in blue and gold by the Bruin Bear, on Bruin Walk in Bruin Plaza,
at the John Wooden statue, outside Pauley Pavilion and Drake Stadium, and behind home plate at Jackie
Robinson Stadium. Press **8** nearby and they'll perform the cheer with you. On campus, socializing
students can wave and answer “Go Bruins!” At the Rose Bowl, try sections 6 or 18 or either midfield
sideline to put the count and letter calls on the stadium video board.

**Visit the SCI Lab.** Press **M** and search for **SCI**, **RoMeLa**, or **3815**. Follow the waypoint to
Boelter Hall, go inside, and press **F** to select floor 3. Use **E** at the door to suite 3815.
Look for the red Sawyer arm and the potted peppers at the SCI bench.
Press **8** at the small robot on the wood display island to do the Eight Clap together. **E** also works there.
Inside the room, **P** opens a panel with links to the lab photographs and research paper.
The suite is a playable interpretation of the architect's photographs. The bench illustrates SCI's ObstaDiff
experiment. Its in-game position is estimated. See the [visual reference notes](data/interiors/refs/sci-romela.md).

**Bus and Rose Bowl.** Stand at any campus bus stop; a bus pulls up periodically. Press E to board (or to
call the bus and board when it arrives). After a short ride you arrive at the Rose Bowl; the stop next to
the stadium takes you back to the stop you boarded at.

**Class Rush.** Opt in with R, from the menu or from its card on the quest board (one switch, three places).
The server picks a classroom for the players who opted in; a banner shows building, room and countdown, and a
waypoint (3D beacon, guide bar with distance, then "go to floor N, room X" indoors) leads there. Entering the room
claims it automatically: first player 100 points, later arrivals 25. Players who have not opted in receive
nothing about the rounds.

**Quests (all opt-in).** Free roam is the default: until you open the quest board (J, "Quest Board" in the Esc menu, or a
wooden notice board at Bruin Plaza, De Neve Plaza, the Court of Sciences or the Rose Bowl shuttle stop) nothing
quest-related is on screen. Every quest can be dropped at any moment with no penalty (and picked back up with
Undo for 8 s), nothing in the world is locked behind progress, and rewards are cosmetic only: titles over your
head, hats, trails, grapple-line colours and stamp-book pages, worn from the Wardrobe and visible to other players.

| Quest | What you do |
| --- | --- |
| First Day Schedule | Four real classrooms in four buildings; each passing period is timed from the real walking distance |
| Photo Hunt | One unlabeled photo of a real classroom: find the room and walk in (hints unlock if you want them) |
| Finals Week Delivery | Carry supplies from cafes / libraries to exam rooms under one clock |
| Game Day at the Rose Bowl | Bus to Pasadena, find your seat section, then a field-goal contest in the wind (3D ball + meter overlay) |
| Campus Explorer Stamps | Passive: the Bruin Almanac's stamp book fills as you wander; milestones give cosmetics |
| Dorm Move-In | Boxes from the curb to a numbered room in a real residence hall; a cart by the door carries two |
| Swing Time Trials | Checkpoint rings between two landmarks against medal times (run on foot when traversal is unavailable) |
| Landmark Tour | Read the plaque at Royce, Powell, Janss Steps, the Bear, the Inverted Fountain, Pauley, Boelter 3420, the Fox Theater; optional bus legs |
| Steam Tunnel Survey | Stamp markers in the utility tunnels (the tunnel layout is an imaginative approximation, not the real one) |
| Bruin Bear Tag (2-16 players) | Lobby from the board; tag starts at the Bruin Bear, the plinth is safe for 5 s; least time as "it" wins |
| Hide and Seek in Classrooms (2-12) | Hiders pick a classroom in one building; the seeker finds them by walking into the room |

Solo quests run on the client (shared reducer in `shared/quests/`) and only report a finished run to a cosmetic
leaderboard; Tag, Hide and Seek and Class Rush are server-authoritative (`server/src/quests/`).
`npm --prefix client run e2e:quests` plays every solo quest start to finish and both multiplayer activities
with two browsers against a running server.

## Data sources and licences

| Data | Source | Licence / terms |
| --- | --- | --- |
| Buildings, roads, paths, areas, trees, bus stops, routes | OpenStreetMap public API (api.openstreetmap.org) | © OpenStreetMap contributors, Open Database License (ODbL) 1.0. Credited on the game's credits page (`client/public/credits.html`). |
| Classroom inventory, building list, Schedule of Classes room grid | registrar.ucla.edu, sa.ucla.edu (public pages) | © The Regents of the University of California. Not covered by this repository's licence. |
| Classroom capacity, type, equipment and photos | dts.ucla.edu classroom pages (public pages) | © The Regents of the University of California. Not covered by this repository's licence. |
| Terrain elevation, lidar survey (ground, tree positions, roof heights, outdoor stairs) | U.S. Geological Survey, 3D Elevation Program (3DEP), Los Angeles 2023 lidar | Public domain (U.S. Government work). |
| Aerial imagery behind the ground colours and surface classes | USDA National Agriculture Imagery Program (NAIP), 2024 | Public domain (U.S. Government work). The imagery itself is not committed; the derived ground textures in `client/public/world/` are. |
| Live weather | U.S. National Weather Service (api.weather.gov) | Public domain (U.S. Government work). The game always shows real Los Angeles time and weather. |
| Residence hall / university apartment data and photos | housing.ucla.edu (public pages) | © The Regents of the University of California. Not covered by this repository's licence; permission / licensing must be confirmed by the project owner. |
| Fun facts (Bruin Almanac) | written for this game; every fact links to its source | Independently verified against the linked sources; campus legends are labelled as legends. |
| Generic interiors, room layouts, dorm and dining interiors, bus ride scenery | generated by this project | Procedural approximations, not real floor plans or surveys. Dining and dorm layouts follow sourced notes in `data/hill/refs/` (claim → URL, estimates flagged); hours on weekends and seat counts are estimates. |
| Signature interiors (Powell, Royce, Kerckhoff) | hand-authored for this project from the reference notes in `data/interiors/refs/` | Approximations from published descriptions and photos studied for reference; not surveys or real floor plans. |
| Landmark models (`client/public/models/`, specs in `tools/blender/`, notes in `data/arch/`) | built for this project in Blender from OpenStreetMap outlines, the USGS lidar and reference research | Original models. Outlines © OpenStreetMap contributors (ODbL). See the next row for the references. |
| Reference research for the models and interiors (`data/arch/*/refs/notes.json`, `data/interiors/refs/`, `data/hill/refs/`) | Wikipedia, Wikimedia Commons, UCLA Newsroom and other public pages, old yearbooks | **Study only.** The notes record URLs and what was learned; third-party photos were looked at, not copied into the game or the repository (one exception: a public-domain Wikimedia Commons photo, `data/arch/parking/refs/ps7_under_im_field_commons.jpg`). Street-level and aerial reference imagery used by `tools/blender/procgen` is git-ignored and never shipped. |
| Paving, plant and tree textures / models (`client/public/textures/`, `client/public/models/greenery/`) | made for this project (`tools/floors/`, `tools/blender/`) | Original work. |
| Campus crowd chatter, club booths | written for this game (`client/src/life/`) | Fiction. Club names are real student organisations; their lines, booth hours and the RC plane are invented and marked for the owner to confirm in `client/src/life/clubs.ts`. |
| Tunnel network | generated by this project (plus the few passages mapped in OpenStreetMap) | An imaginative approximation: the real UCLA utility tunnel layout is not published. |

The code is MIT licensed (see `LICENSE`). **The licence does not cover the data files or photos** in
`client/public/world/` and `client/public/photos/`: map data stays under ODbL, classroom data and photos stay
© UC Regents. This project is not affiliated with or endorsed by UCLA or the Rose Bowl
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
    server/           Node + ws: static files from client/dist, /ws protocol, lazy 10 Hz movement frames, Class Rush
    client/           Vite + TypeScript + three.js (bundled from npm, no CDN, procedural textures)

Client modules (`client/src`):

| dir | what |
| --- | --- |
| `core/` | event bus, shared state, main loop, scene manager, `game.ts` wiring (renderer, perf, sky, terrain following) |
| `world/` | exterior scene per zone on real terrain: LOD ground + draped roads/paths, seated building extrusions, props, labels, collision grid |
| `terrain/`, `sky/`, `perf/` | USGS 3DEP heightfield helpers (loading, drape, building seats); real Los Angeles time and weather driving the sky and lighting; quality presets, post chain, dynamic resolution, frame stats, the in-game benchmark |
| `world/landmarks.ts`, `world/landmarks/*.json`, `landmarks/` | landmark model manifests (colliders, walkable ramps), distance loading and texture caps; free-standing model placement; the procedural fallbacks shown when "Landmark models" is off |
| `interior/signature/`, `dorms/`, `dining/` | hand-authored interiors with walkable stairs (lazy chunk per building); Hill residence halls; dining venues |
| `stairs/`, `passages/`, `courtyards/`, `traffic/`, `world/bikeScenery.ts` | rails on outdoor stairs, openings cut through buildings, courtyards, traffic signals, bike racks |
| `life/`, `ambient/`, `mount/`, `traversal/`, `quests/`, `minigames/`, `social/`, `facts/`, `tunnels/`, `audio/` | campus crowd, buses and ambience, the rideable bear, swinging, quests and minigames, emotes, the Bruin Almanac, the tunnel level, procedural audio |
| `app/` | integration seam: `AppContext` + one `features/<name>.ts` per feature module (perf, terrain, sky, ...) |
| `player/`, `net/` | controller + orbit camera, input, interactions; WebSocket client, remote avatars, interpolation |
| `data/campus.ts` | joins classrooms with buildings; builds the directory |
| `interior/`, `classroom/` | deterministic interior plans, corridor and room scenes, floor picker, photo viewer |
| `bus/`, `rosebowl/` | bus schedule, kerb path, ride scene, zone travel; the Rose Bowl stadium model on its levelled pad (walls, fence, pavilion blocks, level apron and the rows carried over the tunnels as a second walkable layer, all read from the model's manifest), with a parametric bowl as fallback |
| `game/`, `menu/`, `ui/` | waypoints and guidance, Class Rush (online and offline), menu and settings, HUD, map, touch |

`client/src/main.ts` wires the slices and exposes `window.__game` (state snapshot plus helpers such as
`enterRoom(id)`, `setFloor(n)`, `rideBus()`, `goTo(id)`) for the Playwright walkthrough in `client/e2e/full.cjs`.
The player is always in exactly one scene: `exterior:<zone>`, `interior:<Building.id>`, `room:<Classroom.id>`
or the bus ride. `PlayerState.zone / interior / room` and the height (storey) decide which remote players
are drawn.

## Known limitations

* Interiors and room layouts are generated, not surveyed (see above). In generic interiors stairs are an E
  interaction, not a walkable flight (Powell, Royce and Kerckhoff have walkable stairs). Each room has one door.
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
* 17 outlines have no usable door at all: 14 `building:part` volumes (3 of them named) and 3 outlines
  that lie completely inside another building (a grandstand, a tent and one tower) so no wall has a walkable
  doorstep; these 3 have an empty `entrances` list.
* Only 160 doors are real OSM entrance nodes (20 more were dropped because they open into a neighbouring
  outline); the other 1,365 are placed by the pipeline on the wall whose doorstep is walkable and nearest to a
  footpath. The game only shows the 64 doors of the 60 enterable buildings (`shared/importance.ts`); the
  entrances of the others stay in the data unused.
* The Rose Bowl zone has no real bus stop next to the stadium in OSM; the game adds a clearly labelled
  synthetic shuttle stop. The UCLA to Rose Bowl bus is a game device, not a real route. The stadium is a
  model built for the game on the OSM outline, not a survey: its five west gate tunnels dead-end at the pavilion,
  and the rows directly above each tunnel are not walkable.
* Landmark models are approximations of very different quality (see `data/arch/<slug>/`). Some parking decks can
  be landed on (grapple, jump) without a walkable way down; use the map to leave.
* Frame rate was only measured with software WebGL in CI-like conditions; it has not been profiled on a
  range of real GPUs or phones (Menu › Settings › Graphics › Run benchmark measures it on yours). There is no
  free-text chat; emotes and preset quick-chat pings can be switched off with one flag
  (`SOCIAL_PRESETS_ENABLED` in `shared/social.ts`).
* The server keeps everything in memory, has no accounts and **trusts client-reported positions**. A Class Rush
  claim needs the last reported state to be in the target room and its building, at least 3 s into the round,
  and zone/interior changes (which are exempt from the 60 m/s speed check) are limited to one per second; a
  modified client can still claim without walking. The same holds for the quests: a tag needs the server's
  own last positions of both players to be within reach, a "found" needs seeker and hider in the same
  classroom of the round's building, and a solo result must be a known quest with a plausible time, but all of
  these are checks on what clients report, not proof. Solo-quest leaderboards are therefore cosmetic.
* Hide and Seek secrecy is enforced by the server: the seeker's movement frames and round state blank the interior,
  room and position of every unfound hider, except a hider in the very classroom the seeker is standing in.
* Movement is sent lazily (`moves` frames, `Hub.tick` in `server/src/hub.ts`): a player only hears about the
  players in their own zone, and of those only what changed since they were last told. Players within 150 m in
  the same building and room are sent every tick (10 Hz), everybody else in the zone at most once a second, and
  players who stand still not at all. Names and colours come with join, cosmetics in a `look` frame when they
  change. Join / leave and a light `roster` of everybody's zone stay global so names and scores work everywhere.
  In a simulated crowd of 50 on campus (three groups plus scattered walkers, 40% standing still) each player
  receives about 5 KB/s, down from 68 KB/s with the earlier full snapshots; 50 players all walking within about
  100 m of each other still cost about 22 KB/s each. The default cap is 250 players (`MAX_PLAYERS`).
* WebSocket upgrades are checked against the `Origin` header: same origin (the `Host` the page was served
  from), localhost dev servers and requests without an Origin (native clients) are accepted, other web sites
  are refused with 403. `ALLOWED_ORIGINS=https://a.example,https://b.example` adds origins (`*` turns the check
  off). This stops other sites from opening sockets with a visitor's browser; it is not authentication.
* Sockets that do not join within 10 s are closed and one address may hold 16 connections (`MAX_CONN_PER_IP`).
  Behind a reverse proxy every player shares the proxy's address: either raise `MAX_CONN_PER_IP`, or set
  `TRUST_PROXY=<number of proxies in front>` so the cap (and the origin check, via `X-Forwarded-Host`) uses the
  client address from `X-Forwarded-For` (the N-th entry from the right, which the client cannot forge).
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

Any host that runs a container and supports WebSockets will work. Behind a reverse proxy set `TRUST_PROXY=1` (one proxy; the per-address cap of 16 sockets then counts the real client address from `X-Forwarded-For`) or raise `MAX_CONN_PER_IP`; if the page is served from another origin than the socket, list it in `ALLOWED_ORIGINS`. `.github/workflows/ci.yml` runs the tests and the build on every push to `main` and on pull requests.

**Cloudflare Workers.** `wrangler.jsonc` deploys the same game to Cloudflare (uclasimulator.com): the built client as static assets, and the `/ws` endpoint in a Worker (`server/src/worker.ts`) that hands every socket to one Durable Object running the same `Hub` as the Node server. Try it locally with `npm run dev:worker` (builds the client, then `wrangler dev` on http://localhost:8787), and deploy from the repository root with:

```bash
npm run build
```

```bash
npx wrangler deploy
```

The Durable Object keeps players, Class Rush scores and leaderboards in memory, so they start fresh when it unloads (after the last player leaves, or on a redeploy). Set the `WEATHER` variable in `wrangler.jsonc` to `off` to stop the live weather poll there.

### Play statistics

The server counts who plays and what they do (`server/src/stats/`): players online minute by minute, people per hour and per day, new and returning people, visit lengths, distance travelled (on foot and on the Bruin Bear), buildings entered, zones, emotes, quick chat, bus rides, group games, minigames, devices and countries. A "person" is a random id the browser keeps in localStorage (`ucw.vid`). No addresses or user agents are stored. On Cloudflare the statistics live in the Durable Object's SQLite storage and survive redeploys. The Node server keeps them in memory only.

The report is public, no setup needed:

- https://uclasimulator.com/stats: fun facts plus per-day and per-hour tables, last 7 days (`?days=30`, `?days=all` for other ranges)
- https://uclasimulator.com/stats?format=json: the full report as JSON

Every visit also writes a JSON `join` and `leave` line to the log (Cloudflare Workers Logs), with the visitor id shortened and no names.
