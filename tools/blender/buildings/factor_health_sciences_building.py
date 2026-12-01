"""Doris and Louis Factor Health Sciences Building (School of Nursing; OSM way/184480980, 700 Tiverton
Ave). Rochlin & Baran, opened 1981; 15 floors, 198.8 ft (Wikidata Q105031822).

Known from one Commons photo (south entrance, refs/notes.json): dark purple-brown brick piers at the
notched corners, the broad faces glazed in near-black glass with an inclined (outward-leaning) glass
spandrel band on every floor. Heights from lidar: roof 64 m, plant to 69 m. Estimated: which faces are
glazed vs brick (long faces glazed, corner notches brick), storey height 4.0 m, parapet. The many short
OSM corner edges are simplified to rectangular notches.
"""

from ucla_arch import *
import modernkit as mk
import mk_chs as C

b = Building('factor_health_sciences_building', osm='way/184480980')
C.setup()
z0 = mk.ground_drop(b)
TOP = 64.0
FLOORS = [5.0 + k * 4.0 for k in range(15)]
glz = C.factor_skin(FLOORS)
BL = [
    C.Blk('f_main', 167.6, 199.4, -485.0, -453.6, TOP),
    C.Blk('f_s', 173.4, 194.2, -489.9, -485.0, TOP),
    C.Blk('f_n', 175.7, 191.1, -453.6, -449.7, TOP),
    C.Blk('f_w', 165.1, 167.6, -475.9, -464.3, TOP),
]
for k in BL:
    k.skin = 'factor_brick'
    k.parapet = 1.2
    k.parapet_mat = 'factor_brick'
BL[0].skins = {'E': glz, 'W': glz}
BL[1].skins = {'S': glz}
BL[2].skins = {'N': glz}
OTHERS = [C.Occ(147.3, 165.0, -497.2, -463.4, 25.8, 'chs_ne_c')]
C.blocks(b, BL, z0, OTHERS)
mk.penthouse(b, mk.rect(173.8, 182.8, -484.1, -478.1), TOP, 5.0, mat='factor_brick')
mk.penthouse(b, mk.rect(179.8, 183.8, -472.1, -463.1), TOP, 2.6, mat='mech')
print(b.summary())
