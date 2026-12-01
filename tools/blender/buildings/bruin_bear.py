"""The Bruin Bear statue at Bruin Plaza (bronze grizzly walking on all fours on a low stone plinth).

An original, simplified bear form (metaballs, decimated) of the statue's size, pose and colour; not
a copy of the sculpture. Research: data/arch/bruin_bear/refs/notes.json.
"""

import math
import sys

from ucla_arch import *
import sitekit as sk

sk.define_site_materials()
sk.smooth('bronze')

CX, CY = -94.2, 0.3          # OSM node of the statue (the game's spawn point), Blender XY
HEADING = 90.0               # compass direction the bear walks toward
SCALE = 1.0
PLINTH = 0.55

b = Building('bruin_bear', name='Bruin Bear')


def E(co, size, r=1.0, rot=None, **kw):
    d = dict(type='ELLIPSOID', co=co, r=r, size=size, **kw)
    if rot is not None:
        d['rot'] = rot
    return d


def leg(top, knee, foot, r0, r1):
    """A leg as a chain of balls from shoulder/hip through knee to the paw."""
    out = []
    for (a, b_, ra, rb, n) in ((top, knee, r0, (r0 + r1) / 2, 4), (knee, foot, (r0 + r1) / 2, r1, 4)):
        for k in range(n):
            t = k / n
            out.append(dict(co=tuple(a[i] + (b_[i] - a[i]) * t for i in range(3)), r=ra + (rb - ra) * t))
    return out


# bear authored facing +X, origin at the middle of its paws, z up, metres (overall length ~2.9 m)
H = 0.0
balls = [
    E((-0.75, 0, 0.98), (0.62, 0.48, 0.48)),     # rump
    E((-0.15, 0, 0.98), (0.78, 0.50, 0.48)),     # barrel
    E((0.45, 0, 1.02), (0.55, 0.47, 0.52)),      # chest
    E((0.30, 0, 1.32), (0.45, 0.32, 0.28)),      # shoulder hump
    E((0.85, 0, 1.02), (0.38, 0.30, 0.32), rot=(0, 0.35, 0)),  # neck, sloping down
    E((1.17, 0, 0.90), (0.30, 0.25, 0.25)),      # head
    E((1.43, 0, 0.84), (0.22, 0.13, 0.12), rot=(0, 0.2, 0)),  # muzzle
    dict(co=(1.13, 0.17, 1.10), r=0.09),         # ears
    dict(co=(1.13, -0.17, 1.10), r=0.09),
    E((-0.15, 0, 0.66), (0.62, 0.38, 0.22)),     # belly
]
# lateral walk: left fore forward, right fore back; right hind forward, left hind back
balls += leg((0.55, 0.26, 0.90), (0.78, 0.27, 0.45), (0.82, 0.28, 0.10), 0.24, 0.15)
balls += leg((0.45, -0.26, 0.90), (0.32, -0.27, 0.45), (0.28, -0.28, 0.10), 0.24, 0.15)
balls += leg((-0.80, -0.27, 0.90), (-0.55, -0.29, 0.50), (-0.62, -0.30, 0.10), 0.27, 0.15)
balls += leg((-0.90, 0.27, 0.90), (-1.05, 0.29, 0.50), (-1.12, 0.30, 0.10), 0.27, 0.15)
for (x, y) in ((0.87, 0.28), (0.33, -0.28), (-0.57, -0.30), (-1.07, 0.30)):  # paws
    balls.append(E((x, y, 0.08), (0.20, 0.13, 0.08)))

n = sk.organic(b.B, balls, 'bronze', res=0.035, ratio=0.35, xform=sk.place(CX, CY, PLINTH, HEADING, SCALE), min_z=None)
print('bear triangles', n)

# --- plinth --------------------------------------------------------------------------------------
geom.prism(b.B, rect_pts(CX - 1.9, CX + 1.9, CY - 0.9, CY + 0.9), 0.0, PLINTH, 'granite')
b.solid(CX - 1.9, CX + 1.9, CY - 0.9, CY + 0.9, PLINTH + 1.6)
b.paving(sk.circle(CX, CY, 6.0, 24))
