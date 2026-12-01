"""Parking Structure 8 (way/422876617), with the Strathmore Place tunnel under Spaulding Field.

Roof heights from the LiDAR massing (data/procgen/massing/parking_8.json, above the base ground
-7.18 m): west part 7.1 m, middle 9.0 m (x -244..-159), east 10.0 m (x > -159); a stair/elevator
core at the north-east corner rises to 15.3 m (LiDAR part x -126.4..-122.9). OSM's height=21.8 is the
light poles. The decks stop at x -122.6 where the Strathmore Building (way/422876644) adjoins.

Strathmore Place (way/24783494 westbound, way/495918958 eastbound, sidewalk way/810515187;
tunnel=yes layer=-1) runs from x -331.2 to -200.6 (game z 238..257) in an enclosed tunnel under the
south end of Spaulding Field (way/184625939, layer=1): board-formed portals with a 14'-0" (4.27 m)
clearance sign (Commons File:Spaulding_Field.jpg, 2020), turf lid with walkways, picket railings,
a red-brick wall and the field's net fence and light masts (OSM nodes 13672141994/5). Lid top
+5.2 m = game y -1.98 (the field level). Driveways from the tunnel into the structure
(way/1074632532 at x -299.6, way/230372392 + 767618165 at x -226.7) stay open and clear.
Brick on the two north stair towers is a guess (no photo of the garage facade itself).
See data/arch/parking/refs/notes.json and data/arch/parking/critique_parking_8.md.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _parking as pk  # noqa: E402
from ucla_arch import geom, site_data  # noqa: E402
from ucla_arch.geom import box, ngon, prism  # noqa: E402

FP = [(max(min(x, -122.6), -400), y) for x, y in site_data.footprint(site_data.find_building('way/422876617'))]
ROW_Y = (-277.4, -296.6, -314.8, -334.0)   # mapped east-west roof aisles (stop / crossing nodes)

g = pk.Garage(
    'parking_8', 'way/422876617', roof=7.1, poly=FP,
    zones=[pk.zone((-244.0, -159.0, -350.0, -255.0), 9.0), pk.zone((-159.0, -122.6, -350.0, -255.0), 10.0)],
    links=[pk.link((-252.0, -236.0, -309.0, -303.0), 'x', 7.1, 9.0), pk.link((-165.0, -153.0, -309.0, -303.0), 'x', 9.0, 10.0)],
    cover_ramp=True,                                  # LiDAR roof_cover 0.987: no open ramp slot in the roof
    no_stalls=[(-242.0, -236.0, -350.0, -255.0)],     # the mapped north-south roof aisle at x ~ -239
    cores=[dict(poly=[(-208.9, -271.0), (-194.2, -271.0), (-194.2, -261.3), (-208.9, -261.3)], mat='brick'),
           dict(poly=[(-339.8, -271.5), (-323.8, -271.5), (-323.8, -261.2), (-339.8, -261.2)], mat='brick'),
           dict(poly=[(-126.4, -282.9), (-122.5, -282.9), (-122.5, -271.4), (-126.4, -271.4)], top=15.3, glass_all=True)],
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

# --- roof markings at the mapped positions -------------------------------------------------------
for x, y in [(-230.9, -334.6), (-244.7, -334.1), (-238.3, -329.4), (-243.9, -314.8), (-233.2, -314.8), (-233.9, -296.6),
             (-243.8, -296.6), (-238.9, -282.7), (-244.2, -277.4), (-234.1, -277.4)]:     # stop bars (OSM highway=stop)
    g.decal(x - 1.6, x + 1.6, y - 0.2, y + 0.2)
for x in (-204.0, -324.5):                                                              # zebra crossings
    for y in ROW_Y:
        g.crosswalk(x, y)

# --- Strathmore Place tunnel under the south end of Spaulding Field --------------------------------
TOP, X0, X1 = 5.2, -331.2, -200.6
FX0, FX1 = -315.4, -211.2           # Spaulding Field (way/184625939) x extent


def lid(gg):
    B = gg.B
    q = lambda a, b, c, d, m: B.oface([(a, c, TOP), (b, c, TOP), (b, d, TOP), (a, d, TOP)], m, (0, 0, 1))
    q(X0, FX0, -262.0, -234.0, 'paving')            # west portal walkway (footway way/44631329)
    q(FX1, X1, -262.0, -234.0, 'paving')            # east portal walkway (footway way/956996140)
    q(FX0, FX1, -261.05, -259.2, 'paving')          # walkway along the brick wall
    q(FX0, FX1, -259.2, -214.0, 'field_turf')       # field over the lid + apron north to Y -214
    # apron skirt down to the ground (hides the LiDAR trough under the field's south end)
    for (a, b), (c, d) in (((FX0, FX1), (-214.0, -214.0)), ((FX0, FX0), (-234.0, -214.0)), ((FX1, FX1), (-234.0, -214.0))):
        lo = min(gg.ground(a, c), gg.ground(b, d)) - 0.3
        want = (0, 1, 0) if c == d else ((-1, 0, 0) if a == FX0 else (1, 0, 0))
        B.oface([(a, c, lo), (b, d, lo), (b, d, TOP), (a, c, TOP)], 'field_turf', want)
    # walkable apron (outside the street); kept within 40 m of the footprint bbox for the asset check
    gg.b.ramp(FX0, FX1, -234.6, -221.5, 'x', FX0, TOP, FX1, TOP)
    # red-brick wall behind the south walkway (photo), with a cast-stone coping
    box(B, X0, X1, -261.4, -261.05, TOP, TOP + 2.4, 'brick')
    box(B, X0, X1, -261.45, -261.0, TOP + 2.4, TOP + 2.5, 'stone')
    gg.b.solid(X0, X1, -261.4, -261.05, TOP + 2.5)
    # picket railings along both portal edges (no solids: they span the street)
    gg.picket_rail((X0 + 0.15, -262.0), (X0 + 0.15, -234.0), TOP + 0.12)
    gg.picket_rail((X1 - 0.15, -234.0), (X1 - 0.15, -262.0), TOP + 0.12)
    # field light masts (OSM man_made=mast) and the net fence along the field's south end
    for mx, my in ((-213.4, -229.2), (-319.3, -230.8)):
        z0 = gg.ground(mx, my) if mx < FX0 else TOP
        prism(B, ngon(mx, my, 0.45, 8), z0 - 0.3, z0 + 0.8, 'pcon')
        prism(B, ngon(mx, my, 0.25, 8), z0 + 0.8, z0 + 24.0, 'steel_bright')
        box(B, mx - 1.4, mx + 1.4, my - 0.15, my + 0.15, z0 + 23.0, z0 + 24.2, 'steel_bright', bottom=True)
        B.oface([(mx - 1.3, my - 0.16, z0 + 23.1), (mx + 1.3, my - 0.16, z0 + 23.1), (mx + 1.3, my - 0.16, z0 + 24.1),
                 (mx - 1.3, my - 0.16, z0 + 24.1)], 'lamp', (0, -1, 0))
        gg.b.solid(mx - 0.45, mx + 0.45, my - 0.45, my + 0.45, z0 + 24.0)
    x = FX0
    while x < FX1 - 0.1:
        xb = min(FX1, x + 6.0)
        prism(B, ngon(x, -234.3, 0.07, 6), TOP, TOP + 6.0, 'steel_black')
        for want in ((0, 1, 0), (0, -1, 0)):
            B.oface([(x, -234.3, TOP + 0.2), (xb, -234.3, TOP + 0.2), (xb, -234.3, TOP + 6.0), (x, -234.3, TOP + 6.0)], 'net', want)
        x = xb
    prism(B, ngon(FX1, -234.3, 0.07, 6), TOP, TOP + 6.0, 'steel_black')


soffit = g.tunnel(X0, X1, -262.0, -234.0, TOP, TOP - 0.92, openings=[(-299.6, 4.0), (-226.7, 4.0)], lid=lid, plate_y=-253.9)
# soffit 4.28 m above the base; the posted clearance is 14'-0" = 4.27 m (Spaulding_Field.jpg)
