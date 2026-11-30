# The building form (`overrides/<slug>.json`)

One JSON file per building turns the generator's placeholder front into the real building. The
lidar already fixed the footprint, part heights and roof shapes. The form only says what the
building LOOKS like, using choices below. Anything you leave out keeps the generator default.

```json
{
  "style": "modern_stucco",
  "style_args": {"mat": "stucco", "floor_h": 4.2, "window": "punched", "win_w": 1.6,
                 "bands": {"mat": "brick", "h": 0.22, "every": 1.25}},
  "floors": 3,
  "walls": {"N": {"window": "ribbon", "ground": "glazed"}, "E": {"floors": 2}},
  "parts": {"p5": {"roof": "flat"}},
  "kit": [
    {"type": "entrance_tower", "wall": "N", "u": 0.5, "width": 7, "depth": 1.2, "height": 16},
    {"type": "canopy", "wall": "N", "u0": 0.05, "u1": 0.3, "depth": 7, "height": 4, "z0": 13, "w0": -9},
    {"type": "stair", "wall": "N", "u": 0.85, "width": 9, "rise": 2.5, "run": 6}
  ],
  "notes": "what you saw in the photos and why you chose this"
}
```

## Fields

**style** (one of): `romanesque` (1920s-30s red brick with stone bands, arched windows, tile
roofs: Royce/Powell/Haines), `collegiate_gothic` (brick on a stone base, tall stone-framed rect
windows: Moore, Kerckhoff), `modern_brick` (post-war red brick, rows of rect windows),
`modern_concrete` (concrete, ribbon windows), `modern_stucco` (pale stucco/stone panels, punched
windows), `glass_curtain` (all-glass walls with dark floor bands).

**style_args** apply to every wall (the modern styles; romanesque/gothic ignore them unless a
wall entry is given):

| key | values | meaning |
|---|---|---|
| `mat` | `brick`, `stucco`, `concrete`, `stone`, `glass`, `banded`, `tower` | main wall material |
| `floor_h` | metres (3.0-5.0) | storey height (ignored if `floors` is set) |
| `window` | `punched`, `ribbon`, `tall`, `none` | separate windows / continuous bands / tall narrow / blank wall |
| `win_w` | metres (0.8-3.0) | width of punched windows |
| `win_frac` | 0.3-0.85 | window height as a share of the storey |
| `sill` | true/false | stone sills under windows |
| `bands` | `{"mat", "h", "every": "floor" or metres, "offset"}` | thin horizontal stripes (Ackerman's red bands) |
| `base` | `{"mat", "h"}` | a different material at the bottom (stone base) |
| `ground` | `glazed` | glass shop-front ground floor |
| `floor_course` | material | a thin line at each floor |
| `parapet_mat` | material | top of the wall |
| `bay` | metres (3.0-8.0) | window spacing along the wall (default 3.9) |
| `spandrel` | material | a deep band at each floor line (projecting slab / spandrel) |
| `tower_mat` | material | material of the small tower parts (`towerN`) |

**floors**: storey count for the whole building (counts in the photo beat the default guess).

**walls**: per wall, keyed by compass facing (`N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, `NW`, the side
the wall faces). Same keys as style_args; they override them for that wall only.

**parts**: fix a lidar part, e.g. `{"p5": {"roof": "flat"}}` or `{"tower2": null}` to drop it. Only
when the photo clearly contradicts it.

**kit**: pieces placed on a wall. `wall` = facing, `u` = position along that wall from 0 (left end
seen from outside) to 1 (right end). Heights in metres above the ground. `depth` = how far it sticks
out from the wall.

| type | params | use for |
|---|---|---|
| `entrance_tower` | `u, width, depth, height, cap` | a glass entrance box/tower with a projecting roof cap |
| `canopy` | `u0, u1, depth, height, curved, spacing, z0, w0` | roof on columns; `z0` = what it stands on (e.g. a terrace height), `w0` < 0 = set back behind the wall |
| `stair` | `u, width, rise, run` | wide steps up to the wall |
| `arcade` | `u0, u1, height, depth, bays` | a loggia of columns carrying arches |
| `storefront` | `u0, u1, height` | glazed ground floor strip on part of a wall |
| `terrace_rail` | `part, height` | glass railing round the roof of a flat part |

## Rules for agents
- Write ONLY your own form file. Never edit the generator, the kit, styles.json or other buildings.
- Use only the photos you were given. If a wall has no photo, leave it at the default and say so in `notes`.
- Build headless with the command in your task; never the live Blender.
- At most 3 build-and-compare rounds. Stop when another round would not clearly improve it.
- If the generator can't express something (a curved roof, a dome, a missing part), don't fake it:
  report it as a generator issue in your final message.
