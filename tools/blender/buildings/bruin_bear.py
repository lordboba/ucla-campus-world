"""The Bruin Bear statue at Bruin Plaza (bronze grizzly walking on all fours on a low stone plinth).

An original, simplified bear form (metaballs, decimated) of the statue's size, pose and colour; not
a copy of the sculpture. Research: data/arch/bruin_bear/refs/notes.json.
"""

import math
import sys

from ucla_arch import *
import sitekit as sk

sk.define_site_materials()
materials.define('plinth', texture=sk._noise_tex((0.80, 0.77, 0.70), 0.05, 30, 14), tile=(2.0, 2.0), rough=0.8)
sk.smooth('bronze')

CX, CY = -94.2, 0.3          # OSM node of the statue (the game's spawn point), Blender XY
HEADING = 110.0              # walks east-south-east into Bruin Plaza (estimated from photos)
SCALE = 1.0
PLINTH = 0.95                # 1984 photo: pale stone block, clipped corners, projecting top course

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


# bear authored facing +X, origin under the middle of its paws, z up, metres (overall ~2.9 m long)
balls = [
    E((-0.72, 0, 0.98), (0.60, 0.50, 0.50)),     # rump
    E((-0.15, 0, 0.98), (0.75, 0.53, 0.52)),     # barrel
    E((0.42, 0, 1.03), (0.55, 0.50, 0.55)),      # chest / shoulders
    E((0.22, 0, 1.30), (0.62, 0.38, 0.30)),      # shoulder hump
    E((0.72, 0, 1.22), (0.44, 0.42, 0.46), rot=(0, -0.45, 0)),  # thick neck ruff, rising: head held up
    E((1.0, 0, 1.42), (0.42, 0.40, 0.37)),       # massive head
    E((1.32, 0, 1.47), (0.27, 0.20, 0.13), rot=(0, -0.2, 0)),   # upper jaw / muzzle, raised
    E((1.26, 0, 1.25), (0.23, 0.16, 0.09), rot=(0, 0.3, 0)),    # lower jaw, dropped: open roar
    E((1.50, 0, 1.53), (0.12, 0.11, 0.1)),       # nose
    E((0.94, 0.22, 1.64), (0.09, 0.11, 0.12)),   # ears
    E((0.94, -0.22, 1.64), (0.09, 0.11, 0.12)),
    E((-0.15, 0, 0.68), (0.62, 0.42, 0.25)),     # belly
    E((-1.08, 0, 1.05), (0.14, 0.11, 0.11)),     # tail stub
]
# lateral walk: left fore forward, right fore back; right hind forward, left hind back
balls += leg((0.52, 0.27, 0.95), (0.70, 0.29, 0.48), (0.78, 0.30, 0.12), 0.30, 0.19)
balls += leg((0.45, -0.27, 0.95), (0.30, -0.29, 0.48), (0.22, -0.30, 0.12), 0.30, 0.19)
balls += leg((-0.72, -0.28, 0.95), (-0.48, -0.30, 0.52), (-0.50, -0.31, 0.12), 0.33, 0.19)
balls += leg((-0.85, 0.28, 0.95), (-1.0, 0.30, 0.50), (-1.05, 0.31, 0.12), 0.33, 0.19)
for (x, y) in ((0.86, 0.30), (0.27, -0.30), (-0.45, -0.31), (-1.0, 0.31)):  # broad paws
    balls.append(E((x, y, 0.07), (0.25, 0.17, 0.1)))

n = sk.organic(b.B, balls, 'bronze', res=0.03, ratio=0.3, xform=sk.place(CX, CY, PLINTH - 0.04, HEADING, SCALE), min_z=None)
print('bear triangles', n)

# --- plinth (clipped corners, projecting top course) --------------------------------------------------------------------------------------
def clipped(cx, cy, hx, hy, c):
    return [(cx - hx + c, cy - hy), (cx + hx - c, cy - hy), (cx + hx, cy - hy + c), (cx + hx, cy + hy - c),
            (cx + hx - c, cy + hy), (cx - hx + c, cy + hy), (cx - hx, cy + hy - c), (cx - hx, cy - hy + c)]


a = math.radians(90 - HEADING)
rot = lambda pts: [(CX + (x - CX) * math.cos(a) - (y - CY) * math.sin(a), CY + (x - CX) * math.sin(a) + (y - CY) * math.cos(a)) for x, y in pts]
geom.prism(b.B, rot(clipped(CX, CY, 1.75, 0.95, 0.35)), -0.2, PLINTH - 0.12, 'plinth')
geom.prism(b.B, rot(clipped(CX, CY, 1.85, 1.05, 0.38)), PLINTH - 0.12, PLINTH, 'plinth', bottom=True)
b.solid(CX - 1.75, CX + 1.75, CY - 1.15, CY + 1.15, PLINTH + 1.8)
b.paving(sk.circle(CX, CY, 6.0, 24))
