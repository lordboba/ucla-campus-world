"""Gold Hall, UCLA Anderson School of Management (Pei Cobb Freed & Partners, 1995): the west hall of
the complex, OSM way/184446757.

Known (Commons photos 2007/2017/2020, lidar data/procgen/massing/gold_hall.json): rose-red brick
striped with buff cast-stone bands, square punched windows, a top storey of clerestory windows under a
thin grey-green metal roof whose skirt slopes up to a flat roof well (lidar: edge strips ~20 m rising
to the 21.9 m roof); a concave faceted north-east corner on the round central courtyard with a
ground-storey loggia of round brick columns; a small brick pyramid near that corner (lidar 6 x 6 m
cell rising to ~25 m). The east wall faces the south entry stairs and the bridge to Entrepreneurs Hall
(separate spec anderson_gold_entrepreneurs_bridge).
Stepped massing (2007 photo of the south-east, critic round): a two-storey podium with a striped
stone/brick plinth to A 14.6, a middle block set back 1.5 m on the south and east (stairs) fronts to
A 22.0, and the clerestory top storey set back 4.5 m there and 1.5 m on the west (low lidar cells
along the west edge) under the thin metal cantilever. Walls are mostly blank banded brick: windows
on two storeys at ~6.5 m bays, paired on the south front; on the courtyard arc (resampled on the
courtyard circle) only one row of small square windows below the clerestory above the loggia of
paired columns. The brick pyramid stands right behind the arc crest (lidar cell at 16, 295).
Estimated: storey heights, setback depths, window positions.
"""

import math

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_gold_hall', osm='way/184446757')
an.setup()

P = an.court_arc(mk.osm_poly(b))
floors = an.floor_lines(b, an.A_TALL_EAVE)
S = ((-6.5, 273.6), (24.7, 273.7)); E = ((24.7, 273.7), (28.9, 296.6)); W = ((-6.9, 309.7), (-6.5, 273.6))
south = lambda i, p0, p1: p1[0] - p0[0] > 0.9 * math.dist(p0, p1)
podium, middle = an.lz(b, an.A_PODIUM), an.lz(b, an.A_MIDDLE)
an.hall(b, P, floors, podium, skirt=0, entry_pts=[(-6.6, 284.3)], paired=south, arc_j=3)
P2 = an.inset(P, [(*S, 1.5), (*E, 1.5)])
an.hall(b, P2, floors, middle, z0=podium, skirt=0, paired=south, arc_j=3)
P3 = an.inset(P, [(*S, 4.5), (*E, 4.5), (*W, 1.5)])
top = an.lz(b, an.A_TALL_TOP)
an.hall(b, P3, floors, an.lz(b, an.A_TALL_EAVE), top, z0=middle, arc_j=3)
an.crest_pyramid(b, 16.0, 294.5, top)
print(b.summary())
