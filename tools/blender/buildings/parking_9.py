"""Parking Structure 9 (way/422876618), Westwood Plaza north of the medical centre.

LiDAR roof (data/procgen/massing/parking_9.json, above the base ground -2.33 m): 11.1 m (x -28..58)
and 9.4 m (x -61..-3). The east lobe of the OSM outline (x > 62.2) lies under the California
NanoSystems Institute (relation/13007994, 31-33 m LiDAR), so the model stops at x = 62.2 and leaves
that part to CNSI. OSM height 33.5 is CNSI's. Roof light poles at the six OSM street_lamp nodes.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _parking as pk  # noqa: E402

FP = [(62.2, -355.1), (40.3, -355.2), (40.3, -357.8), (46.8, -357.8), (46.8, -361.9), (37.7, -362.0), (37.7, -355.3),
      (-62.2, -355.6), (-62.3, -303.1), (-59.7, -303.1), (-59.7, -294.9), (-52.3, -294.9), (-52.3, -297.6),
      (-34.8, -297.6), (-34.8, -291.9), (4.1, -291.8), (4.1, -297.3), (62.2, -297.1)]
g = pk.Garage('parking_9', 'way/422876618', roof=11.1, poly=FP,
              zones=[pk.zone((-70.0, -15.0, -370.0, -280.0), 9.4)],
              links=[pk.link((-21.0, -9.0, -329.0, -323.0), 'x', 9.4, 11.1)],
              lamps=[(-38.97, -316.25), (-39.24, -335.65), (24.22, -316.38), (24.05, -335.33), (55.1, -316.39), (55.35, -335.56)],
              entries=[(21.12, -355.34), (-38.45, -297.61), (7.84, -297.25), (-62.26, -326.35)])
g.build()
