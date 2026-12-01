"""Parking RC (way/422876621), by the Sunset Canyon Recreation Center (footprint turned ~25 deg).

LiDAR roof (data/procgen/massing/parking_rc.json, above the base ground +34.34 m): 4.4 m over most of
the deck, 6-7 m over the north-west end (x -678..-644, Y 459..482), modelled as a raised zone.
Roof light poles at the three OSM street_lamp nodes.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _parking as pk  # noqa: E402

g = pk.Garage('parking_rc', 'way/422876621', roof=4.4,
              zones=[pk.zone((-682.0, -658.0, 455.0, 482.0), 7.0)],
              lamps=[(-641.59, 475.24), (-651.83, 469.82), (-662.78, 465.2)],
              entries=[(-674.84, 456.47)])
g.build()
