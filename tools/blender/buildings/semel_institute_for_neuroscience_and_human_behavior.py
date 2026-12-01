"""Semel Institute for Neuroscience and Human Behavior (the UCLA Neuropsychiatric Institute tower,
opened 1961 as the Neuropsychiatric Institute and Hospital; renamed for Jane and Terry Semel).
OSM way/44669501 (10 levels).

KNOWN: Wikipedia (Semel Institute article) for the opening date and history; Wikidata Q7449197
position (34.06577, -118.4448) matches the footprint. Lidar
(data/procgen/massing/semel_institute_for_neuroscience_and_human_behavior.json, above the base): the
tower is a long east-west slab along the north of the site with its roof at 45.7 m (east end 44.6),
a north wing and an east strip at 40.9 m, a plant / lift penthouse to 50.4 m; the south-west
two-thirds of the site is a one-storey podium (roof 2.7 m, with planting) and the south-east corner
a two-storey block (6.9 m).
ESTIMATED (no photograph could be fetched): eleven storeys (4.5 m ground, 3.75 m above); the tower
facade read as a 1960s precast frame (piers and spandrels with recessed glass), warm beige; podium
walls glazed / punched. Honest massing, facade generic.
"""

from ucla_arch import *
import modernkit as mk
import mk_medsouth as ms

b = Building('semel_institute_for_neuroscience_and_human_behavior', osm='way/44669501')
ms.setup()

z0 = mk.ground_drop(b)
LV = [0.0] + [4.5 + 3.75 * k for k in range(11)]

TOWER = [(-29.4, -556.2), (-48.8, -556.2), (-84.4, -556.3), (-84.4, -558.2), (-85.8, -558.2), (-85.8, -557.2),
         (-87.7, -557.2), (-87.6, -565.6), (-85.6, -565.6), (-85.6, -564.5), (-84.3, -564.5), (-84.3, -572.5),
         (-85.1, -573.5), (-85.1, -575.0), (-33.5, -575.0), (-33.5, -571.4), (-18.0, -571.4), (-18.0, -557.1),
         (-29.4, -557.1)]
ESTRIP = [(-18.0, -571.4), (-11.8, -571.4), (-11.8, -557.1), (-18.0, -557.1)]
NORTH = [(-34.1, -546.7), (-34.1, -541.4), (-48.8, -541.4), (-48.8, -556.2), (-29.4, -556.2), (-29.4, -546.7)]
PEN = mk.rect(-39.5, -29.7, -562.0, -547.0)
LOW = [(-33.5, -582.9), (-19.7, -582.9), (-19.8, -571.4), (-33.5, -571.4)]
POD = [(-85.1, -575.0), (-85.1, -577.2), (-81.6, -577.2), (-81.5, -606.8), (-33.4, -606.6), (-33.5, -582.9), (-33.5, -575.0)]
BRI = mk.osm_poly('way/179088301')

frame = mk.grid('precast_warm', LV[1:] + [45.7], bay=3.0, pier=0.5, spandrel=1.0, depth=0.4, glass='glass_dark',
                glass_mull=1.5)
podium = mk.stack([(3.6, mk.storefront(glass='glass_curtain', frame='alum_dark', mull=1.8, wall='precast_warm'))])
low = mk.punched('precast_warm', [(z + 1.0, z + 3.2) for z in LV[:2]], bay=3.0, win_w=1.8, glass='glass_dark')
pent = 'precast_warm'


def skin_for(zi, fr, kind):
    if zi == 3:
        return mk.stack([(48.5, pent), (99, 'mech')])
    if zi == 4:
        return low
    if zi == 5:
        return podium
    if fr.L < 4.0:
        return 'precast_warm'
    return mk.stack([(LV[1], mk.storefront(glass='glass_curtain', frame='alum_dark', mull=1.8, wall='precast_warm')),
                     (99, frame)])


ms.zoned(b, [(TOWER, 45.7, 1.0), (ESTRIP, 40.9, 1.0), (NORTH, 40.9, 1.0), (PEN, 50.4, 0.0), (LOW, 6.9, 0.9),
             (POD, 2.7, 0.9)], z0, skin_for, neighbours=[(BRI, 39.2 - 8.37 + 10.13 + 1.0)], parapet_mat='precast_warm',
         coping='alum')

# planted podium roof (lidar shows vegetation there)
b.paving(mk.offset(POD, -1.5), z=2.75, mat='lawn')
