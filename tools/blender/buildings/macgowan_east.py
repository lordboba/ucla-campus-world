"""Macgowan East, UCLA (small two-storey annex east of Macgowan Hall). OSM way/422876727.

No photograph found. HONEST MASSING: footprint and LIDAR roof 5.6 m (data/procgen/massing/macgowan_east.json;
OSM 6.7 m), parapet to ~6.2; plain buff brick with a light coping and a storefront at the OSM entrance
node (433.7, 556.3) on the south side. Everything but the massing is estimated.
"""

from ucla_arch import *
import modernkit as mk

b = Building('macgowan_east', osm='way/422876727')
mk.setup()
Z0 = mk.ground_drop(b)
BR, TRIM = 'brick_tan', 'precast'
P = mk.osm_poly(b)
sk = mk.stack([(5.3, mk.punched(BR, [(0.9, 2.3), (3.3, 4.6)], bay=3.6, win_w=1.4, glass='glass_dark')), (99, TRIM)])


def pick(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if m.y < 556 and fr.L > 8:
        return mk.split([(-4.0, sk), (99, mk.stack([(2.8, mk.storefront('glass_dark', 'alum_dark', mull=1.5, wall=BR)),
                                                    (5.3, BR), (99, TRIM)]))])
    return None


mk.volume(b, P, Z0, 5.6, skin=sk, overrides=pick, parapet=0.6, parapet_mat=TRIM, coping='alum')
print(b.summary())
