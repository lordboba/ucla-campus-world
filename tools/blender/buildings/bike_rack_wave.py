"""Wave (serpentine) bike rack: one galvanised pipe bent into five loops, 2.6 m long and 0.85 m tall,
on two end feet and the bottoms of the waves. Bikes push their front wheel into a loop from either
side (5 bikes here: one per loop, alternating sides; makers quote more). Used for OSM
bicycle_parking=rack / wall_loops (the nearest analogue the kit has for a multi-bike rack).

Original design. Authored at the origin: the rack runs along X, bikes park along Y (access +Y)."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_rack_wave', name='Wave bike rack')
B = b.B
L, H, R, LOOPS = 2.6, 0.85, 0.024, 5
x0 = -L / 2
lw = L / LOOPS
pts = [(x0, 0, 0.0)]
for i in range(LOOPS):
    xa = x0 + i * lw
    # each loop: up the left leg, a half circle over the top, down the right leg (legs 0.12 m apart
    # at the bottom so neighbouring loops meet in a shallow valley at z = 0.18)
    r = lw / 2 - 0.04
    xc = xa + lw / 2
    zb = 0.18 if i > 0 else 0.0
    if i > 0:
        pts.append((xa, 0, 0.18))
    pts.append((xc - r, 0, H - r))
    for k in range(1, 8):
        a = math.pi - math.pi * k / 8
        pts.append((xc + r * math.cos(a), 0, H - r + r * math.sin(a)))
    pts.append((xc + r, 0, H - r))
pts.append((x0 + L, 0, 0.0))
bk.poly(B, pts, R, bk.GALV, seg=8, caps=False)
# feet: short legs down from the valleys, and base plates
for i in range(1, LOOPS):
    xa = x0 + i * lw
    bk.bar(B, (xa, 0, 0.0), (xa, 0, 0.18), R, bk.GALV, seg=6)
for i in range(LOOPS + 1):
    xa = x0 + i * lw
    bk.box(B, xa - 0.07, xa + 0.07, -0.07, 0.07, 0.0, 0.008, 'bk_galv_dark')
