"""Public self-service bike repair station: a blue powder-coated steel post (1.55 m) with two hanging
arms at the top to hang a bike by its saddle, tools on steel cables, and a floor pump with a gauge on
its own base beside it. The common free-standing public repair-station silhouette (UCLA DIY repair
stands, OSM amenity=bicycle_repair_station); original design, no branding.

Authored at the origin: post and pump side by side along X, the arms and tools face +Y (access)."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_repair_stand', name='Bike repair station')
B = b.B
BODY = 'steel_blue'
# base plate + post (a 0.2 x 0.12 m rounded-ish column, as a box with a sloping cap)
bk.box(B, -0.45, 0.20, -0.20, 0.20, 0.0, 0.012, 'bk_galv_dark')
bk.box(B, -0.10, 0.10, -0.06, 0.06, 0.012, 1.40, BODY)
B.oface([(-0.10, -0.06, 1.40), (0.10, -0.06, 1.40), (0.10, 0.06, 1.48), (-0.10, 0.06, 1.48)], BODY, (0, -1, 1.5))
for x, s in ((-0.10, -1), (0.10, 1)):
    B.oface([(x, -0.06, 1.40), (x, 0.06, 1.40), (x, 0.06, 1.48)], BODY, (s, 0, 0))
B.oface([(-0.10, 0.06, 1.40), (0.10, 0.06, 1.40), (0.10, 0.06, 1.48), (-0.10, 0.06, 1.48)], BODY, (0, 1, 0))
# two hanging arms, angled up and out toward +Y, with rubber-tipped cradles
for dx in (-0.07, 0.07):
    p0 = (dx, 0.06, 1.33)
    p1 = (dx * 2.2, 0.38, 1.52)
    bk.bar(B, p0, p1, 0.014, 'bk_galv', seg=6, caps=True)
    bk.poly(B, [p1, (p1[0], p1[1] + 0.05, p1[2] + 0.02), (p1[0], p1[1] + 0.07, p1[2] + 0.07)], 0.02, 'bk_rubber', seg=6)
# tool cables and tools hanging on the front face
for k, x in enumerate((-0.075, -0.035, 0.005, 0.045, 0.08)):
    top = (x, 0.065, 1.20)
    bot = (x + 0.01 * math.sin(k), 0.11, 0.88 + 0.03 * (k % 2))
    bk.bar(B, top, bot, 0.004, 'bk_chrome', seg=3)
    bk.box(B, bot[0] - 0.012, bot[0] + 0.012, bot[1] - 0.008, bot[1] + 0.008, bot[2] - 0.17, bot[2], 'bk_chrome', bottom=True)
# label panel (blank)
bk.box(B, -0.08, 0.08, 0.06, 0.066, 0.45, 0.75, 'bk_white')
# floor pump: base, barrel, handle, gauge, hose to the post
px = -0.33
bk.box(B, px - 0.08, px + 0.08, -0.09, 0.09, 0.012, 0.10, BODY)
bk.bar(B, (px, 0, 0.10), (px, 0, 0.82), 0.045, BODY, seg=8, caps=True)
bk.bar(B, (px, 0, 0.82), (px, 0, 0.95), 0.008, 'bk_chrome', seg=4)
bk.bar(B, (px - 0.14, 0, 0.96), (px + 0.14, 0, 0.96), 0.016, 'bk_black', seg=6, caps=True)
sk_disc = [(px + 0.06 * math.cos(2 * math.pi * k / 10), 0.046, 0.30 + 0.06 * math.sin(2 * math.pi * k / 10)) for k in range(10)]
B.oface(sk_disc, 'bk_white', (0, 1, 0))
bk.poly(B, [(px + 0.03, 0.03, 0.12), (px + 0.12, 0.10, 0.05), (-0.13, 0.10, 0.30), (-0.10, 0.07, 0.50)], 0.008, 'bk_rubber', seg=4)
