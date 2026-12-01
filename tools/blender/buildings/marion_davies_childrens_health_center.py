"""Marion Davies Children's Health Center (OSM way/44669492) — DRAFT."""

from ucla_arch import *
import modernkit as mk
import mk_chs as C

b = Building('marion_davies_childrens_health_center', osm='way/44669492')
C.setup()
z0 = mk.ground_drop(b)
BL = [
    C.Blk('md_main', 127.4, 161.2, -671.8, -617.9, 10.4),
    C.Blk('md_link', 137.8, 142.4, -617.9, -608.3, 9.8),
]
for k in BL:
    k.skin = C.chs_skin([3.6, 6.9], ground_top=3.6, head=2.6, hood_h=0.9)
OTHERS = [C.Occ(132.9, 148.6, -608.2, -571.3, 29.7, 'chs_s_pro3')]
C.blocks(b, BL, z0, OTHERS)
mk.penthouse(b, mk.rect(139.4, 153.9, -633.6, -625.6), 10.4, 5.4, mat='chs_brick')
mk.penthouse(b, mk.rect(139.4, 146.9, -631.1, -625.6), 15.8, 4.4, mat='mech')
print(b.summary())
