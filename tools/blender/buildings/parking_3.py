"""Parking Structure 3 (way/422876616), north campus, set into the hillside (footprint turned ~40 deg).

LiDAR roof plateaus (data/procgen/massing/parking_3.json, above the base ground +28.64 m): 7.9 m
over the south-west, 9.4 m over the south-east, 15.0 / 13.9 m over the northern part where the hill
is higher. The plateaus are modelled as split-level zones (axis-aligned clip rectangles); only the
7.9 -> 9.4 m step has a link ramp, the 5-6 m step up to the north decks has none (no data on how
they connect), so the walkable roof is in two separate parts.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _parking as pk  # noqa: E402

g = pk.Garage('parking_3', 'way/422876616', roof=7.9,
              zones=[pk.zone((300.0, 440.0, 695.0, 719.0), 15.0), pk.zone((300.0, 379.0, 719.0, 770.0), 15.0),
                     pk.zone((379.0, 440.0, 719.0, 770.0), 13.9), pk.zone((372.0, 440.0, 600.0, 695.0), 9.4)],
              links=[pk.link((364.0, 380.0, 660.0, 666.0), 'x', 7.9, 9.4)],
              entries=[(413.66, 646.37), (398.35, 708.33), (303.6, 664.88)])
g.build()
