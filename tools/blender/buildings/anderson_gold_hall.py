"""Gold Hall, UCLA Anderson School of Management (Pei Cobb Freed & Partners, 1995): the west hall of
the complex, OSM way/184446757.

Known (Commons photos 2007/2017/2020, lidar data/procgen/massing/gold_hall.json): rose-red brick
striped with buff cast-stone bands, square punched windows, a top storey of clerestory windows under a
thin grey-green metal roof whose skirt slopes up to a flat roof well (lidar: edge strips ~20 m rising
to the 21.9 m roof); a concave faceted north-east corner on the round central courtyard with a
ground-storey loggia of round brick columns; a small brick pyramid near that corner (lidar 6 x 6 m
cell rising to ~25 m). The east wall faces the south entry stairs and the bridge to Entrepreneurs Hall
(separate spec anderson_gold_entrepreneurs_bridge).
Estimated: storey heights (ground storey 4.6 m, upper 3.8 m), window size and spacing, plinth height;
the stepped lower block at the south-east corner seen in the 2007 photo is not modelled; the
west-front setback suggested by low lidar cells along the west edge is not modelled.
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_gold_hall', osm='way/184446757')
an.setup()

P = mk.osm_poly(b)
for i, p in enumerate(P):
    print('vertex', i, p)
floors = an.floor_lines(b, an.A_TALL_EAVE)
eave, top = an.lz(b, an.A_TALL_EAVE), an.lz(b, an.A_TALL_TOP)

# edges (CCW from the SW corner): 0 S front, 1 E (stairs/bridge), 2-5 courtyard arc, 6 N walk, 7 W front
an.hall(b, P, floors, eave, top, loggia_edges=(2, 3, 4, 5), paired=(0, 1, 7), entries={7: [25.4]})
an.pyramid(b, mk.rect(13.4, 19.4, 291.9, 297.9), top, 2.6)
print(b.summary())
