"""Ahmanson-Lovelace Brain Mapping Center (UCLA), north of the Brain Research Institute. OSM
way/422876521 (height 13.7).

KNOWN (lidar data/procgen/massing/ahmanson_lovelace_brain_mapping_center.json, above the base): the
northern two-thirds has its roof at 9.5 m with a raised middle (10.9-11.7 m, a clerestory / plant
zone, highest strip to 12.2 m); the southern third is a single storey, roof 4.7 m. A thin lidar
spike to 30 m at the south edge is read as a tree, not modelled.
ESTIMATED (no photograph could be fetched): two storeys plus the raised middle; smooth cream
plaster walls with punched windows, a glazed entrance on the north side at the game's entrance
point; the low south part with high windows (imaging suites).
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medsouth as ms

b = Building('ahmanson_lovelace_brain_mapping_center', osm='way/422876521')
ms.setup()

z0 = mk.ground_drop(b)
LV = [0.0, 4.6]
N = [(-21.6, -481.0), (-21.7, -460.4), (-47.4, -460.5), (-47.3, -481.0)]
S = [(-47.3, -481.0), (-47.2, -492.3), (-30.7, -492.3), (-30.8, -484.7), (-21.6, -484.7), (-21.6, -481.0)]
RAISE = mk.rect(-46.0, -26.6, -477.6, -466.1)
RAISE2 = mk.rect(-35.0, -26.8, -471.0, -468.6)

walls = mk.punched('stucco_cream', [(z + 1.0, z + 3.2) for z in LV], bay=3.6, win_w=1.8, glass='glass_dark',
                   sill_mat='precast_warm')
entry = mk.storefront(glass='glass_curtain', frame='alum_dark', mull=1.5, wall='stucco_cream', recess=0.3)
low = mk.punched('stucco_cream', [(2.6, 3.8)], bay=4.0, win_w=2.4, glass='glass_dark')


def skin_for(zi, fr, kind):
    if zi == 1:
        return low
    if zi >= 2:
        return mk.ribbon('stucco_cream', [(9.5 + 0.35, 11.0)], glass='glass_curtain', mull=1.2) if zi == 2 else 'stucco_cream'
    if fr.n.y > 0.9 and fr.L > 20:    # north front with the glazed entrance (u 7.5..12.5)
        return mk.split([(7.5, walls), (12.5, mk.stack([(3.6, entry), (99, 'stucco_cream')])), (fr.L, walls)])
    return walls


ms.zoned(b, [(N, 9.5, 0.6), (S, 4.7, 0.6), (RAISE, 11.3, 0.3), (RAISE2, 12.2, 0.0)], z0, skin_for,
         parapet_mat='stucco_cream', coping='alum')

# north entrance (game entrance -31.7, -460.4)
fr = Frame((-21.7, -460.4), (-47.4, -460.5))
mk.canopy(b.B, fr, 7.0, 13.0, 3.6, 2.4, t=0.35, mat='alum_white')
