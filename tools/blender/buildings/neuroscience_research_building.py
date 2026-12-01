"""Neuroscience Research Building (Laurie and Steven C. Gordon Neuroscience Research Building,
Wikidata Q105534102), UCLA, 635 Charles E. Young Drive South; completed 2004 (Wikidata: 5
storeys). OSM way/422876601.

HONEST MASSING. No photograph was found on Wikimedia Commons (text search and a 150 m geosearch)
and there is no Wikipedia article. Labelled known / estimated:
- Known: footprint (a west bar, an east wing along the north, and a south-east part whose
  street front is a chain of angled facets; entrance on that angled front per OSM); lidar
  (data/procgen/massing/neuroscience_research_building.json): west bar 32.6 m, a 31.8 m piece
  north of centre, the east wing and the south-east part at 24.7 m, a plant penthouse to ~33 m on
  the east wing; ~20% of the footprint under tree canopy in the lidar.
- Estimated: the campus red brick with precast string courses and punched windows (UCLA brick
  rule), a glazed entrance front with a canopy, storey heights (5 storeys per Wikidata: 5.5 m ground +
  four of 5.3 m; the west bar's top ~6 m read as a plant level).
"""

import math

from ucla_arch import *
from ucla_arch.geom import Frame
import modernkit as mk
import mk_medresearch as mr
from mk_medresearch import Cell, clip_rect

b = Building('neuroscience_research_building', osm='way/422876601')
mk.setup()
import sitekit
sitekit.export_compat()

P = mk.osm_poly(b)
Z0 = mk.ground_drop(b)
ENTRY = (56.3, -408.5)
print('NRB ground_drop', Z0, 'entry', round(mk.ground_at(b, *ENTRY), 2), 'NE', round(mk.ground_at(b, 90, -369), 2),
      'SW', round(mk.ground_at(b, 30, -430), 2))

GL = 'glass_dark'
PUNCH0 = mk.punched('brick', [(0.9, 4.0)], bay=3.4, win_w=2.4, glass=GL, sill_mat='precast')
LAB = mr.brick_lab('brick', 5.5, 5.3, 4, bay=3.4, win_w=2.1, sill=1.1, head=4.0, glass=GL, ground=PUNCH0)
ENTRY_SKIN = mk.stack([(5.5, mk.storefront(glass='glass_curtain', frame='alum_dark', head=4.4, wall='precast')),
                       (99, mk.curtain(glass='glass_curtain', frame='alum', mull=1.5, floor=5.3, z_floor0=5.5,
                                       spandrel='panel_grey', spandrel_h=1.0))])


@mr.edgefn
def skin(i, fr, L):
    # the angled facets of the south-east front: the one holding the OSM entrance is glazed
    p0 = fr.P(0, 0, 0); p1 = fr.P(L, 0, 0)
    d = abs((p1.x - p0.x) * (p0.y - ENTRY[1]) - (p0.x - ENTRY[0]) * (p1.y - p0.y)) / max(L, 1e-6)
    t = ((ENTRY[0] - p0.x) * (p1.x - p0.x) + (ENTRY[1] - p0.y) * (p1.y - p0.y)) / max(L * L, 1e-6)
    if d < 1.0 and -0.05 < t < 1.05:
        return ENTRY_SKIN
    return LAB


PM = dict(parapet=1.0, pmat='brick', coping='precast')
cells = [
    Cell('west', clip_rect(P, 25.0, 47.0, -440.0, -360.0), 32.6, skin=skin, **PM),
    Cell('n_mid', clip_rect(P, 47.0, 52.2, -392.0, -360.0), 31.8, skin=skin, **PM),
    Cell('e_wing', clip_rect(P, 52.2, 100.0, -392.0, -360.0), 24.7, skin=skin, **PM),
    Cell('se', clip_rect(P, 47.0, 100.0, -440.0, -392.0), 24.7, skin=skin, **PM),
]
mr.massing(b, cells, Z0)

mk.penthouse(b, mk.rect(58.0, 84.0, -381.0, -375.0), 24.7, 8.0, mat='mech')
mk.penthouse(b, mk.rect(36.0, 43.0, -390.0, -383.0), 32.6, 1.8, mat='mech')

# entrance canopy on the glazed facet + forecourt
fr = Frame((55.1, -410.7), (59.1, -403.6))
mk.canopy(b.B, fr, -1.0, 9.0, 4.6, 3.5, mat='alum_white', posts=[-0.5, 8.5])
c = fr.P(4.0, 0, 6.0)
mk.plaza(b, mk.orect(c.x, c.y, 14.0, 9.0, 60.6))

mk.passages(b)
print(b.summary())
