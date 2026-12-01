"""Melnitz Hall, UCLA School of Theater, Film and Television (Charles Luckman Associates, 1967 -
Wikidata Q105550633). OSM way/422876598. Houses the James Bridges Theater and film production spaces.

No usable photograph was found (Wikimedia Commons has none under its name). This is HONEST MASSING:
footprint, LIDAR roof heights (data/procgen/massing/melnitz_hall.json: main block 9.9 m, south
wing 8.5 m, small east annex 6.4-9.1 m) and a plain facade in the vocabulary of its sister building
Macgowan Hall by the same architects (buff brick, light precast piers and copings, punched windows
on three ~3.2 m storeys). The window rhythm, materials and entrances are estimated.
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk

b = Building('melnitz_hall', osm='way/422876598')
mk.setup()
B = b.B
Z0 = mk.ground_drop(b)
BR, TRIM = 'brick_tan', 'precast'
FL = mk.floors(0.0, 3.2, 3, sill=0.9, head=2.8)

MAIN = [(333.7, 581.4), (352.3, 581.3), (399.1, 581.5), (399.1, 583.0), (407.6, 583.0), (407.5, 607.3), (405.1, 607.3),
        (405.1, 619.3), (329.6, 619.1), (329.7, 582.3), (333.7, 582.4)]
SOUTH = [(333.8, 556.9), (335.6, 556.9), (335.6, 554.8), (349.8, 554.9), (349.8, 562.3), (351.0, 562.3), (351.0, 564.8),
         (349.8, 564.8), (349.7, 577.5), (352.4, 577.5), (352.3, 581.3), (333.7, 581.4)]


def skin(top, fl):
    return mk.stack([(top - 0.5, mk.with_fins(mk.punched(BR, fl, bay=3.6, win_w=1.8, glass='glass_dark', recess=0.25),
                                              pitch=3.6, depth=0.35, t=0.35, mat=TRIM)), (99, TRIM)])


entry = mk.stack([(3.6, mk.storefront('glass_dark', 'alum_dark', mull=1.8, wall=BR)), (9.4, mk.punched(BR, FL[1:], bay=3.6,
                                                                                                       win_w=1.8)),
                  (99, TRIM)])


def pick(i, fr):
    m = fr.P(fr.L / 2, 0, 0)
    if m.x < 330.5 and m.y > 595:          # west end with the OSM entrance (330.5, 619.1)
        return mk.split([(-12.0, skin(9.9, FL)), (99, entry)])
    return None


mk.volume(b, MAIN, Z0, 9.9, skin=skin(9.9, FL), overrides=pick, parapet=0.5, parapet_mat=TRIM, coping='alum')
mk.volume(b, SOUTH, Z0, 8.5, skin=skin(8.5, FL[:2] + [(6.9, 7.8)]), parapet=0.5, parapet_mat=TRIM, coping='alum')
mk.penthouse(b, mk.rect(355.0, 365.0, 600.0, 610.0), 9.9, 2.0)
F = Frame((329.6, 619.1), (329.7, 582.3))
mk.canopy(B, F, 0.5, 7.0, 3.5, 2.5, mat=TRIM)

print(b.summary())
