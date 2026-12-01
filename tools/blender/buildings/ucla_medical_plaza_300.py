"""300 UCLA Medical Plaza: the Wendy and Leonard Goldberg Medical Building (OSM way/422876596,
addr:housenumber 300, street "UCLA Medical Plaza"; UCLA Health outpatient clinics south of
200 Medical Plaza).

HONEST MASSING. No photograph of this building was found on Wikimedia Commons (text search and
150 m geosearch) and no Wikipedia article covers it. Labelled as known / estimated:
- Known (OSM footprint + data/procgen/massing/wendy_and_leonard_goldberg_medical_building.json):
  a low, stepped block on a site that falls ~3 m to the south; main roof 13.5 m over the north and
  east, 9.4 m over the south-west wing, a raised central block at 18.3 m and a 21.1 m volume on the
  north front exactly where OSM puts the entrance (x -191, y -709.6).
- Estimated: three storeys of 4.5 m; white metal-panel spandrels with ribbon windows of blue-grey
  glass; the 21 m entrance volume as a glazed lobby/stair tower; ground-floor glazing on the north
  (entrance) front; rooftop plant.
"""

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medresearch as mr
from mk_medresearch import Cell, clip_rect

b = Building('ucla_medical_plaza_300', osm='way/422876596')
mk.setup()
import sitekit
sitekit.export_compat()

P = mk.osm_poly(b)
Z0 = mk.ground_drop(b)
print('MP300 ground_drop', Z0, 'N entry', round(mk.ground_at(b, -191.1, -709.6), 2),
      'S', round(mk.ground_at(b, -207, -765.6), 2), 'E', round(mk.ground_at(b, -161.5, -725), 2))

MAT, GL = 'panel_white', 'glass_blue'
GROUND = mk.storefront(glass=GL, frame='alum_dark', mull=2.0, head=3.8, wall=MAT)
PUNCH0 = mk.punched(MAT, [(0.9, 3.7)], bay=4.0, win_w=2.6, glass=GL)


@mr.edgefn
def skin(i, fr, L):
    if mr.facing(fr) == 'N':
        return mr.office_skin(MAT, GL, 4.5, 4.5, 4, ground=GROUND)
    return mr.office_skin(MAT, GL, 4.5, 4.5, 4, ground=PUNCH0)


LOBBY = mk.curtain(glass=GL, frame='alum', mull=1.6, floor=4.5, z_floor0=0.0)

cells = [
    Cell('lobby', clip_rect(P, -195.0, -185.0, -716.5, -700.0), 21.1, skin=LOBBY, parapet=0.0, cap=(0.6, 0.4, 'alum_white')),
    Cell('mid_w', clip_rect(P, -198.4, -195.0, -716.5, -700.0), 18.3, skin=skin, parapet=0.4, pmat=MAT),
    Cell('mid_e', clip_rect(P, -185.0, -181.9, -716.5, -700.0), 18.3, skin=skin, parapet=0.4, pmat=MAT),
    Cell('mid', clip_rect(P, -198.4, -181.9, -733.0, -716.5), 18.3, skin=skin, parapet=0.4, pmat=MAT),
    Cell('sw', clip_rect(P, -230.0, -198.4, -770.0, -730.0), 9.4, skin=skin, parapet=0.6, pmat=MAT),
    Cell('s', clip_rect(P, -198.4, -150.0, -770.0, -741.15), 9.4, skin=skin, parapet=0.6, pmat=MAT),
    Cell('n_w', clip_rect(P, -230.0, -198.4, -730.0, -700.0), 13.5, skin=skin, parapet=0.8, pmat=MAT),
    Cell('n_c', clip_rect(P, -198.4, -181.9, -741.15, -733.0), 13.5, skin=skin, parapet=0.8, pmat=MAT),
    Cell('e', clip_rect(P, -181.9, -150.0, -741.15, -700.0), 13.5, skin=skin, parapet=0.8, pmat=MAT),
]
mr.massing(b, cells, Z0)

mk.penthouse(b, mk.rect(-178.0, -168.0, -735.0, -725.0), 13.5, 2.2, mat='mech')
mk.penthouse(b, mk.rect(-215.0, -206.0, -728.0, -716.0), 13.5, 2.2, mat='mech')
mk.penthouse(b, mk.rect(-196.0, -186.0, -731.0, -722.0), 18.3, 2.0, mat='mech')

# north entrance: canopy across the lobby front, forecourt
fr_n = Frame((-185.0, -709.73), (-195.0, -709.93))
mk.canopy(b.B, fr_n, -2.0, 12.0, 4.2, 3.5, mat='alum_white', posts=[-1.4, 11.4])
mk.plaza(b, [(-200.0, -709.0), (-178.0, -709.0), (-178.0, -702.0), (-200.0, -702.0)])

print(b.summary())
