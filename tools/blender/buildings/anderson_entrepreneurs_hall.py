"""Entrepreneurs Hall, UCLA Anderson School of Management (Pei Cobb Freed & Partners, 1995): the
south-east hall of the complex, OSM way/185081403.

Known (Commons photos, lidar data/procgen/massing/entrepreneurs_hall.json): rose-red brick striped
with buff cast-stone bands, small square windows, a clerestory top storey under a thin grey-green
metal roof whose skirt slopes up to the flat roof well (lidar: edge strips at ~20 m, roof 21.8 m);
a concave faceted north-west wall on the round central courtyard standing on a loggia of round brick
columns under a stone lintel that carries the hall's name (2007 photo); a small brick pyramid near
that corner (lidar 5 x 5 m cell to ~24.7 m).
The OSM outline also covers two building:parts that are modelled by their own specs (the game swaps
models by OSM id and still extrudes the parts): Korn Convocation Hall (way/1152240365, the lower
east wing) and the bridge to Gold Hall over the south stairs (way/1152741100). This model is the main
hall between them (x 35..70).
Stepped massing as Gold Hall (critic round): striped-plinth podium to A 14.6, middle block set back
1.5 m on the south and west (stairs) fronts to A 22.0, clerestory top storey set back 4.5 / 3.0 m
there; mostly blank banded brick with windows on two storeys at ~6.5 m bays; the courtyard arc
resampled on the courtyard circle with the paired-column loggia and one row of small windows below
the clerestory; the pyramid right behind the arc crest.
Estimated: storey heights, setback depths, window positions, the entry position on the south front.
"""

import math

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_entrepreneurs_hall', osm='way/185081403')
an.setup()

P = an.court_arc([(35.1, 274.1), (70.0, 273.6), (69.6, 306.2), (48.7, 310.2), (47.5, 306.1), (46.1, 303.6),
                  (42.4, 299.8), (39.3, 297.9), (35.0, 296.3)])
floors = an.floor_lines(b, an.A_TALL_EAVE)
S = ((35.1, 274.1), (70.0, 273.6)); W = ((35.0, 296.3), (35.1, 274.1))
south = lambda i, p0, p1: p1[0] - p0[0] > 0.9 * math.dist(p0, p1)
podium, middle = an.lz(b, an.A_PODIUM), an.lz(b, an.A_MIDDLE)
an.hall(b, P, floors, podium, skirt=0, entry_pts=[(66.5, 273.6)], paired=south, arc_j=3)
P2 = an.inset(P, [(*S, 1.5), (*W, 1.5)])
an.hall(b, P2, floors, middle, z0=podium, skirt=0, paired=south, arc_j=3)
P3 = an.inset(P, [(*S, 4.5), (*W, 3.0)])
top = an.lz(b, an.A_TALL_TOP)
an.hall(b, P3, floors, an.lz(b, an.A_TALL_EAVE), top, z0=middle, arc_j=3)
an.crest_pyramid(b, 51.0, 294.0, top)
print(b.summary())
