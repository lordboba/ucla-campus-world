"""Parked bicycle prop (black frame): a generic 700c commuter / hybrid bike with a diamond frame, flat bar
and saddle (original design, no branding). Instanced at bike racks (client/public/world/bike.json).
Authored along Y (front wheel +Y), centred on the origin, tyres on z = 0. See _bikekit.py."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bikekit as bk  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
b = Building('bike_bicycle_black', name='Bicycle (black)')
bk.bicycle(b.B, frame='bk_black', fenders=True)
