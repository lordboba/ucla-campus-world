"""Janss Steps (1929): the brick stairway from Wilson Plaza up the hill to Dickson Plaza, between
Royce Hall (north) and Powell Library (south).

Authored in ABSOLUTE game heights (z = game y, metres above the terrain datum h0), because it climbs
13.6 m: place the model at y = 0, not on a building base. The flights follow the lidar terrain along
the OSM 'Janss Steps' ways (z = -132.2 in game coordinates). Research: data/arch/janss_steps/refs/notes.json.
"""

import math

from ucla_arch import *
from ucla_arch import geom
import sitekit as sk

sk.define_site_materials()
sk.smooth('lamp', 'stone_round')
materials.define('stone_round', texture='stone', tile=(2.0, 2.0), rough=0.82)
materials.define('caststone', texture=sk._noise_tex((0.80, 0.74, 0.62), 0.06, 30, 11), tile=(2.0, 2.0), rough=0.85)

YC = 132.2            # stair centreline (Blender Y; game z = -132.2)
W = 7.0               # clear width between the cheek walls (estimated from photos)
WALL = 0.45           # cheek wall thickness
CHEEK = 0.62          # cheek wall height above the step nosing line
Y0, Y1 = YC - W / 2, YC + W / 2
RISE = 0.155

# (kind, x0, x1, z0, z1): flights climb east; 'walk' is a paved slope, 'land' a flat landing
SEGS = [  # 33 + 27 + 27 = 87 steps (UCLA Newsroom)
    ('flight', 43.0, 57.2, 4.25, 8.90, 33),
    ('walk', 57.2, 76.3, 8.90, 10.30, 0),
    ('flight', 76.3, 88.3, 10.30, 13.90, 27),
    ('land', 88.3, 92.4, 13.90, 13.90, 0),
    ('flight', 92.4, 104.4, 13.90, 17.85, 27),
    ('land', 104.4, 110.0, 17.85, 17.85, 0),
]

b = Building('janss_steps', name='Janss Steps')
G = b.G


def ground_min(x0, x1, y0, y1):
    return min(sk.terrain_h(x, y) for x in (x0, (x0 + x1) / 2, x1) for y in (y0, y1)) - 0.4


def sloped_block(x0, x1, y0, y1, zt0, zt1, zb, mat, cap=None):
    """A wall block whose top runs from zt0 at x0 to zt1 at x1 (bottom flat at zb)."""
    P = lambda x, y, z: (x, y, z)
    for y, s in ((y0, -1), (y1, 1)):
        G.oface([P(x0, y, zb), P(x1, y, zb), P(x1, y, zt1), P(x0, y, zt0)], mat, (0, s, 0))
    G.oface([P(x0, y0, zt0), P(x1, y0, zt1), P(x1, y1, zt1), P(x0, y1, zt0)], cap or mat, (0, 0, 1))
    G.oface([P(x0, y0, zb), P(x0, y1, zb), P(x0, y1, zt0), P(x0, y0, zt0)], mat, (-1, 0, 0))
    G.oface([P(x1, y0, zb), P(x1, y1, zb), P(x1, y1, zt1), P(x1, y0, zt1)], mat, (1, 0, 0))


def pier(x, y, z, h=1.05, s=0.8):
    geom.box(G, x - s / 2, x + s / 2, y - s / 2, y + s / 2, ground_min(x - 0.5, x + 0.5, y - 0.5, y + 0.5), z + h - 0.12, 'caststone')
    geom.box(G, x - s / 2 - 0.06, x + s / 2 + 0.06, y - s / 2 - 0.06, y + s / 2 + 0.06, z + h - 0.12, z + h, 'caststone', bottom=True)
    b.solid(x - s / 2, x + s / 2, y - s / 2, y + s / 2, z + h)


def globe_lamp(x, y):
    """Black post with a white globe lantern (the lamps that line the steps on both lawns)."""
    z = sk.terrain_h(x, y)
    geom.prism(G, ngon(x, y, 0.2, 8), z - 0.3, z + 0.5, 'metal')
    sk.lathe(G, x, y, [(0.2, z + 0.5), (0.1, z + 0.75), (0.075, z + 3.3), (0.12, z + 3.45), (0.12, z + 3.55)], 'metal', seg=10)
    sk.lathe(G, x, y, [(0.0, z + 3.55), (0.11, z + 3.6), (0.18, z + 3.72), (0.2, z + 3.86), (0.18, z + 4.0), (0.11, z + 4.1), (0.0, z + 4.14)],
             'lamp', seg=16)
    b.solid(x - 0.2, x + 0.2, y - 0.2, y + 0.2, z + 3.6)


for kind, x0, x1, z0, z1, nsteps in SEGS:
    zb = ground_min(x0, x1, Y0 - WALL, Y1 + WALL)
    if kind == 'flight':
        n = nsteps
        sk.stair_at(b, z0, x=(Y0, Y1), foot=x0, top=x1, height=z1 - z0, steps=n, axis='x',
                    cheeks=False, nosing=False, riser_mat='bricktread')
        geom.box(G, x0, x1, Y0, Y1, zb, z0, 'brick', top=False)   # body under the first riser
        print('flight %.1f..%.1f: %d steps, riser %.3f, tread %.3f' % (x0, x1, n, (z1 - z0) / n, (x1 - x0) / n))
    else:
        G.oface([(x0, Y0, z0 + 0.02), (x1, Y0, z1 + 0.02), (x1, Y1, z1 + 0.02), (x0, Y1, z0 + 0.02)],
                'bricktread' if x0 >= 104.0 else 'paving', (0, 0, 1))
        sloped_block(x0, x1, Y0, Y1, z0, z1, zb, 'brick')
        b.ramp(x0, x1, Y0, Y1, 'x', x0, z0, x1, z1)
    # cast-stone cheek walls, following the nosing line, coped
    for ya, yb in (() if x0 >= 104.0 else ((Y0 - WALL, Y0), (Y1, Y1 + WALL))):
        h = CHEEK if kind == 'flight' else 0.45
        sloped_block(x0, x1, ya, yb, z0 + h, z1 + h, zb, 'caststone')
        b.solid(x0, x1, ya, yb, max(z0, z1) + h)
    if kind == 'flight':
        for y in (Y0 - WALL / 2, Y1 + WALL / 2):
            pier(x0, y, z0 + CHEEK)
            pier(x1, y, z1 + CHEEK)

# --- top terrace: cast-stone balustrades, benches, the flagpole on the axis ------------------------
XT0, XT1, ZT = 104.4, 110.0, 17.85
for ya, yb in ((Y0 - WALL, Y0), (Y1, Y1 + WALL)):
    yc = (ya + yb) / 2
    geom.box(G, XT0 + 0.4, XT1, ya, yb, ZT, ZT + 0.18, 'caststone')                   # plinth
    geom.box(G, XT0 + 0.4, XT1, ya - 0.05, yb + 0.05, ZT + 0.86, ZT + 1.0, 'caststone', bottom=True)  # rail
    x = XT0 + 0.75
    while x < XT1 - 0.2:
        sk.lathe(G, x, yc, [(0.09, ZT + 0.18), (0.13, ZT + 0.3), (0.08, ZT + 0.5), (0.12, ZT + 0.66), (0.07, ZT + 0.8), (0.1, ZT + 0.86)],
                 'stone_round', seg=8)
        x += 0.32
    pier(XT1, yc, ZT)
for ya, sgn in ((Y0 + 0.3, 1), (Y1 - 0.3, -1)):  # benches against the balustrades
    for xb in (105.6, 108.2):
        geom.box(G, xb - 0.9, xb + 0.9, min(ya, ya + sgn * 0.5), max(ya, ya + sgn * 0.5), ZT + 0.38, ZT + 0.48, 'caststone', bottom=True)
        for xl in (xb - 0.7, xb + 0.7):
            geom.box(G, xl - 0.12, xl + 0.12, min(ya, ya + sgn * 0.45) + 0.03, max(ya, ya + sgn * 0.45) - 0.03, ZT, ZT + 0.38, 'caststone')
        b.solid(xb - 0.9, xb + 0.9, min(ya, ya + sgn * 0.5), max(ya, ya + sgn * 0.5), ZT + 0.48)
FX = 113.5
geom.prism(G, ngon(FX, YC, 0.55, 8), ZT - 0.3, ZT + 0.35, 'caststone')
sk.lathe(G, FX, YC, [(0.11, ZT + 0.35), (0.05, ZT + 19.0), (0.0, ZT + 19.05)], 'steel_white', seg=10)
sk.lathe(G, FX, YC, [(0.0, ZT + 19.05), (0.09, ZT + 19.12), (0.0, ZT + 19.22)], 'bronze_light', seg=8)
geom.box(G, FX - 0.02, FX + 0.02, YC, YC + 1.9, ZT + 17.6, ZT + 18.95, 'steel_red')   # flag (simplified)
b.solid(FX - 0.55, FX + 0.55, YC - 0.55, YC + 0.55, ZT + 3.0)

# --- low cast-stone wall along the foot of the hill, either side of the first flight (Wilson Plaza edge)
for ya, yb in ((100.0, Y0 - WALL), (Y1 + WALL, 164.0)):
    n = int((yb - ya) / 3)
    for k in range(n):
        a, c = ya + (yb - ya) * k / n, ya + (yb - ya) * (k + 1) / n
        z = min(sk.terrain_h(42.4, a), sk.terrain_h(42.4, c))
        geom.box(G, 42.0, 42.6, a, c, z - 0.4, z + 0.55, 'caststone')
        geom.box(G, 41.95, 42.65, a, c, z + 0.55, z + 0.63, 'caststone', bottom=True)
    b.solid(42.0, 42.6, ya, yb, 4.25 + 0.63)

# --- lamps along both lawns ----------------------------------------------------------------------
for x in (46.0, 58.0, 70.0, 82.0, 94.0, 104.0):
    for y in (Y0 - 4.2, Y1 + 4.2):
        globe_lamp(x, y)

# --- review-only terrain (the game draws its own ground and lawns) --------------------------------
if not sk.exporting():
    sk.terrain_drape(G, 25, 125, 95, 170, 'lawn', dz=0.0,
                     skip=lambda x, y: 42.5 < x < 110.5 and Y0 + 0.3 < y < Y1 - 0.3)
