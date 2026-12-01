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
sk.smooth('bronze', 'bronze_light')
materials.define('bronze', texture=sk._noise_tex((0.23, 0.18, 0.14), 0.22, 36, 3, streak=0.35), tile=(1.0, 1.0), metal=0.6, rough=0.55)
materials.define('bronze_light', color=(0.61, 0.48, 0.31), metal=0.85, rough=0.3)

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
    E((-0.72, 0, 0.92), (0.55, 0.50, 0.46)),     # rump, lower than the hump
    E((-0.15, 0, 0.96), (0.75, 0.53, 0.52)),     # barrel
    E((0.42, 0, 1.03), (0.60, 0.55, 0.62)),      # deep chest / shoulders
    E((0.25, 0, 1.40), (0.72, 0.46, 0.36)),      # shoulder hump: the highest point of the back
    E((0.80, -0.02, 1.15), (0.44, 0.42, 0.44), rot=(0, 0.1, 0)),  # thick neck ruff, head pushed forward
    E((1.08, -0.06, 1.28), (0.44, 0.40, 0.38)),  # massive head, turned to the bear's right
    E((1.42, -0.12, 1.24), (0.34, 0.21, 0.16), rot=(0, 0.05, 0)),  # upper jaw / muzzle
    E((1.34, -0.11, 1.03), (0.25, 0.17, 0.09), rot=(0, 0.55, 0)),  # lower jaw dropped: wide-open roar
    E((1.62, -0.15, 1.25), (0.12, 0.11, 0.1)),   # nose
    E((0.98, 0.13, 1.56), (0.1, 0.11, 0.09)),    # small ears sunk in the fur
    E((0.98, -0.25, 1.56), (0.1, 0.11, 0.09)),
    E((-0.15, 0, 0.62), (0.80, 0.48, 0.32)),     # heavy belly
    E((-1.05, 0, 0.98), (0.14, 0.11, 0.11)),     # tail stub
]
# lateral walk: left fore forward, right fore back; right hind forward, left hind back
balls += leg((0.52, 0.27, 0.95), (0.70, 0.29, 0.48), (0.78, 0.30, 0.12), 0.36, 0.24)
balls += leg((0.45, -0.27, 0.95), (0.30, -0.29, 0.48), (0.22, -0.30, 0.12), 0.36, 0.24)
balls += leg((-0.72, -0.28, 0.92), (-0.48, -0.30, 0.52), (-0.50, -0.31, 0.12), 0.38, 0.23)
balls += leg((-0.85, 0.28, 0.92), (-1.0, 0.30, 0.50), (-1.05, 0.31, 0.12), 0.38, 0.23)
PAWS = ((0.90, 0.30, 1.0), (0.34, -0.30, 1.0), (-0.40, -0.31, 0.7), (-0.95, 0.31, 0.7))
for (x, y, _) in PAWS:  # broad paws
    balls.append(E((x, y, 0.07), (0.30, 0.21, 0.1)))

# polished details (nose, fangs, claws), in a lighter rubbed bronze
detail = [E((1.68, -0.15, 1.27), (0.08, 0.08, 0.07))]
for dy in (-0.07, 0.07):
    detail.append(E((1.60, -0.13 + dy, 1.12), (0.035, 0.03, 0.075)))    # upper fangs
    detail.append(E((1.50, -0.12 + dy, 1.02), (0.03, 0.03, 0.065)))     # lower fangs
for (x, y, s_) in PAWS:
    for dy in (-0.12, -0.04, 0.04, 0.12):
        detail.append(E((x + 0.28 * s_, y + dy * s_, 0.06), (0.09 * s_, 0.035, 0.04), rot=(0, 0.4, 0)))

n = sk.organic(b.B, balls, 'bronze', res=0.03, ratio=0.3, xform=sk.place(CX, CY, PLINTH - 0.04, HEADING, SCALE), min_z=None)
n += sk.organic(b.B, detail, 'bronze_light', res=0.015, threshold=0.35, ratio=0.4, xform=sk.place(CX, CY, PLINTH - 0.04, HEADING, SCALE))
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
