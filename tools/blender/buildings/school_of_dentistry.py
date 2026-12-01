"""UCLA School of Dentistry wing of the Center for Health Sciences (OSM way/230758455, 714 Tiverton Ave).

Known from two Commons photos (refs/notes.json): the CHS vocabulary — slender cream concrete piers,
orange-red brick spandrels, a tilted perforated-metal sunshade hood over every window band, glazed
ground floor; eight levels. Heights from lidar: 30.1 m, a setback top storey / plant floor to 34.3 m
(OSM's 3 levels / 11.8 m is wrong). Estimated: storey height (4.6 + 3.55 m), bay width. Walls against
CHS and the Clinical Research wing are hidden (mk_chs.blocks).
"""

from ucla_arch import *
import modernkit as mk
import mk_chs as C

b = Building('school_of_dentistry', osm='way/230758455')
C.setup()
z0 = mk.ground_drop(b)

FLOORS = [4.6 + k * 3.55 for k in range(8)]
BL = [
    C.Blk('d_w', 147.3, 165.3, -518.7, -497.2, 30.1),
    C.Blk('d_main', 165.3, 213.1, -518.5, -498.3, 30.1),
    C.Blk('d_e', 213.1, 216.5, -512.1, -502.9, 30.1),
    C.Blk('d_top', 162.6, 200.1, -513.6, -501.6, 34.3),
]
for k in BL:
    k.skin = C.chs_skin(FLOORS, ground='storefront')
BL[-1].skin = 'mech'
OTHERS = [C.Occ(132.9, 147.5, -556.0, -497.4, 30.0, 'chs_east_x'), C.Occ(147.3, 165.0, -497.2, -463.4, 25.8, 'chs_ne_c'),
          C.Occ(167.9, 191.8, -525.0, -518.6, 14.0, 'clinical_research_n')]
C.blocks(b, BL, z0, OTHERS)
mk.passages(b)
print(b.summary())
