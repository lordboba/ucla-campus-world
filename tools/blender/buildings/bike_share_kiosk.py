"""Bike-share station kiosk: a slim pillar (0.5 x 0.32 m, 2.0 m) with a screen and card reader on the
front and a map panel on the back, on a steel base and a small solar panel on top. Stands at one end
of a bike_share_dock row. Generic (no operator branding). Original design.

Authored at the origin, screen facing +Y."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_share_kiosk', name='Bike-share kiosk')
B = b.B
bk.box(B, -0.35, 0.35, -0.30, 0.30, 0.0, 0.06, 'bk_grey')
bk.box(B, -0.25, 0.25, -0.16, 0.16, 0.06, 2.0, 'bk_grey')
bk.box(B, -0.18, 0.18, 0.16, 0.17, 1.15, 1.50, 'bk_panel')                  # screen
bk.box(B, -0.10, 0.10, 0.16, 0.19, 0.95, 1.08, 'bk_black', bottom=True)     # card reader / keypad
bk.box(B, -0.22, 0.22, -0.17, -0.16, 0.50, 1.70, 'bk_white')               # map panel (back)
bk.box(B, -0.25, 0.25, 0.16, 0.165, 1.62, 1.72, 'bk_green')                 # header band
# solar panel on a short mast, tilted to the south (-Y)
bk.bar(B, (0, 0, 2.0), (0, 0, 2.25), 0.03, 'bk_grey', seg=6)
B.oface([(-0.35, -0.30, 2.22), (0.35, -0.30, 2.22), (0.35, 0.25, 2.42), (-0.35, 0.25, 2.42)], 'bk_panel', (0, -0.36, 1))
B.oface([(-0.35, 0.25, 2.40), (0.35, 0.25, 2.40), (0.35, -0.30, 2.20), (-0.35, -0.30, 2.20)], 'bk_grey', (0, 0.36, -1))
