"""School of Public Health (OSM way/230758451) — DRAFT."""

from ucla_arch import *
import modernkit as mk
import mk_chs as C

b = Building('school_of_public_health', osm='way/230758451')
C.setup()
z0 = mk.ground_drop(b)
FLOORS = mk.floors(4.6, 3.95, 6, sill=1.2, head=2.95)
rib = mk.stack([(4.6, 'chs_brick'), (99, mk.ribbon('chs_brick', FLOORS, glass='glass_curtain', mull=1.2,
                                                    mull_mat='alum_white', margin=1.2))])
BL = [
    C.Blk('sph_w', 11.2, 30.7, -494.6, -455.2, 31.3),
    C.Blk('sph_sw', 15.1, 30.7, -497.6, -494.6, 31.3),
    C.Blk('sph_e', 30.6, 66.1, -474.0, -458.8, 31.3),
    C.Blk('sph_ne', 48.5, 62.3, -458.8, -450.4, 31.3),
]
for k in BL:
    k.skin = rib
    k.parapet = 0.6
OTHERS = [C.Occ(-7.0, 132.9, -513.0, -497.5, 30.0, 'chs_north_bar'), C.Occ(62.3, 66.3, -459.6, -450.3, 5.2, 'chs_pod'),
          C.Occ(66.3, 97.5, -467.0, -450.0, 5.5, 'chs_pod2'), C.Occ(66.3, 97.5, -484.0, -467.0, 35.0, 'chs_tower_n')]
C.blocks(b, BL, z0, OTHERS)
for (x0, x1, y0, y1, zt) in [(17.9, 25.9, -484.9, -465.9, 37.7), (40.5, 61.0, -472.9, -464.9, 35.8), (30.7, 40.5, -474.0, -467.4, 35.1)]:
    mk.penthouse(b, mk.rect(x0, x1, y0, y1), 31.3, zt - 31.3, mat='chs_brick' if zt > 37 else 'mech')
print(b.summary())
