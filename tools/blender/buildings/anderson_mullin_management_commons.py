"""Mullin Management Commons, UCLA Anderson School of Management (Pei Cobb Freed & Partners, 1995):
the north-west building of the complex, OSM way/184488681.

Known (lidar data/procgen/massing/mullin_management_commons.json; the complex's photos): a lower,
flat-topped block (roof 17.0 m above its ground = 142.4 m, like Rosenfeld and Collins) in the same
rose-red brick with buff stone bands and a stone-coped parapet; the south-east corner is lower (lidar
12.6 m: a roof terrace). The 2017 "2nd floor patio" photo shows a flat-topped banded block with tall
paired windows and a glazed ground storey on the courtyard side; that it is this building is likely
but not certain.
Estimated: storey heights, windows, the glazed east (courtyard-side) ground storey.
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_mullin_management_commons', osm='way/184488681')
an.setup()

top = an.lz(b, an.A_LOW_TOP)
eave = top - 1.2
floors = an.floor_lines(b, an.A_LOW_TOP - 0.2)
main = [(0.7, 321.7), (19.4, 318.2), (19.4, 328.1), (28.65, 328.1), (28.6, 346.9), (0.6, 352.4)]
low = [(19.4, 318.2), (28.7, 316.4), (28.65, 328.1), (19.4, 328.1)]
# main edges: 0 S, 1 W face of the terrace, 2 S face over the terrace, 3 E (courtyard side), 4 N, 5 W
an.hall(b, main, floors, eave, skirt=0, parapet=1.2, paired=(0, 3, 4, 5), ground={3: 'glass', 0: 'glass'})
low_top = an.lz(b, an.A_GROUND + 13.3)
an.hall(b, low, [f for f in floors if f < low_top - 2.0], low_top - 1.0, skirt=0, parapet=1.0, skip=(2, 3),
        ground={0: 'glass', 1: 'glass'})
print(b.summary())
