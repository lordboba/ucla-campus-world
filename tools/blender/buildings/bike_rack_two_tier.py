"""Two-tier (double-decker) bike rack section: a galvanised frame of two A-posts and a top beam, four
lower wheel trays on the ground and four upper trays on gas-strut slides that pull down to load
(shown stowed, level at 1.15 m). 1.9 m long, 2.0 m deep, 2.0 m tall; 8 bikes (0.45 m pitch,
alternating levels). For OSM bicycle_parking=two-tier (none is mapped on campus at the time of the
inventory; the prop is ready for when one is). Original design.

Authored at the origin: section runs along X, bikes park along Y (front wheel / access +Y)."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_rack_two_tier', name='Two-tier bike rack')
B = b.B
G = bk.GALV
L, D = 1.9, 2.0
hx = L / 2
# frame: an A-post at each end (front leg, back leg) carrying a beam along X at the top
for x in (-hx, hx):
    bk.bar(B, (x, 0.75, 0.0), (x, 0.0, 1.95), 0.035, G, seg=6, caps=True)
    bk.bar(B, (x, -0.75, 0.0), (x, 0.0, 1.95), 0.035, G, seg=6, caps=True)
    bk.box(B, x - 0.07, x + 0.07, 0.68, 0.82, 0.0, 0.01, 'bk_galv_dark')
    bk.box(B, x - 0.07, x + 0.07, -0.82, -0.68, 0.0, 0.01, 'bk_galv_dark')
bk.box(B, -hx - 0.04, hx + 0.04, -0.05, 0.05, 1.90, 2.0, G, bottom=True)          # top beam
bk.box(B, -hx, hx, 0.40, 0.48, 1.05, 1.11, G, bottom=True)                        # upper-tray rail (front)
bk.box(B, -hx, hx, -0.48, -0.40, 1.05, 1.11, G, bottom=True)                      # upper-tray rail (back)
bk.box(B, -hx, hx, -0.86, -0.80, 0.0, 0.06, G)                                    # ground rail (back)
bk.box(B, -hx, hx, 0.80, 0.86, 0.0, 0.06, G)                                      # ground rail (front)
# trays: U-channels as flat boxes, 0.1 m wide, alternating lower / upper every 0.225 m
P = L / 8
for i in range(8):
    x = -hx + P / 2 + i * P
    if i % 2 == 0:
        bk.box(B, x - 0.05, x + 0.05, -0.95, 0.95, 0.0, 0.07, 'bk_galv_dark')
        bk.box(B, x - 0.05, x + 0.05, 0.62, 0.72, 0.07, 0.16, G)                       # wheel chock
    else:
        bk.box(B, x - 0.05, x + 0.05, -1.0, 1.0, 1.11, 1.18, 'bk_galv_dark', bottom=True)
        bk.box(B, x - 0.05, x + 0.05, 0.78, 0.88, 1.18, 1.27, G)                       # wheel chock
        bk.bar(B, (x, -0.75, 0.0), (x, -0.95, 1.11), 0.015, 'bk_black', seg=4)     # gas strut
