"""Korn Convocation Hall, UCLA Anderson School of Management (Pei Cobb Freed & Partners, 1995): the
lower east wing of Entrepreneurs Hall, OSM building:part way/1152240365 (named in OSM).

The game extrudes this part on its own (kind 'part', 10 m), so it gets its own model and the main
Entrepreneurs Hall model stops at its west wall. Known: lidar roof 14.1 m above Entrepreneurs' ground
(data/procgen/massing/entrepreneurs_hall.json, the 392 m2 part at x 66-89), flat; the angled east
fronts face Briskin Family Plaza. No photo of this wing was found: the facade (the complex's brick
and stone banding, a glazed ground storey towards the plaza, few windows on the hall storeys) is the
complex's vocabulary, not observed.
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an

b = Building('anderson_korn_convocation_hall', osm='way/1152240365', name='Korn Convocation Hall')
an.setup()

P = mk.osm_poly(b)
for i, p in enumerate(P):
    print('vertex', i, p)
top = an.lz(b, an.A_GROUND + 14.1)
eave = top - 1.0
floors = an.floor_lines(b, an.A_GROUND + 14.1)
# edges: 0 S, 1-4 angled east fronts (plaza), 5 N (walk), 6 W (Entrepreneurs' wall: skip)
an.hall(b, P, floors, eave, skirt=0, parapet=1.0, skip=(6,), court=False,
        ground={1: 'glass', 2: 'glass', 3: 'glass', 4: 'glass'})
print(b.summary())
