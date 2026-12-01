"""Bike-share docking station section: a low steel base rail 4.5 m long with six docking posts
(0.75 m pitch) and four docked bikes (light version of the kit bicycle) (sturdy step-through share bikes with front baskets and
fenders; generic, no logos or colours of any operator). Repeated along X for larger stations; one
bike_share_kiosk stands at the end. For OSM amenity=bicycle_rental (Metro Bike Share docks at UCLA).
Original design.

Authored at the origin: docks along X, dock posts on the back line (y = -0.6), bikes
along Y on the access side (+Y) with their front wheels in the docks."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_share_dock', name='Bike-share dock')
B = b.B
N, PITCH = 6, 0.75
L = N * PITCH
hx = L / 2
DOCK_Y = -0.6               # dock posts toward the back; bikes stand on the access side (+Y)
bk.box(B, -hx, hx, DOCK_Y - 0.12, DOCK_Y + 0.12, 0.0, 0.06, 'bk_grey')                     # base rail
for i in range(N):
    x = -hx + PITCH / 2 + i * PITCH
    # dock post: a slim tower, leaning back slightly, with a darker face where the bike locks in
    bk.box(B, x - 0.07, x + 0.07, DOCK_Y - 0.11, DOCK_Y + 0.05, 0.06, 0.82, 'bk_grey')
    B.oface([(x - 0.07, DOCK_Y + 0.05, 0.82), (x + 0.07, DOCK_Y + 0.05, 0.82), (x + 0.07, DOCK_Y - 0.11, 0.86), (x - 0.07, DOCK_Y - 0.11, 0.86)], 'bk_grey', (0, 0.3, 1))
    bk.box(B, x - 0.05, x + 0.05, DOCK_Y + 0.05, DOCK_Y + 0.056, 0.40, 0.70, 'bk_panel')
    bk.box(B, x - 0.03, x + 0.03, DOCK_Y + 0.056, DOCK_Y + 0.058, 0.72, 0.76, 'bk_green')     # status light
    if i in (0, 1, 3, 4):
        # bike with its front basket against the dock: the bike's front wheel axle 0.25 m short of the dock
        put = bk.Put(B, x, DOCK_Y + 0.06 + (bk.WHEELBASE / 2 + bk.WHEEL_R), 0.0, heading=180.0)
        bk.bicycle(put, frame='bk_white', lod=0, basket=True, step_through=True)
