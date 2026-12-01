"""Center for Health Sciences (CHS), UCLA — the old UCLA Medical Center / School of Medicine complex
(Welton Becket, first phase 1953-55, extended in the 1960s; OSM relation/331542).

Known (Wikipedia "Ronald Reagan UCLA Medical Center", Wikidata Q105025171, photos in
data/arch/center_for_health_sciences/refs/notes.json): a sprawling brick building with a
"tic-tac-toe" plan of intersecting wings around courtyards; red brick walls with horizontal bands of
stainless-steel louvres over the windows; a ground floor clad in weathered travertine; 12 floors /
159 ft at the tallest. Photos of CHS wings (Dentistry, a hospital wing top) show the shared vocabulary:
slender cream concrete piers and a deep cream roof beam framing orange-red brick spandrels, a tilted
grille sunshade hood over every window band.

Massing: axis-aligned wings fitted to the OSM footprint and the lidar roof parts
(data/procgen/massing/center_for_health_sciences.json): 30 m wings (north bar, three cross bars, south
protrusions), the 46.5 m south slab (old hospital), a 35-38 m north tower, 25.8-30.6 m NE wings, low
(5-9 m) podiums on the north and south, one-storey fills in the courtyards (inside the relation's
holes), rooftop plant rooms at their lidar heights. Estimated: storey heights (4.6 m ground + 3.9 m),
bay width (6.4 m), which faces carry travertine; the walls shared with Dentistry, Public Health,
Clinical Research and the Marion Davies link are not built (mk_chs.blocks hides them).
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox, shape, rect_pts, prism
import modernkit as mk
import mk_chs as C

b = Building('center_for_health_sciences', osm='relation/331542')
C.setup()
z0 = mk.ground_drop(b)
print('ground drop', z0)

G0, FL = 4.6, 3.9          # travertine ground floor, then 3.9 m storeys (12 floors in the 46.5 m tower)
FLOORS = [G0 + k * FL for k in range(12)]

BL = [
    # north bar
    C.Blk('north_w', -7.0, 14.9, -513.4, -497.6, 30.0),
    C.Blk('north_bar', 14.9, 132.9, -513.0, -497.5, 30.0),
    # cross bars
    C.Blk('west_x', 14.9, 30.9, -556.0, -513.4, 30.0),
    C.Blk('mid_x', 73.9, 89.5, -556.0, -513.0, 30.0),
    C.Blk('east_x', 132.9, 147.5, -556.0, -497.4, 30.0),
    # south bar
    C.Blk('sw_block', -10.1, 9.0, -562.8, -555.8, 30.0),
    C.Blk('sw_block_s', -7.5, 9.0, -572.3, -562.8, 30.0),
    C.Blk('south_tower', 9.0, 98.0, -572.0, -556.0, 46.5),
    C.Blk('south_e1', 98.0, 118.0, -571.5, -556.0, 30.0),
    C.Blk('south_e2', 118.0, 148.4, -571.4, -556.0, 34.3),
    # south protrusions
    C.Blk('s_pro1', 15.0, 31.4, -594.4, -572.2, 29.6),
    C.Blk('s_pro1_w', 13.2, 15.0, -594.4, -588.4, 29.6),
    C.Blk('s_low9', 31.4, 72.1, -581.0, -572.1, 9.0),
    C.Blk('s_low6', 40.6, 65.1, -595.7, -581.0, 6.2),
    C.Blk('s_pro2', 72.1, 89.8, -593.7, -571.8, 29.6),
    C.Blk('s_pro3', 132.9, 148.6, -608.2, -571.3, 29.7),
    C.Blk('e_low', 148.4, 177.7, -571.5, -555.9, 13.4),
    # north complex
    C.Blk('n_tower', 66.3, 97.5, -505.5, -484.0, 38.0),
    C.Blk('n_tower_n', 66.3, 97.5, -484.0, -467.0, 35.0),
    C.Blk('n_pod_w', 62.3, 66.3, -459.6, -450.3, 5.2),
    C.Blk('n_pod', 66.3, 125.2, -467.0, -450.0, 5.5),
    C.Blk('n_pod_e', 97.5, 125.2, -497.4, -467.0, 5.8),
    C.Blk('ne_a', 125.2, 135.5, -497.4, -463.6, 28.2),
    C.Blk('ne_b', 135.5, 147.3, -497.4, -463.6, 30.6),
    C.Blk('ne_c', 147.3, 165.0, -497.2, -463.4, 25.8),
    # courtyard fills (inside the relation's holes)
    C.Blk('court_w_low', 30.9, 55.0, -556.0, -515.0, 5.3),
    C.Blk('court_e_low', 89.5, 132.9, -528.0, -512.9, 4.2),
]
for k in BL:
    if k.top > 12:
        k.skin = C.chs_skin(FLOORS)
    else:
        k.skin = C.chs_skin([], ground_top=k.top - 0.8, piers=False)

# rooftop plant rooms / stair-elevator heads (lidar)
PH = [(25.0, 30.1, -556.0, -544.0, 33.3), (139.7, 146.2, -520.5, -507.0, 36.0), (131.7, 139.7, -569.0, -562.0, 36.4),
      (105.7, 112.2, -570.0, -557.5, 42.4), (70.7, 88.7, -502.0, -488.0, 39.2)
]

OTHERS = [C.Occ(147.3, 216.5, -518.9, -497.2, 30.1, 'dentistry'),
          C.Occ(11.2, 30.7, -497.6, -455.2, 31.3, 'public_health_w'),
          C.Occ(30.6, 66.1, -474.0, -458.8, 31.3, 'public_health_e'),
          C.Occ(48.5, 62.3, -458.8, -450.4, 31.3, 'public_health_ne'),
          C.Occ(177.8, 195.4, -580.0, -550.0, 14.0, 'clinical_research'),
          C.Occ(137.8, 142.4, -618.0, -608.2, 9.8, 'marion_davies_link'),
          C.Occ(-11.7, -7.5, -565.4, -562.5, 10.0, 'way/1025625363')]

C.blocks(b, BL, z0, OTHERS)
# courtyard fills lie in the relation's holes: record them as solid for the game
for k in BL:
    if k.name.startswith('court_'):
        b.solid(k.x0, k.x1, k.y0, k.y1, k.top)
# entrances (OSM): east lobby canopies
for (y0, y1) in ((-579.5, -572.0), (-525.5, -518.0)):
    from ucla_arch.geom import Frame
    x = 148.6 if y0 < -560 else 147.5
    fr = Frame((x, y0), (x, y1))
    mk.canopy(b.B, fr, 0.0, y1 - y0, 3.6, 3.5, mat='chs_concrete', posts=[0.6, y1 - y0 - 0.6], post_mat='chs_concrete', post_r=0.25)
for (x0, x1, y0, y1, zt) in PH:
    base = max(k.top for k in BL if k.x0 <= (x0 + x1) / 2 <= k.x1 and k.y0 <= (y0 + y1) / 2 <= k.y1)
    mk.penthouse(b, mk.rect(x0, x1, y0, y1), base, zt - base, mat='chs_brick' if zt - base > 4 else 'mech')
print(b.summary())

# courtyard open to the sky: tell the game collider (modernkit.manifest_extra)
mk.manifest_extra(b, holes=mk.osm_holes(b))
