"""Melnitz East, UCLA (theater / film support building east of Melnitz Hall). OSM way/422876597.

No photograph found. HONEST MASSING from the footprint and LIDAR (data/procgen/massing/melnitz_east.json):
a 26.7 x 30.8 m box with its roof at 12.1 m (three tall storeys, parapet to ~13), a 14.7 m rooftop
plant box (x 426-430, y 594-606) and a ~21 m stair/lift tower at the east side (x 435-438, y 598-605).
Facade (buff brick, precast piers, punched windows) is estimated to match Melnitz/Macgowan.
"""

from ucla_arch import *
import modernkit as mk

b = Building('melnitz_east', osm='way/422876597')
mk.setup()
Z0 = mk.ground_drop(b)
BR, TRIM = 'brick_tan', 'precast'
FL = mk.floors(0.0, 3.9, 3, sill=1.0, head=3.2)
P = mk.osm_poly(b)
entry = mk.split([(1.0, BR), (5.0, mk.stack([(3.4, mk.storefront('glass_dark', 'alum_dark', mull=1.6, wall=BR)),
                                             (99, BR)])), (99, BR)])
sk = mk.stack([(11.6, mk.with_fins(mk.punched(BR, FL, bay=3.8, win_w=1.6, glass='glass_dark'), pitch=3.8, depth=0.3,
                                    t=0.3, mat=TRIM)), (99, TRIM)])


def pick(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if m.y > 614:                       # north face: entrance node at (415.5, 614.5) near its west end
        return mk.split([(-6.0, sk), (99, mk.stack([(3.4, mk.storefront('glass_dark', 'alum_dark', mull=1.6, wall=BR)),
                                                     (11.6, BR), (99, TRIM)]))])
    return None


mk.volume(b, P, Z0, 12.1, skin=sk, overrides=pick, parapet=0.7, parapet_mat=TRIM, coping='alum')
mk.penthouse(b, mk.rect(426.4, 430.4, 594.5, 605.5), 12.1, 2.6)
mk.volume(b, mk.rect(434.9, 438.4, 598.5, 604.5), 12.1, 21.0, skin=BR, parapet=0.3, parapet_mat=TRIM, coping='alum',
          note=False)
print(b.summary())
