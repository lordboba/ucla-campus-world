"""Brain Research Institute building (UCLA), north of the Semel Institute tower and east of the
Reed Neurological Research Center. OSM way/179088301 (OSM 15 m / 4 levels is wrong: the lidar shows
a ~39 m block).

KNOWN (lidar data/procgen/massing/brain_research_institute.json, above the base): an L of a 16 x 43 m
north-south block and a 27 x 15 m east wing, both with the roof at 39.2 m; two stair / plant towers
on the north side to 46.0 m (one at the corner of the L, one near the east end) and a lower plant
room at 43.2 m.
ESTIMATED (no photograph could be fetched; no Wikipedia article): ten storeys (4.5 m ground, 3.8 m
above), a 1960s precast facade with continuous window bands between deep spandrels, light grey.
"""

from ucla_arch import *
import modernkit as mk
import mk_medsouth as ms

b = Building('brain_research_institute', osm='way/179088301')
ms.setup()

z0 = mk.ground_drop(b)
LV = [0.0] + [4.5 + 3.8 * k for k in range(9)]
P = mk.osm_poly(b)
REED = mk.osm_poly('way/44669498')
SEMEL = mk.osm_poly('way/44669501')

body = mk.ribbon('precast', [(z + 1.0, z + 3.0) for z in LV], glass='glass_dark', mull=1.5, margin=1.2)


def skin_for(zi, fr, kind):
    if zi >= 1:
        return 'precast' if zi == 3 else mk.stack([(41.5, 'precast'), (99, 'mech')])
    if fr.L < 4.0:
        return 'precast'
    return mk.stack([(LV[1], mk.storefront(glass='glass_curtain', frame='alum_dark', mull=1.8, wall='precast')),
                     (99, body)])


ms.zoned(b, [(P, 39.2, 0.9), (mk.rect(-39.4, -33.6, -508.0, -498.6), 46.0, 0.0), (mk.rect(-17.9, -13.3, -508.0, -498.4), 46.0, 0.0),
             (mk.rect(-39.4, -34.4, -514.6, -508.0), 43.2, 0.0)], z0, skin_for,
         neighbours=[(REED, 14.6 - 9.87 + 8.37 + 0.8), SEMEL], parapet_mat='precast', coping='alum')

# open the OSM building passages / arcades the game cuts through this footprint (modernkit.passage)
mk.passages(b)
