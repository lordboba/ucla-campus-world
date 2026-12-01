"""Geffen Hall, west bar (OSM relation/12978307 outer ring #1): the tallest of the hall's three
parts, a 16 x 54 m slab along Tiverton Drive forming the courtyard's west side. See
buildings/geffen_hall.py for the sources and what is known vs estimated.

KNOWN (lidar data/procgen/massing/geffen_hall_12978307#1.json, heights above this part's base):
roof 23.4 m, a central raised strip (x 138.8-145.3, about 38 m long) to 26.8 m.
ESTIMATED: the raised strip is read as a rooftop plant screen; facade = the hall's glass + white
slab bands + irregular white / terracotta-coloured vertical fins; storeys continue the main part's
levels (this base is 0.71 m above the main part's).
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medsouth as ms

b = Building('geffen_hall_1', osm='relation/12978307#1')
ms.setup()

z0 = mk.ground_drop(b)
LV = [z - 0.71 for z in (0.0, 4.5, 8.4, 12.3, 16.2, 20.1)]
P = mk.osm_poly(b)
MAIN = mk.osm_poly('relation/12978307')
NORTH = mk.osm_poly('relation/12978307#2')
ROOF = 23.4


def skin_for(zi, fr, kind):
    return ms.fin_screen(LV, pitch=0.95, depth=0.6, fin_from=LV[1], fin_top_extra=1.0, seed=11,
                         mix=lambda f: 0.12 + 0.3 * max(0.0, 1 - abs(f - 0.5) * 4))


# the main part's link (roof 12.35 in its frame = 13.06 here) and the north block (13.5 + 0.39 + 5.57)
ms.zoned(b, [(P, ROOF, 1.0)], z0, skin_for,
         neighbours=[(MAIN, 12.35 + 0.71 + 1.0), (NORTH, 13.5 + 0.39 + 5.57 + 0.6)])

# central raised strip: rooftop plant screen
mk.penthouse(b, mk.rect(139.0, 145.2, -738.8, -700.6), ROOF, 3.4, mat='mech')

# south entry (game entrance 137.6, -748.3)
mk.canopy(b.B, Frame((132.4, -748.3), (148.5, -748.3)), 2.5, 8.5, LV[1] - 0.5, 2.6, mat='alum_white')
