"""Parking DD (way/422876619), by Dykstra Hall / De Neve, cut into the hillside.

LiDAR roof (data/procgen/massing/parking_dd.json, above the base ground +6.87 m): 6.0 m (north-east),
4.7 m (west), 3.0 m (south-east); the ground outside rises to +6.7 m, so the uphill openings are
walled (retaining fill). OSM height 1.6 (LA County, above its own ele) and the game's default 10 m
are both not the deck height. Roof light poles at the five OSM street_lamp nodes.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _parking as pk  # noqa: E402

g = pk.Garage('parking_dd', 'way/422876619', roof=4.7,
              zones=[pk.zone((-582.0, -528.0, -140.0, -118.0), 6.0), pk.zone((-582.0, -528.0, -162.0, -140.0), 3.0)],
              lamps=[(-546.88, -138.89), (-557.8, -139.11), (-568.88, -139.27), (-579.75, -139.46), (-590.68, -139.46)],
              entries=[(-531.1, -130.53)])
g.build()
