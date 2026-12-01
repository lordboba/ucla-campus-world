"""E-scooter corral: a painted parking box on the paving (white outline, green-tinted field with a
scooter stencil bar, 3.0 x 1.6 m) with three generic stand-up e-scooters parked in it on their
kickstands. For OSM escooter_rental / kick-scooter_parking. Original design, no branding.

Authored at the origin: the box is long along X, scooters stand along Y (fronts +Y)."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_scooter_corral', name='E-scooter corral')
B = b.B
L, D, T, Z = 3.0, 1.6, 0.10, 0.006
hx, hy = L / 2, D / 2
B.oface([(-hx, -hy, Z), (hx, -hy, Z), (hx, hy, Z), (-hx, hy, Z)], 'bk_paint_green', (0, 0, 1))
for (x0, x1, y0, y1) in ((-hx, hx, -hy, -hy + T), (-hx, hx, hy - T, hy), (-hx, -hx + T, -hy, hy), (hx - T, hx, -hy, hy)):
    B.oface([(x0, y0, Z + 0.002), (x1, y0, Z + 0.002), (x1, y1, Z + 0.002), (x0, y1, Z + 0.002)], 'bk_paint_white', (0, 0, 1))
# stencil: a simple scooter pictogram of white bars at the front of the box
for (x0, x1, y0, y1) in ((-0.35, 0.25, 0.42, 0.50), (0.17, 0.25, 0.42, 0.68), (-0.42, -0.30, 0.38, 0.44), (0.20, 0.32, 0.38, 0.44)):
    B.oface([(x0, y0, Z + 0.002), (x1, y0, Z + 0.002), (x1, y1, Z + 0.002), (x0, y1, Z + 0.002)], 'bk_paint_white', (0, 0, 1))
for i, (x, acc) in enumerate(((-0.95, 'bk_teal'), (0.0, 'bk_green'), (0.95, 'bk_teal'))):
    put = bk.Put(B, x, -0.15 + 0.06 * (i % 2), 0.0, heading=0.0 if i != 1 else 4.0, lean=-6.0)
    bk.scooter(put, body='bk_grey', accent=acc)
    bk.bar(B, (x - 0.03, -0.15, 0.10), (x - 0.13, -0.18, 0.0), 0.008, 'bk_black', seg=3)  # kickstand
