"""Rosenfeld Library (Eugene and Maxine Rosenfeld Management Library), UCLA Anderson School of
Management (Pei Cobb Freed & Partners, 1995): the north building of the complex, OSM way/854806689.

Known (Commons photo 2007 of the entry; lidar data/procgen/massing/rosenfeld_library.json): flat
roof 14.4 m above its ground (142.4 m, like Mullin and Collins); rose-red brick with buff stone bands;
the entry is a deep recess under a buff stone lintel lettered with the library's name, glazed doors
at the back, on the south-east corner (OSM entrance). Higher lidar cells (to 24 m) on the north-west
are probably trees.
Estimated: storey heights (ground storey at its own ground, 9.35 m game), windows, the north and west
fronts (no photos).
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_rosenfeld_library', osm='way/854806689')
an.setup()

P = mk.osm_poly(b)
for i, p in enumerate(P):
    print('vertex', i, p)
top = an.lz(b, an.A_LOW_TOP)
eave = top - 1.2
floors = an.floor_lines(b, an.A_LOW_TOP - 0.2, a0=9.35, a1=13.95)
an.hall(b, P, floors, eave, skirt=0, parapet=1.2, paired=(0, 7, 10, 11), loggia_edges=(),
        entries={10: [26.5]})
print(b.summary())
