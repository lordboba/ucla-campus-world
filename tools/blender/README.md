# Campus architecture kit (`ucla_arch`)

Procedural Blender models of the campus Romanesque Revival buildings (Powell, Royce, Haines, Kaplan,
...). A building is a short **spec** in `buildings/<slug>.py`. The kit supplies footprints, the
facade vocabulary, the shared materials, review renders, the AO bake, Draco GLB export and the game
manifest.

Powell Library (`buildings/powell_library.py`) is the worked example. It's 161 lines, against 1,384
for the original hand-written generator, and gives the same model (78k triangles, 2.26 MB GLB).

## Workflow

```sh
tools/blender/arch footprint "Haines Hall"        # edges, facing, ready-made Frame(...) calls
tools/blender/arch build buildings/haines_hall.py --views aerial,street:E,facade:E,corner:NE
tools/blender/arch build buildings/haines_hall.py --compare data/arch/haines_hall/refs/poses.json
tools/blender/arch build buildings/haines_hall.py --export     # AO bake + GLB + manifest (~35 s)
```

The same commands are available as MCP tools (`ucla-arch` in `.mcp.json`): `arch_footprint`,
`arch_geo`, `arch_catalog` and `arch_build`.

1. **Footprint.** Run `arch footprint <name>` to list the OSM wall edges counter-clockwise, in
   Blender XY (X east, Y north). `b.edge(i)` gives a Frame whose +w side is outside.
2. **References.** Save Street View frames in `data/arch/<slug>/refs/` and their poses
   (`file, lat, lon, heading, pitch, fov`) in `refs/poses.json`. Use `arch geo LAT LON` to check
   where a camera falls.
3. **First pass.** Run `b.wrap(romanesque_registers(S))` with `S = ROMANESQUE.replace(...)` set to
   your measured heights. This puts the standard elevation on every edge, so a full building builds
   in about 3 s.
4. **Refine.** Skip the special edges in `wrap(skip=...)` and give them their own `facade(...)`.
   Then add roofs, towers, entrances and site pieces.
5. **Check.** Read the warnings: an opening that leaves its band, register overlaps, or an OSM edge
   with no facade. Look at the renders, then use `--compare` against the photos from the same pose.
   Iterate.
6. **Export.** `--export` writes `client/public/models/<slug>.glb` and
   `client/src/world/landmarks/<slug>.json`. The game picks the manifest up automatically, and the
   model replaces the extruded OSM block.

**Rules.**
- Build headless only: `arch` starts a fresh `blender -b` for each run. The live Blender (BlenderMCP
  on :9876) is shared, and a build wipes its scene.
- Model the dominant relief as geometry (courses, voussoirs, mullions, cornices, corbels). Don't
  rely on texture alone.
- Judge results under the golden-hour rig (`golden_hour.py`). It is the game's lighting.

## Coordinates

| system | axes |
|---|---|
| Blender (specs) | X = east, Y = north, Z = up, metres from the zone origin |
| game | x = east, z = south (`z = -Y`), y = up |
| geo | `x = (lon - lon0)·cos(lat0)·111320`, `z = -(lat - lat0)·110540` (origin in `client/public/world/ucla.json`) |

A facade **Frame**: u runs along the wall from p0 to p1, v is height, and w is the offset outwards
(to the right of p0→p1). Walk counter-clockwise.

## Element catalogue

`from ucla_arch import *` gives you all of these.

### Building (`b = Building(slug, osm='way/…' | 'Name')`)
- **Footprint:** `b.edges()` (prints the list), `b.edge(i, reverse=False, trim=(a, b))`,
  `b.frame(p0, p1)`, `b.footprint`, `b.massing()` (placeholder extrusion).
- **Whole building:** `b.wrap(registers | fn(edge), bay=3.9, min_len=2.5, skip=(), only=None)`.
- **Walls:**
  - `b.plain_wall(fr, v0, v1, mat)`
  - `b.corner_pier(x, y, sx, sy, z1)`: a rusticated pier on a corner.
- **Roofs:**
  - `b.gable_roof(x0, x1, y0, y1, axis, eave, pitch, over_eave, verge0, verge1)`
  - `b.hip_roof(x0, x1, y0, y1, eave, pitch)`
  - `b.flat_roof(poly, z)`
  - `b.pyramid_roof(poly, z0, apex, ribs, finial)`
- **Towers:**
  - `b.square_tower(x0, x1, y0, y1, top, openings={'N': [Win(..., u=…)]})`: returns the cap top.
  - `b.belvedere(cx, cy, z0, spire=(r, tip_z))`: an open lantern with a stone spire.
  - `b.polygon_stage(cx, cy, apothem, z0, z1, ops_fn, sides=8, course=z, cornice=(in, out, t))`:
    one stage of an octagonal tower.
  - `b.finial(x, y, z)`
- **Columns:** `b.column(x, y, z0, z1, r)` and `b.colonnade(fr, us, v0, v1, span_v=…)`
  (free-standing columns that carry an arcade).
- **Site** (these also record colliders and walkable heights for the game):
  - `b.paving(poly)`
  - `b.stair(x=(a, b), foot, top, height, landing, steps, axis='y'|'x', rails=(…))`
  - `b.hedge(x0, x1, y0, y1, h, curb='N')`
  - `b.lamp(x, y, toward)`
  - `b.solid(x0, x1, y0, y1, top)`
  - `b.ramp(...)`
- **Report:** `b.summary()` lists the warnings and the OSM edges with no facade.

### Facades: `facade(b, fr, registers, bays=n, margin=1.3 | centers=[…])`
Registers go bottom to top. u is metres along the frame from p0.
- **Walls:**
  - `Wall(v0, v1, mat, per_bay=[Win…], extra=[Door…/Win(u=…)…])`: per-bay openings are dropped
    where they would collide with an `extra` one.
  - `Gable(v0, eave, apex, extra=[…])`: a triangular gable with a raking corbelled cornice.
  - `Parapet(v0, v1)`: brick with a stone coping and an inner face.
- **Bands:**
  - `Course(v0, v1, proj=0.12)`: a stone string course.
  - `Arcade(v0, v1, w, pitch)`: a band of small dark round arches.
  - `Ornament(v0, v1)`: a terracotta band.
- **Trim:**
  - `Medallions(v, r)`: stars between the bays.
  - `Cornice(v0, v1)`: an arched corbel table with a stone cornice.
- **Escape hatch:** `Custom(fn(ctx))`.

### Openings
- `Win(w, v0, v1, kind='arch'|'rect', du=0 | u=…, d=0.28, hood, sill, fill='glass'|'dark'|'recess'|'door', seg)`
  - hood: alternating brick and stone voussoirs.
  - sill: a stone sill.
  - Glass gets steel mullions and transoms.
- `Door(u, w=2.2, v1=3.9, kind='arch'|'rect', door_h=2.75)`: wooden leaves under a glazed transom.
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
- **Adding one:** `materials.define(name, texture=callable|set, tile=(w, h), color=…, rough=…, nstrength=…, rustication=(period, s0, s1))`.

### Low level (`ucla_arch.geom`)
`Acc`, `Frame`, `shape`, `fbox`, `box`, `prism`, `pyramid`, `frustum`, `oct_slab`, `beam`,
`column`, `ring`, `star`, `corbel_strip`, `chevron`, `hood`, `wall`, `mullions`, `arch_pts`,
`circle_pts` and `ngon`. Write geometry into `b.B` (the building) or `b.G` (the grounds).
