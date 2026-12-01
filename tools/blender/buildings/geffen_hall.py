"""Geffen Hall (UCLA David Geffen School of Medicine medical-education building, opened 2017;
Mehrdad Yazdani / Yazdani Studio of CannonDesign), 885 Tiverton Drive. Main (east + south) part.

OSM maps the building as relation/12978307 with three separate outer rings; the game swaps by
buildingId, so the hall is three specs: geffen_hall (this, the L-shaped east block and south wing),
geffen_hall_1 (the tall west bar along Tiverton Drive) and geffen_hall_2 (the north block on the
upper street level). Together they enclose the courtyard with its large preserved tree, which is
built here (grounds).

Location verified: Wikidata Q105695292 puts the hall at 34.06457, -118.44224 (885 Tiverton Drive),
between the three OSM rings; the rings sit on the east side of Tiverton Drive north of Le Conte.

KNOWN (lidar, data/procgen/massing/geffen_hall_12978307*.json; heights relative to each part's
game base, which equals the lidar median ground): this part's east block roof 19.7 m above the
lower (courtyard / south) grade, a 16.3 m east strip and south-east corner, a 12.35 m south wing;
the north block sits on ground 6.7 m higher with its roof at the same absolute height as the east
block; the west bar is the tallest (roof 23.4 m, central raised strip to 26.8 m). Courtyard about
21 x 18 m at the lower grade.
ESTIMATED (no usable photograph could be fetched: Commons has no image of the UCLA building):
the facade language follows the published description - glass walls behind a screen of thin
vertical fins, mostly white with terracotta-coloured ones mixed in, white slab-edge bands; fin
pitch, storey heights (lobby 4.5 m, then 3.9 m), entry positions (from the game's entrance data)
and the tree's size are estimates.
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medsouth as ms

b = Building('geffen_hall', osm='relation/12978307')
mk.setup()

z0 = mk.ground_drop(b)
LV = [0.0, 4.5, 8.4, 12.3, 16.2, 20.1]          # floor levels (this part's frame)

E_BLOCK = [(172.9, -698.2), (172.3, -715.2), (169.7, -715.5), (169.8, -733.8), (187.0, -733.8), (187.0, -698.1)]
E_STRIP = [(187.0, -733.8), (193.3, -733.8), (193.3, -722.8), (192.1, -722.8), (192.2, -717.8), (189.1, -717.6),
           (189.1, -714.0), (193.3, -714.1), (193.3, -703.3), (191.9, -703.3), (191.9, -698.0), (187.0, -698.05)]
S_WEST = [(173.5, -733.8), (169.8, -733.8), (169.8, -737.6), (153.0, -737.7), (152.8, -738.7), (148.4, -738.6),
          (148.4, -743.7), (152.3, -743.5), (151.9, -749.9), (171.0, -749.9), (170.4, -745.2), (173.5, -745.25)]
S_EAST = [(173.5, -745.25), (182.7, -745.3), (182.9, -735.3), (182.4, -735.3), (182.4, -733.8), (173.5, -733.8)]

WEST_BAR = mk.osm_poly('relation/12978307#1')
NORTH = mk.osm_poly('relation/12978307#2')


def mix_strip(f):
    return 0.15


def skin_for(zi, fr, kind):
    # fins start above the glazed ground storey on the street / courtyard sides
    return ms.fin_screen(LV, pitch=1.05, depth=0.55, fin_from=LV[1] if kind == 'ext' else None,
                         fin_top_extra=1.0, seed=zi + 1, mix=(lambda f: 0.35) if zi == 0 else mix_strip)


ms.zoned(b, [(E_BLOCK, 19.7, 1.0), (E_STRIP, 16.3, 1.0), (S_WEST, 12.35, 1.0), (S_EAST, 16.3, 1.0)], z0,
         skin_for, neighbours=[WEST_BAR, NORTH])

# rooftop plant screen on the east block (lidar shows only ~0.5 m of relief: keep it low)
mk.penthouse(b, mk.rect(176.0, 184.0, -726.0, -712.0), 19.7, 1.6, mat='mech')

# entries: the courtyard-side lobby at the link to the west bar (game entrance 150.4, -743.6)
G = b.G
mk.canopy(b.B, Frame((148.4, -743.7), (152.3, -743.5)), 0.2, 3.7, 4.0, 2.4, mat='alum_white')

# courtyard: paving at the lower grade and the large preserved shade tree
court = [(153.6, -719.6), (169.6, -719.0), (169.7, -737.5), (153.0, -737.6), (148.6, -737.6), (148.4, -713.2), (152.7, -712.5)]
mk.plaza(b, court, z=0.04, mat='concrete')
ms.tree(G, 160.5, -728.0, 0.0, height=15.0, spread=17.0, trunk_r=0.65, seed=7)
b.solid(159.8, 161.2, -728.7, -727.3, 6.0)
