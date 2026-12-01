"""Inverted-U bike rack ("staple" / "hoop"): one bent galvanised steel pipe (48 mm OD) 0.80 m wide and
0.85 m tall, bolted to the paving through two flange plates. Holds two bikes, one each side, parked
parallel to the hoop. The usual UCLA campus stand (OSM bicycle_parking=stands). Original design at
typical public-realm dimensions (APBP: ~0.9 m tall, 0.45-0.9 m wide, 0.9-1.0 m between racks).

Authored at the origin: the hoop stands in the YZ plane (bikes park along Y, the access side +Y);
racks in a row repeat along X (1.0 m apart in client/public/world/bike.json)."""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_rack_u', name='Inverted-U bike rack')
B = b.B
W, H, R, BEND = 0.80, 0.85, 0.024, 0.16   # width, height, pipe radius, bend radius
hw = W / 2
pts = [(0, -hw, 0.0), (0, -hw, H - BEND)]
for k in range(1, 6):
    a = math.pi / 2 * k / 6
    pts.append((0, -hw + BEND - BEND * math.cos(a), H - BEND + BEND * math.sin(a)))
for k in range(0, 7):
    a = math.pi / 2 + math.pi / 2 * k / 6
    pts.append((0, hw - BEND - BEND * math.cos(a), H - BEND + BEND * math.sin(a)))
pts.append((0, hw, 0.0))
# collapse duplicates at the bend joints
P = [pts[0]]
for p in pts[1:]:
    if math.dist(p, P[-1]) > 1e-4:
        P.append(p)
bk.poly(B, P, R, bk.GALV, seg=8, caps=False)
for y in (-hw, hw):
    bk.box(B, -0.07, 0.07, y - 0.07, y + 0.07, 0.0, 0.008, 'bk_galv_dark')
    for dx in (-0.045, 0.045):
        bk.box(B, dx - 0.008, dx + 0.008, y - 0.053, y - 0.037, 0.008, 0.02, 'bk_galv_dark')
        bk.box(B, dx - 0.008, dx + 0.008, y + 0.037, y + 0.053, 0.008, 0.02, 'bk_galv_dark')
