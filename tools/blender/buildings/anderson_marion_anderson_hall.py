"""Marion Anderson Hall, UCLA Anderson School of Management (opened 2018-19, east of Cornell Hall,
over the Parking Structure 5 site): OSM building:part way/1067733260.

Known (Commons photo 2020, CC0, "Marion Anderson Hall" lettered over the entry; lidar
data/procgen/massing/parking_5.json): four storeys in the complex's rose-red brick with buff cast-stone
bands over a recessed, shadowed ground storey; large three-storey curtain-wall bays; a top storey
recessed behind a deep projecting stone-faced frame on one front; rows of punched windows; flat roof
with rooftop plant (lidar main block x 82-120 at 152.0 m NAVD88, 20 m above the street to the east,
equipment to ~23 m; a lower west strip x 73-90 at 143.4 m and 139 m next to Cornell Hall).
Estimated: which fronts carry the glass bays and the top-floor frame (the photo shows one corner),
floor heights. Parking Structure 5 (way/30724960) around it is not part of this model.
"""

from ucla_arch import *
import modernkit as mk
import mk_anderson as an
from ucla_arch.geom import Frame, shape, rect_pts, fbox

b = Building('anderson_marion_anderson_hall', osm='way/1067733260', name='Marion Anderson Hall')
an.setup()

base = mk._base(b)
top = 152.0 - 118.68 - base        # main roof (local)
west_top = 143.4 - 118.68 - base
z0 = mk.ground_drop(b)
main = [(82.0, 316.5), (121.6, 316.7), (121.4, 353.3), (82.0, 353.1)]
west = [(71.9, 316.4), (82.0, 316.5), (82.0, 353.1), (72.0, 353.0)]
floors = [0.0, 5.0, 9.2, 13.4]
eave = top - 1.0


def glass_bay(fr, u0, u1, v0, v1):
    """Projecting three-storey curtain-wall bay framed in stone."""
    fbox(b.B, fr, u0 - 0.5, u1 + 0.5, v0 - 0.4, v1 + 0.5, 0.6, 0.0, an.STONE)
    mk.curtain(glass='glass_blue', frame='alum', mull=1.2, floor=4.2, z_floor0=v0)(b.B, Frame(
        fr.P(u0, 0, 0.62)[:2], fr.P(u1, 0, 0.62)[:2]), 0.0, u1 - u0, v0, v1)


# main block: brick hall with flat roof, recessed ground storey (glass)
an.hall(b, main, floors, eave, skirt=0, parapet=1.0, paired=(), bay=3.0, win_floors=None, stripes=False, court=False,
        ground={0: 'glass', 1: 'glass', 2: 'glass'})
an.hall(b, west, [0.0, 5.0], west_top - 0.8, skirt=0, parapet=0.8, skip=(1,), bay=3.0, win_floors=None, stripes=False, court=False, ground={0: 'glass', 3: 'glass'})
# glass bays: north front (to the road) and east front (to Westwood Plaza)
frN = Frame((121.4, 353.3), (82.0, 353.1))
glass_bay(frN, 6.0, 15.0, 5.0, 17.4)
frE = Frame((121.6, 316.7), (121.4, 353.3))
glass_bay(frE, 22.0, 30.0, 5.0, 17.4)
# top storey recessed behind a deep frame on the north-west part of the north front
fbox(b.B, frN, 21.4, 38.6, eave - 0.9, eave + 1.0, 2.5, 0.0, an.STONE)          # deep stone-faced frame: head
for u in (21.4, 38.0):                                                         # and jambs
    fbox(b.B, frN, u, u + 0.6, floors[3] - 0.5, eave - 0.9, 2.5, 0.0, an.STONE)
mk.curtain(glass='glass_blue', frame='alum', mull=1.4, floor=4.2, z_floor0=floors[3])(
    b.B, Frame(frN.P(22.0, 0, 0.05)[:2], frN.P(38.0, 0, 0.05)[:2]), 0.0, 16.0, floors[3] - 0.5, eave - 0.9)
mk.penthouse(b, mk.rect(96.0, 110.0, 328.0, 342.0), eave, 2.2, mat='mech')
print(b.summary())
