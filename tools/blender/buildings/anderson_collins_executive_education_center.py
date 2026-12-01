"""Collins Center for Executive Education, UCLA Anderson School of Management (Pei Cobb Freed &
Partners, 1995): the west building of the complex, OSM way/422876536.

Known (Commons photo 2008; lidar data/procgen/massing/collins_executive_education_center.json):
flat roof 18.0 m above its ground (142.4 m, like Mullin and Rosenfeld; OSM's 25.1 m is not used);
rose-red brick striped with buff stone bands; curved (drum-like) fronts on the north and south-east;
a recessed entry under a stone lintel lettered with the centre's name on the east side; a narrow
full-height glazed slot on a corner.
Estimated: storey heights, windows; the lower (9.6 m) strip along the north curve in the lidar is
not modelled.
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_collins_executive_education_center', osm='way/422876536')
an.setup()

P = mk.osm_poly(b)
for i, p in enumerate(P):
    print('vertex', i, p)
top = an.lz(b, an.A_LOW_TOP)
eave = top - 1.2
floors = an.floor_lines(b, an.A_LOW_TOP - 0.2)
an.hall(b, P, floors, eave, skirt=0, parapet=1.2, paired=(8,), entries={18: [2.3]}, bay=3.6)
print(b.summary())
