"""Clinical Research (OSM way/964822668): the low wing south of the Dentistry building on the Tiverton
drive, signed "School of Dentistry Clinics" in the Commons photo of Dentistry (refs/notes.json).

Known: CHS vocabulary (cream piers, orange brick, grille sunshade hoods, glazed ground floor). Heights
from lidar: 14.0 m with an upper part to 18.6 m. Estimated: storey heights, bays. Its north wall against
Dentistry and the west wall against the CHS east wing are hidden.
"""

from ucla_arch import *
import modernkit as mk
import mk_chs as C

b = Building('clinical_research', osm='way/964822668')
C.setup()
z0 = mk.ground_drop(b)
FLOORS = [4.6 + k * 3.3 for k in range(5)]
BL = [
    C.Blk('cr_main', 165.3, 195.2, -550.0, -525.0, 14.0),
    C.Blk('cr_s', 177.8, 195.3, -580.0, -550.0, 14.0),
    C.Blk('cr_n', 167.9, 191.8, -525.0, -518.6, 14.0),
    C.Blk('cr_top', 170.4, 190.9, -550.0, -529.8, 18.6),
]
for k in BL:
    k.skin = C.chs_skin(FLOORS, ground='storefront')
OTHERS = [C.Occ(147.3, 216.5, -518.6, -497.2, 30.1, 'dentistry'), C.Occ(148.4, 177.7, -571.5, -555.9, 13.4, 'chs_e_low')]
C.blocks(b, BL, z0, OTHERS)
mk.passages(b)
print(b.summary())
