"""Reed Neurological Research Center (UCLA, 1970; Welton Becket and Associates per Wikidata
Q105771065), between the Semel Institute tower and the Brain Research Institute. OSM way/44669498
(OSM height 10 m / 3 levels is wrong: the lidar shows a ~31 m block).

KNOWN (lidar data/procgen/massing/reed_neurological_research_center.json, above the base): main
block roof 30.9 m over its middle (x -85..-69.5), stepping down to 26.3 m strips on the west and
east sides; a small top structure to 34.6 m at the north edge; a low east annex against the Brain
Research Institute, 10.3 m (north half) and 14.6 m (south half). Wikidata position 34.06629,
-118.44486 matches the footprint.
ESTIMATED (no photograph could be fetched): eight storeys (4.5 m ground, 3.8 m above); facade read
as a 1970 precast frame with close vertical piers and deep spandrels (same firm as the Jules Stein
building's vertical rhythm), pale grey-white; the annex plain precast with punched windows.
"""

from ucla_arch import *
import modernkit as mk
import mk_medsouth as ms

b = Building('reed_neurological_research_center', osm='way/44669498')
ms.setup()

z0 = mk.ground_drop(b)
LV = [0.0] + [4.5 + 3.8 * k for k in range(7)]

MAIN = [(-85.5, -507.9), (-85.4, -511.2), (-89.0, -511.3), (-88.9, -510.8), (-91.4, -510.7), (-91.4, -511.7),
        (-92.4, -511.7), (-92.5, -516.9), (-91.3, -516.9), (-91.3, -517.7), (-92.4, -518.0), (-92.5, -522.9),
        (-91.2, -523.0), (-91.0, -524.1), (-89.0, -524.2), (-89.1, -528.8), (-91.5, -529.1), (-92.4, -530.1),
        (-92.5, -541.8), (-88.9, -543.0), (-88.8, -542.2), (-86.9, -542.1), (-86.7, -545.4), (-69.6, -545.1),
        (-69.6, -542.0), (-65.0, -541.87), (-65.0, -527.5), (-65.0, -523.8), (-64.1, -523.8), (-64.1, -522.7),
        (-65.0, -522.7), (-65.0, -517.8), (-64.2, -517.7), (-64.2, -516.6), (-65.0, -516.6), (-64.9, -511.6),
        (-64.3, -511.6), (-64.4, -510.6), (-69.8, -510.6), (-69.7, -507.8)]
CORE = mk.rect(-85.0, -69.5, -544.6, -508.3)
TOP = mk.rect(-78.2, -69.8, -513.0, -508.3)
ANNEX_N = [(-65.0, -534.6), (-49.1, -534.6), (-49.4, -527.5), (-65.0, -527.5)]
ANNEX_S = [(-65.0, -541.87), (-48.8, -541.4), (-49.1, -534.6), (-65.0, -534.6)]
BRI = mk.osm_poly('way/179088301')

frame = mk.grid('precast', LV[1:] + [30.9], bay=1.6, pier=0.4, spandrel=1.3, depth=0.45, glass='glass_dark')
annex = mk.punched('precast', [(z + 1.0, z + 3.0) for z in LV[:4]], bay=3.2, win_w=1.6, glass='glass_dark')


def skin_for(zi, fr, kind):
    if zi >= 3:
        return annex
    if zi == 2:
        return 'precast'
    if fr.L < 4.0:
        return 'precast'
    return mk.stack([(LV[1], mk.storefront(glass='glass_curtain', frame='alum_dark', mull=1.6, wall='precast')),
                     (99, frame)])


ms.zoned(b, [(MAIN, 26.3, 1.0), (CORE, 30.9, 1.0), (TOP, 34.6, 0.0), (ANNEX_N, 10.3, 0.8), (ANNEX_S, 14.6, 0.8)],
         z0, skin_for, neighbours=[BRI], parapet_mat='precast', coping='alum')
