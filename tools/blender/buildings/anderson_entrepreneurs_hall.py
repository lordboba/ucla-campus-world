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
Estimated: storey heights, window size and spacing, the entry position on the south front.
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_entrepreneurs_hall', osm='way/185081403')
an.setup()

P = [(35.1, 274.1), (70.0, 273.6), (69.6, 306.2), (48.7, 310.2), (47.5, 306.1), (46.1, 303.6), (42.4, 299.8),
     (39.3, 297.9), (35.0, 296.3)]
floors = an.floor_lines(b, an.A_TALL_EAVE)
eave, top = an.lz(b, an.A_TALL_EAVE), an.lz(b, an.A_TALL_TOP)
# edges: 0 S front, 1 E (above Korn Convocation Hall), 2 N walk, 3-7 courtyard arc, 8 W (stairs / bridge)
an.hall(b, P, floors, eave, top, loggia_edges=(3, 4, 5, 6, 7), paired=(0, 8), entries={0: [31.5]})
an.pyramid(b, mk.rect(48.8, 54.2, 292.4, 297.9), top, 2.4)
print(b.summary())
