"""Parking 1 (way/422876614, OSM name "Parking 1"), Gayley Ave / Medical Plaza district.

LiDAR roof (data/procgen/massing/parking_1.json, above the base ground -12.94 m): 15.5 m over almost
the whole deck (13.5 m in a ramp patch at x -284..-267, Y -628..-594), stair towers to ~19.8 m.
OSM height 21.3 includes those towers. Generic parametric form at that roof height.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _parking as pk  # noqa: E402

g = pk.Garage('parking_1', 'way/422876614', roof=15.5,
              # stair towers where the LiDAR rises to ~19.8 m (data/procgen/massing/parking_1.json)
              cores=[[(-273.5, -670.0), (-267.5, -670.0), (-267.5, -655.0), (-273.5, -655.0)],
                     [(-312.0, -571.0), (-304.0, -571.0), (-304.0, -564.5), (-312.0, -564.5)],
                     [(-273.5, -722.0), (-267.5, -722.0), (-267.5, -714.0), (-273.5, -714.0)]],
              entries=[(-341.39, -704.0), (-275.8, -627.15)])
g.build()
