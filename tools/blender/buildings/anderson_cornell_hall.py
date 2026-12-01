"""Cornell Hall (Clark & BJ Cornell Hall), UCLA Anderson School of Management (Pei Cobb Freed &
Partners, 1995): the north-east hall of the complex, OSM way/184488678.

Known (Commons photos, lidar data/procgen/massing/cornell_hall.json): rose-red brick striped with buff
cast-stone bands, small square windows, a clerestory top storey under a thin grey-green metal roof
whose skirt slopes up to the flat roof well (lidar: edge strips at 15.5 m, roof 17.3 m above its
higher ground, the same absolute height as Gold and Entrepreneurs); the concave south-west wall on the
round courtyard stands on a loggia of round brick columns under a stone lintel lettered with the
hall's name (2007 photo); a small brick pyramid behind it (lidar cell to ~20 m, 2017 photo).
The OSM outline also covers the bridge to Entrepreneurs Hall (way/1152240367, own spec
anderson_cornell_entrepreneurs_bridge); it is left out here.
Critic round: mostly blank banded brick (windows on two storeys at ~6.5 m bays, paired on the
north and west fronts), the courtyard arc resampled on the courtyard circle with paired loggia
columns and one row of small windows below the clerestory, a striped plinth, a 9 m pyramid behind
the arc crest, a thin near-flat metal cantilever.
Estimated: storey heights (courtyard-level loggia, ground 4.6 m below the game base on this side),
window size and spacing, the north and east fronts (no photos).
"""

import math

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_cornell_hall', osm='way/184488678')
an.setup()

P = an.court_arc([(39.3, 350.0), (35.6, 329.2), (42.3, 326.2), (45.8, 322.7), (47.9, 318.6), (48.7, 316.0),
                  (69.4, 316.0), (69.5, 350.1)])  # the 2.6 x 3.5 m east tab is left out (an inset of the roof would invert it)
floors = an.floor_lines(b, an.A_TALL_EAVE)
top = an.lz(b, an.A_TALL_TOP)
north_west = lambda i, p0, p1: (p0[0] - p1[0] > 0.9 * math.dist(p0, p1) and math.dist(p0, p1) > 20) or \
    (p0[1] - p1[1] > 0.9 * math.dist(p0, p1) and math.dist(p0, p1) > 15)
an.hall(b, P, floors, an.lz(b, an.A_TALL_EAVE), top, entry_pts=[(53.0, 316.0)], paired=north_west, arc_j=3)
an.crest_pyramid(b, 51.0, 330.5, top)
print(b.summary())
