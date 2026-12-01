"""GSE&IS Building (School of Education & Information Studies; information-studies faculty and labs),
north campus beside the Charles E. Young Research Library. Built 1991 (Wikipedia, UCLA School of
Education and Information Studies, "Location"). OSM way/422876567 "GSEIS".

HONEST MASSING ONLY: no photograph of this building was found in the reachable sources (Commons has
none; Street View is not reachable). What is known: the footprint (23.5 x 37.4 m with a small south
bump), three storeys (OSM levels 3), LIDAR roof 12.7-12.9 m with edges up to 14.7 m (a parapet or
roof-edge element), the entrance on the west face near the north end (OSM entrance node).
Assumed, and labelled as such in data/arch/gseis_building/refs/notes.json: red brick with cast-stone
bands (the campus's 1990s design-guideline palette), regular punched windows, a glazed entry at the
OSM entrance, flat roof with a parapet and a small plant screen.
Wikidata names Stanton & Stockwell as architect, which looks copied from the 1957 Mathematical
Sciences Building described in the same Wikipedia paragraph; not used.
"""

from ucla_arch import *
from ucla_arch.geom import Frame, fbox, shape, rect_pts
import modernkit as mk

b = Building('gseis_building', osm='way/422876567')
mk.setup()
B, G = b.B, b.G
Z0 = mk.ground_drop(b)
P = mk.osm_poly(b)

ROOF = 12.8
FL = mk.floors(0.0, 4.15, 3, sill=0.9, head=3.1)


def skin(acc, fr, u0, u1, v0, v1):
    mk.punched('brick_red', FL, bay=3.4, win_w=1.6, margin=1.4, glass='glass_dark', recess=0.2,
               sill_mat='precast_warm')(acc, fr, u0, u1, v0, v1)
    for z in (4.0, 8.15):
        mk.band(acc, fr, u0, u1, z - 0.15, z + 0.15, 0.06, 'precast_warm')


def west(acc, fr, u0, u1, v0, v1):
    # entry near the north end (OSM entrance at y 466.2): a two-storey glazed bay
    L = u1 - u0
    mk.split([(0.6, skin), (7.0, mk.stack([(8.15, mk.storefront(glass='glass_curtain', head=8.0, wall='brick_red')),
                                           (99, skin)])), (L, skin)])(acc, fr, u0, u1, v0, v1)


i_w = None
for i, fr, L in mk.edge_frames(P):
    if fr.n.x < -0.9 and L > 30:
        i_w = i
mk.volume(b, P, Z0, ROOF, skin=skin, overrides={i_w: west} if i_w is not None else None, parapet=1.0,
          parapet_mat='brick_red', coping='precast_warm')
mk.penthouse(b, mk.rect(166.0, 174.0, 446.0, 454.0), ROOF, 1.8, mat='mech_tan')
# entry canopy at the west door
FW = Frame((158.5, 468.6), (158.4, 432.3))
mk.canopy(B, FW, 0.8, 6.8, 3.3, 2.2, mat='precast_warm')
mk.plaza(b, mk.rect(152.0, 158.5, 459.0, 469.0), z=0.04, mat='concrete')

b.summary()
