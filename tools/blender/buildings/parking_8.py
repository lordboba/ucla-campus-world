"""Parking Structure 8 (way/422876617), with the Strathmore Place underpass along its north side.

Roof heights from the LiDAR massing (data/procgen/massing/parking_8.json, above the base ground
-7.18 m): west part 7.1 m, middle 9.0 m (x -244..-159), east 10.0 m (x > -159). OSM's height=21.8
is the light poles, not the decks. Strathmore Place (way/24783494 westbound, way/495918958 eastbound,
sidewalk way/810515187; tunnel=yes layer=-1) runs under a deck from x = -331.2 to -200.6 (game
z 238..257); the deck top meets the ground on the Spaulding Field side (game y -2.0 = +5.2 here).
Clearance is estimated (OSM has no maxheight). Driveways from the tunnel into the structure
(way/1074632532 at x -299.6, way/230372392 + 767618165 at x -226.7) are kept clear too.
See data/arch/parking/notes.json.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _parking as pk  # noqa: E402

g = pk.Garage(
    'parking_8', 'way/422876617', roof=7.1,
    zones=[pk.zone((-244.0, -159.0, -350.0, -255.0), 9.0), pk.zone((-159.0, -115.0, -350.0, -255.0), 10.0)],
    links=[pk.link((-252.0, -236.0, -309.0, -303.0), 'x', 7.1, 9.0), pk.link((-165.0, -153.0, -309.0, -303.0), 'x', 9.0, 10.0)],
    # stair towers: the two deep bump-outs on the north face (LiDAR 11.7 m and 9.5 m)
    cores=[[(-208.9, -271.0), (-194.2, -271.0), (-194.2, -261.3), (-208.9, -261.3)],
           [(-339.8, -271.5), (-323.8, -271.5), (-323.8, -261.2), (-339.8, -261.2)]],
    entries=[(-341.83, -343.49), (-289.64, -343.08), (-238.27, -343.17), (-187.65, -342.91), (-144.31, -342.67),
             (-360.33, -268.49), (-299.84, -268.46), (-226.42, -267.9), (-166.64, -267.68)],
    corridors=[
        pk.corridor([(-201.0, -245.4), (-331.2, -245.8)], 7.0, 'Strathmore Place westbound way/24783494'),
        pk.corridor([(-331.2, -254.1), (-299.6, -253.8), (-226.8, -253.8), (-200.6, -253.8)], 6.6, 'Strathmore Place eastbound way/495918958'),
        pk.corridor([(-200.9, -239.5), (-331.3, -241.0)], 2.5, 'sidewalk way/810515187'),
        pk.corridor([(-299.6, -253.8), (-299.8, -268.5)], 6.0, 'driveway way/1074632532', margin=0.3),
        pk.corridor([(-226.8, -253.8), (-226.6, -262.0), (-226.4, -267.9)], 6.0, 'driveway way/230372392', margin=0.3),
    ],
)
g.build()
# the Strathmore Place underpass deck: x -331.2..-200.6 (tunnel portals), game z 234..262 (Y -262..-234)
g.bridge((-331.2, -200.6, -262.0, -234.0), 5.2, col_rows=[-235.2, -259.6])
