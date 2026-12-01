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
Estimated: storey heights (courtyard-level loggia, ground 4.6 m below the game base on this side),
window size and spacing, the north and east fronts (no photos).
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_cornell_hall', osm='way/184488678')
an.setup()

P = [(39.3, 350.0), (35.6, 329.2), (42.3, 326.2), (45.8, 322.7), (47.9, 318.6), (48.7, 316.0), (69.4, 316.0),
     (69.4, 340.3), (72.0, 340.1), (72.0, 343.6), (69.5, 343.7), (69.5, 350.1)]
floors = an.floor_lines(b, an.A_TALL_EAVE)
eave, top = an.lz(b, an.A_TALL_EAVE), an.lz(b, an.A_TALL_TOP)
# edges: 0 W (walk to Mullin), 1-4 courtyard arc, 5 S (walk, bridge), 6-10 E (Marion Anderson Hall), 11 N
an.hall(b, P, floors, eave, top, loggia_edges=(1, 2, 3, 4), paired=(11, 0), entries={5: [4.0]})
an.pyramid(b, mk.rect(48.4, 53.9, 327.1, 332.6), top, 2.3)
print(b.summary())
