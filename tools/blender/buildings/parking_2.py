"""Parking Structure 2 (way/422876615), Charles E. Young Drive East at Bruin Walk.

Split-level: LiDAR roof (data/procgen/massing/parking_2.json, above the base ground +9.29 m) is 14.6 m
over the middle third (Y -296..-236) and 13.0 m over the north and south thirds, joined by ramps
where the LiDAR shows 12-13 m sloping patches (x 378..396). OSM height 27.1 / 7 levels is not the
deck height (light poles reach 24.9 m). Stair towers: the four 6.8 x 7 m bump-outs of the footprint.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _parking as pk  # noqa: E402

g = pk.Garage(
    'parking_2', 'way/422876615', roof=13.0,
    zones=[pk.zone((350.0, 420.0, -296.0, -236.0), 14.6)],
    links=[pk.link((380.0, 392.0, -244.0, -228.0), 'y', 14.6, 13.0), pk.link((380.0, 392.0, -304.0, -288.0), 'y', 13.0, 14.6)],
    entries=[(386.25, -349.9), (370.86, -349.91), (358.33, -268.81), (358.06, -189.45), (385.79, -180.14)],
)
g.build()
