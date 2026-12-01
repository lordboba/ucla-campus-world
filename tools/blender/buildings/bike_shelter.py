"""Covered bike parking shelter: a cantilevered galvanised steel frame (three posts on the back line,
tapered arms) carrying a mono-pitch standing-seam metal roof 6.0 m long and 2.8 m deep, 2.45 m high
at the front edge, 2.2 m at the back. Covers a row of six inverted-U racks (12 bikes), which the
placement adds as separate bike_rack_u instances under it (client/public/world/bike.json).
Used for OSM bicycle_parking with covered=yes. Original design.

Authored at the origin: the row runs along X, the open (access) side faces +Y."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_shelter', name='Bike shelter')
B = b.B
G = bk.GALV
L, D = 6.0, 2.8
hx = L / 2
yb, yf = -1.25, 1.4            # back post line, front roof edge
zb, zf = 2.2, 2.45             # roof underside at the back / front
slope = (zf - zb) / (yf - (-D / 2))
zr = lambda y: zb + (y + D / 2) * slope
for x in (-hx + 0.3, 0.0, hx - 0.3):
    bk.box(B, x - 0.06, x + 0.06, yb - 0.06, yb + 0.06, 0.0, zr(yb) - 0.12, G)               # post (120 mm SHS)
    bk.box(B, x - 0.15, x + 0.15, yb - 0.15, yb + 0.15, 0.0, 0.01, 'bk_galv_dark')            # base plate
    # tapered cantilever arm under the roof
    a0, a1 = -D / 2 + 0.05, yf - 0.05
    pts = [(x, a0, zr(a0) - 0.30), (x, a1, zr(a1) - 0.08), (x, a1, zr(a1) - 0.01), (x, a0, zr(a0) - 0.01)]
    for dx, s in ((-0.04, -1), (0.04, 1)):
        q = [(px + dx, py, pz) for px, py, pz in pts]
        B.oface(q, G, (s, 0, 0))
    B.oface([(x - 0.04, a1, zr(a1) - 0.08), (x + 0.04, a1, zr(a1) - 0.08), (x + 0.04, a0, zr(a0) - 0.30), (x - 0.04, a0, zr(a0) - 0.30)], G, (0, 0, -1))
    bk.bar(B, (x, yb, zr(yb) - 0.75), (x, yb + 0.7, zr(yb + 0.7) - 0.25), 0.03, G, seg=6)   # knee brace
# purlins along X
for y in (-0.9, 0.2, 1.2):
    bk.box(B, -hx, hx, y - 0.04, y + 0.04, zr(y) - 0.10, zr(y) - 0.01, G, bottom=True)
# roof sheet: top, underside, edges; standing seams every 0.5 m
t = 0.03
y0, y1 = -D / 2, yf + 0.0
top = [(-hx - 0.1, y0, zr(y0) + t), (hx + 0.1, y0, zr(y0) + t), (hx + 0.1, y1, zr(y1) + t), (-hx - 0.1, y1, zr(y1) + t)]
B.oface(top, 'bk_roof', (0, -slope, 1))
B.oface([(x, y, z - t) for x, y, z in top], 'bk_roof', (0, slope, -1), 0.7)
B.oface([top[0], top[1], (top[1][0], y0, zr(y0)), (top[0][0], y0, zr(y0))], 'bk_roof', (0, -1, 0))
B.oface([top[3], top[2], (top[2][0], y1, zr(y1)), (top[3][0], y1, zr(y1))], 'bk_roof', (0, 1, 0))
B.oface([top[0], top[3], (top[3][0], y1, zr(y1)), (top[0][0], y0, zr(y0))], 'bk_roof', (-1, 0, 0))
B.oface([top[1], top[2], (top[2][0], y1, zr(y1)), (top[1][0], y0, zr(y0))], 'bk_roof', (1, 0, 0))
for k in range(1, 12):
    x = -hx - 0.1 + k * (L + 0.2) / 12
    B.oface([(x, y0, zr(y0) + t), (x, y1, zr(y1) + t), (x, y1, zr(y1) + t + 0.035), (x, y0, zr(y0) + t + 0.035)], 'bk_roof', (-1, 0, 0))
    B.oface([(x, y1, zr(y1) + t), (x, y0, zr(y0) + t), (x, y0, zr(y0) + t + 0.035), (x, y1, zr(y1) + t + 0.035)], 'bk_roof', (1, 0, 0))
# fascia along the front edge
bk.box(B, -hx - 0.1, hx + 0.1, y1, y1 + 0.03, zr(y1) - 0.12, zr(y1) + t, G, bottom=True)
