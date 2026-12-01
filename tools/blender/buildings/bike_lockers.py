"""Bike locker bank: four rectangular single-bike lockers side by side (powder-coated steel body,
darker door panels with a handle, keypad/card reader and a vent strip), on a low plinth. Each
locker 0.76 m wide, 1.95 m deep, 1.27 m tall, so the bank is 3.04 m x 1.95 m and holds 4 bikes.
For OSM bicycle_parking=lockers (BikeLink e-lockers at UCLA). Original design, no branding.

Authored at the origin: lockers in a row along X, doors on the +Y (access) side."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_lockers', name='Bike locker bank')
B = b.B
N, W, D, H = 4, 0.76, 1.95, 1.27
hx, hy = N * W / 2, D / 2
bk.box(B, -hx - 0.02, hx + 0.02, -hy - 0.02, hy + 0.02, 0.0, 0.06, 'bk_concrete')     # plinth
bk.box(B, -hx, hx, -hy, hy, 0.06, H, 'bk_tan')                                          # body
# roof cap overhanging slightly, sloping to the back
B.oface([(-hx - 0.03, -hy - 0.03, H + 0.02), (hx + 0.03, -hy - 0.03, H + 0.02), (hx + 0.03, hy + 0.04, H + 0.07), (-hx - 0.03, hy + 0.04, H + 0.07)], 'bk_grey', (0, -0.03, 1))
for (a, c, n) in (((-hx - 0.03, -hy - 0.03, H + 0.02), (hx + 0.03, -hy - 0.03, H + 0.02), (0, -1, 0)),
                  ((hx + 0.03, hy + 0.04, H + 0.07), (-hx - 0.03, hy + 0.04, H + 0.07), (0, 1, 0))):
    B.oface([a, c, (c[0], c[1], H - 0.03), (a[0], a[1], H - 0.03)], 'bk_grey', n)
for i in range(N):
    x0 = -hx + i * W
    # door panel standing 1 cm proud of the front face, with a frame gap around it
    bk.box(B, x0 + 0.05, x0 + W - 0.05, hy, hy + 0.012, 0.14, H - 0.08, 'bk_grey', bottom=True)
    bk.box(B, x0 + W - 0.16, x0 + W - 0.10, hy + 0.012, hy + 0.04, 0.62, 0.80, 'bk_chrome', bottom=True)  # handle
    bk.box(B, x0 + 0.12, x0 + 0.26, hy + 0.012, hy + 0.03, 0.98, 1.10, 'bk_panel', bottom=True)          # card reader
    bk.box(B, x0 + 0.12, x0 + W - 0.12, hy + 0.012, hy + 0.016, 0.22, 0.30, 'bk_black')                  # vent strip
    # number plate on the door's top corner
    bk.box(B, x0 + W - 0.22, x0 + W - 0.10, hy + 0.012, hy + 0.016, 1.06, 1.12, 'bk_white')
    # seam between lockers on the sides/top
    if i:
        bk.box(B, x0 - 0.006, x0 + 0.006, -hy - 0.004, hy + 0.004, 0.06, H + 0.004, 'bk_grey', top=True)
