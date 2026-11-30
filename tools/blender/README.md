# Campus architecture kit (`ucla_arch`)

Procedural Blender models of the campus Romanesque Revival buildings (Powell, Royce, Haines, Kaplan,
...). A building is a short **spec** in `buildings/<slug>.py`. The kit supplies footprints, the
facade vocabulary, roofs, the shared materials, checks, review renders, the AO bake, Draco GLB
export and the game manifest.

**Worked example.** Powell Library (`buildings/powell_library.py`) is 161 lines, against 1,384 for
the original hand-written generator. It gives the same model (78k triangles, 2.25 MB GLB).

**Visual catalogue.** `catalog/index.md` shows every element rendered on its own, together with the
exact code that made it. Read it before you start. Redraw it with `arch catalog --render`.

## Workflow

```sh
tools/blender/arch footprint "Haines Hall"        # edges, facing, ready-made Frame(...) calls
tools/blender/arch build buildings/haines_hall.py --views aerial,street:E,facade:E,corner:NE
tools/blender/arch build buildings/haines_hall.py --views "cam:250,150,30>255,200,12@50"   # any close-up
tools/blender/arch build buildings/haines_hall.py --compare data/arch/haines_hall/refs/poses.json
tools/blender/arch build buildings/haines_hall.py --export     # AO bake + GLB + manifest (~35 s)
```

The same commands are available as MCP tools (`ucla-arch` in `.mcp.json`): `arch_footprint`,
`arch_geo`, `arch_catalog` and `arch_build`.

1. **Footprint.** Run `arch footprint <name>` to list the OSM wall edges counter-clockwise, in
   Blender XY (X east, Y north). `b.edge(i)` gives a Frame whose +w side is outside.
2. **References.** Save Street View frames in `data/arch/<slug>/refs/` and their poses
   (`file, lat, lon, heading, pitch, fov`) in `refs/poses.json`.
3. **Massing.** The approach depends on the building:
   - **Single height:** `b.wrap(romanesque_registers(S))` then `b.roof(S.eave)`. Use
     `S = ROMANESQUE.replace(...)` with your measured heights.
   - **Several heights:** split the footprint into `Part`s and call `b.parts([...])`. It builds the
     facades (including the wall a taller part needs above a lower part's roof) and the joined
     roofs.
4. **Refine.** Skip the special edges (`wrap(skip=...)`) and give them their own `facade(...)`.
   Add towers, entrances and site pieces. Anything the kit lacks can be written directly with
   `ucla_arch.geom` into `b.B` / `b.G`, or with a `Custom(fn)` register.
5. **Check.** The build prints the roof plan and warnings (see *Checks*). Look at the renders and
   close-ups, then use `--compare` against the photos.
6. **Export.** `--export` writes `client/public/models/<slug>.glb` and
   `client/src/world/landmarks/<slug>.json`. The game picks the manifest up automatically, and the
   model replaces the extruded OSM block.

**Rules.**
- Build headless only: `arch` starts a fresh `blender -b` for each run. The live Blender (BlenderMCP
  on :9876) is shared, and a build wipes its scene.
- Model the dominant relief as geometry (courses, voussoirs, mullions, cornices, corbels). Don't
  rely on texture alone.
- Judge results under the golden-hour rig (`golden_hour.py`). It is the game's lighting.

## What the tools do and don't do

Every function and register says in its docstring exactly what it **creates**: which faces, in
which material, into `b.B` (the building) or `b.G` (the grounds), and what it records for the game.
It also says what it leaves to you. In short:

- **Facades** build a wall face plus what projects from it: openings, reveals, sills, hoods and
  trims. They build no wall thickness, no roof and no return walls.
- **Roofs** build roof surfaces, fascia, soffit and caps. Only `b.roof(kind='gable')` and `Gable`
  build gable walls.
- **Nothing is clipped against anything else.** Pieces overlap wherever you put them. The checks
  catch the overlaps that show.

### Corners (automatic)
Each facade end is classified as one of:
- `convex`: an outside corner.
- `concave`: an inside corner, such as where a wing meets the block, or a T-junction against
  another facade.
- `straight`: the wall continues in line.
- `free`: nothing adjoins.

The kit works this out from the footprint and the facades already built. All projecting trims are
mitred to match, so adjoining walls' courses and cornices meet once instead of overlapping or
poking into the neighbour: Course, Cornice with its corbel table, Parapet coping, and banded
rustication. Override with `facade(..., ends=('convex', 'free'))`.

### Checks (printed on every build, and in `ARCH_RESULT.warnings`)
- An opening leaves its band (including its hood and sill), or sits within 0.45 m of an inside
  corner.
- A wall band starts inside the band below it.
- A roof passes through a facade below its top, or cuts an opening. This catches a too-low eave,
  or a wing's roof running into a taller wall.
- Part of the footprint has no roof over it.
- An OSM edge has no facade built along it (a forgotten wall).

## Coordinates

| system | axes |
|---|---|
| Blender (specs) | X = east, Y = north, Z = up, metres from the zone origin |
| game | x = east, z = south (`z = -Y`), y = up |
| geo | `x = (lon - lon0)·cos(lat0)·111320`, `z = -(lat - lat0)·110540` (origin in `client/public/world/ucla.json`) |

A facade **Frame**: u runs along the wall from p0 to p1, v is height, and w is the offset outwards
(to the right of p0→p1). Walk counter-clockwise.

## Element catalogue

`from ucla_arch import *` gives you all of these. The pictures are in `catalog/index.md`.

### Building
Create it with `b = Building(slug, osm='way/…' | 'Name')`, or `Building(slug, footprint=[…], height=…)`
for something that isn't in OSM.

- **Footprint:** `b.edges()` (prints the list), `b.edge(i, reverse=False, trim=(a, b))`,
  `b.frame(p0, p1)`, `b.footprint`, `b.massing()` (placeholder extrusion).
- **Whole building:**
  - `b.wrap(registers | fn(edge), bay=3.9, min_len=4.0, skip=(), only=None)`: a facade on every
    edge. Edges shorter than 4 m get no openings.
  - `b.parts([Part(name, poly, eave, registers, roof='hip'|'gable'|'flat'|None, bay=…), …])`: a
    building with parts at several heights.
- **Roofs:**
  - `b.roof(eave, pitch=0.5095, kind='hip'|'gable', poly=None | [polys], over=0.5, adjoining=[polys])`:
    the whole footprint, wings joined with valleys. It prints its plan.
  - `b.gable_roof(...)` and `b.hip_roof(...)`: one rectangle, not joined to anything.
  - `b.flat_roof(poly, z)`
  - `b.pyramid_roof(poly, z0, apex, ribs, finial)`
- **Walls:**
  - `b.plain_wall(fr, v0, v1, mat)`
  - `b.corner_pier(x, y, sx, sy, z1)`: a rusticated pier on a corner.
- **Towers:**
  - `b.square_tower(x0, x1, y0, y1, top, openings={'N': [Win(..., u=…)]})`: returns the cap top.
  - `b.belvedere(cx, cy, z0, spire=(r, tip_z))`: an open lantern with a stone spire.
  - `b.polygon_stage(cx, cy, apothem, z0, z1, ops_fn, sides=8, course=z, cornice=(in, out, t))`:
    one stage of an octagonal tower.
  - `b.finial(x, y, z)`
- **Columns:** `b.column(x, y, z0, z1, r)` and `b.colonnade(fr, us, v0, v1, span_v=…)` (a loggia
  front of free-standing columns carrying arches).
- **Site** (into `b.G`; these also record colliders and walkable heights for the game):
  - `b.paving(poly)`
  - `b.stair(x=(a, b), foot, top, height, landing, steps, axis='y'|'x', rails=(…))`
  - `b.hedge(x0, x1, y0, y1, h, curb='N')`
  - `b.lamp(x, y, toward)`
  - `b.solid(x0, x1, y0, y1, top)`
  - `b.ramp(...)`
- **Report:** `b.summary()` gives the roof plan and every check.

### Facades: `facade(b, fr, registers, bays=n, margin=1.3 | centers=[…], ends=(None, None))`
Registers go bottom to top. u is metres along the frame from p0.
- **Walls:**
  - `Wall(v0, v1, mat, per_bay=[Win…], extra=[Door…/Win(u=…)…])`: per-bay openings are dropped
    where they would collide with an `extra` one.
  - `Gable(v0, eave, apex, extra=[…])`: the wall face up to the apex, plus a raking corbelled
    cornice. It builds no roof.
  - `Parapet(v0, v1)`: outer face, inner face and a mitred coping.
- **Bands:**
  - `Course(v0, v1, proj=0.12)`: a mitred stone string course.
  - `Arcade(v0, v1, w, pitch)`: a stone band of small dark round arches, without columns.
  - `Ornament(v0, v1)`: a terracotta band (texture only).
- **Trim:**
  - `Medallions(v, r)`: stone stars between the bays.
  - `Cornice(v0, v1)`: a mitred stone cornice with an arched corbel table below.
- **Escape hatch:** `Custom(fn(ctx))`, where ctx has `.acc .fr .L .centers .ends .b`.
- **Clipping a stack:** `registers_above(regs, z)` and `parts.registers_below(regs, z)` return the
  part of a stack above or below a height.

### Openings (specs; they're built by a Wall, Gable or tower)
- `Win(w, v0, v1, kind='arch'|'rect', du=0 | u=…, d=0.28, hood, sill, fill='glass'|'dark'|'recess'|'door', seg)`
  - hood: alternating brick and stone voussoirs.
  - sill: a stone sill.
  - Glass gets steel mullions and transoms.
- `Door(u, w=2.2, v1=3.9, kind='arch'|'rect', door_h=2.75)`: wooden leaves under a glazed transom.
  It isn't walkable, so add `b.stair()`.
- `Oculus(uc, vc, r)`: a round window with a stone ring.

### Style
- `ROMANESQUE` holds Powell's measured proportions. Override them with `.replace(...)`: `band_top`,
  `arc0`, `arc1`, `up0`, `frieze`, `cornice_top`, `eave`, `pitch`, `base_win`, `basement_win`,
  `up_win`, `arcade_w`, `arcade_pitch`, `star_v`, `star_r` and `margin`.
- `romanesque_registers(S, door=None, arcade=True, medallions=True, base_extra=(), upper_extra=(), up_win=None)`
  builds the standard elevation as a list of registers.

### Materials (shared by every building, exported as `ucla_<name>`)
- **Textured:** `brick`, `banded` (brick with projecting stone courses), `tower` (a taller banding),
  `stone`, `roof` (Mission tile), `glass`, `ornament`, `paving`, `hedge`, `door` and `flatroof`.
- **Plain colour:** `dark`, `metal` and `lamp`.
- **Adding one:** `materials.define(name, texture=callable|set, tile=(w, h), color=…, rough=…, nstrength=…, rustication=(period, s0, s1), roof=True|False)`.

### Review views (`--views`)
- **Standard views:**
  - `aerial[:NW|bearing]`
  - `street:N|E|S|W`: eye level.
  - `facade:N|E|S|W`: orthographic, for heights.
  - `corner:NW|…`
- **Framing:**
  - `fit[:bearing[:elevation]]`: frames everything.
  - `cam:EX,EY,EZ>TX,TY,TZ@FOV`: a free close-up.
- **Lighting:** street, facade and corner views move the sun to rake the side in view. `--sun-az`
  overrides that.

### Low level (`ucla_arch.geom`)
`Acc`, `Frame`, `shape`, `fbox`, `trim`, `box`, `prism`, `pyramid`, `frustum`, `oct_slab`, `beam`,
`column`, `ring`, `star`, `corbel_strip`, `chevron`, `hood`, `wall`, `mullions`, `arch_pts`,
`circle_pts` and `ngon`. Write geometry into `b.B` or `b.G`. Faces in roof materials take part in
the roof checks.
