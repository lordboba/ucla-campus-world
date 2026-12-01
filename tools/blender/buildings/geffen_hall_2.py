"""Geffen Hall, north block (OSM relation/12978307 outer ring #2): the part on the upper street
level, forming the courtyard's north side. See buildings/geffen_hall.py for the sources and what
is known vs estimated.

KNOWN (lidar data/procgen/massing/geffen_hall_12978307#2.json): roof 13.5 m above this part's base;
its ground is 6.7 m above the courtyard / main part's grade, so its south (courtyard) wall drops
two more storeys; its roof is at the same absolute height as the main part's east block.
ESTIMATED: facade language as the rest of the hall; storey lines continue the main part's
(this base is 6.67 m above it); the street entry canopy at the game's entrance point.
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medsouth as ms

b = Building('geffen_hall_2', osm='relation/12978307#2')
ms.setup()

z0 = mk.ground_drop(b)
LV = [z - 6.67 for z in (0.0, 4.5, 8.4, 12.3, 16.2)]
P = mk.osm_poly(b)
WEST_BAR = mk.osm_poly('relation/12978307#1')


def skin_for(zi, fr, kind):
    return ms.fin_screen(LV, pitch=1.05, depth=0.55, fin_from=LV[2], fin_top_extra=0.6, seed=21,
                         mix=lambda f: 0.3)


ms.zoned(b, [(P, 13.0, 0.6)], z0, skin_for, neighbours=[WEST_BAR])

# street entry at the north-west corner (game entrance 149.7, -684.2)
mk.canopy(b.B, Frame((170.5, -681.8), (149.8, -681.8)), 15.0, 20.5, 3.4, 3.0, mat='alum_white')
