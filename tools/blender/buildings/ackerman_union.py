"""Ackerman Union (way/422876518): a hand-made model built in Wobble, brought into the kit pipeline.

Source: the Wobble project /Users/aravind/Projects/wobble-ackerman-union (not copied into this repo; override the
folder with ACKERMAN_STL=<.../export>), re-exported 2026-12-01 16:10. export/*.stl is one binary STL per material, in
millimetres, Z up, in the model frame +X east, +Y north, origin lat 34.070513 lon -118.444282 (the mean of the OSM
outline's vertices). The footprint follows the OSM outline to 0.2 m. z = 0 is Bruin Plaza at the north entrance; the
tall main block (from x = -12.4 m) has its roof at +16 / +18.2 m under a white membrane, west of it a roof terrace at
+10.5 m with a low wall and timber arches; walls run down to -9 m on the south and west.

This spec only places and dresses that geometry: millimetres -> metres, the model origin moved to its zone position
(README geo formula: game x -26.0, z +53.8), z = 0 put on the lidar ground at the foot of the grand stair (0.57 m
below the building's base, the height the game seats the model on), each STL mapped to a shared `ucla_*` material.
The body's own roof faces under the membrane (2 cm below it, the same 3,529 m2) are left out so the two never
flicker. The kit then does the rest like for every hand-built landmark: world-metre UVs, baked AO (second UV set),
Draco GLB, manifest. The grand stair (an L wrapping the north-west corner: a north flight, a west flight and a 45
degree fan between them, 0.15 m risers, 0.4 m treads, landing at +2.10 m) is recorded as walkable ground: two
sloped ramps and the landing, and the fan as one deck (two triangles split along its diagonal: exactly the lower of
the two flights). Collision: tools/blender/procgen/collision.py --footprint (the OSM outline up to the drawn roof)
writes landmarks/collision/ackerman_union.json after export.

Known gap: the game's lidar ground drops ~2 m south and west of the building, not the 9 m the model's lower storeys
assume, and stands ~9 m above the plaza in the east alley (Kerckhoff's level), so the lowest glazing, the south
service doors and the east alley's stair and footbridge sit below the game's ground.
"""

import math
import os

import numpy as np

from ucla_arch import *
from ucla_arch import materials
import modernkit as mk
import sitekit as sk

SRC = os.environ.get('ACKERMAN_STL', '/Users/aravind/Projects/wobble-ackerman-union/export')
LAT, LON = 34.070513, -118.444282          # model origin
LAT0, LON0 = 34.071, -118.444              # zone origin (client/public/world/ucla.json)
OX = (LON - LON0) * math.cos(math.radians(LAT0)) * 111320.0   # Blender X (east) of the model origin
OY = (LAT - LAT0) * 110540.0                                  # Blender Y (north)

# materials: shared names; concrete / timber as defined by the other specs that use them
materials.define('concrete', texture=sk._noise_tex((0.80, 0.75, 0.65), 0.06, 20, 6), tile=(3.0, 3.0), rough=0.9)
materials.define('timber', color=(0.56, 0.40, 0.24), rough=0.8)
# flat roofs: plain colour like the generated campus (procgen/auto_spec.py), which the game's flat-roof retune
# (client/src/world/landmarks.ts) turns into UCLA's light gravel / white membrane
materials.define('flatroof', color=(0.50, 0.46, 0.40), rough=0.95)
materials.define('steel_white', color=(0.90, 0.90, 0.87), metal=0.3, rough=0.5)    # the east alley's white steel stair
materials.define('steel_silver', color=(0.78, 0.79, 0.80), metal=0.6, rough=0.35)  # the tower lantern
# the glazing: Wobble's teal tinted glass (#3e8f8a), its own name - the game's campus-wide `ucla_glass` retune
# (client/src/world/landmarks.ts: x3.2, pale reflective) washed the windows out to the colour of the sand walls
materials.define('glass_teal', color=(0.243, 0.561, 0.541), metal=0.3, rough=0.2)

PARTS = {                                   # STL -> material
    'body': 'concrete',
    'grand_stair': 'concrete',
    'sandstone_bands': 'brick',             # red-brown horizontal bands
    'glazing': 'glass_teal',
    'timber_arches': 'timber',
    'canopy_steel': 'metal',
    'tower_metal': 'steel_silver',
    'stair_rails': 'metal',
    'service_doors': 'metal',
    'roof_plant': 'metal',
    'solar_panels': 'metal',
    'alley_stair_bridge': 'steel_white',
    'roof_membrane': 'flatroof',
    'terrace_planting': 'hedge',            # the kit's foliage material (hedges, planted roofs)
}
UNDER_MEMBRANE = (16.0, 18.2)               # body roof levels the membrane covers 2 cm above

b = Building('ackerman_union', osm='way/422876518')
# the model's z = 0 (Bruin Plaza at the grand stair's foot) on the game's ground there
FOOT = (OX - 34.0, OY + 32.6)
DZ = mk.ground_at(b, *FOOT)


def load_stl(path):
    d = open(path, 'rb').read()
    n = int(np.frombuffer(d, '<u4', 1, 80)[0])
    rec = np.frombuffer(d, np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), n, 84)
    return rec['v'].astype(np.float64) / 1000.0


counts = {}
for part, mat in PARTS.items():
    T = load_stl(os.path.join(SRC, part + '.stl'))
    T[..., 0] += OX
    T[..., 1] += OY
    T[..., 2] += DZ
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    nz = n[:, 2] / np.maximum(np.linalg.norm(n, axis=1), 1e-12)
    for t, up in zip(T, nz):
        if part == 'body' and up > 0.97 and any(abs(t[:, 2].mean() - DZ - z) < 0.03 for z in UNDER_MEMBRANE):
            continue
        b.B.face([tuple(p) for p in t], mat)
    counts[part] = len(T)
print('ACKERMAN parts', counts, 'origin Blender (%.2f, %.2f) dz %.2f' % (OX, OY, DZ))

# the grand stair (model frame): risers of 0.15 m stepping in 0.4 m from the north edge (y 31.72) and the west edge
# (x -45.10) together, 14 up to the landing at +2.10 (x -39.90..-28.40, y 21.52..26.52)
W0, E0, N0, S0 = -45.10, -28.40, 31.72, 21.52        # outer edges
XL, YL, TOP = -39.90, 26.52, 2.10                    # where the flights meet the landing
P = lambda mx, my: (OX + mx, OY + my)                  # model -> Blender XY
b.ramp(P(XL, 0)[0], P(E0, 0)[0], P(0, YL)[1], P(0, N0)[1], 'y', P(0, N0)[1], DZ, P(0, YL)[1], DZ + TOP)   # north flight
b.ramp(P(W0, 0)[0], P(XL, 0)[0], P(0, S0)[1], P(0, YL)[1], 'x', P(W0, 0)[0], DZ, P(XL, 0)[0], DZ + TOP)   # west flight
b.ramp(P(XL, 0)[0], P(E0, 0)[0], P(0, S0)[1], P(0, YL)[1], 'x', P(XL, 0)[0], DZ + TOP, P(E0, 0)[0], DZ + TOP)   # landing
# the corner fan: NW, NE, SE, SW in game (x, z = -Y); triangles NW-NE-SE (the north flight's plane) and NW-SE-SW (the
# west flight's): the lower of the two everywhere, as built
fan = [P(W0, N0), P(XL, N0), P(XL, YL), P(W0, YL)]
# the old OSM masses the model draws itself: the two 10 m building:parts inside the outline (way/184712204 the Food
# Court, way/883408629 the west half, whose walls stood through the model's own and showed generic windows on its
# facades) and the 25.9 m block in the east alley (way/422876519, the link to Kerckhoff; the model has its own alley
# stair and footbridge)
sk.manifest_extras(b, decks=[dict(ring=[[round(x, 2), round(-y, 2)] for x, y in fan], y=[round(DZ, 3), round(DZ, 3), round(DZ + TOP, 3), round(DZ, 3)])],
                   alsoReplaces=['way/184712204', 'way/883408629', 'way/422876519'],
                   # the walls reach -9 m: the terrain under the outline continues the ground around it instead of the
                   # flat pad at the base, which left a trench (up to 6.5 m along the east wall) beside the walls
                   groundFill=[[round(x, 2), round(z, 2)] for x, z in b.osm['footprint']])
