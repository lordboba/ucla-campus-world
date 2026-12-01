"""Collins Center for Executive Education, UCLA Anderson School of Management (Pei Cobb Freed &
Partners, 1995): the west building of the complex, OSM way/422876536.

Known (Commons photo 2008; lidar data/procgen/massing/collins_executive_education_center.json):
flat roof 18.0 m above its ground (142.4 m, like Mullin and Rosenfeld; OSM's 25.1 m is not used);
rose-red brick striped with buff stone bands; curved (drum-like) fronts on the north and south-east;
a recessed entry under a stone lintel lettered with the centre's name on the east side; a narrow
full-height glazed slot on a corner.
The north curve is lower (lidar 9.6-10.7 m over a 5 m deep strip; the 2008 photo shows a lower
banded drum beside the taller block): modelled as a three-storey drum north of y = 289.5.
Estimated: storey heights, windows, the drum's exact extent; the photo's full-height glazed corner
slot is not placed (its corner could not be identified).
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_collins_executive_education_center', osm='way/422876536')
an.setup()

P = mk.osm_poly(b)
top = an.lz(b, an.A_LOW_TOP)
eave = top - 1.2
floors = an.floor_lines(b, an.A_LOW_TOP - 0.2)
main = an.clip_half(P, 0, 1, 289.5)
drum = an.clip_half(P, 0, -1, -289.5)
for i, p in enumerate(main):
    print('main vertex', i, p)
d_top = an.lz(b, 5.66 + 11.0)
an.hall(b, main, floors, eave, skirt=0, parapet=1.2, paired=(), bay=3.6,
        entries={i: [2.3] for i, p in enumerate(main) if abs(p[0] + 25.4) < 0.5 and 277 < p[1] < 278.5})
an.hall(b, drum, [f for f in floors if f < d_top - 3.0], d_top - 1.0, skirt=0, parapet=1.0, bay=3.6,
        skip=[i for i, p in enumerate(drum) if abs(p[1] - 289.5) < 0.05 and abs(drum[(i + 1) % len(drum)][1] - 289.5) < 0.05])
print(b.summary())
